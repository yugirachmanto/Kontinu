-- Tahap A2b: tabel jurnal dengan unit buku wajib (outlet atau Pusat), saldo per outlet, pembatasan akun
-- per outlet, Hutang dan Piutang antar outlet otomatis, dan jurnal reklasifikasi ke anak "- Umum".
--
-- Keputusan kecil (dicatat di PR): Pusat tidak disimpan sebagai baris di tabel outlets. Sekitar 40 fungsi
-- dan 7 pemicu POS menganggap setiap baris outlets adalah outlet kasir (stall, struk, metode bayar, stok,
-- Settlement, laporan); Pusat di sana akan ikut terhitung. Sebagai gantinya ada "unit buku" (ledger_units):
-- satu per outlet dan satu Pusat per usaha. Setiap baris jurnal wajib punya unit (kolom unit_id).
--
-- Jurnal tidak pernah diubah atau dihapus; koreksi lewat jurnal baru. Penulisan hanya lewat fungsi.
-- Belum ada di tahap ini: kunci bulan Final (A2c), pembagian biaya Pusat (A2d), pembuat jurnal otomatis
-- dari Settlement (tahap terpisah sesudah A2b).

-- ---------------------------------------------------------------------------
-- 1) Unit buku: satu per outlet dan satu Pusat per usaha
-- ---------------------------------------------------------------------------

create table public.ledger_units (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid unique,
  kind text not null check (kind in ('outlet', 'hq')),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  check ((kind = 'hq') = (outlet_id is null))
);
create unique index ledger_units_one_hq on public.ledger_units (business_id) where kind = 'hq';
comment on table public.ledger_units is 'Unit buku: satu per outlet dan satu Pusat per usaha. Pusat tidak ada di tabel outlets (tahap A2b).';

create function app.trg_ledger_unit_business()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ledger_units (business_id, kind) values (new.id, 'hq');
  return new;
end
$$;
create trigger ledger_unit after insert on public.businesses
  for each row execute function app.trg_ledger_unit_business();

create function app.trg_ledger_unit_outlet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ledger_units (business_id, outlet_id, kind) values (new.business_id, new.id, 'outlet');
  return new;
end
$$;
create trigger ledger_unit after insert on public.outlets
  for each row execute function app.trg_ledger_unit_outlet();

-- Usaha dan outlet yang sudah ada.
insert into public.ledger_units (business_id, kind) select id, 'hq' from public.businesses;
insert into public.ledger_units (business_id, outlet_id, kind) select business_id, id, 'outlet' from public.outlets;

-- ---------------------------------------------------------------------------
-- 2) Jurnal
-- ---------------------------------------------------------------------------

create table public.journals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  journal_date date not null,
  memo text not null check (btrim(memo) <> '' and char_length(memo) <= 280),
  source text not null default 'manual' check (source in ('manual', 'reclass')),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create index on public.journals (business_id, journal_date);

create table public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null,
  business_id uuid not null,
  unit_id uuid not null,
  account_id uuid not null,
  debit numeric(18, 2) not null default 0 check (debit >= 0 and debit < 1e13),
  credit numeric(18, 2) not null default 0 check (credit >= 0 and credit < 1e13),
  -- Lawan unit pada baris Hutang atau Piutang antar outlet.
  counterpart_unit_id uuid,
  -- Baris yang ditambahkan sistem (Hutang dan Piutang antar outlet).
  auto boolean not null default false,
  memo text check (char_length(memo) <= 280),
  check ((debit > 0) <> (credit > 0)),
  foreign key (business_id, journal_id) references public.journals (business_id, id),
  foreign key (business_id, unit_id) references public.ledger_units (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id),
  foreign key (business_id, counterpart_unit_id) references public.ledger_units (business_id, id)
);
create index on public.journal_lines (journal_id);
create index on public.journal_lines (business_id, account_id, unit_id);
comment on table public.journal_lines is 'Baris jurnal; unit_id wajib (outlet atau Pusat). Tidak pernah diubah atau dihapus (tahap A2b).';

create function app.reject_journal_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Jurnal tidak bisa diubah atau dihapus. Koreksi dengan jurnal baru.';
end
$$;
create trigger immutable before update or delete on public.journals
  for each row execute function app.reject_journal_change();
create trigger immutable before update or delete on public.journal_lines
  for each row execute function app.reject_journal_change();

