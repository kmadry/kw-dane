# kw-dane

Zapis danych własnych ksiąg wieczystych (EUKW) do prywatnej bazy Supabase.

- `ekw-pobieracz.user.js` – skrypt Tampermonkey. Działa w Twojej przeglądarce na stronie
  przegladarka-ekw.ms.gov.pl: pobiera z bazy listę ksiąg bez kompletnych danych, a gdy sam
  przechodzisz przez księgę (wyszukanie → aktualna treść → Działy I-O, I-Sp, II, III, IV),
  wysyła widoczną treść do bazy. Nie wysyła własnych zapytań do EUKW (serwis ma ochronę przed botami).
- `supabase/001_kw_ksiegi.sql` – schemat: tabele z RLS bez polityk, dostęp wyłącznie przez funkcje RPC chronione tokenem.

## Konfiguracja
1. Wygeneruj token i jego hash (polecenie w nagłówku pliku SQL), uruchom SQL w swoim projekcie Supabase.
2. W skrypcie ustaw `SB_URL` i `SB_KEY` (klucz publishable) swojego projektu.
3. Na stronie EUKW kliknij w panelu „Token” i wklej token (zapisuje się tylko w Tampermonkey).

Tokenu nie commituj do repozytorium.
