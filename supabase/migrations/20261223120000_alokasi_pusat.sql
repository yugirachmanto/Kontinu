-- Tahap A2d (docs/instruksi-pos-v3.md): pembagian biaya Pusat ke outlet.
--
-- Pemilik menandai akun beban Pusat dengan satu aturan: "persen" (tiap outlet dibebani persen tertentu dari
-- Revenue-nya bulan itu) atau "bagi" (saldo beban akun itu di Pusat bulan itu dibagi ke outlet menurut porsi
-- Revenue). Revenue = kredit bersih akun bertipe pendapatan outlet itu di buku, bulan itu.
-- Tiap bulan pemilik (atau yang berizin Kelola Accounting) membuat draf alokasi, memeriksanya, lalu
-- memostingnya. Jurnalnya: debit akun beban di outlet, kredit akun yang sama di Pusat; Hutang dan Piutang
-- antar outlet otomatis menutup selisih per unit. Bulan yang sudah Final tetap bisa diposting sebagai koreksi.

alter table public.journals drop constraint journals_source_check;
alter table public.journals add constraint journals_source_check
  check (source in ('manual', 'reclass', 'settlement', 'reversal', 'adjusting', 'allocation'));

create table public.allocation_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  account_id uuid not null,
  mode text not null check (mode in ('percent', 'share')),
  percent numeric(7, 4) check (percent > 0 and percent <= 100),
  created_at timestamptz not null default now(),
  check ((mode = 'percent') = (percent is not null)),
  unique (business_id, account_id),
  unique (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create trigger audit after insert or update or delete on public.allocation_rules
  for each row execute function app.write_audit();

create table public.allocation_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  month date not null check (month = date_trunc('month', month)::date),
  status text not null default 'draft' check (status in ('draft', 'posted', 'rejected', 'superseded')),
  total numeric(18, 2) not null default 0,
  journal_id uuid,
  reason text check (char_length(reason) <= 280),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  unique (business_id, id),
  foreign key (business_id, journal_id) references public.journals (business_id, id)
);
-- Satu draf atau satu posting aktif per bulan.
create unique index allocation_runs_one_active on public.allocation_runs (business_id, month)
  where status in ('draft', 'posted');

create table public.allocation_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  business_id uuid not null,
  account_id uuid not null,
  unit_id uuid not null,
  mode text not null check (mode in ('percent', 'share')),
  percent numeric(7, 4),
  base numeric(18, 2),
  revenue numeric(18, 2) not null,
  amount numeric(18, 2) not null check (amount > 0),
  foreign key (business_id, run_id) references public.allocation_runs (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id),
  foreign key (business_id, unit_id) references public.ledger_units (business_id, id)
);
create index on public.allocation_run_lines (run_id);
create trigger immutable before update or delete on public.allocation_run_lines
  for each row execute function app.reject_journal_change();
create trigger audit after insert or update or delete on public.allocation_runs
  for each row execute function app.write_audit();

alter table public.allocation_rules enable row level security;
alter table public.allocation_runs enable row level security;
alter table public.allocation_run_lines enable row level security;
revoke all on public.allocation_rules, public.allocation_runs, public.allocation_run_lines from anon, authenticated;
grant all on public.allocation_rules, public.allocation_runs, public.allocation_run_lines to service_role;
grant select on public.allocation_rules, public.allocation_runs, public.allocation_run_lines to authenticated;
create policy read on public.allocation_rules for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.allocation_runs for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.allocation_run_lines for select to authenticated using (app.can_view_ledger(business_id));

-- Pencatat jurnal: sama dengan versi A2c; tambahan alasan baku untuk alokasi di bulan Final.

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
      when 'allocation' then 'Alokasi biaya Pusat diposting sesudah bulan Final'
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

-- Neraca Saldo: pilihan Sebelum pembagian (tanpa jurnal alokasi) atau Sesudah pembagian (semua jurnal).
drop function public.trial_balance(uuid, uuid, date, date, integer);
create function public.trial_balance(target_business uuid, target_unit uuid default null, from_date date default null,
  to_date date default null, as_version integer default null, before_allocation boolean default false)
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
          and (not before_allocation or j.source <> 'allocation')
        group by l.account_id, l.unit_id) s), '[]'::jsonb)
  );
end
$$;
-- ---------------------------------------------------------------------------
-- Aturan, draf, posting
-- ---------------------------------------------------------------------------

