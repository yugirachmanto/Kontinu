-- Baca invoice dengan AI: catatan pemakaian, batas harian per usaha, dan pengambilan key oleh server.
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  outlet_id uuid not null references public.outlets (id) on delete cascade,
  user_id uuid not null,
  file_path text not null,
  provider text,
  model text,
  tokens_in integer not null default 0 check (tokens_in >= 0),
  tokens_out integer not null default 0 check (tokens_out >= 0),
  cost_usd numeric(14, 6) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'ok', 'failed')),
  error text,
  created_at timestamptz not null default now()
);
create index on public.ai_usage (business_id, created_at);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated;

-- Tombol "Baca Otomatis" hanya tampil bila ada model utama yang penyedianya sudah disambungkan.
create function public.ai_read_available()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.ai_keys k where k.role = 'primary' and k.provider = 'openai')
$$;

-- Dipanggil sebagai pengguna: memeriksa izin, berkas, dan batas harian, lalu membuka satu catatan pemakaian.
create function public.start_invoice_read(target_outlet uuid, path text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid;
  today_count int;
  result uuid;
begin
  select o.business_id into biz from public.outlets o where o.id = target_outlet;
  if biz is null or not (app.has_permission(biz, 'verify_invoice') and app.can_access_outlet(biz, target_outlet)
      and app.has_product(biz, 'purchasing_inventory')) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if path is null or path not like biz || '/' || target_outlet || '/inv/%'
      or not exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = path) then
    raise exception 'Unggah foto atau PDF invoice dulu.';
  end if;
  -- Kunci per usaha supaya dua permintaan bersamaan tidak melewati batas.
  perform pg_advisory_xact_lock(hashtextextended('ai_usage:' || biz::text, 0));
  select count(*) into today_count from public.ai_usage u
    where u.business_id = biz and u.created_at >= (now() at time zone 'Asia/Jakarta')::date::timestamp at time zone 'Asia/Jakarta';
  if today_count >= 50 then
    raise exception 'Batas baca otomatis hari ini sudah tercapai. Isi manual dari fotonya.';
  end if;
  insert into public.ai_usage (business_id, outlet_id, user_id, file_path)
    values (biz, target_outlet, auth.uid(), path) returning id into result;
  return result;
end $$;

-- Hanya untuk server (kunci rahasia): model utama lalu cadangan, beserta key-nya.
create function public.ai_keys_for_read()
returns table (key_id uuid, provider text, model text, secret text)
language sql stable security definer set search_path = '' as $$
  select k.id, k.provider, k.model, s.decrypted_secret
  from public.ai_keys k join vault.decrypted_secrets s on s.id = k.secret_id
  where k.role is not null
  order by k.role = 'primary' desc
$$;

-- Hanya untuk server: menutup catatan pemakaian dengan token dan perkiraan biaya.
create function public.finish_invoice_read(usage_id uuid, key_id uuid, used_in integer, used_out integer, succeeded boolean, failure text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  k public.ai_keys;
begin
  select * into k from public.ai_keys a where a.id = key_id;
  update public.ai_usage u set
      provider = k.provider, model = k.model, tokens_in = greatest(coalesce(used_in, 0), 0), tokens_out = greatest(coalesce(used_out, 0), 0),
      cost_usd = round((greatest(coalesce(used_in, 0), 0) * coalesce(k.price_in, 0)
        + greatest(coalesce(used_out, 0), 0) * coalesce(k.price_out, 0)) / 1000000, 6),
      status = case when succeeded then 'ok' else 'failed' end,
      error = left(failure, 300)
    where u.id = usage_id and u.status = 'pending';
end $$;

revoke all on function public.ai_read_available(), public.start_invoice_read(uuid, text) from public, anon;
grant execute on function public.ai_read_available(), public.start_invoice_read(uuid, text) to authenticated;
revoke all on function public.ai_keys_for_read(), public.finish_invoice_read(uuid, uuid, integer, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function public.ai_keys_for_read(), public.finish_invoice_read(uuid, uuid, integer, integer, boolean, text) to service_role;
