import { rawbtUrl, type PrintDocument, type RawbtLinkFormat } from '@/lib/printing/escpos'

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
