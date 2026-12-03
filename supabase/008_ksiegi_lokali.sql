-- KW lokali: księgi wykryte w treści budynku (Dział II „Wyodrębniony lokal / Numer księgi”, Dział I-O „Informacja o wyodrębnionych lokalach”)
-- oraz księgi o typie „LOKAL…”. Mają najniższy priorytet w kolejce pobierania.
alter table public.kw_ksiegi add column if not exists kw_lokalu boolean not null default false;
alter table public.kw_ksiegi add column if not exists budynek_kw text;
create index if not exists kw_ksiegi_lokalu_idx on public.kw_ksiegi (org_id) where kw_lokalu;

create or replace function public.kw_wykryj_lokale() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare io text; sec text;
begin
  if new.typ is not null and new.typ ~* 'lokal' and not new.kw_lokalu then
    update public.kw_ksiegi set kw_lokalu = true where org_id = new.org_id and numer = new.numer;
  end if;
  if new.dzialy is null or new.dzialy = '{}'::jsonb then return new; end if;
  io := coalesce(new.dzialy->>'Dział I-O', '');
  sec := coalesce(substring(io from 'wyodrębnionych lokalach(.*?)Komentarz do migracji'), left(substring(io from 'wyodrębnionych lokalach(.*)'), 4000), '');
  update public.kw_ksiegi k set kw_lokalu = true, budynek_kw = coalesce(k.budynek_kw, new.numer)
  where k.org_id = new.org_id and k.numer <> new.numer
    and k.numer in (
      select upper(m[1]) || '/' || m[2] || '/' || m[3]
      from regexp_matches(coalesce(new.dzialy->>'Dział II', '') , 'Wyodrębniony lokal[^A-Z0-9]{1,24}Numer księgi[^A-Z0-9]{1,24}([A-Z0-9]{4}) / ([0-9]{8}) / ([0-9])', 'g') m
      union
      select upper(m[1]) || '/' || m[2] || '/' || m[3]
      from regexp_matches(sec, '([A-Z0-9]{4}) / ([0-9]{8}) / ([0-9])', 'g') m
    );
  return new;
end $$;

drop trigger if exists kw_wykryj_lokale_trg on public.kw_ksiegi;
create trigger kw_wykryj_lokale_trg after insert or update of dzialy, typ on public.kw_ksiegi
  for each row execute function public.kw_wykryj_lokale();

-- uzupełnienie dla już pobranych ksiąg
update public.kw_ksiegi set dzialy = dzialy where dzialy <> '{}'::jsonb;
