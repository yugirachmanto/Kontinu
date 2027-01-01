import { escPosBase64, rawbtUrl, type PrintDocument, type RawbtLinkFormat } from '../../lib/printing/escpos'
import { canDirect, sendDirect } from '../../lib/printing/lan'

/** Bentuk tautan RawBT yang dipilih di halaman Uji Cetak. */
export function printFormat(): RawbtLinkFormat {
  try {
    return localStorage.getItem('kontinu.uji-cetak.format') === 'intent' ? 'intent' : 'rawbt'
  } catch {
    return 'rawbt'
  }
}

/** Kirim satu atau beberapa cetakan sekaligus ke RawBT. Hasil cetak tidak bisa diketahui dari sini. */
export function printDocs(docs: readonly PrintDocument[]) {
  if (!docs.length) return
  window.location.href = rawbtUrl(docs, printFormat())
}

export interface PrintJob {
  doc: PrintDocument
  /** Printer LAN tujuan; hanya diisi untuk outlet Mode Lengkap. */
  ip?: string | null
  /** Penanda cetakan, misalnya stall tiket dapur. */
  key?: string
  /** Nama yang ditampilkan di pengaturan printer aplikasi Windows. */
  name?: string
}

/**
 * Cetak langsung: di aplikasi Windows semua cetakan, di aplikasi Android yang alamat LAN-nya
 * diisi; selain itu lewat RawBT seperti biasa. sent: sampai di printer. failed: tidak sampai.
 * Hasil RawBT tidak bisa diketahui, jadi tidak masuk keduanya.
 */
export async function printJobs(jobs: readonly PrintJob[]): Promise<{ sent: PrintJob[]; failed: PrintJob[] }> {
  const lan = jobs.filter(j => canDirect(j.ip))
  // RawBT dibuka dulu, selagi masih dalam sentuhan pengguna.
  printDocs(jobs.filter(j => !lan.includes(j)).map(j => j.doc))
  const sent: PrintJob[] = []
  const failed: PrintJob[] = []
  for (const job of lan) {
    try {
      await sendDirect({ ip: job.ip, role: job.key || 'struk', name: job.name }, escPosBase64(job.doc))
      sent.push(job)
    } catch {
      failed.push(job)
    }
  }
  return { sent, failed }
}

/** Bagian layar Lunas yang berubah karena cetak (Tahap K2). */
export interface PrintState {
  /** Cetakan yang tidak sampai ke printer LAN. */
  printFailed?: { name: string; doc: PrintDocument }[]
  /** Stall yang tiketnya sudah sampai di printer LAN. */
  lanSent?: string[]
  kitchen?: { key: string }[]
  kitchenSent?: boolean
  /** Sedang mengirim ke printer LAN: tombol cetak ditahan supaya tidak ganda. */
  printing?: boolean
}

/** Tiket yang dicetak tombol Cetak Tiket Dapur: sebelum lengkap, yang sudah sampai tidak diulang. */
export function ticketsToPrint<K extends { key: string }>(state: { kitchen?: K[]; kitchenSent?: boolean; lanSent?: string[] }): K[] {
  const all = state.kitchen ?? []
  return state.kitchenSent ? all : all.filter(k => !state.lanSent?.includes(k.key))
}

/** Keadaan sesudah satu kiriman cetak. Kegagalan cetakan lain yang belum diulang tetap tampil. */
export function afterPrint<S extends PrintState>(
  state: S,
  jobs: readonly (PrintJob & { name: string })[],
  result: { sent: readonly PrintJob[]; failed: readonly PrintJob[] },
): S {
  const printFailed = [
    ...(state.printFailed ?? []).filter(f => !jobs.some(j => j.name === f.name)),
    ...jobs.filter(j => result.failed.includes(j)).map(j => ({ name: j.name, doc: j.doc })),
  ]
  const lanSent = [...new Set([...(state.lanSent ?? []), ...result.sent.flatMap(j => (j.key === undefined ? [] : [j.key]))])]
  const allSent = Boolean(state.kitchen?.length) && state.kitchen!.every(k => lanSent.includes(k.key))
  return { ...state, printing: false, printFailed: printFailed.length ? printFailed : undefined, lanSent, ...(allSent ? { kitchenSent: true } : {}) }
}
