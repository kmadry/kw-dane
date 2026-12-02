-- Schemat: księgi wieczyste per użytkownik (Supabase Auth + RLS)
create table public.kw_ksiegi (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  numer text not null check (numer ~ '^[A-Z0-9]{4}/[0-9]{8}/[0-9]$'),
  etykieta text,
  typ text,
  wydzial text,
  data_zapisania text,
  data_zamkniecia text,
  polozenie text,
  wlasciciel text,
  dzialy jsonb not null default '{}'::jsonb,
  status text not null default 'do_pobrania' check (status in ('do_pobrania','czesciowe','kompletne')),
  pobrano_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, numer)
);
alter table public.kw_ksiegi enable row level security;
revoke all on table public.kw_ksiegi from anon, public;
grant select, insert, update, delete on table public.kw_ksiegi to authenticated;

create policy kw_ksiegi_select on public.kw_ksiegi for select to authenticated using (user_id = (select auth.uid()));
create policy kw_ksiegi_insert on public.kw_ksiegi for insert to authenticated with check (user_id = (select auth.uid()));
create policy kw_ksiegi_update on public.kw_ksiegi for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy kw_ksiegi_delete on public.kw_ksiegi for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.kw_zapisz(p_numer text, p_naglowek jsonb, p_dzial text, p_tekst text) returns text
language plpgsql security invoker set search_path = public as $$
declare b public.kw_ksiegi; st text; n text := upper(btrim(p_numer));
begin
  if auth.uid() is null then raise exception 'unauthorized' using errcode = '28000'; end if;
  insert into public.kw_ksiegi(numer) values (n) on conflict do nothing;
  if p_naglowek is not null then
    update public.kw_ksiegi set
      typ = p_naglowek->>'typ', wydzial = p_naglowek->>'wydzial',
      data_zapisania = p_naglowek->>'data_zapisania', data_zamkniecia = p_naglowek->>'data_zamkniecia',
      polozenie = p_naglowek->>'polozenie', wlasciciel = p_naglowek->>'wlasciciel'
    where numer = n and user_id = auth.uid();
  end if;
  if p_dzial in ('Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV') then
    update public.kw_ksiegi set dzialy = dzialy || jsonb_build_object(p_dzial, p_tekst) where numer = n and user_id = auth.uid();
  end if;
  select * into b from public.kw_ksiegi where numer = n and user_id = auth.uid();
  st := case
    when b.typ is not null and b.dzialy ?& array['Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV'] then 'kompletne'
    when b.typ is not null or b.dzialy <> '{}'::jsonb then 'czesciowe'
    else 'do_pobrania' end;
  update public.kw_ksiegi set status = st, pobrano_at = now() where numer = n and user_id = auth.uid();
  return st;
end $$;
revoke all on function public.kw_zapisz(text, jsonb, text, text) from public, anon;
grant execute on function public.kw_zapisz(text, jsonb, text, text) to authenticated;

-- (migracje 002+ zostały zastosowane bezpośrednio: organizacje, kody parowania, lista dozwolonych e-maili
--  kw_allowed_emails ograniczająca kw_create_org; zob. historia migracji w projekcie Supabase)
