import { SADY } from './sady';

// Okręgi (dwuliterowy przedrostek kodu wydziału) – nazwy do grupowania listy sądów.
export const OKREGI: Record<string, string> = {
  BB: 'Bielsko-Biała', BI: 'Białystok', BY: 'Bydgoszcz', CI: 'Centralna Informacja KW', CZ: 'Częstochowa', DI: 'DIRS',
  EL: 'Elbląg', GD: 'Gdańsk', GL: 'Gliwice', GW: 'Gorzów Wlkp.', JG: 'Jelenia Góra', KA: 'Katowice', KI: 'Kielce',
  KN: 'Konin', KO: 'Koszalin', KR: 'Kraków', KS: 'Krosno', KZ: 'Kalisz', LD: 'Łódź', LE: 'Legnica', LM: 'Łomża',
  LU: 'Lublin', NS: 'Nowy Sącz', OL: 'Olsztyn', OP: 'Opole', OS: 'Ostrołęka', PL: 'Płock', PO: 'Poznań', PR: 'Przemyśl',
  PT: 'Piotrków Tryb.', RA: 'Radom', RZ: 'Rzeszów', SI: 'Siedlce', SL: 'Słupsk', SO: 'Sosnowiec', SR: 'Sieradz',
  SU: 'Suwałki', SW: 'Świdnica', SZ: 'Szczecin', TB: 'Tarnobrzeg', TO: 'Toruń', TR: 'Tarnów', WA: 'Warszawa',
  WL: 'Włocławek', WR: 'Wrocław', ZA: 'Zamość', ZG: 'Zielona Góra',
};

export type Grupa = { prefix: string; nazwa: string; sady: [string, string][] };

/** Sądy pogrupowane po przedrostku (2 litery), opcjonalnie przefiltrowane tekstem (kod lub miasto). */
export function grupySadow(filtr = ''): Grupa[] {
  const f = filtr.trim().toLowerCase();
  const map = new Map<string, [string, string][]>();
  for (const s of SADY) {
    if (f && !(s[0].toLowerCase().includes(f) || s[1].toLowerCase().includes(f) || (OKREGI[s[0].slice(0, 2)] || '').toLowerCase().includes(f))) continue;
    const p = s[0].slice(0, 2);
    if (!map.has(p)) map.set(p, []);
    map.get(p)!.push(s);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([prefix, sady]) => ({ prefix, nazwa: OKREGI[prefix] || '', sady }));
}
export const nazwaSadu = (kod: string) => SADY.find((s) => s[0] === kod)?.[1] || '';

// Cyfra kontrolna księgi wieczystej: wagi 1,3,7 po znakach kodu wydziału i numeru.
const LITERY = 'XABCDEFGHIJKLMNOPRSTUWYZ'; // X=10, A=11, … (bez Q i V)
const wartosc = (c: string) => (/\d/.test(c) ? Number(c) : 10 + LITERY.indexOf(c));
export function cyfraKontrolna(kod: string, numer8: string): number {
  const s = (kod + numer8).toUpperCase();
  const w = [1, 3, 7];
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += wartosc(s[i]) * w[i % 3];
  return sum % 10;
}

/** Uzupełnia zerami z lewej do 8 cyfr (jak pole numeru w EKW). */
export const pad8 = (v: string) => v.replace(/\D/g, '').slice(0, 8).padStart(8, '0');

export type Zakres = { numery: string[]; blad?: string };

/** Numery KW z zakresu (od–do włącznie) dla danego kodu wydziału; do puste = pojedynczy numer. */
export function buduj(kod: string, od: string, doo: string): Zakres {
  if (!/^[A-Z0-9]{4}$/.test(kod)) return { numery: [], blad: 'Wybierz sąd (kod wydziału).' };
  const a = parseInt(od.replace(/\D/g, ''), 10);
  if (!od.replace(/\D/g, '') || Number.isNaN(a)) return { numery: [], blad: 'Podaj numer księgi.' };
  const b = doo.replace(/\D/g, '') ? parseInt(doo.replace(/\D/g, ''), 10) : a;
  if (b < a) return { numery: [], blad: 'Numer „do” nie może być mniejszy niż „od”.' };
  if (a > 99999999 || b > 99999999) return { numery: [], blad: 'Numer ma najwyżej 8 cyfr.' };
  const out: string[] = [];
  for (let n = a; n <= b; n++) { const p = String(n).padStart(8, '0'); out.push(`${kod}/${p}/${cyfraKontrolna(kod, p)}`); }
  return { numery: out };
}

/** Podgląd zakresu bez generowania wszystkich numerów (dla dużych zakresów). */
export function policz(kod: string, od: string, doo: string): { ile: number; pierwszy?: string; ostatni?: string; blad?: string } {
  if (!/^[A-Z0-9]{4}$/.test(kod)) return { ile: 0, blad: 'Wybierz sąd (kod wydziału).' };
  const da = od.replace(/\D/g, '');
  if (!da) return { ile: 0, blad: 'Podaj numer księgi.' };
  const a = parseInt(da, 10);
  const b = doo.replace(/\D/g, '') ? parseInt(doo.replace(/\D/g, ''), 10) : a;
  if (b < a) return { ile: 0, blad: 'Numer „do” nie może być mniejszy niż „od”.' };
  if (a > 99999999 || b > 99999999) return { ile: 0, blad: 'Numer ma najwyżej 8 cyfr.' };
  const f = (n: number) => { const p = String(n).padStart(8, '0'); return `${kod}/${p}/${cyfraKontrolna(kod, p)}`; };
  return { ile: b - a + 1, pierwszy: f(a), ostatni: f(b) };
}
