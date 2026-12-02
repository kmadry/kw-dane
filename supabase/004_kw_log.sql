-- Dziennik zdarzeń skryptu EKW (ruchy automatu, blokady, limity) – per użytkownik, RLS.
create table public.kw_log (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id bigint generated always as identity primary key,
  t timestamptz not null,
  type text not null,
  detail text not null default '',
  n int not null default 0,
  ver text,
  unique (user_id, t, type, detail)
);
create index kw_log_user_t on public.kw_log (user_id, t desc);
alter table public.kw_log enable row level security;
revoke all on table public.kw_log from anon, public;
grant select, insert, delete on table public.kw_log to authenticated;
create policy kw_log_select on public.kw_log for select to authenticated using (user_id = (select auth.uid()));
create policy kw_log_insert on public.kw_log for insert to authenticated with check (user_id = (select auth.uid()));
create policy kw_log_delete on public.kw_log for delete to authenticated using (user_id = (select auth.uid()));
