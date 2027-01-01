// Uji lapis API: pengunjung tanpa login (hanya kunci publik yang memang ada di aplikasi)
// tidak boleh membaca tabel atau menjalankan fungsi apa pun lewat API Supabase.
//
// Cara pakai: node tests/live/anon-api.mjs
// Membaca NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY dari .env.local.
// Kunci rahasia tidak dipakai. Tidak ada yang ditulis ke database: semua permintaan ditolak.

import { readFileSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter(line => /^[A-Z_]+=/.test(line))
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
)
const url = env.NEXT_PUBLIC_SUPABASE_URL
const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY belum ada di .env.local')

const headers = { apikey: key, 'Content-Type': 'application/json' }
const dummy = '00000000-0000-4000-8000-000000000000'

const tables = [
  'businesses', 'outlets', 'memberships', 'membership_outlets', 'subscriptions', 'invitations', 'profiles',
  'menu_categories', 'menu_items', 'outlet_menu_items', 'dining_tables', 'audit_log',
  'table_areas', 'role_permissions', 'member_permissions',
  'modifier_groups', 'modifiers', 'item_modifier_groups', 'charge_settings', 'order_type_settings',
  'sales_channels', 'outlet_sales_channels', 'channel_item_prices', 'devices', 'device_pair_codes',
  'payment_methods', 'outlet_payment_methods', 'business_days', 'shifts',
  'coa_accounts', 'coa_roles', 'payment_method_accounts',
  'orders', 'order_items', 'order_item_modifiers', 'bills', 'payments', 'approver_pins', 'compliment_types', 'menu_costs', 'sale_adjustments',
  'voids', 'void_lines', 'refunds', 'settlements', 'device_queue_status', 'outbox_events',
  'table_orders', 'kitchen_tickets', 'receipt_settings', 'seatings',
  'customers', 'waiter_orders', 'device_tables', 'waiter_table_actions', 'stations', 'outlet_category_stations',
  'uoms', 'item_categories', 'items', 'item_purchase_uoms', 'item_outlets',
  'item_prices', 'boms', 'bom_lines', 'cost_recalcs', 'stock_movements', 'stock_counts', 'stock_count_lines', 'vendors', 'purchase_settings', 'store_requests', 'store_request_lines', 'purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines', 'goods_receipt_photos', 'purchase_invoices', 'purchase_invoice_lines', 'vendor_payments', 'vendor_payment_sources', 'vendor_payment_allocations', 'vendor_refunds', 'petty_funds', 'petty_categories', 'petty_topups', 'petty_entries', 'goods_receipt_extra_costs', 'direct_purchases',
  'ledger_units', 'journals', 'journal_lines', 'coa_account_outlets',
  'journal_drafts', 'journal_draft_lines', 'period_closings',
  'allocation_rules', 'allocation_runs', 'allocation_run_lines',
  'menu_price_changes',
]

