/** Bagan Akun dan profil keuangan: nama untuk tampilan. Aturannya ditegakkan database. */

import { isServiceTreatment, type ServiceTreatment } from './charges'

export const legalForms = ['perorangan', 'cv', 'pt'] as const
export type LegalForm = (typeof legalForms)[number]

export const legalFormName: Record<LegalForm, string> = {
  perorangan: 'Perorangan',
  cv: 'CV',
  pt: 'PT',
}

export const legalFormHint: Record<LegalForm, string> = {
  perorangan: "Usaha milik pribadi. Akun modal: Owner's Capital dan Owner's Drawing (Prive).",
  cv: "Persekutuan komanditer. Akun modal: Partners' Capital dan Partners' Drawing.",
  pt: 'Perseroan terbatas. Akun modal: Share Capital (Authorized), Paid-Up Capital, dan Dividend.',
}

export const isLegalForm = (value: string): value is LegalForm => (legalForms as readonly string[]).includes(value)

export const cashKinds = ['bank', 'ewallet'] as const
export type CashKind = (typeof cashKinds)[number]
export const cashKindName: Record<CashKind, string> = { bank: 'Bank', ewallet: 'E-Wallet' }

export const accountTypes = [
  'asset',
  'liability',
  'equity',
  'revenue',
  'cogs',
  'expense',
  'other_income',
  'other_expense',
  'tax_expense',
] as const
export type AccountType = (typeof accountTypes)[number]

export const accountTypeName: Record<AccountType, string> = {
  asset: 'Aset',
  liability: 'Kewajiban',
  equity: 'Ekuitas',
  revenue: 'Pendapatan',
  cogs: 'HPP',
  expense: 'Beban',
  other_income: 'Pendapatan Lain',
  other_expense: 'Beban Lain',
  tax_expense: 'Pajak Penghasilan',
}

/** Kelompok tempat pengguna boleh menambah akun: kode G.S.CC.000 dengan CC bukan 00. */
export const isDetailGroup = (code: string) => code.endsWith('.000') && code.slice(4, 6) !== '00'

/** Tingkat akun dari kodenya, 0 untuk kelompok teratas; dipakai untuk menjorokkan baris. */
export function accountLevel(code: string): number {
  const [, s, cc, n] = code.split('.')
  if (n !== '000') return 3
  if (cc !== '00') return 2
  return s !== '0' ? 1 : 0
}

