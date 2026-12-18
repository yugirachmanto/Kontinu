-- Tahap I1, permintaan pemilik: nama satuan selalu huruf besar (GRAM, KG, PCS, ...). Diketik huruf
-- kecil pun otomatis jadi huruf besar, dari layar, impor Excel, maupun satuan bawaan.

create function app.upper_uom_name()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.name := upper(btrim(new.name));
  return new;
end
$$;

-- Nama "a_" agar berjalan sebelum trigger lain di tabel ini (trigger dijalankan urut nama).
create trigger a_upper_name before insert or update of name on public.uoms
  for each row execute function app.upper_uom_name();

revoke all on function app.upper_uom_name() from public, anon, authenticated;

-- Satuan yang sudah ada.
update public.uoms set name = upper(btrim(name)) where name <> upper(btrim(name));
