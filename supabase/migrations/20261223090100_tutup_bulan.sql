-- Tahap A2c (docs/instruksi-pos-v3.md): kunci bulan Final, Tutup Bulan, Adjusting Journal, dan izin Kelola Accounting.
--
-- Aturan kunci: bulan M terkunci otomatis tanggal 4 bulan berikutnya (waktu Jakarta), atau lebih awal bila
-- pemilik menutupnya. Bulan terkunci tidak menerima jurnal biasa. Koreksi lewat Adjusting Journal bertanggal
-- bulan itu; tiap koreksi menaikkan versi bulan itu dan jurnal lama tidak berubah. Settlement dan Buka Ulang Hari
-- POS tidak dikunci: draf yang diposting dan jurnal pembalik di bulan terkunci otomatis menjadi koreksi.

-- ---------------------------------------------------------------------------
-- 1) Izin Kelola Accounting: bawaan pemilik saja; pemilik bisa memberikannya ke manager
-- ---------------------------------------------------------------------------

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_revenue' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_seating' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'take_order' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'manage_items' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_stock' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'approve_count' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_accounting' then target_role = 'owner'
    else false
  end
$$;

-- Hak baca buku besar: Accounting aktif dan izin Kelola Accounting (pemilik selalu punya).
-- Fungsi tulis (post_journal, draf, tutup bulan) memakai pemeriksaan yang sama.
create or replace function app.can_view_ledger(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'accounting') and app.has_permission(target_business, 'manage_accounting')
$$;

-- ---------------------------------------------------------------------------
-- 2) Bulan Final
-- ---------------------------------------------------------------------------

-- Satu baris per bulan yang sudah dikunci dan punya riwayat versi. Bulan yang terkunci otomatis dan belum
-- pernah dikoreksi tidak punya baris; barisnya dibuat saat Tutup Bulan atau koreksi pertama.
create table public.period_closings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  month date not null check (month = date_trunc('month', month)::date),
  version integer not null default 1 check (version >= 1),
  how text not null check (how in ('auto', 'manual')),
  closed_by uuid references auth.users (id),
  closed_at timestamptz not null default now(),
  unique (business_id, month),
  unique (business_id, id)
);
create trigger audit after insert or update or delete on public.period_closings
  for each row execute function app.write_audit();

alter table public.period_closings enable row level security;
revoke all on public.period_closings from anon, authenticated;
grant all on public.period_closings to service_role;
grant select on public.period_closings to authenticated;
create policy read on public.period_closings for select to authenticated using (app.can_view_ledger(business_id));

-- Jurnal koreksi mencatat versi bulan yang dihasilkannya dan alasannya.
alter table public.journals add column period_version integer check (period_version >= 2);
alter table public.journals add column adjust_reason text check (char_length(adjust_reason) <= 280);

alter table public.journals drop constraint journals_source_check;
alter table public.journals add constraint journals_source_check
  check (source in ('manual', 'reclass', 'settlement', 'reversal', 'adjusting'));

-- Tanggal paling awal yang masih terbuka: hari ke-4 atau sesudahnya, semua bulan sebelum bulan ini terkunci;
-- sebelum tanggal 4, bulan lalu masih terbuka.
create function app.open_from(on_day date default null)
returns date language sql stable set search_path = '' as $$
  select case when extract(day from coalesce(on_day, app.today())) >= 4
      then date_trunc('month', coalesce(on_day, app.today()))::date
      else (date_trunc('month', coalesce(on_day, app.today())) - interval '1 month')::date end
$$;