/** Peran akun: kunci tetap yang dipakai jurnal otomatis, dengan nama yang dibaca pengguna. */
export const roleName: Record<string, string> = {
  cash_drawer: 'Kas laci kasir',
  petty_cash: 'Kas kecil',
  cash_clearing: 'Kas dalam perjalanan',
  bank_default: 'Rekening bank utama',
  ar_b2b: 'Piutang B2B dan katering',
  ar_delivery_platform: 'Piutang kanal online',
  ar_payment_gateway: 'Piutang QRIS dan EDC',
  ar_city_ledger: 'Piutang transfer bank',
  ar_other: 'Piutang lainnya',
  ar_employee: 'Pinjaman karyawan',
  ic_receivable: 'Piutang antarperusahaan',
  inv_dry_goods: 'Persediaan bahan kering',
  inv_dairy_eggs: 'Persediaan susu dan telur',
  inv_sauce_condiment: 'Persediaan saus dan bumbu',
  inv_frozen: 'Persediaan beku',
  inv_protein: 'Persediaan protein',
  inv_fruit_veg: 'Persediaan buah dan sayur',
  inv_rtd: 'Persediaan minuman kemasan',
  inv_packaging: 'Persediaan kemasan',
  inv_other: 'Persediaan bahan lain',
  inv_wip_kitchen: 'Bahan setengah jadi dapur',
  inv_wip_bar: 'Bahan setengah jadi bar',
  inv_merch_apparel: 'Persediaan merchandise pakaian',
  inv_merch_accessories: 'Persediaan merchandise aksesori',
  inv_merch_other: 'Persediaan merchandise lain',
  inv_in_transit: 'Persediaan dalam perjalanan',
  inv_consumables: 'Perlengkapan operasional',
  vat_input: 'PPN masukan',
  supplier_advance: 'Uang muka pemasok',
  vendor_overpayment: 'Lebih bayar vendor',
  accdep_building: 'Akumulasi penyusutan bangunan',
  accdep_ffe: 'Akumulasi penyusutan peralatan',
  accdep_ose: 'Akumulasi penyusutan perlengkapan',
  ap_trade: 'Utang pemasok',
  grni: 'Barang diterima belum ditagih',
  ap_reimbursement: 'Utang penggantian karyawan',
  pb1_payable: 'Utang PB1',
  vat_output: 'PPN keluaran',
  service_charge_payable: 'Utang service charge',
  stored_value: 'Saldo member',
  voucher_liability: 'Utang voucher',
  loyalty_liability: 'Utang poin loyalitas',
  customer_deposit: 'Uang muka pelanggan',
  ic_payable: 'Utang antarperusahaan',
  paid_up_capital: 'Modal disetor',
  retained_earnings: 'Laba ditahan',
  current_year_earnings: 'Laba tahun berjalan',
  owner_drawing: 'Prive atau dividen',
  opening_balance_equity: 'Ekuitas saldo awal',
  sales_food: 'Penjualan makanan',
  sales_beverage: 'Penjualan minuman',
  sales_catering: 'Penjualan katering',
  sales_merchandise: 'Penjualan merchandise',
  service_charge_revenue: 'Pendapatan service charge',
  discount_item: 'Diskon item',
  discount_bill: 'Diskon bill',
  discount_promo: 'Diskon promo',
  discount_member: 'Diskon member',
  discount_other: 'Diskon lainnya',
  sales_return: 'Retur penjualan',
  rounding: 'Pembulatan',
  cogs_food: 'HPP makanan',
  cogs_food_fruitveg: 'HPP buah dan sayur makanan',
  waste_food: 'Bahan makanan terbuang',
  cogs_beverage: 'HPP minuman',
  cogs_beverage_fruitveg: 'HPP buah dan sayur minuman',
  waste_beverage: 'Bahan minuman terbuang',
  cogs_merchandise: 'HPP merchandise',
  cogs_packaging: 'HPP kemasan',
  inventory_variance: 'Selisih stok opname',
  ppv: 'Selisih harga beli',
  freight_expense: 'Beban ongkir pembelian',
  cogs_complimentary: 'HPP compliment dan makan staf',
  cogs_indirect: 'Biaya tidak langsung di HPP',
  mdr_fee: 'Biaya MDR dan bank',
  platform_commission: 'Komisi kanal online',
  cash_over_short: 'Selisih kas',
  overhead_applied: 'Overhead yang dibebankan ke HPP',
  dep_building: 'Penyusutan bangunan',
  dep_ffe: 'Penyusutan peralatan',
  dep_ose: 'Penyusutan perlengkapan',
}

export const roleLabel = (role: string) => roleName[role] ?? role

