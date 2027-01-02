import { describe, expect, it } from 'vitest'
import { foodCost } from '../../src/lib/bom'

describe('food cost', () => {
  it('HPP dibagi harga jual, satu angka di belakang koma', () => {
    expect(foodCost(9000, 30000)).toBe('30%')
    expect(foodCost(8200, 25000)).toBe('32,8%')
    expect(foodCost(8200, null)).toBeNull()
  })
})
