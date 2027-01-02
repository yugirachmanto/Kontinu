export const aiProviders = ['anthropic', 'openai', 'gemini'] as const
export type AiProvider = (typeof aiProviders)[number]
export const aiProviderName: Record<AiProvider, string> = { anthropic: 'Claude (Anthropic)', openai: 'OpenAI', gemini: 'Google Gemini' }

/**
 * Model yang disarankan di form, dengan harga USD per 1 juta token (masuk / keluar). OpenAI: GPT-5.1 ke atas
 * dari halaman harga resminya per 2 Januari 2027 (seri GPT-5 awal sudah dimatikan 11 Des 2026). Harga bisa
 * berubah, jadi tetap bisa diisi sendiri.
 */
export const suggestedModels: { id: string; priceIn: number; priceOut: number; ends?: string }[] = [
  { id: 'gpt-6-luna', priceIn: 0.1, priceOut: 0.5 },
  { id: 'gpt-6.1-terra', priceIn: 1, priceOut: 5 },
  { id: 'gpt-6.1-sol', priceIn: 2, priceOut: 10 },
  { id: 'gpt-6.2-sol', priceIn: 2, priceOut: 10 },
  { id: 'gpt-6-sol', priceIn: 2, priceOut: 10 },
  { id: 'gpt-6.2-astra', priceIn: 8, priceOut: 40 },
  { id: 'gpt-6.3-astra', priceIn: 8, priceOut: 40 },
  { id: 'gpt-6-astra', priceIn: 10, priceOut: 50 },
  { id: 'gpt-5.6-luna', priceIn: 0.2, priceOut: 1.2 },
  { id: 'gpt-5.6-terra', priceIn: 2, priceOut: 12 },
  { id: 'gpt-5.6-sol', priceIn: 5, priceOut: 30 },
  { id: 'gpt-5.5', priceIn: 5, priceOut: 30 },
  { id: 'gpt-5.5-pro', priceIn: 30, priceOut: 180 },
  { id: 'gpt-5.4-nano', priceIn: 0.2, priceOut: 1.25, ends: '1 Apr 2027' },
  { id: 'gpt-5.4-mini', priceIn: 0.75, priceOut: 4.5 },
  { id: 'gpt-5.4', priceIn: 2.5, priceOut: 15 },
  { id: 'gpt-5.4-pro', priceIn: 30, priceOut: 180 },
  { id: 'gpt-5.2', priceIn: 1.75, priceOut: 14 },
  { id: 'gpt-5.2-pro', priceIn: 21, priceOut: 168 },
  { id: 'gpt-5.1', priceIn: 1.25, priceOut: 10, ends: '1 Apr 2027' },
  { id: 'claude-haiku-5-5', priceIn: 0.1, priceOut: 0.5 },
  { id: 'claude-sonnet-5-6', priceIn: 2, priceOut: 10 },
  { id: 'claude-opus-5-6', priceIn: 4, priceOut: 20 },
]

export const usd = (value: number) => `$${value.toLocaleString('en-US', { maximumFractionDigits: 4 })}`
