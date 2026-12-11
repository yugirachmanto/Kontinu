-- Core: profil keuangan usaha dan Bagan Akun (CoA) bawaan.
--
-- Prinsip: tiap produk (POS, Inventory, Accounting) berdiri sendiri. CoA dan profil
-- keuangan milik Core, ada sejak usaha dibuat, sehingga Accounting tinggal dinyalakan
-- tanpa setup. Semua isian profil punya bawaan dan bisa diubah kapan saja.
--
-- - Satu CoA per usaha (badan hukum). Outlet adalah keterangan di baris jurnal, bukan akun.
-- - Kode G.S.CC.NNN. Kelompok (header) berakhiran .000 dan tidak dipakai di jurnal.
-- - Jurnal otomatis mencari akun lewat peran (coa_roles), bukan lewat kode, jadi
--   pengguna boleh mengganti nama, menambah, menonaktifkan akun, dan memindahkan peran.
-- - Template dari obrolan "CoA untuk multi-outlet" (253 akun) ditambah kelompok E-Wallet
--   dan tiga akun dari Rencana data POS untuk Accounting (4.1.02.005, 5.4.01.005, 6.6.01.010).
--
-- Additive: tidak ada tabel atau fungsi POS yang diubah. record_sale tetap.

-- ---------------------------------------------------------------------------
-- 1) Profil keuangan usaha
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column legal_form text not null default 'perorangan' check (legal_form in ('pt', 'cv', 'perorangan')),
  add column pkp boolean not null default false,
  add column finance_profile_at timestamptz;
comment on column public.businesses.legal_form is 'Bentuk usaha: pt, cv, perorangan. Menentukan nama akun modal.';
comment on column public.businesses.pkp is 'Pengusaha Kena Pajak: akun PPN masukan dan keluaran aktif.';
comment on column public.businesses.finance_profile_at is 'Terakhir profil keuangan disimpan; kosong = masih bawaan.';

-- ---------------------------------------------------------------------------
-- 2) Template CoA (tidak terbaca lewat API)
-- ---------------------------------------------------------------------------

create table app.coa_template (
  code text primary key check (code ~ '^[1-9]\.[0-9]\.[0-9]{2}\.[0-9]{3}$'),
  name text not null,
  parent_code text references app.coa_template (code),
  account_type text not null check (account_type in
    ('asset', 'liability', 'equity', 'revenue', 'cogs', 'expense', 'other_income', 'other_expense', 'tax_expense')),
  normal_balance text not null check (normal_balance in ('debit', 'credit')),
  is_header boolean not null default false,
  is_postable boolean not null default true,
  is_contra boolean not null default false,
  system_role text unique
);
alter table app.coa_template enable row level security;
revoke all on app.coa_template from public, anon, authenticated;

