/**
 * Logo struk: gambar (dari kanvas browser) diubah menjadi raster hitam-putih untuk printer
 * thermal. Tanpa DOM agar bisa diuji; pemanggil menyediakan piksel RGBA.
 */

import type { RasterImage } from './escpos'

/** Paling lebar 384 titik (kertas 58 mm), paling tinggi 240 titik; sama dengan batas di database. */
export const LOGO_MAX_WIDTH = 384
export const LOGO_MAX_HEIGHT = 240
/** Lebar bawaan: cukup jelas tanpa memenuhi kertas. */
export const LOGO_DEFAULT_WIDTH = 256

export interface Pixels {
  width: number
  height: number
  /** RGBA, 4 byte per piksel. */
  data: ArrayLike<number>
}

/**
 * Ukuran cetak untuk gambar asli: lebar diminta (dibulatkan ke kelipatan 8), tinggi menyesuaikan
 * dan dibatasi; bila terlalu tinggi, lebar ikut diperkecil supaya perbandingan tetap.
 */
export function logoSize(sourceWidth: number, sourceHeight: number, wanted = LOGO_DEFAULT_WIDTH): { width: number; height: number } {
  let width = Math.min(LOGO_MAX_WIDTH, Math.max(8, wanted))
  let height = Math.round((sourceHeight / sourceWidth) * width)
  if (height > LOGO_MAX_HEIGHT) {
    width = (LOGO_MAX_HEIGHT / height) * width
    height = LOGO_MAX_HEIGHT
  }
  width = Math.max(8, Math.floor(width / 8) * 8)
  return { width, height: Math.max(1, Math.min(LOGO_MAX_HEIGHT, height)) }
}

/**
 * Piksel → raster 1 bit. Transparan dianggap putih. threshold 0–255: makin besar, makin banyak
 * yang jadi hitam. dither: sebar galat (Floyd–Steinberg) untuk foto atau gradasi; untuk logo
 * berwarna rata, tanpa dither lebih tajam. invert: terang jadi hitam, untuk logo putih di atas
 * latar gelap (bagian transparan tetap putih).
 */
export function toRaster(px: Pixels, threshold = 128, dither = false, invert = false): RasterImage {
  const { width, height } = px
  if (width % 8 !== 0) throw new Error('Lebar logo harus kelipatan 8')
  const gray = new Float32Array(width * height)
  for (let i = 0; i < width * height; i++) {
    const a = px.data[i * 4 + 3]! / 255
    const rgb = 0.299 * px.data[i * 4]! + 0.587 * px.data[i * 4 + 1]! + 0.114 * px.data[i * 4 + 2]!
    const lum = invert ? 255 - rgb : rgb
    gray[i] = lum * a + 255 * (1 - a)
  }
  const row = width / 8
  const bytes = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const old = gray[i]!
      const black = old < threshold
      if (black) bytes[y * row + (x >> 3)]! |= 0x80 >> (x & 7)
      if (dither) {
        const err = old - (black ? 0 : 255)
        if (x + 1 < width) gray[i + 1]! += (err * 7) / 16
        if (y + 1 < height) {
          if (x > 0) gray[i + width - 1]! += (err * 3) / 16
          gray[i + width]! += (err * 5) / 16
          if (x + 1 < width) gray[i + width + 1]! += err / 16
        }
      }
    }
  }
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return { width, height, data: btoa(bin) }
}

/** Untuk pratinjau: titik hitam (1) atau putih (0). */
export function rasterDot(image: RasterImage, bytes: Uint8Array, x: number, y: number): boolean {
  return (bytes[y * (image.width / 8) + (x >> 3)]! & (0x80 >> (x & 7))) !== 0
}

export function rasterBytes(image: RasterImage): Uint8Array {
  const bin = atob(image.data)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
