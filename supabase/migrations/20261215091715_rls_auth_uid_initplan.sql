-- Saran Supabase (auth_rls_initplan): auth.uid() di policy dihitung sekali per query lewat
-- (select auth.uid()), bukan sekali per baris. Isi aturannya tidak berubah.

alter policy read on public.profiles
  using ((user_id = (select auth.uid())) or app.shares_business(user_id));
alter policy update_own on public.profiles
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
alter policy read on public.memberships
  using ((user_id = (select auth.uid())) or app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
alter policy read on public.membership_outlets
  using ((user_id = (select auth.uid())) or app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
alter policy read on public.member_permissions
  using ((user_id = (select auth.uid())) or app.has_role(business_id, array['owner']::public.member_role[]));
alter policy read_own on public.approver_pins
  using (user_id = (select auth.uid()));