insert into app.coa_template (code, name, parent_code, account_type, normal_balance, is_header, is_postable, is_contra, system_role) values
('1.0.00.000','ASSETS',null,'asset','debit',true,false,false,null),
('1.1.00.000','CASH & BANK','1.0.00.000','asset','debit',true,false,false,null),
('1.1.01.000','Cash','1.1.00.000','asset','debit',true,false,false,null),
('1.1.01.001','Cash on Hand - Outlet Cashier','1.1.01.000','asset','debit',false,true,false,'cash_drawer'),
('1.1.01.002','Petty Cash','1.1.01.000','asset','debit',false,true,false,'petty_cash'),
('1.1.01.003','Cash in Transit / Cash Clearance','1.1.01.000','asset','debit',false,true,false,'cash_clearing'),
('1.1.02.000','Bank','1.1.00.000','asset','debit',true,false,false,null),
('1.1.02.001','Bank - Operating Account','1.1.02.000','asset','debit',false,true,false,'bank_default'),
('1.1.02.002','Bank - Owner / Secondary','1.1.02.000','asset','debit',false,true,false,null),
('1.1.02.003','Bank - Other','1.1.02.000','asset','debit',false,true,false,null),
('1.1.03.000','E-Wallet','1.1.00.000','asset','debit',true,false,false,null),
('1.2.00.000','RECEIVABLES','1.0.00.000','asset','debit',true,false,false,null),
('1.2.01.000','Trade Receivables','1.2.00.000','asset','debit',true,false,false,null),
('1.2.01.001','AR - B2B / Catering / Event','1.2.01.000','asset','debit',false,true,false,'ar_b2b'),
('1.2.01.002','AR - Delivery Platform (GoFood, GrabFood, ShopeeFood)','1.2.01.000','asset','debit',false,true,false,'ar_delivery_platform'),
('1.2.01.003','AR - Payment Gateway, EDC & QRIS Settlement','1.2.01.000','asset','debit',false,true,false,'ar_payment_gateway'),
('1.2.01.004','AR - Bank Transfer / City Ledger','1.2.01.000','asset','debit',false,true,false,'ar_city_ledger'),
('1.2.01.005','AR - Other','1.2.01.000','asset','debit',false,true,false,'ar_other'),
('1.2.02.000','Other Receivables','1.2.00.000','asset','debit',true,false,false,null),
('1.2.02.001','Employee Loan & Advance','1.2.02.000','asset','debit',false,true,false,'ar_employee'),
('1.2.02.002','Intercompany Receivable','1.2.02.000','asset','debit',false,true,false,'ic_receivable'),
('1.2.02.003','Other Receivable','1.2.02.000','asset','debit',false,true,false,null),
('1.3.00.000','INVENTORIES','1.0.00.000','asset','debit',true,false,false,null),
('1.3.01.000','Inventory - Raw Material','1.3.00.000','asset','debit',true,false,false,null),
('1.3.01.001','Inv - Dry Goods','1.3.01.000','asset','debit',false,true,false,'inv_dry_goods'),
('1.3.01.002','Inv - Dairy & Eggs','1.3.01.000','asset','debit',false,true,false,'inv_dairy_eggs'),
('1.3.01.003','Inv - Sauce, Syrup & Condiment','1.3.01.000','asset','debit',false,true,false,'inv_sauce_condiment'),
('1.3.01.004','Inv - Frozen Ingredients','1.3.01.000','asset','debit',false,true,false,'inv_frozen'),
('1.3.01.005','Inv - Protein','1.3.01.000','asset','debit',false,true,false,'inv_protein'),
('1.3.01.006','Inv - Fruit & Vegetable','1.3.01.000','asset','debit',false,true,false,'inv_fruit_veg'),
('1.3.01.007','Inv - Ready-to-Drink (RTD) & Packaged Beverage','1.3.01.000','asset','debit',false,true,false,'inv_rtd'),
('1.3.01.008','Inv - Packaging & Disposables','1.3.01.000','asset','debit',false,true,false,'inv_packaging'),
('1.3.01.009','Inv - Other Raw Material','1.3.01.000','asset','debit',false,true,false,'inv_other'),
('1.3.02.000','Inventory - WIP & Prep','1.3.00.000','asset','debit',true,false,false,null),
('1.3.02.001','Inv - Kitchen WIP / Prep','1.3.02.000','asset','debit',false,true,false,'inv_wip_kitchen'),
('1.3.02.002','Inv - Bar / Front WIP','1.3.02.000','asset','debit',false,true,false,'inv_wip_bar'),
('1.3.03.000','Inventory - Merchandise','1.3.00.000','asset','debit',true,false,false,null),
('1.3.03.001','Inv - Apparel & Clothing','1.3.03.000','asset','debit',false,true,false,'inv_merch_apparel'),
('1.3.03.002','Inv - Accessories','1.3.03.000','asset','debit',false,true,false,'inv_merch_accessories'),
('1.3.03.003','Inv - Other Merchandise','1.3.03.000','asset','debit',false,true,false,'inv_merch_other'),
('1.3.04.000','Inventory - Others','1.3.00.000','asset','debit',true,false,false,null),
('1.3.04.001','Inventory in Transit','1.3.04.000','asset','debit',false,true,false,'inv_in_transit'),
('1.3.04.002','Operating Consumables (Cleaning, Stationery)','1.3.04.000','asset','debit',false,true,false,'inv_consumables'),
('1.4.00.000','PREPAID & OTHER CURRENT ASSETS','1.0.00.000','asset','debit',true,false,false,null),
('1.4.01.000','Prepaid Expenses','1.4.00.000','asset','debit',true,false,false,null),
('1.4.01.001','Prepaid Insurance','1.4.01.000','asset','debit',false,true,false,null),
('1.4.01.002','Prepaid Rent','1.4.01.000','asset','debit',false,true,false,null),
('1.4.01.003','Prepaid Software & Subscription','1.4.01.000','asset','debit',false,true,false,null),
('1.4.01.004','Prepaid Consultant Fee','1.4.01.000','asset','debit',false,true,false,null),
('1.4.01.005','Prepaid Payroll','1.4.01.000','asset','debit',false,true,false,null),
('1.4.01.006','Other Prepaid Expenses','1.4.01.000','asset','debit',false,true,false,null),
('1.4.02.000','Tax Receivable','1.4.00.000','asset','debit',true,false,false,null),
('1.4.02.001','PPN Masukan (VAT Input)','1.4.02.000','asset','debit',false,true,false,'vat_input'),
('1.4.02.002','Prepaid Income Tax (PPh 22 / 23 / 25)','1.4.02.000','asset','debit',false,true,false,null),
('1.4.02.003','Tax Overpayment / Restitution','1.4.02.000','asset','debit',false,true,false,null),
('1.4.03.000','Other Current Assets','1.4.00.000','asset','debit',true,false,false,null),
('1.4.03.001','Supplier Deposit & Purchase Advance','1.4.03.000','asset','debit',false,true,false,'supplier_advance'),
('1.4.03.002','Security Deposit - Short Term','1.4.03.000','asset','debit',false,true,false,null),
('1.4.03.003','Travel Advance','1.4.03.000','asset','debit',false,true,false,null),
('1.4.03.004','Other Current Assets','1.4.03.000','asset','debit',false,true,false,null),
('1.6.00.000','FIXED ASSETS','1.0.00.000','asset','debit',true,false,false,null),
('1.6.01.000','Land & Building','1.6.00.000','asset','debit',true,false,false,null),
('1.6.01.001','Land','1.6.01.000','asset','debit',false,true,false,null),
('1.6.01.002','Building','1.6.01.000','asset','debit',false,true,false,null),
('1.6.01.003','Leasehold Improvement','1.6.01.000','asset','debit',false,true,false,null),
('1.6.02.000','Furniture, Fixture & Equipment (FFE)','1.6.00.000','asset','debit',true,false,false,null),
('1.6.02.001','Furniture','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.002','Fixtures','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.003','Kitchen & Production Equipment','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.004','Office Equipment','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.005','IT & Communication Equipment','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.006','Vehicles','1.6.02.000','asset','debit',false,true,false,null),
('1.6.02.007','Other FFE','1.6.02.000','asset','debit',false,true,false,null),
('1.6.03.000','Operating Supplies & Equipment (OS&E)','1.6.00.000','asset','debit',true,false,false,null),
('1.6.03.001','Kitchen & Bar Smallwares / Utensils','1.6.03.000','asset','debit',false,true,false,null),
('1.6.03.002','Chinaware, Glassware & Flatware','1.6.03.000','asset','debit',false,true,false,null),
('1.6.03.003','Other Operating Equipment','1.6.03.000','asset','debit',false,true,false,null),
('1.6.04.000','Accumulated Depreciation','1.6.00.000','asset','debit',true,false,false,null),
('1.6.04.001','Acc. Depreciation - Building & Leasehold','1.6.04.000','asset','credit',false,true,true,'accdep_building'),
('1.6.04.002','Acc. Depreciation - FFE','1.6.04.000','asset','credit',false,true,true,'accdep_ffe'),
('1.6.04.003','Acc. Depreciation - OS&E','1.6.04.000','asset','credit',false,true,true,'accdep_ose'),
('1.6.05.000','Construction in Progress','1.6.00.000','asset','debit',true,false,false,null),
('1.6.05.001','Construction in Progress / Assets in Transit','1.6.05.000','asset','debit',false,true,false,null),
('1.7.00.000','OTHER NON-CURRENT ASSETS','1.0.00.000','asset','debit',true,false,false,null),
('1.7.01.000','Other Non-Current Assets','1.7.00.000','asset','debit',true,false,false,null),
('1.7.01.001','Security Deposit - Long Term (Rent)','1.7.01.000','asset','debit',false,true,false,null),
('1.7.01.002','Pre-Opening Expenses (Capitalized)','1.7.01.000','asset','debit',false,true,false,null),
('1.7.01.003','Organization Cost / Goodwill','1.7.01.000','asset','debit',false,true,false,null),
('1.7.01.004','Other Non-Current Assets','1.7.01.000','asset','debit',false,true,false,null),
('2.0.00.000','LIABILITIES',null,'liability','credit',true,false,false,null),
('2.1.00.000','CURRENT LIABILITIES','2.0.00.000','liability','credit',true,false,false,null),
('2.1.01.000','Accounts Payable','2.1.00.000','liability','credit',true,false,false,null),
('2.1.01.001','AP - Suppliers','2.1.01.000','liability','credit',false,true,false,'ap_trade'),
('2.1.01.002','AP - Goods Received Not Invoiced (GRNI)','2.1.01.000','liability','credit',false,true,false,'grni'),
('2.1.01.003','AP - Utility','2.1.01.000','liability','credit',false,true,false,null),
('2.1.01.004','AP - Employee Reimbursement','2.1.01.000','liability','credit',false,true,false,'ap_reimbursement'),
('2.1.01.005','AP - Other','2.1.01.000','liability','credit',false,true,false,null),
('2.1.02.000','Taxes Payable','2.1.00.000','liability','credit',true,false,false,null),
('2.1.02.001','PB1 Payable (Restaurant Tax)','2.1.02.000','liability','credit',false,true,false,'pb1_payable'),
('2.1.02.002','PPN Keluaran (VAT Output)','2.1.02.000','liability','credit',false,true,false,'vat_output'),
('2.1.02.003','PPh 21 Payable','2.1.02.000','liability','credit',false,true,false,null),
('2.1.02.004','PPh 23 Payable','2.1.02.000','liability','credit',false,true,false,null),
('2.1.02.005','PPh 4(2) Payable (Final)','2.1.02.000','liability','credit',false,true,false,null),
('2.1.02.006','PPh 25 / 29 Payable (Corporate Income Tax)','2.1.02.000','liability','credit',false,true,false,null),
('2.1.02.007','Other Tax Payable','2.1.02.000','liability','credit',false,true,false,null),
('2.1.03.000','Other Payables','2.1.00.000','liability','credit',true,false,false,null),
('2.1.03.001','Service Charge Payable','2.1.03.000','liability','credit',false,true,false,'service_charge_payable'),
('2.1.03.002','BPJS Ketenagakerjaan Payable','2.1.03.000','liability','credit',false,true,false,null),
('2.1.03.003','BPJS Kesehatan Payable','2.1.03.000','liability','credit',false,true,false,null),
('2.1.03.004','Consignment Payable','2.1.03.000','liability','credit',false,true,false,null),
('2.1.03.005','Lost & Breakage Fund','2.1.03.000','liability','credit',false,true,false,null),
('2.1.03.006','Other Payable','2.1.03.000','liability','credit',false,true,false,null),
('2.1.04.000','Accrued Expenses','2.1.00.000','liability','credit',true,false,false,null),
('2.1.04.001','Accrued Payroll & Related','2.1.04.000','liability','credit',false,true,false,null),
('2.1.04.002','Accrued Utilities','2.1.04.000','liability','credit',false,true,false,null),
('2.1.04.003','Other Accrued Expenses','2.1.04.000','liability','credit',false,true,false,null),
('2.1.05.000','Customer Liabilities','2.1.00.000','liability','credit',true,false,false,null),
('2.1.05.001','Customer Stored Value / Member Top-up','2.1.05.000','liability','credit',false,true,false,'stored_value'),
('2.1.05.002','Gift Card & Voucher Liability','2.1.05.000','liability','credit',false,true,false,'voucher_liability'),
('2.1.05.003','Loyalty Points / Rewards Liability','2.1.05.000','liability','credit',false,true,false,'loyalty_liability'),
('2.1.05.004','Customer Deposit (Event / Catering DP)','2.1.05.000','liability','credit',false,true,false,'customer_deposit'),
('2.1.06.000','Short-Term Debt','2.1.00.000','liability','credit',true,false,false,null),
('2.1.06.001','Bank Loan - Short Term','2.1.06.000','liability','credit',false,true,false,null),
('2.1.06.002','Non-Bank Loan - Short Term','2.1.06.000','liability','credit',false,true,false,null),
('2.1.06.003','Current Portion of Long-Term Debt','2.1.06.000','liability','credit',false,true,false,null),
('2.1.07.000','Intercompany','2.1.00.000','liability','credit',true,false,false,null),
('2.1.07.001','Intercompany Payable','2.1.07.000','liability','credit',false,true,false,'ic_payable'),
('2.2.00.000','LONG-TERM LIABILITIES','2.0.00.000','liability','credit',true,false,false,null),
('2.2.01.000','Long-Term Debt','2.2.00.000','liability','credit',true,false,false,null),
('2.2.01.001','Bank Loan - Long Term','2.2.01.000','liability','credit',false,true,false,null),
('2.2.01.002','Non-Bank Loan - Long Term','2.2.01.000','liability','credit',false,true,false,null),
('2.2.01.003','Notes Payable / Leasing','2.2.01.000','liability','credit',false,true,false,null),
('2.2.01.004','Other Long-Term Liabilities','2.2.01.000','liability','credit',false,true,false,null),
('3.0.00.000','EQUITY',null,'equity','credit',true,false,false,null),
('3.1.00.000','OWNER''S EQUITY','3.0.00.000','equity','credit',true,false,false,null),
('3.1.01.000','Paid-In Capital','3.1.00.000','equity','credit',true,false,false,null),
('3.1.01.001','Share Capital (Authorized)','3.1.01.000','equity','credit',false,true,false,null),
('3.1.01.002','Paid-Up Capital','3.1.01.000','equity','credit',false,true,false,'paid_up_capital'),
('3.1.01.003','Additional Paid-In Capital / Owner Contribution','3.1.01.000','equity','credit',false,true,false,null),
('3.1.02.000','Retained Earnings','3.1.00.000','equity','credit',true,false,false,null),
('3.1.02.001','Retained Earnings','3.1.02.000','equity','credit',false,true,false,'retained_earnings'),
('3.1.02.002','Current Year Earnings','3.1.02.000','equity','credit',false,true,false,'current_year_earnings'),
('3.1.02.003','Owner Withdrawal / Dividend','3.1.02.000','equity','debit',false,true,true,'owner_drawing'),
('3.1.02.004','Opening Balance Equity (Migration)','3.1.02.000','equity','credit',false,true,false,'opening_balance_equity'),
('4.0.00.000','REVENUE',null,'revenue','credit',true,false,false,null),
('4.1.00.000','OPERATING REVENUE','4.0.00.000','revenue','credit',true,false,false,null),
('4.1.01.000','Food & Beverage Sales','4.1.00.000','revenue','credit',true,false,false,null),
('4.1.01.001','Food Sales','4.1.01.000','revenue','credit',false,true,false,'sales_food'),
('4.1.01.002','Beverage Sales','4.1.01.000','revenue','credit',false,true,false,'sales_beverage'),
('4.1.01.003','Catering & Event Sales','4.1.01.000','revenue','credit',false,true,false,'sales_catering'),
('4.1.02.000','Other Operating Revenue','4.1.00.000','revenue','credit',true,false,false,null),
('4.1.02.001','Merchandise Sales','4.1.02.000','revenue','credit',false,true,false,'sales_merchandise'),
('4.1.02.002','Recreation, Event & Entertainment Revenue','4.1.02.000','revenue','credit',false,true,false,null),
('4.1.02.003','Delivery Fee Income','4.1.02.000','revenue','credit',false,true,false,null),
('4.1.02.004','Miscellaneous Revenue','4.1.02.000','revenue','credit',false,true,false,null),
('4.1.02.005','Service Charge Income','4.1.02.000','revenue','credit',false,true,false,'service_charge_revenue'),
('4.2.00.000','REVENUE DEDUCTIONS','4.0.00.000','revenue','credit',true,false,false,null),
('4.2.01.000','Discounts & Returns','4.2.00.000','revenue','credit',true,false,false,null),
('4.2.01.001','Item Discount','4.2.01.000','revenue','debit',false,true,true,'discount_item'),
('4.2.01.002','Bill Discount','4.2.01.000','revenue','debit',false,true,true,'discount_bill'),
('4.2.01.003','Promo & Voucher Discount','4.2.01.000','revenue','debit',false,true,true,'discount_promo'),
('4.2.01.004','Member Discount','4.2.01.000','revenue','debit',false,true,true,'discount_member'),
('4.2.01.005','Other Discount','4.2.01.000','revenue','debit',false,true,true,'discount_other'),
('4.2.01.006','Sales Return','4.2.01.000','revenue','debit',false,true,true,'sales_return'),
('4.2.02.000','Rounding','4.2.00.000','revenue','credit',true,false,false,null),
('4.2.02.001','Rounding Difference','4.2.02.000','revenue','debit',false,true,true,'rounding'),
('5.0.00.000','COST OF GOODS SOLD',null,'cogs','debit',true,false,false,null),
('5.1.00.000','COST OF FOOD','5.0.00.000','cogs','debit',true,false,false,null),
('5.1.01.000','COGS - Food','5.1.00.000','cogs','debit',true,false,false,null),
('5.1.01.001','Cost of Food - Raw Material','5.1.01.000','cogs','debit',false,true,false,'cogs_food'),
('5.1.01.002','Cost of Food - Fruit & Vegetable','5.1.01.000','cogs','debit',false,true,false,'cogs_food_fruitveg'),
('5.1.01.003','Cost of Food - Spoilage & Waste','5.1.01.000','cogs','debit',false,true,false,'waste_food'),
('5.2.00.000','COST OF BEVERAGE','5.0.00.000','cogs','debit',true,false,false,null),
('5.2.01.000','COGS - Beverage','5.2.00.000','cogs','debit',true,false,false,null),
('5.2.01.001','Cost of Beverage - Raw Material','5.2.01.000','cogs','debit',false,true,false,'cogs_beverage'),
('5.2.01.002','Cost of Beverage - Fruit & Vegetable','5.2.01.000','cogs','debit',false,true,false,'cogs_beverage_fruitveg'),
('5.2.01.003','Cost of Beverage - Spoilage & Waste','5.2.01.000','cogs','debit',false,true,false,'waste_beverage'),
('5.3.00.000','COST OF OTHER REVENUE','5.0.00.000','cogs','debit',true,false,false,null),
('5.3.01.000','COGS - Other Revenue','5.3.00.000','cogs','debit',true,false,false,null),
('5.3.01.001','Cost of Merchandise','5.3.01.000','cogs','debit',false,true,false,'cogs_merchandise'),
('5.3.01.002','Cost of Recreation & Event','5.3.01.000','cogs','debit',false,true,false,null),
('5.3.01.003','Cost of Other Revenue','5.3.01.000','cogs','debit',false,true,false,null),
('5.4.00.000','OTHER COST ITEMS','5.0.00.000','cogs','debit',true,false,false,null),
('5.4.01.000','Packaging & Adjustments','5.4.00.000','cogs','debit',true,false,false,null),
('5.4.01.001','Packaging & Disposables Cost','5.4.01.000','cogs','debit',false,true,false,'cogs_packaging'),
('5.4.01.002','Stock Opname Variance','5.4.01.000','cogs','debit',false,true,false,'inventory_variance'),
('5.4.01.003','Purchase Price Variance','5.4.01.000','cogs','debit',false,true,false,'ppv'),
('5.4.01.004','Complimentary & Staff Meal Cost','5.4.01.000','cogs','debit',false,true,false,'cogs_complimentary'),
('5.4.01.005','Indirect Cost Allocated','5.4.01.000','cogs','debit',false,true,false,'cogs_indirect'),
('6.0.00.000','OPERATING EXPENSES',null,'expense','debit',true,false,false,null),
('6.1.00.000','PERSONNEL','6.0.00.000','expense','debit',true,false,false,null),
('6.1.01.000','Salaries & Benefits','6.1.00.000','expense','debit',true,false,false,null),
('6.1.01.001','Salaries & Wages','6.1.01.000','expense','debit',false,true,false,null),
('6.1.01.002','Overtime & Allowances','6.1.01.000','expense','debit',false,true,false,null),
('6.1.01.003','Bonus, Incentive & THR','6.1.01.000','expense','debit',false,true,false,null),
('6.1.01.004','BPJS & Employer Benefits','6.1.01.000','expense','debit',false,true,false,null),
('6.1.01.005','Employee Welfare & Meals','6.1.01.000','expense','debit',false,true,false,null),
('6.1.01.006','Recruitment, Training & Uniform','6.1.01.000','expense','debit',false,true,false,null),
('6.2.00.000','SUPPLIES','6.0.00.000','expense','debit',true,false,false,null),
('6.2.01.000','Operating Supplies','6.2.00.000','expense','debit',true,false,false,null),
('6.2.01.001','Production Supplies','6.2.01.000','expense','debit',false,true,false,null),
('6.2.01.002','Chemical, Cleaning & Sanitation Supplies','6.2.01.000','expense','debit',false,true,false,null),
('6.2.01.003','Guest Supplies','6.2.01.000','expense','debit',false,true,false,null),
('6.2.01.004','Fuel & Gas (LPG)','6.2.01.000','expense','debit',false,true,false,null),
('6.2.01.005','Office Supplies & Stationery','6.2.01.000','expense','debit',false,true,false,null),
('6.3.00.000','UTILITIES','6.0.00.000','expense','debit',true,false,false,null),
('6.3.01.000','Utilities','6.3.00.000','expense','debit',true,false,false,null),
('6.3.01.001','Electricity','6.3.01.000','expense','debit',false,true,false,null),
('6.3.01.002','Water','6.3.01.000','expense','debit',false,true,false,null),
('6.3.01.003','Waste Disposal & Pest Control','6.3.01.000','expense','debit',false,true,false,null),
('6.4.00.000','MARKETING','6.0.00.000','expense','debit',true,false,false,null),
('6.4.01.000','Marketing','6.4.00.000','expense','debit',true,false,false,null),
('6.4.01.001','Advertising & Promotion','6.4.01.000','expense','debit',false,true,false,null),
('6.4.01.002','Marketing Production & Content','6.4.01.000','expense','debit',false,true,false,null),
('6.4.01.003','Influencer, Sampling & Events','6.4.01.000','expense','debit',false,true,false,null),
('6.4.01.004','Other Marketing Expense','6.4.01.000','expense','debit',false,true,false,null),
('6.5.00.000','OCCUPANCY & MAINTENANCE','6.0.00.000','expense','debit',true,false,false,null),
('6.5.01.000','Occupancy & Maintenance','6.5.00.000','expense','debit',true,false,false,null),
('6.5.01.001','Rent & Occupancy','6.5.01.000','expense','debit',false,true,false,null),
('6.5.01.002','Repairs & Maintenance','6.5.01.000','expense','debit',false,true,false,null),
('6.5.01.003','Building Tax, Permits, Fees & Insurance','6.5.01.000','expense','debit',false,true,false,null),
('6.5.01.004','Outsourcing (Security, Cleaning)','6.5.01.000','expense','debit',false,true,false,null),
('6.6.00.000','ADMIN & GENERAL','6.0.00.000','expense','debit',true,false,false,null),
('6.6.01.000','Admin & General','6.6.00.000','expense','debit',true,false,false,null),
('6.6.01.001','IT, System & Software Subscription','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.002','Communication & Internet','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.003','Professional Fees (Accounting, Legal, Consultant)','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.004','Transport & Travel','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.005','Bank Charges & Payment Fees (MDR)','6.6.01.000','expense','debit',false,true,false,'mdr_fee'),
('6.6.01.006','Delivery Platform Commission','6.6.01.000','expense','debit',false,true,false,'platform_commission'),
('6.6.01.007','Cash Over / Short','6.6.01.000','expense','debit',false,true,false,'cash_over_short'),
('6.6.01.008','Research & Development','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.009','Other Operating Expense','6.6.01.000','expense','debit',false,true,false,null),
('6.6.01.010','Overhead Applied to COGS','6.6.01.000','expense','credit',false,true,true,'overhead_applied'),
('7.0.00.000','DEPRECIATION & AMORTIZATION',null,'expense','debit',true,false,false,null),
('7.1.00.000','DEPRECIATION & AMORTIZATION','7.0.00.000','expense','debit',true,false,false,null),
('7.1.01.000','Depreciation & Amortization','7.1.00.000','expense','debit',true,false,false,null),
('7.1.01.001','Depreciation - Building & Leasehold','7.1.01.000','expense','debit',false,true,false,'dep_building'),
('7.1.01.002','Depreciation - FFE','7.1.01.000','expense','debit',false,true,false,'dep_ffe'),
('7.1.01.003','Depreciation - OS&E','7.1.01.000','expense','debit',false,true,false,'dep_ose'),
('7.1.01.004','Amortization - Pre-Opening & Intangibles','7.1.01.000','expense','debit',false,true,false,null),
('8.0.00.000','NON-OPERATING',null,'other_expense','debit',true,false,false,null),
('8.1.00.000','NON-OPERATING INCOME','8.0.00.000','other_income','credit',true,false,false,null),
('8.1.01.000','Non-Operating Income','8.1.00.000','other_income','credit',true,false,false,null),
('8.1.01.001','Interest Income','8.1.01.000','other_income','credit',false,true,false,null),
('8.1.01.002','Gain on Disposal of Asset','8.1.01.000','other_income','credit',false,true,false,null),
('8.1.01.003','Other Non-Operating Income','8.1.01.000','other_income','credit',false,true,false,null),
('8.2.00.000','NON-OPERATING EXPENSE','8.0.00.000','other_expense','debit',true,false,false,null),
('8.2.01.000','Non-Operating Expense','8.2.00.000','other_expense','debit',true,false,false,null),
('8.2.01.001','Interest Expense','8.2.01.000','other_expense','debit',false,true,false,null),
('8.2.01.002','Loss on Disposal of Asset','8.2.01.000','other_expense','debit',false,true,false,null),
('8.2.01.003','Other Non-Operating Expense','8.2.01.000','other_expense','debit',false,true,false,null),
('9.0.00.000','INCOME TAX',null,'tax_expense','debit',true,false,false,null),
('9.1.00.000','INCOME TAX','9.0.00.000','tax_expense','debit',true,false,false,null),
('9.1.01.000','Income Tax Expense','9.1.00.000','tax_expense','debit',true,false,false,null),
('9.1.01.001','Final Income Tax (PPh 4(2))','9.1.01.000','tax_expense','debit',false,true,false,null),
('9.1.01.002','Corporate Income Tax Expense','9.1.01.000','tax_expense','debit',false,true,false,null);

