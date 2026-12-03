-- Wydajność listy ksiąg przy ~400 tys. wierszy (statement_timeout=8s dla roli authenticated).
create extension if not exists pg_trgm with schema extensions;

create index if not exists kw_ksiegi_kompletne_idx on public.kw_ksiegi (org_id) where status = 'kompletne';
create index if not exists kw_ksiegi_numer_trgm on public.kw_ksiegi using gin (numer extensions.gin_trgm_ops);
create index if not exists kw_ksiegi_wlasciciel_trgm on public.kw_ksiegi using gin (wlasciciel extensions.gin_trgm_ops);
create index if not exists kw_ksiegi_polozenie_trgm on public.kw_ksiegi using gin (polozenie extensions.gin_trgm_ops);
create index if not exists kw_ksiegi_wydzial_trgm on public.kw_ksiegi using gin (wydzial extensions.gin_trgm_ops);
create index if not exists kw_org_members_user_idx on public.kw_org_members (user_id, org_id);

-- RLS: lista organizacji użytkownika liczona raz na zapytanie (wcześniej kw_is_member() dla każdego wiersza)
alter policy kw_ksiegi_select on public.kw_ksiegi
  using (org_id in (select m.org_id from public.kw_org_members m where m.user_id = (select auth.uid())));
alter policy kw_ksiegi_update on public.kw_ksiegi
  using (org_id in (select m.org_id from public.kw_org_members m where m.user_id = (select auth.uid())));
alter policy kw_ksiegi_delete on public.kw_ksiegi
  using (org_id in (select m.org_id from public.kw_org_members m where m.user_id = (select auth.uid())));

analyze public.kw_ksiegi;
