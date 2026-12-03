-- Kolejność przeszukiwania: 0 priorytetowe, 1 puste (do_pobrania/częściowe), 2 zsynchronizowana (aktualna), 3 lokal (puste), 4 lokal (aktualna)
alter table public.kw_ksiegi add column if not exists kolejnosc smallint generated always as (
  case when priorytet is not null then 0
       when kw_lokalu then (case when status = 'kompletne_aktualne' then 4 else 3 end)
       when status = 'kompletne_aktualne' then 2
       else 1 end) stored;
create index if not exists kw_ksiegi_kolejnosc_idx on public.kw_ksiegi (kolejnosc, priorytet, created_at, numer) where status not in ('kompletne','nie_znaleziona');
