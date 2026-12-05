-- Limit dobowy usunięty: limit_dzienny = 0 oznacza brak limitu (domyślnie). Odstęp między księgami i przerwy nadal obowiązują.
alter table public.kw_ustawienia drop constraint if exists kw_ustawienia_limit_dzienny_check;
alter table public.kw_ustawienia add constraint kw_ustawienia_limit_dzienny_check check (limit_dzienny between 0 and 32000);
alter table public.kw_ustawienia alter column limit_dzienny set default 0;

create or replace function public.kw_ustawienia_skryptu() returns jsonb
language sql stable set search_path to 'public' as $$
  with o as (
    select g.id from public.kw_organizations g
    join public.kw_org_members m on m.org_id = g.id and m.user_id = (select auth.uid())
    order by g.created_at limit 1
  )
  select jsonb_build_object(
    'org_id', o.id,
    'limit_dzienny', coalesce(u.limit_dzienny, 0), 'przerwa_co', coalesce(u.przerwa_co, 10),
    'przerwa_min_s', coalesce(u.przerwa_min_s, 180), 'przerwa_max_s', coalesce(u.przerwa_max_s, 360),
    'odstep_min_s', coalesce(u.odstep_min_s, 30), 'odstep_max_s', coalesce(u.odstep_max_s, 90),
    'tylko_priorytetowe', coalesce(u.tylko_priorytetowe, false),
    'okno_aktywne', coalesce(u.okno_aktywne, false), 'okno_od', coalesce(u.okno_od, 8), 'okno_do', coalesce(u.okno_do, 20),
    'kolejnosc_grupy', to_jsonb(coalesce(u.kolejnosc_grupy, '{0,1,2,3,4}'::smallint[])))
  from o left join public.kw_ustawienia u on u.org_id = o.id;
$$;
