-- Tahap K2 (docs/instruksi-pos-v3.md): printer LAN per outlet untuk aplikasi Android.
-- Hanya outlet Mode Lengkap. Disimpan alamat IP jaringan lokal saja (port printer 9100):
-- satu printer struk per outlet dan satu printer per stall. Kosong berarti cetak lewat RawBT.

alter table public.outlets add column receipt_printer_ip text check (receipt_printer_ip ~
  '^(10(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}|(192\.168|172\.(1[6-9]|2[0-9]|3[01]))(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){2})$');
alter table public.stations add column printer_ip text check (printer_ip ~
  '^(10(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}|(192\.168|172\.(1[6-9]|2[0-9]|3[01]))(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){2})$');

-- Kolom printer tidak punya hak update untuk pengguna: hanya lewat fungsi ini, yang memeriksa
-- izin Kelola Perangkat, akses outlet, langganan POS, dan mode outlet.
-- station_ips: {"<id stall>": "<ip>"}; stall yang tidak disebut tidak berubah, "" mengosongkan.
create function public.set_outlet_printers(target_outlet uuid, receipt_ip text, station_ips jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.outlets;
  entry record;
begin
  select * into o from public.outlets where id = target_outlet;
  if not found or not (app.has_permission(o.business_id, 'manage_devices')
      and app.can_access_outlet(o.business_id, o.id) and app.has_product(o.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin mengatur printer outlet ini' using errcode = '42501';
  end if;
  if o.pos_mode <> 'full' then
    raise exception 'Printer LAN hanya untuk outlet Mode Lengkap' using errcode = '22023';
  end if;
  update public.outlets set receipt_printer_ip = nullif(btrim(coalesce(receipt_ip, '')), '') where id = o.id;
  for entry in select key, value from jsonb_each_text(coalesce(station_ips, '{}')) loop
    update public.stations set printer_ip = nullif(btrim(coalesce(entry.value, '')), '')
      where id = entry.key::uuid and outlet_id = o.id;
    if not found then
      raise exception 'Stall tidak ditemukan di outlet ini' using errcode = '22023';
    end if;
  end loop;
end
$$;

revoke all on function public.set_outlet_printers(uuid, text, jsonb) from public, anon;
grant execute on function public.set_outlet_printers(uuid, text, jsonb) to authenticated;