/** Kelompok peran untuk tampilan di halaman Peran Akun. */
export const roleGroups: { label: string; roles: string[] }[] = [
  {
    label: 'Kas, Bank, dan Piutang',
    roles: [
      'cash_drawer',
      'petty_cash',
      'cash_clearing',
      'bank_default',
      'ar_payment_gateway',
      'ar_city_ledger',
      'ar_delivery_platform',
      'ar_b2b',
      'ar_other',
      'ar_employee',
      'ic_receivable',
      'supplier_advance',
      'vendor_overpayment',
    ],
  },
  {
    label: 'Penjualan',
    roles: [
      'sales_food',
      'sales_beverage',
      'sales_catering',
      'sales_merchandise',
      'service_charge_revenue',
      'discount_item',
      'discount_bill',
      'discount_promo',
      'discount_member',
      'discount_other',
      'sales_return',
      'rounding',
    ],
  },
  {
    label: 'Pajak, Service, dan Kewajiban Pelanggan',
    roles: [
      'pb1_payable',
      'vat_output',
      'vat_input',
      'service_charge_payable',
      'stored_value',
      'voucher_liability',
      'loyalty_liability',
      'customer_deposit',
    ],
  },
  {
    label: 'Persediaan',
    roles: [
      'inv_dry_goods',
      'inv_dairy_eggs',
      'inv_sauce_condiment',
      'inv_frozen',
      'inv_protein',
      'inv_fruit_veg',
      'inv_rtd',
      'inv_packaging',
      'inv_other',
      'inv_wip_kitchen',
      'inv_wip_bar',
      'inv_merch_apparel',
      'inv_merch_accessories',
      'inv_merch_other',
      'inv_in_transit',
      'inv_consumables',
    ],
  },
  {
    label: 'HPP',
    roles: [
      'cogs_food',
      'cogs_food_fruitveg',
      'waste_food',
      'cogs_beverage',
      'cogs_beverage_fruitveg',
      'waste_beverage',
      'cogs_merchandise',
      'cogs_packaging',
      'inventory_variance',
      'ppv',
      'freight_expense',
      'cogs_complimentary',
      'cogs_indirect',
    ],
  },
  {
    label: 'Pembelian dan Beban',
    roles: [
      'ap_trade',
      'grni',
      'ap_reimbursement',
      'mdr_fee',
      'platform_commission',
      'cash_over_short',
      'overhead_applied',
      'dep_building',
      'dep_ffe',
      'dep_ose',
      'accdep_building',
      'accdep_ffe',
      'accdep_ose',
    ],
  },
  {
    label: 'Ekuitas dan Antarperusahaan',
    roles: ['paid_up_capital', 'retained_earnings', 'current_year_earnings', 'owner_drawing', 'opening_balance_equity', 'ic_payable'],
  },
]

/** Akun bawaan metode bayar bila belum dipetakan sendiri; sama dengan app.payment_method_account. */
export const defaultMethodRole: Record<string, string> = {
  cash: 'cash_drawer',
  transfer: 'bank_default',
  qris: 'ar_payment_gateway',
  card: 'ar_payment_gateway',
  channel: 'ar_delivery_platform',
  other: 'ar_other',
}

export interface CashEntry {
  id?: string
  kind: CashKind
  name: string
}

export interface FinanceProfile {
  legal_form?: LegalForm
  pkp?: boolean
  cash_accounts?: CashEntry[]
  /** Kanal yang dipakai: id kanal, atau logo kanal bawaan untuk usaha yang belum dibuat. */
  channels?: string[]
  /** Nama kanal baru yang ikut dibuat. */
  new_channels?: string[]
  /** Pencatatan service charge, satu untuk seluruh usaha. */
  service_charge_treatment?: ServiceTreatment
}

/** Bank yang umum dipakai usaha di Indonesia; yang tidak ada di daftar diketik sendiri. */
export const bankProviders = [
  'BCA',
  'Mandiri',
  'BRI',
  'BNI',
  'BSI',
  'BTN',
  'CIMB Niaga',
  'Permata',
  'Danamon',
  'OCBC',
  'Maybank',
  'Panin',
  'UOB',
  'Bank Mega',
  'Sinarmas',
  'SMBC Indonesia',
  'BJB',
  'Bank DKI',
  'Bank Jatim',
  'Bank Jateng',
  'Bank Jago',
  'SeaBank',
  'blu by BCA Digital',
  'Allo Bank',
] as const

export const ewalletProviders = ['GoPay', 'OVO', 'DANA', 'ShopeePay', 'LinkAja', 'AstraPay', 'DOKU', 'i.Saku', 'Sakuku'] as const

