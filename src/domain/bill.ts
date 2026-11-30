import { allocate, assertAmount, BPS, divRound, roundToStep, type RoundingMode } from './money'

export interface OrderLine {
  id: string
  qty: number
  /** Harga satu porsi, sudah termasuk pilihan tambahan. */
  unitPrice: number
  /** Diskon untuk seluruh baris, dalam rupiah. */
  discount?: number
}

export interface ChargeSettings {
  taxBps: number
  /** Isi 0 bila jenis pesanan ini tidak kena service charge. */
  serviceBps: number
  taxIncluded: boolean
  serviceIncluded: boolean
  serviceTaxable: boolean
  roundingStep: number
  roundingMode: RoundingMode
}

export interface Totals {
  /** Harga x jumlah, sebelum diskon. */
  gross: number
  discount: number
  /** Nilai jual tanpa pajak dan service yang sudah termasuk di harga. */
  net: number
  service: number
  tax: number
  rounding: number
  total: number
}

function assertRate(bps: number, label: string): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > BPS) throw new RangeError(`${label} harus 0 sampai 10000 basis poin`)
}

function lineAmounts(line: OrderLine) {
  if (!Number.isInteger(line.qty) || line.qty < 1) throw new RangeError(`Jumlah item ${line.id} harus positif`)
  if (!Number.isSafeInteger(line.unitPrice) || line.unitPrice <= 0) throw new RangeError(`Item ${line.id} belum punya harga`)
  const gross = line.unitPrice * line.qty
  const discount = line.discount ?? 0
  assertAmount(gross, 'Subtotal baris')
  assertAmount(discount, 'Diskon baris')
  if (discount > gross) throw new RangeError(`Diskon item ${line.id} melebihi harganya`)
  return { gross, discount }
}

export function calculateTotals(lines: readonly OrderLine[], settings: ChargeSettings, orderDiscount = 0): Totals {
  assertRate(settings.taxBps, 'Tarif pajak')
  assertRate(settings.serviceBps, 'Tarif service')
  assertAmount(orderDiscount, 'Diskon pesanan')
  if (new Set(lines.map(l => l.id)).size !== lines.length) throw new RangeError('Identitas baris tidak boleh kembar')

  const amounts = lines.map(lineAmounts)
  const gross = amounts.reduce((sum, a) => sum + a.gross, 0)
  const lineDiscount = amounts.reduce((sum, a) => sum + a.discount, 0)
  if (orderDiscount > gross - lineDiscount) throw new RangeError('Diskon pesanan melebihi nilai pesanan')
  const afterDiscount = gross - lineDiscount - orderDiscount

  const scale = BigInt(BPS)
  const tax = BigInt(settings.taxBps)
  const service = BigInt(settings.serviceBps)
  const value = BigInt(afterDiscount)

  // Nilai dasar = afterDiscount x scale² / divisor. Semua komponen dihitung dari
  // pecahan yang sama, sehingga harga "sudah termasuk" kembali tepat ke totalnya.
  const divisor =
    scale * scale +
    (settings.serviceIncluded ? service * scale : 0n) +
    (settings.taxIncluded ? tax * scale + (settings.serviceTaxable && settings.serviceIncluded ? tax * service : 0n) : 0n)

  const serviceAmount = divRound(value * service * scale, divisor)
  const taxOnBase = divRound(value * tax * scale, divisor)
  const taxOnService = settings.serviceTaxable ? divRound(value * service * tax, divisor) : 0

  const included =
    (settings.serviceIncluded ? serviceAmount : 0) +
    (settings.taxIncluded ? taxOnBase + (settings.serviceIncluded ? taxOnService : 0) : 0)

  const net = afterDiscount - included
  const taxAmount = taxOnBase + taxOnService
  const beforeRounding = net + serviceAmount + taxAmount
  const total = roundToStep(beforeRounding, settings.roundingStep, settings.roundingMode)

  return {
    gross,
    discount: lineDiscount + orderDiscount,
    net,
    service: serviceAmount,
    tax: taxAmount,
    rounding: total - beforeRounding,
    total,
  }
}

/** Satu bill hasil pisah per item: berapa porsi dari tiap baris yang masuk bill ini. */
export type BillPortion = Readonly<Record<string, number>>

/**
 * Pisah per item. Total dihitung sekali untuk seluruh pesanan lalu dibagikan,
 * sehingga jumlah semua bill selalu sama persis dengan bill asal.
 */
export function splitByItem(
  lines: readonly OrderLine[],
  settings: ChargeSettings,
  portions: readonly BillPortion[],
  orderDiscount = 0,
): Totals[] {
  const whole = calculateTotals(lines, settings, orderDiscount)
  const lineIds = new Set(lines.map(l => l.id))
  for (const portion of portions) {
    for (const [id, qty] of Object.entries(portion)) {
      if (!lineIds.has(id)) throw new RangeError(`Baris ${id} tidak ada di pesanan`)
      if (!Number.isInteger(qty) || qty < 0) throw new RangeError('Porsi tidak boleh pecahan atau negatif')
    }
    if (Object.values(portion).every(qty => qty === 0)) throw new RangeError('Bill kosong')
  }

  const gross = portions.map(() => 0)
  const lineDiscount = portions.map(() => 0)
  for (const line of lines) {
    const quantities = portions.map(p => p[line.id] ?? 0)
    if (quantities.reduce((a, b) => a + b, 0) !== line.qty) {
      throw new RangeError(`Semua porsi baris ${line.id} harus terbagi tepat satu kali`)
    }
    const discounts = allocate(line.discount ?? 0, quantities)
    quantities.forEach((qty, i) => {
      gross[i]! += qty * line.unitPrice
      lineDiscount[i]! += discounts[i]!
    })
  }

  const orderDiscounts = allocate(orderDiscount, gross.map((g, i) => g - lineDiscount[i]!))
  const values = gross.map((g, i) => g - lineDiscount[i]! - orderDiscounts[i]!)
  const afterDiscount = whole.gross - whole.discount
  const included = allocate(afterDiscount - whole.net, values)
  const service = allocate(whole.service, values)
  const tax = allocate(whole.tax, values)

  // Pembulatan seluruhnya dibebankan ke bill bernilai terbesar.
  const largest = values.indexOf(Math.max(...values))

  return portions.map((_, i) => {
    const net = values[i]! - included[i]!
    const rounding = i === largest ? whole.rounding : 0
    return {
      gross: gross[i]!,
      discount: lineDiscount[i]! + orderDiscounts[i]!,
      net,
      service: service[i]!,
      tax: tax[i]!,
      rounding,
      total: net + service[i]! + tax[i]! + rounding,
    }
  })
}
