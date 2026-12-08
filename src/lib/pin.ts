/**
 * PIN persetujuan 6 angka. Hash PBKDF2-SHA256 dihitung di server aplikasi saat PIN diatur,
 * dan di tablet saat PIN diperiksa (juga tanpa internet). Web Crypto bila ada; di halaman yang
 * tidak aman (kasir dibuka lewat http://192.168.x.x) crypto.subtle tidak tersedia, jadi dihitung
 * dengan @noble/hashes. Hasilnya sama persis.
 */
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'

export const pinIterations = 150_000
export const pinLength = 6
/** Salah sebanyak ini berturut-turut mengunci penyetuju itu di tablet. */
export const maxFailures = 5
export const lockMinutes = 5

export const approvalPermissions = ['give_discount', 'give_compliment', 'void_sale'] as const
export type ApprovalPermission = (typeof approvalPermissions)[number]

export interface Approver {
  user_id: string
  name: string
  salt: string
  hash: string
  iterations: number
  permissions: ApprovalPermission[]
}

/** Pesan kesalahan bila PIN tidak boleh dipakai; null bila boleh. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return 'PIN harus 6 angka.'
  if (/^(\d)\1{5}$/.test(pin)) return 'PIN tidak boleh satu angka yang diulang.'
  const digits = [...pin].map(Number)
  const step = digits[1]! - digits[0]!
  if (Math.abs(step) === 1 && digits.every((d, i) => i === 0 || d - digits[i - 1]! === step)) return 'PIN tidak boleh angka berurutan.'
  return null
}

const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
const fromHex = (value: string) => new Uint8Array(value.match(/../g)!.map(h => parseInt(h, 16)))

export const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)))

export async function hashPin(pin: string, salt: string, iterations = pinIterations): Promise<string> {
  if (!globalThis.crypto?.subtle) return hashPinPortable(pin, salt, iterations)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations }, key, 256)
  return hex(bits)
}

/** Tanpa Web Crypto: lebih lambat, tetapi tidak membekukan layar (dikerjakan bertahap). */
export async function hashPinPortable(pin: string, salt: string, iterations = pinIterations): Promise<string> {
  return hex(await pbkdf2Async(sha256, new TextEncoder().encode(pin), fromHex(salt), { c: iterations, dkLen: 32 }))
}

/** Bandingkan tanpa berhenti di karakter pertama yang beda. */
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function checkPin(approver: Pick<Approver, 'salt' | 'hash' | 'iterations'>, pin: string) {
  if (!/^\d{6}$/.test(pin)) return false
  return sameText(await hashPin(pin, approver.salt, approver.iterations), approver.hash)
}

/** Catatan salah PIN per penyetuju di tablet. */
export interface PinLock {
  failures: number
  until: string | null
}

export const noLock: PinLock = { failures: 0, until: null }

/** Sisa menit terkunci (dibulatkan ke atas), atau 0 bila tidak terkunci. */
export function lockedMinutes(lock: PinLock | undefined, now: Date) {
  if (!lock?.until) return 0
  const ms = new Date(lock.until).getTime() - now.getTime()
  return ms > 0 ? Math.ceil(ms / 60_000) : 0
}

export function afterFailure(lock: PinLock | undefined, now: Date): PinLock {
  // Kunci yang sudah lewat dimulai dari nol lagi.
  const failures = (lock && lockedMinutes(lock, now) === 0 && lock.until ? 0 : (lock?.failures ?? 0)) + 1
  return failures >= maxFailures
    ? { failures: 0, until: new Date(now.getTime() + lockMinutes * 60_000).toISOString() }
    : { failures, until: null }
}

/** Penyetuju yang boleh menyetujui aksi ini. */
export const approversFor = (list: readonly Approver[], permission: ApprovalPermission) =>
  list.filter(a => a.permissions.includes(permission))