create function app.period_locked(target_business uuid, on_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select on_date < app.open_from()
    or exists (select 1 from public.period_closings c
               where c.business_id = target_business and c.month = date_trunc('month', on_date)::date)
$$;

-- Menaikkan versi bulan (membuat barisnya bila belum ada) dan mengembalikan versi baru.
create function app.bump_period(target_business uuid, on_date date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m date := date_trunc('month', on_date)::date;
  v integer;
begin
  insert into public.period_closings (business_id, month, how)
    values (target_business, m, 'auto') on conflict (business_id, month) do nothing;
  update public.period_closings set version = version + 1
    where business_id = target_business and month = m returning version into v;
  return v;
end
$$;

-- ---------------------------------------------------------------------------
-- 3) Pencatat jurnal memeriksa kunci
-- ---------------------------------------------------------------------------

-- Sama dengan versi A2e; tambahan: bulan terkunci menolak jurnal manual, dan jurnal koreksi (adjusting),
-- draf Settlement, serta jurnal pembalik di bulan terkunci menaikkan versi bulan itu.
create or replace function app.post_journal_core(target_business uuid, on_date date, journal_memo text, lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j uuid;
  x jsonb;
  n integer := 0;
  acc public.coa_accounts;
  unit_ref uuid;
  amount_debit numeric;
  amount_credit numeric;
  total_debit numeric := 0;
  total_credit numeric := 0;
  pay_account uuid;
  rec_account uuid;
  pu uuid[]; pa numeric[]; nu uuid[]; na numeric[];
  i integer := 1;
  k integer := 1;
  m numeric;
  src text := coalesce(nullif(current_setting('app.journal_source', true), ''), 'manual');
  locked boolean;
  version integer;
  why text;
begin
  if on_date is null or on_date > app.today() or on_date < date '2000-01-01' then
    raise exception 'Isi tanggal jurnal, tidak boleh lewat dari hari ini.';
  end if;
  if btrim(coalesce(journal_memo, '')) = '' or char_length(journal_memo) > 280 then
    raise exception 'Isi keterangan jurnal, maksimal 280 huruf.';
  end if;
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) not between 2 and 200 then
    raise exception 'Jurnal berisi 2 sampai 200 baris.';
  end if;

  locked := app.period_locked(target_business, on_date);
  if src = 'adjusting' and not locked then
    raise exception 'Adjusting Journal hanya untuk bulan yang sudah Final. Bulan % masih terbuka; buat jurnal biasa.',
      to_char(on_date, 'MM-YYYY');
  end if;
  if locked and src in ('manual', 'reclass') then
    raise exception 'Bulan % sudah Final. Koreksi lewat Adjusting Journal.', to_char(on_date, 'MM-YYYY');
  end if;
  if locked then
    why := coalesce(nullif(current_setting('app.journal_reason', true), ''), case src
      when 'settlement' then 'Draf Settlement diposting sesudah bulan Final'
      else 'Pembalik Buka Ulang Hari sesudah bulan Final' end);
    version := app.bump_period(target_business, on_date);
  end if;

  insert into public.journals (business_id, journal_date, memo, source, period_version, adjust_reason)
    values (target_business, on_date, btrim(journal_memo), src, version, left(why, 280)) returning id into j;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    select * into acc from public.coa_accounts
      where id = nullif(x ->> 'account_id', '')::uuid and business_id = target_business;
    if acc.id is null then
      raise exception 'Baris %: pilih akun.', n;
    end if;
    if acc.is_header or not acc.active then
      raise exception 'Baris %: akun % tidak bisa dijurnal (judul atau nonaktif).', n, acc.code;
    end if;
    unit_ref := nullif(x ->> 'unit_id', '')::uuid;
    if unit_ref is null or not exists (select 1 from public.ledger_units where id = unit_ref and business_id = target_business) then
      raise exception 'Baris %: pilih outlet atau Pusat.', n;
    end if;
    if exists (select 1 from public.coa_account_outlets where account_id = acc.id)
       and not exists (select 1 from public.coa_account_outlets where account_id = acc.id and unit_id = unit_ref) then
      raise exception 'Baris %: akun % dibatasi untuk outlet tertentu dan tidak bisa dipakai di outlet ini.', n, acc.code;
    end if;
    amount_debit := coalesce(nullif(x ->> 'debit', '')::numeric, 0);
    amount_credit := coalesce(nullif(x ->> 'credit', '')::numeric, 0);
    if amount_debit < 0 or amount_credit < 0 or (amount_debit > 0) = (amount_credit > 0)
       or amount_debit >= 1e13 or amount_credit >= 1e13 then
      raise exception 'Baris %: isi debit atau kredit saja, lebih dari nol.', n;
    end if;
    total_debit := total_debit + amount_debit;
    total_credit := total_credit + amount_credit;
    insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, credit, memo)
      values (j, target_business, unit_ref, acc.id, amount_debit, amount_credit, left(nullif(btrim(coalesce(x ->> 'memo', '')), ''), 280));
  end loop;

  if total_debit <> total_credit then
    raise exception 'Jurnal tidak seimbang: debit % dan kredit %.', total_debit, total_credit;
  end if;

  select coalesce(array_agg(unit_id order by unit_id), '{}'), coalesce(array_agg(net order by unit_id), '{}') into pu, pa
    from (select unit_id, sum(debit - credit) as net from public.journal_lines where journal_id = j
          group by unit_id having sum(debit - credit) > 0) s;
  select coalesce(array_agg(unit_id order by unit_id), '{}'), coalesce(array_agg(net order by unit_id), '{}') into nu, na
    from (select unit_id, -sum(debit - credit) as net from public.journal_lines where journal_id = j
          group by unit_id having sum(debit - credit) < 0) s;

  if cardinality(pu) > 0 then
    pay_account := app.coa_account(target_business, 'ic_payable');
    rec_account := app.coa_account(target_business, 'ic_receivable');
    if pay_account is null or rec_account is null then
      raise exception 'Akun Hutang antar outlet dan Piutang antar outlet belum ada di Bagan Akun.';
    end if;
    while i <= cardinality(pu) and k <= cardinality(nu) loop
      m := least(pa[i], na[k]);
      insert into public.journal_lines (journal_id, business_id, unit_id, account_id, credit, counterpart_unit_id, auto, memo)
        values (j, target_business, pu[i], pay_account, m, nu[k], true, 'Hutang antar outlet');
      insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, counterpart_unit_id, auto, memo)
        values (j, target_business, nu[k], rec_account, m, pu[i], true, 'Piutang antar outlet');
      pa[i] := pa[i] - m;
      na[k] := na[k] - m;
      if pa[i] = 0 then i := i + 1; end if;
      if na[k] = 0 then k := k + 1; end if;
    end loop;
  end if;
  return j;
