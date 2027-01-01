-- Yang boleh membaca invoice (termasuk pemegang Bayar Vendor) juga membaca vendornya,
-- supaya layar invoice tidak menampilkan nama vendor kosong.
drop policy read on public.vendors;
create policy read on public.vendors for select to authenticated
  using (app.can_view_requests(business_id) or app.can_view_orders(business_id)
    or app.can_view_receipts(business_id) or app.can_view_invoices(business_id));
