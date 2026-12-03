# kw-dane

Zapis danych własnych ksiąg wieczystych (EUKW) do prywatnej bazy Supabase, osobno dla każdego użytkownika.

- `web/` – aplikacja Next.js (logowanie, organizacje/wspólne projekty, lista KW, kod parowania) + `web/public/ekw.user.js` – skrypt Tampermonkey (jeden dla wszystkich, parowany jednorazowym kodem).
  odnawia się sama). Skrypt pobiera z bazy księgi bez kompletnych danych, odświeża kolejkę przy
  każdym załadowaniu strony i co 3 minuty, a gdy sam przechodzisz przez księgę (wyszukanie → aktualna
  treść → Działy I-O, I-Sp, II, III, IV), wysyła widoczną treść do bazy. Nie wysyła własnych zapytań
  do EUKW (serwis ma ochronę przed botami).
- `supabase/001_kw_ksiegi.sql` – schemat: tabela z RLS (każdy widzi tylko swoje wiersze), brak dostępu dla `anon`.

## Konfiguracja
1. Uruchom SQL w projekcie Supabase.
2. W skrypcie ustaw `SB_URL` i `SB_KEY` (klucz publishable – jest publiczny z założenia, dane chroni logowanie i RLS).
3. W Supabase → Authentication ustaw, czy rejestracja jest otwarta i czy wymaga potwierdzenia e-mail.

Do repo nie commituj haseł ani kluczy `service_role`.

## Architektura
- Baza: Supabase (tabele `kw_organizations`, `kw_org_members`, `kw_ksiegi`, `kw_pairings`; RLS po członkostwie w organizacji).
- Funkcja brzegowa `kw-pair` wymienia jednorazowy kod z aplikacji na sesję użytkownika dla skryptu.
- Aplikacja www na Vercelu: katalog główny `web/`. Zmienne (opcjonalne, domyślnie wartości publiczne w kodzie): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_KEY`.

## Panel (ekrany)
`/` Przegląd · `/ksiegi` · `/priorytety` · `/dziennik` · `/skrypt` · `/ustawienia`. Ustawienia automatu, wyglądu i zapisane widoki są w tabeli `kw_ustawienia` (per organizacja; migracja `supabase/010`). Skrypt czyta je przez RPC `kw_ustawienia_skryptu` i przycina do twardych granic. Pliki `web/public/tools/*` to kopie `tools/*` (utrzymuj zgodne).