end
$$;

-- ---------------------------------------------------------------------------
-- 4) Tutup Bulan dan Adjusting Journal
-- ---------------------------------------------------------------------------

-- Pemilik (atau yang berizin Kelola Accounting) menutup bulan yang sudah lewat sebelum tanggal 4.
-- Ditolak bila masih ada draf jurnal bulan itu yang belum diposting atau ditolak.
create function public.close_period(target_business uuid, target_month date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m date := date_trunc('month', target_month)::date;
  pending integer;
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa menutup bulan.' using errcode = '42501';
  end if;
  if target_month is null or m >= date_trunc('month', app.today())::date then
    raise exception 'Hanya bulan yang sudah lewat yang bisa ditutup.';
  end if;
  if app.period_locked(target_business, m) then
    raise exception 'Bulan % sudah Final.', to_char(m, 'MM-YYYY');
  end if;
  select count(*) into pending from public.journal_drafts d
    where d.business_id = target_business and d.status in ('draft', 'failed')
      and d.journal_date >= m and d.journal_date < (m + interval '1 month')::date;
  if pending > 0 then
    raise exception 'Masih ada % draf jurnal bulan % yang belum diposting atau ditolak.', pending, to_char(m, 'MM-YYYY');
  end if;
  insert into public.period_closings (business_id, month, how, closed_by) values (target_business, m, 'manual', auth.uid());
end
$$;

-- Jurnal koreksi untuk bulan yang sudah Final: bertanggal bulan itu, wajib beralasan, menaikkan versi bulan itu.
create function public.post_adjusting_journal(target_business uuid, on_date date, journal_memo text, lines jsonb, why text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j uuid;
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membuat Adjusting Journal.' using errcode = '42501';
  end if;
  if btrim(coalesce(why, '')) = '' or char_length(why) > 280 then
    raise exception 'Isi alasan koreksi, maksimal 280 huruf.';
  end if;
  perform set_config('app.journal_source', 'adjusting', true);
  perform set_config('app.journal_reason', btrim(why), true);
  j := app.post_journal_core(target_business, on_date, journal_memo, lines);
  perform set_config('app.journal_source', '', true);
  perform set_config('app.journal_reason', '', true);
  return j;
end
$$;

-- Jurnal biasa: sekarang menolak bulan Final (lewat pencatat jurnal). Pesan izin ikut Kelola Accounting.
create or replace function public.post_journal(target_business uuid, on_date date, journal_memo text, lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membuat jurnal.' using errcode = '42501';
  end if;
  return app.post_journal_core(target_business, on_date, journal_memo, lines);
end
$$;

-- Daftar bulan untuk layar Tutup Bulan: tiap bulan dari jurnal atau hari bisnis pertama sampai bulan lalu.
create function public.period_status(target_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_month date;
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membaca laporan.' using errcode = '42501';
  end if;
  select date_trunc('month', least(
    (select min(journal_date) from public.journals where business_id = target_business),
    (select min(business_date) from public.business_days where business_id = target_business)))::date into first_month;
  return jsonb_build_object(
    'open_from', app.open_from(),
    'months', coalesce((
      select jsonb_agg(jsonb_build_object(
        'month', g.m,
        'locked', app.period_locked(target_business, g.m),
        'how', c.how,
        'version', coalesce(c.version, 1),
        'closed_at', c.closed_at,
        'pending_drafts', (select count(*) from public.journal_drafts d
          where d.business_id = target_business and d.status in ('draft', 'failed')
            and d.journal_date >= g.m and d.journal_date < (g.m + interval '1 month')::date)
      ) order by g.m desc)
      from (select d::date as m from generate_series(first_month::timestamp,
              (date_trunc('month', app.today()) - interval '1 month')::timestamp, interval '1 month') d) g
      left join public.period_closings c on c.business_id = target_business and c.month = g.m), '[]'::jsonb));
end
$$;

-- Neraca Saldo: versi bulan Final. Tanpa versi = semua jurnal (terbaru). Versi N menyembunyikan koreksi yang
-- menaikkan bulan itu di atas N, jadi Neraca Saldo bulan Final versi 1 tetap bisa dibaca seperti saat ditutup.
drop function public.trial_balance(uuid, uuid, date, date);
create function public.trial_balance(target_business uuid, target_unit uuid default null, from_date date default null,
  to_date date default null, as_version integer default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membaca laporan.' using errcode = '42501';
  end if;
  if target_unit is not null and not exists (select 1 from public.ledger_units where id = target_unit and business_id = target_business) then
    raise exception 'Outlet tidak ditemukan.';
  end if;
  return jsonb_build_object(
    'units', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'code', coalesce(o.code, 'PUSAT'), 'name', coalesce(o.name, 'Pusat'))
        order by (u.kind = 'hq'), o.code)
      from public.ledger_units u left join public.outlets o on o.id = u.outlet_id
      where u.business_id = target_business and (target_unit is null or u.id = target_unit)), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('account_id', s.account_id, 'unit_id', s.unit_id, 'debit', s.debit, 'credit', s.credit))
      from (
        select l.account_id, l.unit_id, sum(l.debit) as debit, sum(l.credit) as credit
        from public.journal_lines l join public.journals j on j.id = l.journal_id
        where l.business_id = target_business
          and (target_unit is null or l.unit_id = target_unit)
          and (from_date is null or j.journal_date >= from_date)
          and (to_date is null or j.journal_date <= to_date)
          and (as_version is null or j.period_version is null or j.period_version <= as_version)
        group by l.account_id, l.unit_id) s), '[]'::jsonb)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Hak jalankan
-- ---------------------------------------------------------------------------

revoke all on function app.open_from(date), app.period_locked(uuid, date), app.bump_period(uuid, date)
  from public, anon, authenticated;
revoke all on function public.close_period(uuid, date), public.post_adjusting_journal(uuid, date, text, jsonb, text),
  public.period_status(uuid), public.trial_balance(uuid, uuid, date, date, integer), public.post_journal(uuid, date, text, jsonb)
  from public, anon;
grant execute on function public.close_period(uuid, date), public.post_adjusting_journal(uuid, date, text, jsonb, text),
  public.period_status(uuid), public.trial_balance(uuid, uuid, date, date, integer), public.post_journal(uuid, date, text, jsonb)
  to authenticated;
