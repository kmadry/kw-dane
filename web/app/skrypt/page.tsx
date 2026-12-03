'use client';
import { useEffect, useState } from 'react';
import { usePanel } from '@/components/Panel';
import { EKW_URL } from '@/components/Detail';
import { PageHead, kopiuj, useLive } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { bladPL } from '@/lib/ustawienia';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const OKNO = 600;

export default function Skrypt() {
  const { say } = usePanel();
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  useEffect(() => { if (!left) return; const t = setTimeout(() => setLeft((l) => l - 1), 1000); return () => clearTimeout(t); }, [left]);

  const ver = useLive(async () => {
    const r = await fetch('/ekw.user.js', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return ((await r.text()).match(/@version\s+([\d.]+)/) || [])[1] || '?';
  }, [], 0);

  async function gen() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const c = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
    const { error } = await supabase.from('kw_pairings').insert({ code: c });
    if (error) return say('Nie udało się wygenerować kodu: ' + bladPL(error), false);
    setCode(c); setLeft(OKNO);
  }

  return (
    <>
      <PageHead title="Skrypt i połączenie" sub={<>Najnowsza wersja skryptu na serwerze: <b>{ver.data || (ver.err ? 'nie udało się odczytać' : '…')}</b> (Tampermonkey aktualizuje się sam)</>} />
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2>Kod parowania</h2>
          <p className="muted" style={{ marginTop: 0 }}>Kod jest jednorazowy i ważny 10 minut. Wpisz go w panelu skryptu na stronie EKW (prawy dolny róg).</p>
          <button onClick={gen}>Wygeneruj kod parowania</button>
          {code && left > 0 && <>
            <div className="code" aria-live="polite">{code}</div>
            <div className="btns"><span className="muted">ważny jeszcze {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
              <button className="sec sm" onClick={async () => say((await kopiuj(code)) ? 'Skopiowano kod.' : 'Nie udało się skopiować.')}>Kopiuj</button></div></>}
          {code && left === 0 && <p className="muted">Kod wygasł – wygeneruj nowy.</p>}
        </div>

        <div className="card">
          <h2>Instalacja</h2>
          <ol style={{ paddingLeft: 20, margin: 0 }}>
            <li>Zainstaluj dodatek <a href="https://www.tampermonkey.net/" target="_blank" rel="noreferrer">Tampermonkey</a> (raz).</li>
            <li><a href="/ekw.user.js"><b>Zainstaluj skrypt</b></a> i potwierdź w Tampermonkey (raz; potem aktualizuje się sam).</li>
            <li>Otwórz <a href={EKW_URL} target="_blank" rel="noreferrer">stronę EKW</a> i wpisz kod parowania.</li>
            <li>Skrypt pokaże kolejkę ksiąg. „Wpisz następną” wypełnia formularz, a Automat (jeśli włączony) przechodzi dalej sam – w granicach limitów z ekranu Ustawienia.</li>
          </ol>
          <p className="muted">Skrypt nie wysyła własnych zapytań do EKW – zapisuje to, co przeglądasz w przeglądarce. Ustawienia automatu pobiera z bazy przy odświeżaniu kolejki (co 3 minuty i przy wczytaniu strony).</p>
        </div>
      </div>

      <div className="card">
        <h2>Czysty Chrome</h2>
        <p className="muted" style={{ marginTop: 0 }}>Po blokadzie EKW pomaga uruchomienie przeglądarki z czystym profilem (kopia wzorca z Tampermonkeyem, usuwana po zamknięciu). Pobierz skrypt dla swojego systemu i uruchom go lokalnie – panel www nie może uruchamiać programów na Twoim komputerze.</p>
        <div className="btns">
          <a className="btn sec" href="/tools/ekw-czysty-chrome.bat" download>Windows (.bat)</a>
          <a className="btn sec" href="/tools/ekw-czysty-chrome.sh" download>Linux / macOS (.sh)</a>
        </div>
        <p className="muted">Pierwszy raz uruchom z parametrem <code>wzorzec</code>: zainstaluj Tampermonkey i skrypt, sparuj, zamknij okno (bez wchodzenia na EKW). Potem uruchamiaj bez parametru.</p>
      </div>
    </>
  );
}