-- ---------------------------------------------------------------------------
-- 3) CoA per usaha
-- ---------------------------------------------------------------------------

create table public.coa_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  code text not null check (code ~ '^[1-9]\.[0-9]\.[0-9]{2}\.[0-9]{3}$'),
  name text not null check (btrim(name) <> '' and char_length(name) <= 80),
  parent_id uuid,
  account_type text not null check (account_type in
    ('asset', 'liability', 'equity', 'revenue', 'cogs', 'expense', 'other_income', 'other_expense', 'tax_expense')),
  normal_balance text not null check (normal_balance in ('debit', 'credit')),
  is_header boolean not null default false,
  is_contra boolean not null default false,
  active boolean not null default true,
  -- Kode asal di template; kosong untuk akun yang ditambah sendiri.
  template_code text,
  -- Rekening bank atau e-wallet dari profil keuangan.
  cash_kind text check (cash_kind in ('bank', 'ewallet')),
  -- Piutang satu kanal online.
  sales_channel_id uuid,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, code),
  foreign key (business_id, parent_id) references public.coa_accounts (business_id, id),
  foreign key (business_id, sales_channel_id) references public.sales_channels (business_id, id)
    on delete set null (sales_channel_id),
  check (not is_header or (cash_kind is null and sales_channel_id is null))
);
create index on public.coa_accounts (business_id, parent_id);
create unique index coa_accounts_one_per_channel on public.coa_accounts (sales_channel_id) where sales_channel_id is not null;
comment on table public.coa_accounts is 'Bagan Akun per usaha (Core). Dipakai Accounting, Inventory, dan produk lain.';