-- Akun yang hanya dipakai di unit tertentu (kosong = semua unit).
create table public.coa_account_outlets (
  business_id uuid not null references public.businesses (id),
  account_id uuid not null,
  unit_id uuid not null,
  primary key (account_id, unit_id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id),
  foreign key (business_id, unit_id) references public.ledger_units (business_id, id)
);
create index on public.coa_account_outlets (business_id, unit_id);
create trigger audit after insert or update or delete on public.coa_account_outlets
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 3) Hak baca: pemilik usaha dengan Accounting aktif; tulis hanya lewat fungsi
-- ---------------------------------------------------------------------------

create function app.can_view_ledger(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'accounting') and app.has_role(target_business, array['owner']::public.member_role[])
$$;

alter table public.ledger_units enable row level security;
alter table public.journals enable row level security;
alter table public.journal_lines enable row level security;
alter table public.coa_account_outlets enable row level security;
revoke all on public.ledger_units, public.journals, public.journal_lines, public.coa_account_outlets from anon, authenticated;
grant all on public.ledger_units, public.journals, public.journal_lines, public.coa_account_outlets to service_role;
grant select on public.ledger_units, public.journals, public.journal_lines, public.coa_account_outlets to authenticated;
create policy read on public.ledger_units for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.journals for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.journal_lines for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.coa_account_outlets for select to authenticated using (app.can_view_ledger(business_id));

-- ---------------------------------------------------------------------------
-- 4) Menjurnal: validasi, lalu Hutang dan Piutang antar outlet otomatis
-- ---------------------------------------------------------------------------

-- Jurnal harus seimbang secara keseluruhan. Unit yang tidak seimbang sendiri (contoh: rekening Pusat
-- membayar sewa outlet A) ditutup sistem: unit dengan debit lebih mendapat kredit Hutang antar outlet,
-- unit dengan kredit lebih mendapat debit Piutang antar outlet, masing-masing dengan lawan unitnya.
create function app.post_journal_core(target_business uuid, on_date date, journal_memo text, lines jsonb)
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

  insert into public.journals (business_id, journal_date, memo, source)
    values (target_business, on_date, btrim(journal_memo), 'manual') returning id into j;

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

create function public.post_journal(target_business uuid, on_date date, journal_memo text, lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif yang bisa membuat jurnal.' using errcode = '42501';
  end if;
  return app.post_journal_core(target_business, on_date, journal_memo, lines);
end
$$;

-- Membatasi akun ke unit tertentu; larik kosong = semua unit.
create function public.set_account_units(target_account uuid, unit_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.coa_accounts;
begin
  select * into a from public.coa_accounts where id = target_account;
  if a.id is null or not app.can_view_ledger(a.business_id) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif yang bisa membatasi akun.' using errcode = '42501';
  end if;
  unit_ids := coalesce(unit_ids, '{}');
  if a.is_header then
    raise exception 'Akun judul tidak bisa dibatasi; batasi akun rincinya.';
  end if;
  if exists (select 1 from unnest(unit_ids) u where not exists (
      select 1 from public.ledger_units l where l.id = u and l.business_id = a.business_id)) then
    raise exception 'Ada outlet yang tidak ditemukan.';
  end if;
  if cardinality(unit_ids) > 0 and exists (
      select 1 from public.journal_lines l where l.account_id = a.id and l.unit_id <> all (unit_ids)) then
    raise exception 'Akun % sudah punya jurnal di outlet lain, jadi tidak bisa dibatasi ke outlet ini.', a.code;
  end if;
  delete from public.coa_account_outlets where account_id = a.id;
  insert into public.coa_account_outlets (business_id, account_id, unit_id)
    select a.business_id, a.id, u from unnest(unit_ids) u;
end
$$;

-- Neraca Saldo: jumlah debit dan kredit per akun per unit, dalam rentang tanggal. Satu unit atau semua.
create function public.trial_balance(target_business uuid, target_unit uuid default null, from_date date default null, to_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif yang bisa membaca laporan.' using errcode = '42501';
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
        group by l.account_id, l.unit_id) s), '[]'::jsonb)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Akun yang mendapat anak: saldo lama pindah ke anak "- Umum" lewat jurnal reklasifikasi
-- ---------------------------------------------------------------------------