export const cashProviders: Record<CashKind, readonly string[]> = { bank: bankProviders, ewallet: ewalletProviders }

/** Pemisah antara nama bank dan keterangannya di nama akun, misalnya "BCA - Operasional". */
const noteSeparator = ' - '

/** Nama akun rekening dari pilihan bank (atau nama yang diketik) dan keterangan. */
export function cashAccountName(provider: string, note: string): string {
  const base = provider.trim()
  const extra = note.trim()
  if (!base) return extra
  return extra ? base + noteSeparator + extra : base
}

/** Kebalikan cashAccountName untuk mengisi form: bank dari daftar, atau nama ketikan sendiri. */
export function splitCashAccountName(kind: CashKind, name: string): { provider: string; custom: string; note: string } {
  const provider = [...cashProviders[kind]]
    .sort((a, b) => b.length - a.length)
    .find(p => name === p || name.startsWith(p + noteSeparator))
  if (provider) return { provider, custom: '', note: name.slice(provider.length + noteSeparator.length) }
  const at = name.indexOf(noteSeparator)
  return at > 0 ? { provider: '', custom: name.slice(0, at), note: name.slice(at + noteSeparator.length) } : { provider: '', custom: name, note: '' }
}

/**
 * Profil keuangan dari form: bentuk usaha, PKP, daftar rekening (baris cash_id, cash_kind,
 * cash_provider, cash_custom, cash_note berurutan), kanal yang dinyalakan, dan kanal baru.
 * Baris rekening dan kanal baru yang kosong dilewati.
 */
export function profileFromForm(data: FormData): FinanceProfile {
  const form = String(data.get('legal_form') ?? '')
  const all = (key: string) => data.getAll(key).map(v => String(v).trim())
  const ids = all('cash_id')
  const kinds = all('cash_kind')
  const providers = all('cash_provider')
  const customs = all('cash_custom')
  const notes = all('cash_note')
  const cash: CashEntry[] = []
  kinds.forEach((k, i) => {
    const name = cashAccountName(providers[i] || customs[i] || '', notes[i] ?? '')
    if (!name) return
    const kind: CashKind = k === 'ewallet' ? 'ewallet' : 'bank'
    cash.push(ids[i] ? { id: ids[i], kind, name } : { kind, name })
  })
  const treatment = data.get('service_treatment')
  const fresh = [...new Map(all('new_channel').filter(Boolean).map(n => [n.toLowerCase(), n])).values()]
  return {
    ...(isLegalForm(form) ? { legal_form: form } : {}),
    pkp: data.get('pkp') === 'on',
    cash_accounts: cash,
    channels: all('channel').filter(Boolean),
    ...(fresh.length ? { new_channels: fresh } : {}),
    ...(isServiceTreatment(treatment) ? { service_charge_treatment: treatment } : {}),
  }
}

/**
 * Pesan bila ada baris rekening yang belum memilih atau mengetik nama bank/e-wallet.
 * Baris seperti itu dulu dilewati diam-diam, sehingga rekening yang dimaksud tidak pernah tersimpan.
 */
export function blankCashRowMessage(data: FormData): string | undefined {
  const providers = data.getAll('cash_provider').map(v => String(v).trim())
  const customs = data.getAll('cash_custom').map(v => String(v).trim())
  const blank = data.getAll('cash_kind').some((_, i) => !providers[i] && !customs[i])
  return blank ? 'Pilih nama bank atau e-wallet di setiap baris rekening, atau hapus baris yang tidak dipakai.' : undefined
}

/** Isian yang berbeda dari bawaan; super admin boleh melewati semuanya. */
export const isDefaultProfile = (p: FinanceProfile) =>
  (p.legal_form ?? 'perorangan') === 'perorangan' &&
  !p.pkp &&
  !p.cash_accounts?.length &&
  !p.channels?.length &&
  !p.new_channels?.length &&
  (p.service_charge_treatment ?? 'payable') === 'payable'
