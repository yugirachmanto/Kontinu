import type { ChargeSettings } from '@/domain/bill'

/** Kelipatan pembulatan tunai yang bisa dipilih; 1 = tanpa pembulatan. Selalu ke bawah. */
export const cashRoundingSteps = [1, 100, 500, 1000] as const
export type CashRoundingStep = (typeof cashRoundingSteps)[number]

export const isCashRoundingStep = (value: number): value is CashRoundingStep =>
  (cashRoundingSteps as readonly number[]).includes(value)

export const cashRoundingName: Record<CashRoundingStep, string> = {
  1: 'Tanpa Pembulatan',
  100: 'Kelipatan Rp100',
  500: 'Kelipatan Rp500',
  1000: 'Kelipatan Rp1.000',
}

/**
 * Baca tarif persen yang diketik: "10" → 1000, "11,5" → 1150, "2.75" → 275 (basis poin).
 * Kosong → null. Lebih dari dua angka desimal, di luar 0–100, atau bukan angka → undefined.
 */
export function parseRate(input: string): number | null | undefined {
  const cleaned = input.trim().replace(/\s*%$/, '').replace(',', '.')
  if (cleaned === '') return null
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(cleaned)
  if (!match) return undefined
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return bps > 10_000 ? undefined : bps
}

/** 1150 → "11,5"; 1000 → "10". */
export function formatRate(bps: number): string {
  const whole = Math.floor(bps / 100)
  const fraction = String(bps % 100).padStart(2, '0').replace(/0+$/, '')
  return fraction ? `${whole},${fraction}` : String(whole)
}

/** Jenis pajak outlet: PB1 (pajak daerah restoran) atau PPN. Disalin ke setiap pesanan untuk jurnal. */
export type TaxType = 'pb1' | 'ppn'
export const taxTypeName: Record<TaxType, string> = { pb1: 'PB1', ppn: 'PPN' }
export const isTaxType = (value: unknown): value is TaxType => value === 'pb1' || value === 'ppn'

/** Perlakuan service charge di pembukuan, satu untuk seluruh usaha. */
export type ServiceTreatment = 'payable' | 'revenue'
export const serviceTreatmentName: Record<ServiceTreatment, string> = {
  payable: 'Titipan untuk Karyawan',
  revenue: 'Pendapatan Usaha',
}
export const isServiceTreatment = (value: unknown): value is ServiceTreatment => value === 'payable' || value === 'revenue'

/** Baris charge_settings seperti yang disimpan database. */
export interface ChargeRow {
  tax_enabled: boolean
  tax_bps: number
  tax_included: boolean
  service_enabled: boolean
  service_bps: number
  service_included: boolean
  service_taxable: boolean
  cash_rounding_step: number
  /** Kosong (data lama atau perangkat lama) dianggap PB1. */
  tax_type?: TaxType
  /** Tunai bisa dipakai di outlet ini. Kosong (data lama) dianggap aktif. */
  cash_enabled?: boolean
}

/** Ubah pengaturan outlet menjadi masukan modul hitung. Total tidak dibulatkan; pembulatan hanya saat bayar tunai. */
export function toChargeSettings(row: ChargeRow, withService = true): ChargeSettings {
  const service = row.service_enabled && withService
  return {
    taxBps: row.tax_enabled ? row.tax_bps : 0,
    serviceBps: service ? row.service_bps : 0,
    taxIncluded: row.tax_enabled && row.tax_included,
    serviceIncluded: service && row.service_included,
    serviceTaxable: row.service_taxable,
    roundingStep: 1,
    roundingMode: 'down',
  }
}