// Argumen bernama lengkap supaya API menemukan fungsinya; penolakan harus karena hak, bukan karena tidak ketemu.
const functions = {
  invite_member: { target_business: dummy, target_email: 'x@contoh.test', target_role: 'cashier', target_outlets: [dummy] },
  revoke_invitation: { target_invitation: dummy },
  my_invitations: {},
  accept_invitation: { target_invitation: dummy },
  set_member_active: { target_business: dummy, target_user: dummy, make_active: false },
  create_business: { business_name: 'x', outlet_name: 'y', outlet_code: 'ZX1', outlet_timezone: 'Asia/Jakarta', owner_email: 'x@contoh.test' },
  am_i_platform_admin: {},
  can_i: { target_business: dummy, target_permission: 'manage_menu' },
  set_role_permission: { target_business: dummy, target_role: 'cashier', target_permission: 'manage_menu', make_allowed: true },
  set_member_permission: { target_business: dummy, target_user: dummy, target_permission: 'manage_menu', make_allowed: true },
  add_device: { target_outlet: dummy, device_name: 'x' },
  renew_pair_code: { target_device: dummy },
  set_primary_device: { target_device: dummy },
  revoke_device: { target_device: dummy },
  claim_device: { pair_code: 'ABCDEF' },
  open_shift: { device_token: 'x', shift: {} },
  close_shift: { device_token: 'x', shift: {} },
  close_business_day: { target_outlet: dummy },
  record_sale: { device_token: 'x', sale: {} },
  next_sale_numbers: { device_token: 'x' },
  set_my_pin: { target_business: dummy, pin_salt: 'x', pin_hash: 'x', pin_iterations: 1 },
  remove_my_pin: { target_business: dummy },
  device_approvers: { device_token: 'x' },
  void_sale: { device_token: 'x', request: {} },
  void_sale_office: { request: {} },
  report_queue: { device_token: 'x', pending: 0, failed: 0 },
  settlement_preview: { target_day: dummy },
  set_service_charge_treatment: { target_business: dummy, treatment: 'payable' },
  set_business_profile: { target_business: dummy, profile: {} },
  menu_cost_gaps: { target_business: dummy },
  day_cost_gaps: { target_day: dummy },
  settle_day: { target_day: dummy, cash_note: 'x', confirm_unknown: true },
  reopen_day: { target_day: dummy, reason: 'x' },
  resume_day: { device_token: 'x', reason: 'x' },
  send_to_kitchen: { device_token: 'x', ticket: {} },
  change_table_order: { device_token: 'x', request: {} },
  sales_dashboard: { target_business: '00000000-0000-0000-0000-000000000000', target_outlet: null, from_date: '2026-12-01', to_date: '2026-12-01' },
  sales_report: { target_business: '00000000-0000-0000-0000-000000000000', target_outlet: null, from_date: '2026-12-01', to_date: '2026-12-01', report: 'harian' },
  sales_count_summary: { target_business: '00000000-0000-0000-0000-000000000000', target_outlet: '00000000-0000-0000-0000-000000000000' },
  seating_board: { target_outlet: dummy },
  seat_order: { target_order: dummy, target_table: dummy, join_occupied: false },
  leave_table: { target_table: dummy },
  table_ready: { target_table: dummy },
  set_customer_identity_mode: { target_business: dummy, mode: 'off' },
  waiter_status: { target_outlet: dummy },
  submit_waiter_order: { request: {} },
  waiter_inbox: { device_token: 'x' },
  reject_waiter_order: { device_token: 'x', target: dummy, reason: 'x' },
  mark_waiter_order_printed: { device_token: 'x', target: dummy },
  submit_table_action: { request: {} },
  waiter_bill: { target_outlet: dummy, target_table: dummy },
  waiter_sync: { device_token: 'x', tables: [] },
  finish_table_action: { device_token: 'x', target: dummy, applied: false, reason: 'x' },
  admin_businesses: {},
  admin_set_product: { target_business: dummy, target_product: 'crm', active: true, until: null },
  admin_set_pos_mode: { target_outlet: dummy, mode: 'simple' },
  admin_add_outlet: { target_business: dummy, outlet_name: 'x', outlet_code: 'XX', outlet_timezone: 'Asia/Jakarta', outlet_pos_mode: 'full' },
  admin_register_business: { business_name: 'x', outlet_name: 'x', outlet_code: 'XX', outlet_timezone: 'Asia/Jakarta', owner_email: 'x@contoh.test', outlet_pos_mode: 'full', extra_products: [], profile: null },
  rename_business: { target_business: dummy, new_name: 'x' },
  set_outlet_printers: { target_outlet: dummy, receipt_ip: '192.168.1.2', station_ips: {} },
  save_store_request: { target_outlet: dummy, target_request: null, lines: [], need_date: null, note: null, submit: false },
  decide_store_request: { target_request: dummy, action: 'approve', reason: '' },
  open_request_lines: { target_outlet: dummy },
  create_purchase_order: { target_outlet: dummy, target_vendor: dummy, lines: [], need_date: null, note: null, include_tax: false },
  decide_purchase_order: { target_order: dummy, action: 'sent', reason: '' },
  save_purchase_settings: { target_business: dummy, po_limit: null },
  save_goods_receipt: { target_outlet: dummy, target_receipt: null, target_order: null, target_vendor: dummy, reason: null, note: null, lines: [] },
  add_receipt_photo: { target_receipt: dummy, kind: 'nota', path: 'x', target_item: null },
  remove_receipt_photo: { target_photo: dummy },
  submit_goods_receipt: { target_receipt: dummy },
  cancel_goods_receipt: { target_receipt: dummy, reason: 'x' },
  receivable_orders: { target_outlet: dummy },
  purchased_items: { target_outlet: dummy },
  stale_receipt_drafts: { target_outlet: dummy, older_than_days: 1 },
  close_purchase_order: { target_order: dummy, reason: 'x' },
  unbilled_receipt_lines: { target_outlet: dummy },
  verify_invoice: { target_outlet: dummy, target_vendor: dummy, header: {}, lines: [], accept_over: false },
  decide_invoice: { target_invoice: dummy, action: 'approve', reason: '' },
  save_purchase_tolerance: { target_business: dummy, tolerance_bps: 1000 },
  set_receipt_date: { target_receipt: dummy, document_date: '2026-12-01', late_reason: 'x' },
  inventory_check: { target_business: dummy },
  pay_vendor: { target_outlet: dummy, target_vendor: dummy, header: {}, sources: [], allocations: [], confirm_duplicate: false },
  cancel_vendor_payment: { target_payment: dummy, reason: 'x' },
  receive_vendor_refund: { target_outlet: dummy, target_vendor: dummy, header: {} },
  cancel_vendor_refund: { target_refund: dummy, reason: 'x' },
  vendor_payables: { target_outlet: dummy },
  save_petty_settings: { target_outlet: dummy, float_amount: 1, ap_limit: 1, no_photo_limit: 0 },
  set_petty_opening: { target_outlet: dummy, value: 1 },
  save_petty_category: { target_business: dummy, target_category: dummy, name: 'x', account: dummy, active: true },
  record_petty_expense: { target_outlet: dummy, header: {} },
  direct_purchase: { target_outlet: dummy, header: {}, lines: [], confirm_duplicate: false },
  decide_direct_purchase: { target_purchase: dummy, approve: true, reason: null },
  review_direct_purchase: { target_purchase: dummy },
  save_direct_limits: { target_business: dummy, per_purchase: 1, per_day: 1 },
  direct_purchase_view: { target_outlet: dummy },
  direct_purchase_report: { target_business: dummy, month: '2027-01-01' },
  decide_petty_expense: { target_entry: dummy, approve: true, reason: 'x' },
  cancel_petty_expense: { target_entry: dummy, reason: 'x' },
  request_petty_topup: { target_outlet: dummy, note: 'x' },
  decide_petty_topup: { target_topup: dummy, action: 'approve', header: {} },
  record_petty_count: { target_outlet: dummy, cash: 0, digital: 0, photo_path: 'x', note: 'x' },
  petty_cash_view: { target_outlet: dummy, from_date: '2026-01-01', to_date: '2026-01-02' },
  stock_card: { target_outlet: dummy, target_item: dummy },
  import_items: { target_business: dummy, payload: { items: [] } },
  set_item_price: { target_item: dummy, target_uom: dummy, price: 1000, starts: '2026-12-01' },
  set_indirect_cost: { target_business: dummy, bps: 0 },
  save_bom_draft: { target_business: dummy, payload: {} },
  discard_bom_draft: { target_bom: dummy },
  approve_bom: { target_bom: dummy, starts: '2026-12-01' },
  bom_overview: { target_business: dummy },
  import_prices: { target_business: dummy, rows: [] },
  import_boms: { target_business: dummy, payload: {} },
  approve_all_boms: { target_business: dummy, starts: '2026-12-01' },
  recalc_cost: { target_business: dummy, target_outlet: null, from_date: '2026-12-01', to_date: '2026-12-01', overwrite: false, apply: false },
  inventory_onboarding: { target_business: dummy },
  cost_earliest: { target_business: dummy },
  save_stock_count: { target_outlet: dummy, target_count: null, lines: [], note: null },
  submit_stock_count: { target_count: dummy },
  cancel_stock_count: { target_count: dummy },
  reject_stock_count: { target_count: dummy, reason: 'x' },
  approve_stock_count: { target_count: dummy },
  stock_overview: { target_outlet: dummy },
  menu_engineering: { target_business: dummy, target_outlet: dummy, from_date: '2026-01-01', to_date: '2026-01-01' },
  post_journal: { target_business: dummy, on_date: '2026-01-01', journal_memo: 'x', lines: [] },
  set_account_units: { target_account: dummy, unit_ids: [] },
  trial_balance: { target_business: dummy },
  post_journal_draft: { target_draft: dummy },
  reject_journal_draft: { target_draft: dummy, why: 'x' },
  close_period: { target_business: dummy, target_month: '2026-01-01' },
  post_adjusting_journal: { target_business: dummy, on_date: '2026-01-01', journal_memo: 'x', lines: [], why: 'x' },
  period_status: { target_business: dummy },
  set_menu_price: { target_business: dummy, target_item: dummy, price_level: 'base', target_outlet: null, target_channel: null, new_price: 1000, start_date: '2099-01-01' },
  cancel_menu_price: { target_change: dummy },
  set_allocation_rule: { target_business: dummy, target_account: dummy, rule_mode: 'share' },
  remove_allocation_rule: { target_business: dummy, target_account: dummy },
  generate_allocation: { target_business: dummy, target_month: '2026-01-01' },
  post_allocation_run: { target_run: dummy },
  reject_allocation_run: { target_run: dummy, why: 'x' },
}

