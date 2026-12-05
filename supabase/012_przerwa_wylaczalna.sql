-- przerwa_co = 0 oznacza brak dłuższych przerw (odstęp między księgami nadal obowiązuje)
alter table public.kw_ustawienia drop constraint if exists kw_ustawienia_przerwa_co_check;
alter table public.kw_ustawienia add constraint kw_ustawienia_przerwa_co_check check (przerwa_co between 0 and 10);
