-- Ustawienia panelu i skryptu, per organizacja (zamiast stałych w kodzie).
-- Zakresy limitów mają twarde granice (CHECK) – ustawienie z panelu nie może poluzować bezpieczników skryptu
-- poza wartościami domyślnymi z wersji 5.19.0 (300 ksiąg/dobę, przerwa co 10, odstęp >= 30 s, przerwa >= 3 min).
-- Wymaga funkcji public.kw_is_member(uuid) (używana już w 006/007).
create table if not exists public.kw_ustawienia (
  org_id uuid primary key references public.kw_organizations(id) on delete cascade,
  -- automat (czytane przez skrypt)
  limit_dzienny      smallint not null default 300 check (limit_dzienny between 1 and 300),
  przerwa_co         smallint not null default 10  check (przerwa_co between 1 and 10),
  przerwa_min_s      integer  not null default 180 check (przerwa_min_s between 180 and 7200),
  przerwa_max_s      integer  not null default 360 check (przerwa_max_s between 180 and 7200),
  odstep_min_s       integer  not null default 30  check (odstep_min_s between 30 and 3600),
  odstep_max_s       integer  not null default 90  check (odstep_max_s between 30 and 3600),
  tylko_priorytetowe boolean  not null default false,
  okno_aktywne       boolean  not null default false,
  okno_od            smallint not null default 8  check (okno_od between 0 and 23),   -- godzina (czas lokalny przeglądarki), włącznie
  okno_do            smallint not null default 20 check (okno_do between 0 and 24),   -- godzina, wyłącznie; od > do = okno przez północ
  -- kolejność pobierania: grupy kolumny kolejnosc (0 priorytet, 1 puste, 2 aktualna, 3 lokal-puste, 4 lokal-aktualna); brak grupy = pomijana
  kolejnosc_grupy    smallint[] not null default '{0,1,2,3,4}' check (cardinality(kolejnosc_grupy) between 1 and 5 and kolejnosc_grupy <@ '{0,1,2,3,4}'),
  -- wygląd panelu i zapisane widoki (tylko panel)
  wyglad  jsonb not null default '{}'::jsonb check (jsonb_typeof(wyglad) = 'object'),   -- {motyw, gestosc, kolumny[]}
  widoki  jsonb not null default '[]'::jsonb check (jsonb_typeof(widoki) = 'array' and jsonb_array_length(widoki) <= 30),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  check (przerwa_max_s >= przerwa_min_s),
  check (odstep_max_s >= odstep_min_s)
);
alter table public.kw_ustawienia enable row level security;
revoke all on table public.kw_ustawienia from anon, public;
grant select, insert, update on table public.kw_ustawienia to authenticated;
create policy kw_ustawienia_select on public.kw_ustawienia for select to authenticated using (public.kw_is_member(org_id));
create policy kw_ustawienia_insert on public.kw_ustawienia for insert to authenticated with check (public.kw_is_member(org_id));
create policy kw_ustawienia_update on public.kw_ustawienia for update to authenticated using (public.kw_is_member(org_id)) with check (public.kw_is_member(org_id));

-- Skrypt Tampermonkey czyta ustawienia pierwszej organizacji użytkownika (wg kw_organizations.created_at, jak panel).
-- Brak wiersza = wartości domyślne (zwracamy domyślny obiekt, więc skrypt nie musi znać wartości).
create or replace function public.kw_ustawienia_skryptu() returns jsonb
language sql stable set search_path to 'public' as $$
  with o as (
    select g.id from public.kw_organizations g
    join public.kw_org_members m on m.org_id = g.id and m.user_id = (select auth.uid())
    order by g.created_at limit 1
  )
  select jsonb_build_object(
    'org_id', o.id,
    'limit_dzienny', coalesce(u.limit_dzienny, 300), 'przerwa_co', coalesce(u.przerwa_co, 10),
    'przerwa_min_s', coalesce(u.przerwa_min_s, 180), 'przerwa_max_s', coalesce(u.przerwa_max_s, 360),
    'odstep_min_s', coalesce(u.odstep_min_s, 30), 'odstep_max_s', coalesce(u.odstep_max_s, 90),
    'tylko_priorytetowe', coalesce(u.tylko_priorytetowe, false),
    'okno_aktywne', coalesce(u.okno_aktywne, false), 'okno_od', coalesce(u.okno_od, 8), 'okno_do', coalesce(u.okno_do, 20),
    'kolejnosc_grupy', to_jsonb(coalesce(u.kolejnosc_grupy, '{0,1,2,3,4}'::smallint[])))
  from o left join public.kw_ustawienia u on u.org_id = o.id;
$$;
revoke all on function public.kw_ustawienia_skryptu() from public, anon;
grant execute on function public.kw_ustawienia_skryptu() to authenticated;

-- Wydajność przy ~400 tys. ksiąg
create index if not exists kw_ksiegi_org_status_idx on public.kw_ksiegi (org_id, status);
create index if not exists kw_ksiegi_org_kolejnosc_numer_idx on public.kw_ksiegi (org_id, kolejnosc, numer);
create index if not exists kw_ksiegi_org_pobrano_idx on public.kw_ksiegi (org_id, pobrano_at desc) where pobrano_at is not null;
create index if not exists kw_log_user_type_t on public.kw_log (user_id, type, t desc);

-- Liczniki dla Przeglądu w jednym wywołaniu (zamiast 5+ zapytań count): status x (priorytet / pozostałe) + dziś.
create or replace function public.kw_statystyki(p_org uuid) returns jsonb
language plpgsql stable set search_path to 'public' as $$
declare r jsonb;
begin
  if not public.kw_is_member(p_org) then raise exception 'forbidden' using errcode='42501'; end if;
  select jsonb_build_object(
    'wg_statusu', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.kw_ksiegi where org_id = p_org group by status) s), '{}'),
    'priorytet_wg_statusu', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.kw_ksiegi where org_id = p_org and priorytet is not null group by status) s), '{}'),
    'lokale', (select count(*) from public.kw_ksiegi where org_id = p_org and kw_lokalu),
    'dzis', (select count(*) from public.kw_ksiegi where org_id = p_org and pobrano_at >= date_trunc('day', now()))
  ) into r;
  return r;
end $$;
revoke all on function public.kw_statystyki(uuid) from public, anon;
grant execute on function public.kw_statystyki(uuid) to authenticated;