-- Per unit, saldo akun lama dipindah ke akun baru; jurnal bertanggal hari ini. Jurnal lama tidak diubah.
-- Kunci bulan Final menyusul di tahap A2c.
create function app.coa_reclassify(old_account uuid, new_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid;
  old_code text;
  new_code text;
  j uuid;
begin
  select business_id, code into biz, old_code from public.coa_accounts where id = old_account;
  select code into new_code from public.coa_accounts where id = new_account and business_id = biz;
  if biz is null or new_code is null or not exists (select 1 from public.journal_lines where account_id = old_account) then
    return;
  end if;
  if not exists (select 1 from public.journal_lines where account_id = old_account
                 group by unit_id having sum(debit - credit) <> 0) then
    return;
  end if;
  insert into public.journals (business_id, journal_date, memo, source)
    values (biz, app.today(), 'Reklasifikasi saldo ' || old_code || ' ke ' || new_code, 'reclass') returning id into j;
  insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, credit, auto, memo)
    select j, biz, s.unit_id, old_account, greatest(-s.net, 0), greatest(s.net, 0), true, 'Reklasifikasi'
    from (select unit_id, sum(debit - credit) as net from public.journal_lines where account_id = old_account
          group by unit_id having sum(debit - credit) <> 0) s;
  insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, credit, auto, memo)
    select j, biz, s.unit_id, new_account, greatest(s.net, 0), greatest(-s.net, 0), true, 'Reklasifikasi'
    from (select unit_id, sum(debit - credit) as net from public.journal_lines
          where account_id = old_account and journal_id <> j group by unit_id having sum(debit - credit) <> 0) s;
end
$$;

-- Sama dengan versi A2a; bedanya saldo lama ikut pindah dan batasan outlet induk dilepas.
create or replace function app.coa_make_header(target_account uuid, with_general boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p public.coa_accounts;
  g uuid;
  refs boolean;
  was text;
begin
  select * into p from public.coa_accounts where id = target_account for update;
  if p.id is null or p.is_header then
    return null;
  end if;
  if p.level >= 4 then
    raise exception 'Akun level 4 tidak bisa punya akun di bawahnya.';
  end if;
  refs := exists (select 1 from public.coa_roles r where r.account_id = p.id)
    or exists (select 1 from public.payment_method_accounts m where m.account_id = p.id)
    or exists (select 1 from public.item_categories c where c.inventory_account_id = p.id or c.expense_account_id = p.id)
    or exists (select 1 from public.items i where i.inventory_account_id = p.id)
    or exists (select 1 from public.journal_lines l where l.account_id = p.id);
  if not (with_general or refs) then
    update public.coa_accounts set is_header = true where id = p.id;
    delete from public.coa_account_outlets where account_id = p.id;
    return null;
  end if;

  was := coalesce(current_setting('app.coa_apply', true), '');
  perform set_config('app.coa_apply', 'on', true);
  insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, level)
    values (p.business_id, app.next_coa_code(p.business_id, p.id), left(p.name, 70) || ' - Umum', p.id,
      p.account_type, p.normal_balance, false, p.is_contra, p.level + 1)
    returning id into g;
  perform set_config('app.coa_apply', was, true);

  perform app.coa_reclassify(p.id, g);
  update public.coa_accounts set is_header = true where id = p.id;
  delete from public.coa_account_outlets where account_id = p.id;
  update public.coa_roles set account_id = g where business_id = p.business_id and account_id = p.id;
  update public.payment_method_accounts set account_id = g where business_id = p.business_id and account_id = p.id;
  update public.item_categories set
      inventory_account_id = case when inventory_account_id = p.id then g else inventory_account_id end,
      expense_account_id = case when expense_account_id = p.id then g else expense_account_id end
    where business_id = p.business_id and (inventory_account_id = p.id or expense_account_id = p.id);
  update public.items set inventory_account_id = g where business_id = p.business_id and inventory_account_id = p.id;
  return g;
end
$$;

-- ---------------------------------------------------------------------------
-- 6) Hak jalankan
-- ---------------------------------------------------------------------------

revoke all on function app.trg_ledger_unit_business(), app.trg_ledger_unit_outlet(), app.reject_journal_change(),
  app.post_journal_core(uuid, date, text, jsonb), app.coa_reclassify(uuid, uuid) from public, anon, authenticated;
revoke all on function app.can_view_ledger(uuid) from public, anon;
grant execute on function app.can_view_ledger(uuid) to authenticated;
revoke all on function public.post_journal(uuid, date, text, jsonb), public.set_account_units(uuid, uuid[]),
  public.trial_balance(uuid, uuid, date, date) from public, anon;
grant execute on function public.post_journal(uuid, date, text, jsonb), public.set_account_units(uuid, uuid[]),
  public.trial_balance(uuid, uuid, date, date) to authenticated;