-- Peran akun: kunci tetap yang dipakai jurnal otomatis. Pengguna boleh memindahkan
-- peran ke akun lain dengan jenis yang sama.
create table public.coa_roles (
  business_id uuid not null references public.businesses (id),
  role text not null,
  account_id uuid not null,
  primary key (business_id, role),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create index on public.coa_roles (account_id);

-- Pemetaan metode bayar ke akun. Tidak ada baris = akun bawaan menurut jenis metode.
create table public.payment_method_accounts (
  business_id uuid not null,
  method_id uuid primary key,
  account_id uuid not null,
  foreign key (business_id, method_id) references public.payment_methods (business_id, id) on delete cascade,
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create index on public.payment_method_accounts (account_id);

-- ---------------------------------------------------------------------------
-- 4) Aturan akun
-- ---------------------------------------------------------------------------

-- Kode berikutnya di bawah satu kelompok rinci (G.S.CC.000 dengan CC bukan 00).
create function app.next_coa_code(target_business uuid, parent uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p record;
  n int;
begin
  select code, is_header into p from public.coa_accounts where id = parent and business_id = target_business;
  if p.code is null or not p.is_header or substr(p.code, 5, 2) = '00' then
    raise exception 'Pilih kelompok akun yang rinci, misalnya 6.6.01.000 Admin & General.';
  end if;
  select coalesce(max(substr(code, 8, 3)::int), 0) + 1 into n
    from public.coa_accounts where business_id = target_business and code like substr(p.code, 1, 7) || '%';
  if n > 999 then
    raise exception 'Kelompok akun ini sudah penuh.';
  end if;
  return substr(p.code, 1, 7) || lpad(n::text, 3, '0');
end
$$;

-- Akun baru dari pengguna: cukup nama dan kelompok; kode, jenis, dan saldo normal
-- diambil dari kelompoknya. Perubahan: hanya nama dan status aktif.
create function app.guard_coa_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.coa_accounts;
  role_name text;
begin
  if tg_op = 'INSERT' then
    -- Salinan template, rekening, dan akun kanal dibuat fungsi sistem dengan kode sendiri.
    -- Pengguna hanya bisa mengisi usaha, kelompok, dan nama.
    if new.template_code is not null or new.cash_kind is not null or new.sales_channel_id is not null then
      return new;
    end if;
    select * into p from public.coa_accounts where id = new.parent_id and business_id = new.business_id;
    if p.id is null or not p.is_header then
      raise exception 'Pilih kelompok akun.';
    end if;
    if not p.active then
      raise exception 'Kelompok akun ini nonaktif.';
    end if;
    new.code := app.next_coa_code(new.business_id, new.parent_id);
    new.account_type := p.account_type;
    new.normal_balance := p.normal_balance;
    new.is_header := false;
    new.is_contra := false;
    new.active := true;
    return new;
  end if;

  -- Menonaktifkan: akun berperan, akun metode bayar, dan kelompok yang masih punya
  -- akun aktif tidak boleh. Penyesuaian otomatis dari profil keuangan dikecualikan.
  if old.active and not new.active and coalesce(current_setting('app.coa_apply', true), '') <> 'on' then
    select r.role into role_name from public.coa_roles r where r.account_id = old.id limit 1;
    if role_name is not null then
      raise exception 'Akun % dipakai jurnal otomatis (peran %). Pindahkan perannya ke akun lain dulu.', old.code, role_name;
    end if;
    if exists (select 1 from public.payment_method_accounts m where m.account_id = old.id) then
      raise exception 'Akun % dipakai metode bayar. Pindahkan metode bayarnya dulu.', old.code;
    end if;
    if exists (select 1 from public.coa_accounts c where c.parent_id = old.id and c.active) then
      raise exception 'Kelompok % masih punya akun aktif.', old.code;
    end if;
  end if;
  if new.active and not old.active and old.parent_id is not null
     and exists (select 1 from public.coa_accounts c where c.id = old.parent_id and not c.active) then
    raise exception 'Aktifkan kelompok akunnya dulu.';
  end if;
  return new;
end
$$;

create trigger guard before insert or update on public.coa_accounts
  for each row execute function app.guard_coa_account();

-- Peran hanya boleh ke akun aktif yang bukan kelompok, dengan jenis yang sama seperti
-- di template (kas tetap ke aset, PB1 tetap ke kewajiban, dan seterusnya).
create function app.guard_coa_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a public.coa_accounts;
  want text;
begin
  select * into a from public.coa_accounts where id = new.account_id and business_id = new.business_id;
  if a.id is null or a.is_header or not a.active then
    raise exception 'Pilih akun aktif yang bukan kelompok.';
  end if;
  select account_type into want from app.coa_template where system_role = new.role;
  if want is null then
    raise exception 'Peran % tidak dikenal.', new.role;
  end if;
  if a.account_type <> want then
    raise exception 'Peran % harus memakai akun berjenis %.', new.role, want;
  end if;
  return new;
end
$$;

create trigger guard before insert or update on public.coa_roles
  for each row execute function app.guard_coa_role();

create function app.guard_payment_method_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a public.coa_accounts;
begin
  select * into a from public.coa_accounts where id = new.account_id and business_id = new.business_id;
  if a.id is null or a.is_header or not a.active or a.account_type <> 'asset' then
    raise exception 'Metode bayar hanya bisa diarahkan ke akun aset aktif, misalnya kas, bank, atau piutang.';
  end if;
  return new;
end
$$;

create trigger guard before insert or update on public.payment_method_accounts
  for each row execute function app.guard_payment_method_account();

-- ---------------------------------------------------------------------------
-- 5) Penyalinan template dan profil keuangan
-- ---------------------------------------------------------------------------

-- Akun piutang satu kanal online, di bawah Trade Receivables. Aktif bila kanal dipakai.
create function app.ensure_channel_account(target_channel uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ch public.sales_channels;
  parent uuid;
begin
  select * into ch from public.sales_channels where id = target_channel;
  if ch.id is null or exists (select 1 from public.coa_accounts where sales_channel_id = ch.id) then
    return;
  end if;
  select id into parent from public.coa_accounts where business_id = ch.business_id and template_code = '1.2.01.000';
  if parent is null then
    return; -- CoA belum ada; disalin nanti bersama kanal yang sudah ada.
  end if;
  insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, sales_channel_id, active)
    values (ch.business_id, app.next_coa_code(ch.business_id, parent), left('AR - ' || ch.name, 80), parent, 'asset', 'debit', ch.id,
      exists (select 1 from public.outlet_sales_channels o where o.channel_id = ch.id));
end
$$;

-- Nama akun modal mengikuti bentuk usaha, selama namanya belum diganti pengguna.
create function app.equity_name(form text, code text)
returns text language sql immutable set search_path = '' as $$
  select case code
    when '3.1.01.002' then case form when 'pt' then 'Paid-Up Capital' when 'cv' then 'Partners'' Capital' else 'Owner''s Capital' end
    when '3.1.01.003' then case form when 'pt' then 'Additional Paid-In Capital' when 'cv' then 'Additional Partner Contribution'
      else 'Additional Owner Contribution' end
    when '3.1.02.003' then case form when 'pt' then 'Dividend' when 'cv' then 'Partners'' Drawing' else 'Owner''s Drawing (Prive)' end
  end
$$;

-- Terapkan profil keuangan ke CoA: nama akun modal, akun modal dasar (khusus PT),
-- akun PPN (PKP, atau ada outlet yang memungut PPN). Aman dijalankan berulang.
create function app.apply_finance_profile(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.businesses;
  uses_ppn boolean;
begin
  select * into b from public.businesses where id = target_business;
  perform set_config('app.coa_apply', 'on', true);

  update public.coa_accounts a set name = app.equity_name(b.legal_form, a.template_code)
    where a.business_id = b.id and a.template_code in ('3.1.01.002', '3.1.01.003', '3.1.02.003')
      and a.name in (
        (select t.name from app.coa_template t where t.code = a.template_code),
        app.equity_name('pt', a.template_code), app.equity_name('cv', a.template_code), app.equity_name('perorangan', a.template_code)
      )
      and a.name <> app.equity_name(b.legal_form, a.template_code);
  update public.coa_accounts set active = (b.legal_form = 'pt')
    where business_id = b.id and template_code = '3.1.01.001' and active <> (b.legal_form = 'pt');

  uses_ppn := exists (select 1 from public.charge_settings cs where cs.business_id = b.id and cs.tax_type = 'ppn');
  update public.coa_accounts set active = b.pkp
    where business_id = b.id and template_code = '1.4.02.001' and active <> b.pkp;
  update public.coa_accounts set active = (b.pkp or uses_ppn)
    where business_id = b.id and template_code = '2.1.02.002' and active <> (b.pkp or uses_ppn);

  perform set_config('app.coa_apply', '', true);
end
$$;

-- Salin template ke usaha (sekali), lalu peran, akun kanal, dan profil keuangan.
create function app.seed_coa(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.coa_accounts where business_id = target_business) then
    return;
  end if;
  -- Ratusan akun salinan tidak perlu satu per satu di jejak audit.
  perform set_config('app.coa_seed', 'on', true);
  -- Kode tetap dari template, tidak melewati penomoran otomatis.
  insert into public.coa_accounts (business_id, code, name, account_type, normal_balance, is_header, is_contra, template_code)
    select target_business, t.code, t.name, t.account_type, t.normal_balance, t.is_header, t.is_contra, t.code
    from app.coa_template t where t.parent_code is null;
  -- Turunan per tingkat, supaya kelompok induknya sudah ada.
  for lvl in 1..3 loop
    insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, template_code)
      select target_business, t.code, t.name, p.id, t.account_type, t.normal_balance, t.is_header, t.is_contra, t.code
      from app.coa_template t
      join public.coa_accounts p on p.business_id = target_business and p.template_code = t.parent_code
      where not exists (select 1 from public.coa_accounts x where x.business_id = target_business and x.template_code = t.code);
  end loop;
  insert into public.coa_roles (business_id, role, account_id)
    select target_business, t.system_role, a.id
    from app.coa_template t join public.coa_accounts a on a.business_id = target_business and a.template_code = t.code
    where t.system_role is not null;
  perform set_config('app.coa_seed', '', true);
  perform app.ensure_channel_account(c.id) from public.sales_channels c where c.business_id = target_business;
  perform app.apply_finance_profile(target_business);
end
$$;

create function app.trg_seed_coa()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_coa(new.id);
  return new;
end
$$;

-- Nama pemicu sesudah default_channels, supaya kanal bawaan ikut mendapat akun.
create trigger default_coa after insert on public.businesses
  for each row execute function app.trg_seed_coa();

create function app.trg_channel_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'sales_channels' then
    if tg_op = 'INSERT' then
      perform app.ensure_channel_account(new.id);
    elsif new.name is distinct from old.name then
      update public.coa_accounts set name = left('AR - ' || new.name, 80)
        where sales_channel_id = new.id and name = left('AR - ' || old.name, 80);
    end if;
  else
    -- Kanal mulai dipakai di outlet: akun piutangnya ikut aktif.
    perform app.ensure_channel_account(new.channel_id);
    update public.coa_accounts set active = true where sales_channel_id = new.channel_id and not active;
  end if;
  return new;
end
$$;

create trigger coa_account after insert or update of name on public.sales_channels
  for each row execute function app.trg_channel_account();
create trigger coa_account after insert on public.outlet_sales_channels
  for each row execute function app.trg_channel_account();

-- Kanal dihapus: akun piutangnya dinonaktifkan (riwayat tetap).
create function app.trg_channel_account_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('app.coa_apply', 'on', true);
  update public.coa_accounts set active = false where sales_channel_id = old.id and active;
  perform set_config('app.coa_apply', '', true);
  return old;
end
$$;

create trigger coa_account_delete before delete on public.sales_channels
  for each row execute function app.trg_channel_account_delete();

-- Outlet beralih ke PPN: akun PPN keluaran ikut aktif.
create function app.trg_tax_type_coa()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.tax_type = 'ppn' or tg_op = 'UPDATE' and new.tax_type is distinct from old.tax_type then
    perform app.apply_finance_profile(new.business_id);
  end if;
  return new;
end
$$;

create trigger coa_tax_type after insert or update of tax_type on public.charge_settings
  for each row execute function app.trg_tax_type_coa();

-- ---------------------------------------------------------------------------
-- 6) Profil keuangan: diisi super admin saat pendaftaran, atau pemilik kapan saja
-- ---------------------------------------------------------------------------
--
-- profile (semua kunci boleh tidak ada; yang tidak ada tidak diubah):
--   legal_form: 'pt' | 'cv' | 'perorangan'
--   pkp: boolean
--   cash_accounts: [{ id?, kind: 'bank'|'ewallet', name }] - daftar lengkap. Bank pertama
--     menjadi rekening utama (peran bank_default). Yang tidak ada di daftar dinonaktifkan.
--   channels: [sales_channel_id atau logo: 'gofood' | 'grabfood' | 'shopeefood'] - kanal online
--     yang dipakai; akun piutangnya aktif.

