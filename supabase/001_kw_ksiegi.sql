-- Schemat bazy na dane ksiąg wieczystych (Supabase / Postgres)
-- Przed uruchomieniem podmień <SHA256_TOKENU> na hash SHA-256 (hex) swojego tokenu:
--   python3 -c "import secrets,hashlib;t='kwk_'+secrets.token_urlsafe(32);print(t);print(hashlib.sha256(t.encode()).hexdigest())"

create table public.kw_ksiegi (
  numer text primary key check (numer ~ '^[A-Z0-9]{4}/[0-9]{8}/[0-9]$'),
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
  created_at timestamptz not null default now()
);
alter table public.kw_ksiegi enable row level security;

create table public.kw_config (key text primary key, value text not null);
alter table public.kw_config enable row level security;
insert into public.kw_config(key, value) values ('script_token_sha256', '<SHA256_TOKENU>');

create or replace function public.kw_check_token(p_token text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_token is null or encode(extensions.digest(convert_to(p_token,'UTF8'),'sha256'),'hex')
     is distinct from (select value from public.kw_config where key='script_token_sha256') then
    raise exception 'unauthorized' using errcode = '28000';
  end if;
end $$;

create or replace function public.kw_dodaj(p_token text, p_numery text[]) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  perform public.kw_check_token(p_token);
  insert into public.kw_ksiegi(numer)
    select distinct upper(btrim(x)) from unnest(p_numery) x
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.kw_kolejka(p_token text) returns setof text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.kw_check_token(p_token);
  return query select numer from public.kw_ksiegi where status <> 'kompletne' order by created_at, numer;
end $$;

create or replace function public.kw_zapisz(p_token text, p_numer text, p_naglowek jsonb, p_dzial text, p_tekst text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare b public.kw_ksiegi; st text;
begin
  perform public.kw_check_token(p_token);
  insert into public.kw_ksiegi(numer) values (upper(p_numer)) on conflict do nothing;
  if p_naglowek is not null then
    update public.kw_ksiegi set
      typ = p_naglowek->>'typ', wydzial = p_naglowek->>'wydzial',
      data_zapisania = p_naglowek->>'data_zapisania', data_zamkniecia = p_naglowek->>'data_zamkniecia',
      polozenie = p_naglowek->>'polozenie', wlasciciel = p_naglowek->>'wlasciciel'
    where numer = upper(p_numer);
  end if;
  if p_dzial is not null and p_dzial in ('Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV') then
    update public.kw_ksiegi set dzialy = dzialy || jsonb_build_object(p_dzial, p_tekst) where numer = upper(p_numer);
  end if;
  select * into b from public.kw_ksiegi where numer = upper(p_numer);
  st := case
    when b.typ is not null and b.dzialy ?& array['Dział I-O','Dział I-Sp','Dział II','Dział III','Dział IV'] then 'kompletne'
    when b.typ is not null or b.dzialy <> '{}'::jsonb then 'czesciowe'
    else 'do_pobrania' end;
  update public.kw_ksiegi set status = st, pobrano_at = now() where numer = upper(p_numer);
  return st;
end $$;

revoke all on function public.kw_check_token(text) from public, anon, authenticated;
revoke all on function public.kw_dodaj(text, text[]) from public;
revoke all on function public.kw_kolejka(text) from public;
revoke all on function public.kw_zapisz(text, text, jsonb, text, text) from public;
grant execute on function public.kw_dodaj(text, text[]) to anon, authenticated;
grant execute on function public.kw_kolejka(text) to anon, authenticated;
grant execute on function public.kw_zapisz(text, text, jsonb, text, text) to anon, authenticated;
