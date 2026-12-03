-- Lista priorytetowa: kolejność pobierania (mniejszy numer = wcześniej), null = bez priorytetu.
alter table public.kw_ksiegi add column if not exists priorytet integer;
create index if not exists kw_ksiegi_priorytet_idx on public.kw_ksiegi (org_id, priorytet) where priorytet is not null;

-- Ustawia listę priorytetową (zastępuje poprzednią). Przyjmuje pełne numery (XXXX/00000000/X) lub same środkowe numery.
create or replace function public.kw_ustaw_priorytet(p_org uuid, p_numery text[]) returns integer
language plpgsql set search_path to 'public' as $$
declare n int;
begin
  if not public.kw_is_member(p_org) then raise exception 'forbidden' using errcode='42501'; end if;
  update public.kw_ksiegi set priorytet = null where org_id = p_org and priorytet is not null;
  with src as (
    select t.ord,
           case when btrim(t.x) ~ '^[A-Za-z0-9]{4}/[0-9]{8}/[0-9]$' then upper(btrim(t.x))
                when length(regexp_replace(t.x, '\D', '', 'g')) between 1 and 8 then lpad(regexp_replace(t.x, '\D', '', 'g'), 8, '0')
           end as key
    from unnest(coalesce(p_numery, '{}'::text[])) with ordinality as t(x, ord)
  ), l as (select distinct on (key) key, ord from src where key is not null order by key, ord)
  update public.kw_ksiegi k set priorytet = l.ord from l
  where k.org_id = p_org and (k.numer = l.key or split_part(k.numer, '/', 2) = l.key);
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.kw_ustaw_priorytet(uuid, text[]) from public, anon;
grant execute on function public.kw_ustaw_priorytet(uuid, text[]) to authenticated, service_role;