create function public.set_business_profile(target_business uuid, profile jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry jsonb;
  kept uuid[] := '{}';
  acc public.coa_accounts;
  parent uuid;
  first_bank uuid;
  entry_id uuid;
  entry_kind text;
  entry_name text;
begin
  if not (app.is_platform_admin()
          or (app.has_role(target_business, array['owner']::public.member_role[]) and app.has_any_product(target_business))) then
    raise exception 'Hanya pemilik usaha yang bisa mengubah profil keuangan.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.businesses where id = target_business) then
    raise exception 'Usaha tidak ditemukan.';
  end if;
  perform app.seed_coa(target_business);
  profile := coalesce(profile, '{}');

  if profile ? 'legal_form' and profile ->> 'legal_form' not in ('pt', 'cv', 'perorangan') then
    raise exception 'Pilih bentuk usaha: PT, CV, atau perorangan.';
  end if;
  update public.businesses set
    legal_form = coalesce(profile ->> 'legal_form', legal_form),
    pkp = coalesce((profile ->> 'pkp')::boolean, pkp),
    finance_profile_at = now()
    where id = target_business;

  if jsonb_typeof(profile -> 'cash_accounts') = 'array' then
    if jsonb_array_length(profile -> 'cash_accounts') > 30 then
      raise exception 'Maksimal 30 rekening.';
    end if;
    for entry in select value from jsonb_array_elements(profile -> 'cash_accounts') loop
      entry_name := btrim(coalesce(entry ->> 'name', ''));
      entry_kind := entry ->> 'kind';
      entry_id := nullif(entry ->> 'id', '')::uuid;
      if entry_name = '' then
        raise exception 'Isi nama setiap rekening.';
      end if;
      if char_length(entry_name) > 80 then
        raise exception 'Nama rekening terlalu panjang: %', left(entry_name, 40);
      end if;
      if entry_id is not null then
        select * into acc from public.coa_accounts
          where id = entry_id and business_id = target_business and cash_kind is not null;
        if acc.id is null then
          raise exception 'Rekening tidak ditemukan.';
        end if;
        update public.coa_accounts set name = entry_name, active = true where id = acc.id;
      else
        if entry_kind not in ('bank', 'ewallet') then
          raise exception 'Pilih jenis rekening: bank atau e-wallet.';
        end if;
        select id into parent from public.coa_accounts
          where business_id = target_business and template_code = case entry_kind when 'bank' then '1.1.02.000' else '1.1.03.000' end;
        insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, cash_kind)
          values (target_business, app.next_coa_code(target_business, parent), entry_name, parent, 'asset', 'debit', entry_kind)
          returning * into acc;
      end if;
      kept := kept || acc.id;
      if acc.cash_kind = 'bank' and first_bank is null then
        first_bank := acc.id;
      end if;
    end loop;

    -- Rekening utama untuk transfer bank; tanpa rekening, kembali ke akun bank bawaan.
    if first_bank is null then
      select id into first_bank from public.coa_accounts where business_id = target_business and template_code = '1.1.02.001';
      update public.coa_accounts set active = true where id = first_bank and not active;
    end if;
    update public.coa_roles set account_id = first_bank
      where business_id = target_business and role = 'bank_default' and account_id <> first_bank;

    -- Rekening yang dihapus dari daftar dinonaktifkan (riwayat jurnal tetap utuh).
    update public.coa_accounts set active = false
      where business_id = target_business and cash_kind is not null and active and id <> all (kept);
  end if;

  if jsonb_typeof(profile -> 'channels') = 'array' then
    update public.coa_accounts a set active = (
        a.sales_channel_id in (
          select c.id from public.sales_channels c
          where c.business_id = target_business
            and (c.id::text in (select value #>> '{}' from jsonb_array_elements(profile -> 'channels'))
                 or c.logo in (select value #>> '{}' from jsonb_array_elements(profile -> 'channels'))))
        or exists (select 1 from public.outlet_sales_channels o where o.channel_id = a.sales_channel_id)
      )
      where a.business_id = target_business and a.sales_channel_id is not null;
  end if;

  perform app.apply_finance_profile(target_business);
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Akun untuk jurnal (dipakai produk lain di database, bukan lewat API)
-- ---------------------------------------------------------------------------

create function app.coa_account(target_business uuid, target_role text)
returns uuid language sql stable security definer set search_path = '' as $$
  select account_id from public.coa_roles
  where business_id = target_business
    and role = case target_role
      when 'service_charge' then (
        select case b.service_charge_treatment when 'revenue' then 'service_charge_revenue' else 'service_charge_payable' end
        from public.businesses b where b.id = target_business)
      else target_role end
$$;

-- Akun metode bayar: pemetaan sendiri, atau bawaan menurut jenisnya.
create function app.payment_method_account(target_method uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select account_id from public.payment_method_accounts where method_id = m.id),
    app.coa_account(m.business_id, case m.kind
      when 'cash' then 'cash_drawer'
      when 'transfer' then 'bank_default'
      when 'qris' then 'ar_payment_gateway'
      when 'card' then 'ar_payment_gateway'
      when 'channel' then 'ar_delivery_platform'
      else 'ar_other' end))
  from public.payment_methods m where m.id = target_method
$$;

-- Piutang kanal: akun kanal itu, atau piutang platform umum.
create function app.sales_channel_account(target_channel uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from public.coa_accounts where sales_channel_id = c.id and active),
    app.coa_account(c.business_id, 'ar_delivery_platform'))
  from public.sales_channels c where c.id = target_channel
$$;

-- ---------------------------------------------------------------------------
-- 8) Isi untuk usaha yang sudah ada
-- ---------------------------------------------------------------------------

update public.businesses b set pkp = true
  where exists (select 1 from public.charge_settings cs where cs.business_id = b.id and cs.tax_type = 'ppn');
select app.seed_coa(id) from public.businesses;

-- ---------------------------------------------------------------------------
-- 9) Hak akses. Pemilik dan manager membaca; hanya pemilik mengubah, selama ada
--    langganan aktif. Akun tidak bisa dihapus, hanya dinonaktifkan.
-- ---------------------------------------------------------------------------

