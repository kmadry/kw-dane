-- Status 'nie_znaleziona': EKW zwraca „Księga o numerze ... nie została odnaleziona.” (zastosowane w projekcie jako migracja kw_status_nie_znaleziona)
alter table public.kw_ksiegi drop constraint kw_ksiegi_status_check;
alter table public.kw_ksiegi add constraint kw_ksiegi_status_check check (status = any (array['do_pobrania','czesciowe','kompletne','nie_znaleziona']));

create or replace function public.kw_oznacz_nieznaleziona(p_numer text) returns text
language plpgsql set search_path = public as $$
declare n text := upper(btrim(p_numer)); cnt int;
begin
  if auth.uid() is null then raise exception 'unauthorized' using errcode='28000'; end if;
  update public.kw_ksiegi set status = 'nie_znaleziona', pobrano_at = now() where numer = n;
  get diagnostics cnt = row_count;
  if cnt = 0 then return 'nieznana'; end if;
  return 'nie_znaleziona';
end $$;
revoke all on function public.kw_oznacz_nieznaleziona(text) from public, anon;
grant execute on function public.kw_oznacz_nieznaleziona(text) to authenticated;