const results = []
const record = (test, pass, detail) => results.push({ test, pass, detail })
const denied = (status, body) => (status === 401 || status === 403) && /permission denied/i.test(body)

for (const table of tables) {
  const read = await fetch(`${url}/rest/v1/${table}?select=*&limit=1`, { headers })
  const body = await read.text()
  record(`baca ${table}`, denied(read.status, body), `${read.status} ${body.slice(0, 80)}`)

  const write = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers, body: '{}' })
  const writeBody = await write.text()
  record(`tulis ${table}`, write.status === 401 || write.status === 403, `${write.status} ${writeBody.slice(0, 80)}`)
}

for (const [name, args] of Object.entries(functions)) {
  const call = await fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) })
  const body = await call.text()
  record(`jalankan ${name}`, denied(call.status, body), `${call.status} ${body.slice(0, 80)}`)
}

// Skema internal app tidak boleh terbuka lewat API.
const internal = await fetch(`${url}/rest/v1/rpc/has_permission`, {
  method: 'POST',
  headers: { ...headers, 'Content-Profile': 'app' },
  body: JSON.stringify({ target_business: dummy, target_permission: 'manage_menu' }),
})
const internalBody = await internal.text()
record('skema app tidak terbuka', internal.status >= 400, `${internal.status} ${internalBody.slice(0, 80)}`)

const failed = results.filter(r => !r.pass)
for (const r of [...failed, ...results.filter(r => r.pass)]) console.log(`${r.pass ? 'LOLOS' : 'GAGAL'}  ${r.test}  (${r.detail.replace(/\s+/g, ' ')})`)
console.log(`\n${results.length - failed.length} dari ${results.length} lolos`)
process.exitCode = failed.length ? 1 : 0
