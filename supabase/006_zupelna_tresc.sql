-- Przejście z „aktualnej” na „zupełną” treść KW.
--  * status 'kompletne_aktualne' = komplet danych pobrany z widoku AKTUALNEJ treści (stary tryb) – nadal w kolejce do pobrania zupełnej;
--  * status 'kompletne'           = komplet w widoku ZUPEŁNEJ treści (okładka + 5 działów);
--  * kolumna zupelne              = które części zostały pobrane w trybie zupełnym.
alter table public.kw_ksiegi add column if not exists zupelne text[] not null default '{}';

alter table public.kw_ksiegi drop constraint kw_ksiegi_status_check;
alter table public.kw_ksiegi add constraint kw_ksiegi_status_check
  check (status = any (array['do_pobrania','czesciowe','kompletne_aktualne','kompletne','nie_znaleziona']));

-- dotychczasowe „kompletne” powstały z aktualnej treści
update public.kw_ksiegi set status = 'kompletne_aktualne' where status = 'kompletne';

drop function public.kw_zapisz(text, jsonb, text, text);
create function public.kw_zapisz(p_numer text, p_naglowek jsonb, p_dzial text, p_tekst text, p_tryb text default 'aktualna')
returns text language plpgsql set search_path to 'public' as $$
declare
  n text := upper(btrim(p_numer)); cnt int;
  wszystkie constant text[] := array['Okładka','Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV'];
  piec      constant text[] := array['Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV'];
begin
  if auth.uid() is null then raise exception 'unauthorized' using errcode='28000'; end if;
  select count(*) into cnt from public.kw_ksiegi where numer = n;
  if cnt = 0 then return 'nieznana'; end if;
  if p_naglowek is not null then
    update public.kw_ksiegi set typ = p_naglowek->>'typ', wydzial = p_naglowek->>'wydzial',
      data_zapisania = p_naglowek->>'data_zapisania', data_zamkniecia = p_naglowek->>'data_zamkniecia',
      polozenie = p_naglowek->>'polozenie', wlasciciel = p_naglowek->>'wlasciciel'
    where numer = n;
  end if;
  if p_dzial = any(wszystkie) then
    update public.kw_ksiegi set
      dzialy  = dzialy || jsonb_build_object(p_dzial, p_tekst),
      zupelne = case when p_tryb = 'zupelna' then array(select distinct x from unnest(zupelne || p_dzial) x)
                     else array_remove(zupelne, p_dzial) end
    where numer = n;
  end if;
  update public.kw_ksiegi b set pobrano_at = now(), status = case
      when b.typ is not null and b.zupelne @> wszystkie then 'kompletne'
      when b.typ is not null and b.dzialy ?& piec then 'kompletne_aktualne'
      when b.typ is not null or b.dzialy <> '{}'::jsonb then 'czesciowe'
      else 'do_pobrania' end
    where numer = n;
  return (select case when bool_and(status = 'kompletne') then 'kompletne' else 'czesciowe' end from public.kw_ksiegi where numer = n);
end $$;
revoke all on function public.kw_zapisz(text, jsonb, text, text, text) from public, anon;
grant execute on function public.kw_zapisz(text, jsonb, text, text, text) to authenticated, service_role;

-- „Odśwież” czyści też informację o pobranych częściach zupełnych
create or replace function public.kw_oznacz_do_odswiezenia(p_org uuid, p_numery text[] default null) returns integer
language plpgsql set search_path to 'public' as $$
declare n int;
begin
  if not public.kw_is_member(p_org) then raise exception 'forbidden' using errcode='42501'; end if;
  update public.kw_ksiegi set
    poprzednie = jsonb_build_object('pobrano_at', pobrano_at, 'typ', typ, 'wydzial', wydzial, 'polozenie', polozenie, 'wlasciciel', wlasciciel, 'dzialy', dzialy),
    dzialy = '{}'::jsonb, zupelne = '{}', typ = null, status = 'do_pobrania'
  where org_id = p_org and status <> 'do_pobrania' and (p_numery is null or numer = any(p_numery));
  get diagnostics n = row_count;
  return n;
end $$;

-- licznik „zsynchronizowane (aktualna treść)” w panelu – jak kw_ksiegi_kompletne_idx z 005_wydajnosc_listy.sql
create index if not exists kw_ksiegi_kompletne_aktualne_idx on public.kw_ksiegi (org_id) where status = 'kompletne_aktualne';
