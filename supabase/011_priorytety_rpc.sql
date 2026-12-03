-- Edycja listy priorytetowej bez przepisywania całości (ekran „Priorytety”).
-- Istniejące kw_ustaw_priorytet (007) zostaje bez zmian – nadal zastępuje całą listę.

-- Przenosi księgę na miejsce księgi docelowej; przesuwa tylko zakres pomiędzy (odporne na luki w numeracji).
create or replace function public.kw_przesun_priorytet(p_org uuid, p_numer text, p_cel text) returns void
language plpgsql set search_path to 'public' as $$
declare px int; pc int;
begin
  if not public.kw_is_member(p_org) then raise exception 'forbidden' using errcode='42501'; end if;
  select priorytet into px from public.kw_ksiegi where org_id = p_org and numer = p_numer;
  select priorytet into pc from public.kw_ksiegi where org_id = p_org and numer = p_cel;
  if px is null or pc is null or px = pc then return; end if;
  if pc < px then
    update public.kw_ksiegi set priorytet = priorytet + 1 where org_id = p_org and priorytet >= pc and priorytet < px;
  else
    update public.kw_ksiegi set priorytet = priorytet - 1 where org_id = p_org and priorytet > px and priorytet <= pc;
  end if;
  update public.kw_ksiegi set priorytet = pc where org_id = p_org and numer = p_numer;
end $$;
revoke all on function public.kw_przesun_priorytet(uuid, text, text) from public, anon;
grant execute on function public.kw_przesun_priorytet(uuid, text, text) to authenticated;

-- Dopisuje numery na koniec listy (pomija już priorytetowe). Format numerów jak w kw_ustaw_priorytet.
create or replace function public.kw_dolacz_priorytet(p_org uuid, p_numery text[]) returns integer
language plpgsql set search_path to 'public' as $$
declare n int; mx int;
begin
  if not public.kw_is_member(p_org) then raise exception 'forbidden' using errcode='42501'; end if;
  select coalesce(max(priorytet), 0) into mx from public.kw_ksiegi where org_id = p_org;
  with src as (
    select t.ord,
           case when btrim(t.x) ~ '^[A-Za-z0-9]{4}/[0-9]{8}/[0-9]$' then upper(btrim(t.x))
                when length(regexp_replace(t.x, '\D', '', 'g')) between 1 and 8 then lpad(regexp_replace(t.x, '\D', '', 'g'), 8, '0')
           end as key
    from unnest(coalesce(p_numery, '{}'::text[])) with ordinality as t(x, ord)
  ), l as (select distinct on (key) key, ord from src where key is not null order by key, ord)
  update public.kw_ksiegi k set priorytet = mx + l.ord from l
  where k.org_id = p_org and k.priorytet is null and (k.numer = l.key or split_part(k.numer, '/', 2) = l.key);
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.kw_dolacz_priorytet(uuid, text[]) from public, anon;
grant execute on function public.kw_dolacz_priorytet(uuid, text[]) to authenticated;
