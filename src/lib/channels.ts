import { BPS, divRound, roundToStep } from '../domain/money'

export const channelLogos = ['gofood', 'grabfood', 'shopeefood'] as const
export type ChannelLogo = (typeof channelLogos)[number]

/** Kanal yang disiapkan database untuk setiap usaha baru (app.create_default_channels). */
export const defaultChannels: { logo: ChannelLogo; name: string }[] = [
  { logo: 'gofood', name: 'GoFood' },
  { logo: 'grabfood', name: 'GrabFood' },
  { logo: 'shopeefood', name: 'ShopeeFood' },
]

export const isChannelLogo = (value: unknown): value is ChannelLogo =>
  typeof value === 'string' && (channelLogos as readonly string[]).includes(value)

/** Kelipatan pembulatan harga kanal; selalu ke atas. 1 = tanpa pembulatan. */
export const channelRoundingSteps = [1, 100, 500, 1000] as const
export type ChannelRoundingStep = (typeof channelRoundingSteps)[number]

export const isChannelRoundingStep = (value: number): value is ChannelRoundingStep =>
  (channelRoundingSteps as readonly number[]).includes(value)

export const channelRoundingName: Record<ChannelRoundingStep, string> = {
  1: 'Tanpa Pembulatan',
  100: 'Ke Atas Rp100',
  500: 'Ke Atas Rp500',
  1000: 'Ke Atas Rp1.000',
}

export interface ChannelPricing {
  markup_bps: number
  rounding_step: number
}

/**
 * Harga menu di satu kanal untuk satu outlet.
 * Harga khusus dipakai apa adanya. Tanpa harga khusus: harga outlet (atau harga dasar
 * bila outlet tidak mengisi) dinaikkan sebesar markup, lalu dibulatkan ke atas.
 */
export function channelPrice(
  basePrice: number,
  outletPrice: number | null,
  channel: ChannelPricing,
  specialPrice: number | null = null,
): number {
  if (specialPrice !== null) return specialPrice
  const source = outletPrice ?? basePrice
  const raised = divRound(BigInt(source) * BigInt(BPS + channel.markup_bps), BigInt(BPS))
  return roundToStep(raised, channel.rounding_step, 'up')
}
