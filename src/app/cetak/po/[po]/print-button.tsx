'use client'

import { Printer } from 'lucide-react'

export function PrintButton() {
  return (
    <button type="button" className="btn btn-primary print:hidden" onClick={() => window.print()}>
      <Printer className="size-4" />
      Cetak atau Simpan PDF
    </button>
  )
}
