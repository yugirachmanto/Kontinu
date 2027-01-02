-- Sambungan AI milik platform (untuk baca invoice). Key disimpan di Supabase Vault (terenkripsi);
-- tabel ini hanya menyimpan penunjuk dan 4 karakter terakhir. Hanya super admin, lewat fungsi.
create table public.ai_keys (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('anthropic', 'openai', 'gemini')),
  label text not null check (char_length(label) between 1 and 60),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,100}$'),
  -- Harga dalam USD per 1 juta token, untuk perkiraan biaya.
  price_in numeric(12, 4) not null check (price_in >= 0),
  price_out numeric(12, 4) not null check (price_out >= 0),
  secret_id uuid not null,
  last4 text not null,
  role text check (role in ('primary', 'backup')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ai_keys_role on public.ai_keys (role) where role is not null;
alter table public.ai_keys enable row level security;
revoke all on public.ai_keys from public, anon, authenticated;

create function app.require_platform_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
end $$;

create function public.admin_ai_keys()
returns table (id uuid, provider text, label text, model text, price_in numeric, price_out numeric, last4 text, role text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return query select k.id, k.provider, k.label, k.model, k.price_in, k.price_out, k.last4, k.role
    from public.ai_keys k order by k.role = 'primary' desc nulls last, k.role = 'backup' desc nulls last, k.created_at;
end $$;

-- target kosong = sambungan baru. Saat mengubah, api_key kosong = key lama dipertahankan.
create function public.admin_save_ai_key(
  target uuid, provider text, label text, model text, price_in numeric, price_out numeric, api_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  old public.ai_keys;
  clean_label text := btrim(coalesce(label, ''));
  clean_model text := btrim(coalesce(model, ''));
  secret text := nullif(btrim(coalesce(api_key, '')), '');
  stored uuid;
  result uuid;
begin
  perform app.require_platform_admin();
  if provider is null or provider not in ('anthropic', 'openai', 'gemini') then
    raise exception 'Pilih penyedia.';
  end if;
  if char_length(clean_label) not between 1 and 60 then
    raise exception 'Nama sambungan diisi 1 sampai 60 karakter.';
  end if;
  if clean_model !~ '^[A-Za-z0-9._:/-]{1,100}$' then
    raise exception 'Nama model hanya huruf, angka, titik, dan tanda hubung, tanpa spasi.';
  end if;
  if price_in is null or price_out is null or price_in < 0 or price_out < 0 or price_in > 10000 or price_out > 10000 then
    raise exception 'Isi harga token masuk dan keluar (USD per 1 juta token).';
  end if;
  if secret is not null and (char_length(secret) not between 20 and 500 or secret ~ '\s') then
    raise exception 'API key tidak terlihat benar. Tempel ulang tanpa spasi.';
  end if;
  if target is not null then
    select * into old from public.ai_keys k where k.id = target for update;
    if not found then
      raise exception 'Sambungan tidak ditemukan.';
    end if;
  end if;
  if secret is null and (target is null or old.provider <> provider) then
    raise exception 'Tempel API key.';
  end if;

  if target is null then
    stored := vault.create_secret(secret);
    insert into public.ai_keys (provider, label, model, price_in, price_out, secret_id, last4)
      values (provider, clean_label, clean_model, price_in, price_out, stored, right(secret, 4))
      returning ai_keys.id into result;
  else
    if secret is not null then
      perform vault.update_secret(old.secret_id, secret);
    end if;
    update public.ai_keys k set provider = admin_save_ai_key.provider, label = clean_label, model = clean_model,
        price_in = admin_save_ai_key.price_in, price_out = admin_save_ai_key.price_out,
        last4 = coalesce(right(secret, 4), k.last4), updated_at = now()
      where k.id = target;
    result := target;
  end if;
  return result;
end $$;

-- Jadikan utama/cadangan, atau lepas (new_role kosong). Pemegang peran lama dilepas.
create function public.admin_set_ai_role(target uuid, new_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  if new_role is not null and new_role not in ('primary', 'backup') then
    raise exception 'Peran tidak dikenal.';
  end if;
  perform 1 from public.ai_keys k where k.id = target for update;
  if not found then
    raise exception 'Sambungan tidak ditemukan.';
  end if;
  update public.ai_keys k set role = null, updated_at = now() where k.role = new_role and k.id <> target;
  update public.ai_keys k set role = new_role, updated_at = now() where k.id = target;
end $$;

create function public.admin_delete_ai_key(target uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  gone uuid;
begin
  perform app.require_platform_admin();
  delete from public.ai_keys k where k.id = target returning k.secret_id into gone;
  if gone is null then
    raise exception 'Sambungan tidak ditemukan.';
  end if;
  delete from vault.secrets s where s.id = gone;
end $$;

revoke execute on function app.require_platform_admin() from public, anon, authenticated;
revoke all on function public.admin_ai_keys(), public.admin_save_ai_key(uuid, text, text, text, numeric, numeric, text),
  public.admin_set_ai_role(uuid, text), public.admin_delete_ai_key(uuid) from public, anon;
grant execute on function public.admin_ai_keys(), public.admin_save_ai_key(uuid, text, text, text, numeric, numeric, text),
  public.admin_set_ai_role(uuid, text), public.admin_delete_ai_key(uuid) to authenticated;