alter table public.coa_accounts enable row level security;
alter table public.coa_roles enable row level security;
alter table public.payment_method_accounts enable row level security;

revoke all on public.coa_accounts, public.coa_roles, public.payment_method_accounts from anon, authenticated;
grant all on public.coa_accounts, public.coa_roles, public.payment_method_accounts to service_role;
grant select on public.coa_accounts, public.coa_roles, public.payment_method_accounts to authenticated;
grant insert (business_id, parent_id, name), update (name, active) on public.coa_accounts to authenticated;
grant update (account_id) on public.coa_roles to authenticated;
grant insert (business_id, method_id, account_id), update (account_id), delete on public.payment_method_accounts to authenticated;

create policy read on public.coa_accounts for select to authenticated
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy add on public.coa_accounts for insert to authenticated
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));
create policy change on public.coa_accounts for update to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id))
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));

create policy read on public.coa_roles for select to authenticated
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy change on public.coa_roles for update to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id))
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));

create policy read on public.payment_method_accounts for select to authenticated
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy add on public.payment_method_accounts for insert to authenticated
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));
create policy change on public.payment_method_accounts for update to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id))
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));
create policy remove on public.payment_method_accounts for delete to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));

create trigger audit after insert or update or delete on public.coa_accounts
  for each row when (coalesce(current_setting('app.coa_seed', true), '') <> 'on') execute function app.write_audit();
create trigger audit after insert or update or delete on public.coa_roles
  for each row when (coalesce(current_setting('app.coa_seed', true), '') <> 'on') execute function app.write_audit();
create trigger audit after insert or update or delete on public.payment_method_accounts
  for each row execute function app.write_audit();

revoke execute on function
  app.next_coa_code(uuid, uuid), app.guard_coa_account(), app.guard_coa_role(), app.guard_payment_method_account(),
  app.ensure_channel_account(uuid), app.equity_name(text, text), app.apply_finance_profile(uuid), app.seed_coa(uuid),
  app.trg_seed_coa(), app.trg_channel_account(), app.trg_channel_account_delete(), app.trg_tax_type_coa(),
  app.coa_account(uuid, text), app.payment_method_account(uuid), app.sales_channel_account(uuid)
  from public, anon, authenticated;
revoke execute on function public.set_business_profile(uuid, jsonb) from public, anon;
grant execute on function public.set_business_profile(uuid, jsonb) to authenticated;
