'use client'

/**
 * Penyimpanan di tablet (IndexedDB): antrean kasir dan salinan data untuk berjualan tanpa
 * internet. Tidak ada pustaka; cukup pembungkus kecil berbasis Promise.
 */
import type { Entry } from './outbox'

const name = 'kontinu-kasir'
const version = 1

let opening: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'key', autoIncrement: true })
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      opening = undefined
      reject(request.error)
    }
  })
  return opening
}

function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    db =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const request = action(tx.objectStore(store))
        tx.oncomplete = () => resolve(request.result)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      }),
  )
}

/** Semua entri antrean, urut sesuai waktu masuk. */
export const listEntries = () => run<Entry[]>('outbox', 'readonly', s => s.getAll() as IDBRequest<Entry[]>)

export const addEntry = (entry: Entry) =>
  run('outbox', 'readwrite', s => s.add(entry)).then(key => ({ ...entry, key: key as number }))

export const putEntry = (entry: Entry) => run('outbox', 'readwrite', s => s.put(entry)).then(() => entry)

/** Hanya untuk entri yang sudah terkirim (lihat prunable); entri gagal tidak pernah dihapus. */
export const deleteEntry = (key: number) => run('outbox', 'readwrite', s => s.delete(key)).then(() => undefined)

export const getValue = <T>(key: string) => run<T | undefined>('kv', 'readonly', s => s.get(key) as IDBRequest<T | undefined>)

export const setValue = (key: string, value: unknown) => run('kv', 'readwrite', s => s.put(value, key)).then(() => undefined)
