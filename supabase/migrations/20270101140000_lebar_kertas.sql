-- Lebar kertas thermal 58 atau 80 mm per printer: struk per outlet, tiket dapur per stall.
-- Diatur di tab Printer, jadi hanya outlet Mode Lengkap (keputusan K2).

alter table public.outlets add column receipt_paper_mm smallint not null default 58 check (receipt_paper_mm in (58, 80));
alter table public.stations add column paper_mm smallint not null default 58 check (paper_mm in (58, 80));

-- Parameter baru punya bawaan, jadi aplikasi versi lama yang mengirim tiga parameter tetap jalan.
drop function public.set_outlet_printers(uuid, text, jsonb);

-- station_ips: {"<id stall>": "<ip>"}; station_papers: {"<id stall>": 58 | 80}.
-- Stall yang tidak disebut tidak berubah, "" mengosongkan alamat; receipt_paper null berarti tetap.
create function public.set_outlet_printers(target_outlet uuid, receipt_ip text, station_ips jsonb default '{}',
  receipt_paper integer default null, station_papers jsonb default '{}')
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
  update public.outlets set receipt_paper_mm = coalesce(receipt_paper, receipt_paper_mm) where id = o.id;
  for entry in select key, value from jsonb_each_text(coalesce(station_papers, '{}')) loop
    update public.stations set paper_mm = entry.value::smallint where id = entry.key::uuid and outlet_id = o.id;
    if not found then
      raise exception 'Stall tidak ditemukan di outlet ini' using errcode = '22023';
    end if;
  end loop;
end
$$;

revoke all on function public.set_outlet_printers(uuid, text, jsonb, integer, jsonb) from public, anon;
grant execute on function public.set_outlet_printers(uuid, text, jsonb, integer, jsonb) to authenticated;
