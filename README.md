# kw-dane

Zapis danych własnych ksiąg wieczystych (EUKW) do prywatnej bazy Supabase, osobno dla każdego użytkownika.

- `ekw-pobieracz.user.js` – skrypt Tampermonkey. Logujesz się w panelu e-mailem i hasłem (raz; sesja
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