-- Satu aturan per akun beban. rule_percent hanya untuk mode 'percent'.
create function public.set_allocation_rule(target_business uuid, target_account uuid, rule_mode text, rule_percent numeric default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  acc public.coa_accounts;
  r uuid;
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa mengatur pembagian biaya.' using errcode = '42501';
  end if;
  select * into acc from public.coa_accounts where id = target_account and business_id = target_business;
  if acc.id is null or acc.is_header or not acc.active or acc.account_type not in ('expense', 'cogs', 'other_expense') then
    raise exception 'Pilih akun beban yang aktif dan bukan judul.';
  end if;
  if rule_mode not in ('percent', 'share') then
    raise exception 'Cara bagi harus persen dari Revenue atau bagi saldo Pusat.';
  end if;
  if rule_mode = 'percent' and (rule_percent is null or rule_percent <= 0 or rule_percent > 100) then
    raise exception 'Isi persen lebih dari 0 sampai 100.';
  end if;
  insert into public.allocation_rules (business_id, account_id, mode, percent)
    values (target_business, target_account, rule_mode, case when rule_mode = 'percent' then round(rule_percent, 4) end)
    on conflict (business_id, account_id) do update set mode = excluded.mode, percent = excluded.percent
    returning id into r;
  return r;
end
$$;

create function public.remove_allocation_rule(target_business uuid, target_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa mengatur pembagian biaya.' using errcode = '42501';
  end if;
  delete from public.allocation_rules where business_id = target_business and account_id = target_account;
end
$$;

-- Membuat draf alokasi satu bulan yang sudah lewat. Draf lama bulan itu (belum diposting) diganti.
create function public.generate_allocation(target_business uuid, target_month date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  m date := date_trunc('month', target_month)::date;
  me date := (date_trunc('month', target_month) + interval '1 month' - interval '1 day')::date;
  pending integer;
  us uuid[];
  rs numeric[];
  hq uuid;
  rev_total numeric := 0;
  rule record;
  run uuid;
  i integer;
  last_i integer;
  amt numeric;
  v_base numeric;
  allocated numeric;
  n integer := 0;
  v_total numeric := 0;
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membagi biaya.' using errcode = '42501';
  end if;
  if target_month is null or m >= date_trunc('month', app.today())::date then
    raise exception 'Hanya bulan yang sudah lewat yang bisa dibagi.';
  end if;
  if exists (select 1 from public.allocation_runs where business_id = target_business and month = m and status = 'posted') then
    raise exception 'Pembagian biaya bulan % sudah diposting.', to_char(m, 'MM-YYYY');
  end if;
  select count(*) into pending from public.journal_drafts d
    where d.business_id = target_business and d.status in ('draft', 'failed')
      and d.journal_date >= m and d.journal_date <= me;
  if pending > 0 then
    raise exception 'Masih ada % draf jurnal bulan % yang belum diposting atau ditolak. Selesaikan dulu supaya Revenue lengkap.', pending, to_char(m, 'MM-YYYY');
  end if;
  select id into hq from public.ledger_units where business_id = target_business and kind = 'hq';

  select array_agg(u.id order by u.id), array_agg(coalesce(x.rev, 0) order by u.id) into us, rs
    from public.ledger_units u
    left join (
      select l.unit_id, sum(l.credit - l.debit) as rev
      from public.journal_lines l
      join public.journals j on j.id = l.journal_id
      join public.coa_accounts a on a.id = l.account_id
      where l.business_id = target_business and a.account_type = 'revenue' and j.journal_date >= m and j.journal_date <= me
      group by l.unit_id) x on x.unit_id = u.id
    where u.business_id = target_business and u.kind = 'outlet';
  if us is null then
    raise exception 'Usaha ini belum punya outlet.';
  end if;
  for i in 1..cardinality(us) loop
    if rs[i] > 0 then
      rev_total := rev_total + rs[i];
      last_i := i;
    end if;
  end loop;
  if rev_total <= 0 then
    raise exception 'Belum ada Revenue di buku bulan %. Posting Draf Jurnal penjualannya dulu.', to_char(m, 'MM-YYYY');
  end if;

  update public.allocation_runs set status = 'superseded'
    where business_id = target_business and month = m and status = 'draft';
  insert into public.allocation_runs (business_id, month, created_by) values (target_business, m, auth.uid()) returning id into run;

  for rule in select * from public.allocation_rules where business_id = target_business order by account_id loop
    if rule.mode = 'percent' then
      for i in 1..cardinality(us) loop
        if rs[i] > 0 then
          amt := round(rs[i] * rule.percent / 100, 2);
          if amt > 0 then
            insert into public.allocation_run_lines (run_id, business_id, account_id, unit_id, mode, percent, revenue, amount)
              values (run, target_business, rule.account_id, us[i], 'percent', rule.percent, rs[i], amt);
            v_total := v_total + amt;
            n := n + 1;
          end if;
        end if;
      end loop;
    else
      select coalesce(sum(l.debit - l.credit), 0) into v_base
        from public.journal_lines l join public.journals j on j.id = l.journal_id
        where l.business_id = target_business and l.unit_id = hq and l.account_id = rule.account_id
          and j.journal_date >= m and j.journal_date <= me;
      if v_base > 0 then
        allocated := 0;
        for i in 1..cardinality(us) loop
          if rs[i] > 0 then
            amt := case when i = last_i then v_base - allocated else round(v_base * rs[i] / rev_total, 2) end;
            allocated := allocated + amt;
            if amt > 0 then
              insert into public.allocation_run_lines (run_id, business_id, account_id, unit_id, mode, base, revenue, amount)
                values (run, target_business, rule.account_id, us[i], 'share', v_base, rs[i], amt);
              v_total := v_total + amt;
              n := n + 1;
            end if;
          end if;
        end loop;
      end if;
    end if;
  end loop;
  if n = 0 then
    raise exception 'Tidak ada yang dibagi: belum ada aturan, atau saldo beban Pusat bulan % nol.', to_char(m, 'MM-YYYY');
  end if;
  update public.allocation_runs set total = v_total where id = run;
  return run;
end
$$;

-- Memposting draf alokasi menjadi satu jurnal bertanggal akhir bulan.
create function public.post_allocation_run(target_run uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r public.allocation_runs;
  hq uuid;
  j uuid;
begin
  select * into r from public.allocation_runs where id = target_run for update;
  if r.id is null or not app.can_view_ledger(r.business_id) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa memposting pembagian biaya.' using errcode = '42501';
  end if;
  if r.status <> 'draft' then
    raise exception 'Draf ini sudah diproses.';
  end if;
  select id into hq from public.ledger_units where business_id = r.business_id and kind = 'hq';
  perform set_config('app.journal_source', 'allocation', true);
  j := app.post_journal_core(r.business_id, (r.month + interval '1 month' - interval '1 day')::date,
    'Pembagian biaya Pusat ' || to_char(r.month, 'MM-YYYY'), (
    select jsonb_agg(x.l) from (
      select jsonb_build_object('account_id', account_id, 'unit_id', unit_id, 'debit', amount) as l
        from public.allocation_run_lines where run_id = r.id
      union all
      select jsonb_build_object('account_id', account_id, 'unit_id', hq, 'credit', sum(amount))
        from public.allocation_run_lines where run_id = r.id group by account_id) x));
  perform set_config('app.journal_source', '', true);
  update public.allocation_runs set status = 'posted', journal_id = j, decided_by = auth.uid(), decided_at = now() where id = r.id;
  return j;
end
$$;

create function public.reject_allocation_run(target_run uuid, why text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.allocation_runs;
begin
  select * into r from public.allocation_runs where id = target_run for update;
  if r.id is null or not app.can_view_ledger(r.business_id) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa menolak pembagian biaya.' using errcode = '42501';
  end if;
  if r.status <> 'draft' then
    raise exception 'Draf ini sudah diproses.';
  end if;
  if btrim(coalesce(why, '')) = '' or char_length(why) > 280 then
    raise exception 'Isi alasan penolakan, maksimal 280 huruf.';
  end if;
  update public.allocation_runs set status = 'rejected', reason = btrim(why), decided_by = auth.uid(), decided_at = now() where id = r.id;
end
$$;

revoke all on function public.set_allocation_rule(uuid, uuid, text, numeric), public.remove_allocation_rule(uuid, uuid),
  public.generate_allocation(uuid, date), public.post_allocation_run(uuid), public.reject_allocation_run(uuid, text),
  public.trial_balance(uuid, uuid, date, date, integer, boolean) from public, anon;
grant execute on function public.set_allocation_rule(uuid, uuid, text, numeric), public.remove_allocation_rule(uuid, uuid),
  public.generate_allocation(uuid, date), public.post_allocation_run(uuid), public.reject_allocation_run(uuid, text),
  public.trial_balance(uuid, uuid, date, date, integer, boolean) to authenticated;
