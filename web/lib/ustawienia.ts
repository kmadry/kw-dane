import { supabase } from './supabase';

export type Widok = { nazwa: string; q: string; status: string; prio: string; lokal: string; sort: string; asc: boolean };
export type Wyglad = { motyw?: 'auto' | 'jasny' | 'ciemny'; gestosc?: 'normalna' | 'zwarta'; kolumny?: string[] };
export type Ustawienia = {
  org_id: string;
  limit_dzienny: number; przerwa_co: number; przerwa_min_s: number; przerwa_max_s: number;
  odstep_min_s: number; odstep_max_s: number; tylko_priorytetowe: boolean;
  okno_aktywne: boolean; okno_od: number; okno_do: number; kolejnosc_grupy: number[];
  wyglad: Wyglad; widoki: Widok[];
};

// Wartości domyślne = stałe skryptu 5.19.0; granice (CHECK w bazie) nie pozwalają ich poluzować.
export const DOMYSLNE: Omit<Ustawienia, 'org_id'> = {
  limit_dzienny: 300, przerwa_co: 10, przerwa_min_s: 180, przerwa_max_s: 360, odstep_min_s: 30, odstep_max_s: 90,
  tylko_priorytetowe: false, okno_aktywne: false, okno_od: 8, okno_do: 20, kolejnosc_grupy: [0, 1, 2, 3, 4], wyglad: {}, widoki: [],
};
export const GRUPY_KOLEJNOSCI: Record<number, string> = {
  0: 'Lista priorytetowa', 1: 'Puste i częściowe', 2: 'Zsynchronizowane (aktualna treść) – do zupełnej',
  3: 'KW lokali – puste', 4: 'KW lokali – aktualna treść',
};
export const KOLUMNY: Record<string, string> = {
  numer: 'Numer KW', wlasciciel: 'Właściciel', polozenie: 'Położenie', status: 'Status', pobrano_at: 'Synchronizacja', priorytet: 'Priorytet', wydzial: 'Wydział',
};
export const KOLUMNY_DOMYSLNE = ['numer', 'wlasciciel', 'polozenie', 'status', 'pobrano_at'];

export async function wczytajUstawienia(orgId: string): Promise<Ustawienia> {
  const { data, error } = await supabase.from('kw_ustawienia').select('*').eq('org_id', orgId).maybeSingle();
  if (error) throw error;
  return { ...DOMYSLNE, ...(data || {}), org_id: orgId } as Ustawienia;
}

export async function zapiszUstawienia(u: Ustawienia) {
  const { org_id, ...reszta } = u;
  const { error } = await supabase.from('kw_ustawienia').upsert({ org_id, ...reszta, updated_at: new Date().toISOString() }, { onConflict: 'org_id' });
  if (error) throw error;
}

/** Komunikaty błędów bazy po polsku (naruszenia CHECK, RLS, timeout). */
export function bladPL(e: any): string {
  const m: string = (e && (e.message || String(e))) || 'Nieznany błąd';
  if (/violates check constraint/.test(m)) return 'Wartość poza dozwolonym zakresem (bezpieczne granice limitów).';
  if (/row-level security|forbidden|42501/.test(m)) return 'Brak uprawnień do tej operacji.';
  if (/statement timeout|canceling statement/.test(m)) return 'Zapytanie trwało zbyt długo – zawęź filtry i spróbuj ponownie.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Brak połączenia z bazą. Sprawdź internet i spróbuj ponownie.';
  if (/Invalid login credentials/.test(m)) return 'Nieprawidłowy e-mail lub hasło.';
  if (/JWT|expired/.test(m)) return 'Sesja wygasła – zaloguj się ponownie.';
  return m;
}
