'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { bladPL } from '@/lib/ustawienia';
import { IC, Ico, Skeleton, StatusBadge, fmtDT, kopiuj } from './ui';

export const EKW_URL = 'https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/wyszukiwanieKW';
const DZIALY = ['Okładka', 'Dział I-O', 'Dział I-Sp', 'Dział II', 'Dział III', 'Dział IV'];
function parseRows(v: string): string[][] | null {
  try { const j = JSON.parse(v); if (j && j.v === 2 && Array.isArray(j.rows)) return j.rows; } catch { /* stary format: tekst */ }
  return null;
}
function EkwTable({ v }: { v: string }) {
  const rows = parseRows(v);
  if (!rows) return <pre>{v}</pre>;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return (
    <table className="ekw"><tbody>
      {rows.map((r, i) => {
        const filled = r.filter(Boolean);
        if (filled.length === 1) return <tr key={i}><td colSpan={cols} className="ekw-h">{filled[0]}</td></tr>;
        return <tr key={i}>{r.map((c, j) => <td key={j} colSpan={j === r.length - 1 ? cols - j : 1} style={{ whiteSpace: 'pre-wrap' }}>{c}</td>)}</tr>;
      })}
    </tbody></table>
  );
}

const POLA: [string, string][] = [
  ['typ', 'Typ księgi'], ['wydzial', 'Wydział prowadzący'], ['data_zapisania', 'Data zapisania'], ['data_zamkniecia', 'Data zamknięcia'],
  ['polozenie', 'Położenie'], ['wlasciciel', 'Właściciel / użytkownik wieczysty'],
];

export function Detail({ orgId, numer, close, reload, say }: { orgId: string; numer: string; close: () => void; reload: () => void; say: (t: string, ok?: boolean) => void }) {
  const [kw, setKw] = useState<any>(null);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setKw(null); setErr('');
    supabase.from('kw_ksiegi').select('*').eq('org_id', orgId).eq('numer', numer).single()
      .then(({ data, error }) => error ? setErr(bladPL(error)) : setKw(data));
  }, [orgId, numer]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const f = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', f);
    return () => { window.removeEventListener('keydown', f); prev?.focus?.(); };
  }, [close]);

  const d: Record<string, string> = kw?.dzialy || {};
  const dz = [...DZIALY.filter((k) => d[k]), ...Object.keys(d).filter((k) => !DZIALY.includes(k))];
  const prev = kw?.poprzednie;
  const zmiany = prev ? POLA.filter(([k]) => (prev[k] || '') !== (kw[k] || '')) : [];
  const zmDz = prev?.dzialy ? Object.keys({ ...prev.dzialy, ...d }).filter((k) => (prev.dzialy[k] || '') !== (d[k] || '')) : [];

  return (
    <>
      <div className="drawer-scrim" onClick={close} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Księga wieczysta ${numer}`} tabIndex={-1} ref={box}>
        <div className="drawer-head">
          <div>
            <h2 style={{ margin: 0 }} className="num">{numer}</h2>
            <div className="btns" style={{ marginTop: 6 }}>
              {kw && <StatusBadge s={kw.status} />}
              {kw?.priorytet != null && <span className="badge b-info">Priorytet #{kw.priorytet}</span>}
              {kw?.kw_lokalu && <span className="badge b-warn" title={kw.budynek_kw ? `Budynek: ${kw.budynek_kw}` : undefined}>KW lokalu</span>}
            </div>
          </div>
          <div className="btns">
            <button className="sec sm" onClick={async () => say((await kopiuj(numer)) ? 'Skopiowano numer KW.' : 'Nie udało się skopiować – zaznacz numer ręcznie.', true)}><Ico d={IC.copy} size={14} />Kopiuj numer</button>
            <button className="ghost sm" onClick={close} aria-label="Zamknij panel (Esc)"><Ico d={IC.x} /></button>
          </div>
        </div>
        {err && <p className="no" role="alert">{err}</p>}
        {!kw && !err && <Skeleton rows={6} />}
        {kw && <>
          <p className="muted">Synchronizacja: {kw.pobrano_at ? fmtDT(kw.pobrano_at) : 'brak'}</p>
          <div className="btns">
            <a className="btn sec sm" href={EKW_URL} target="_blank" rel="noreferrer">Otwórz EKW</a>
            <button className="sm" onClick={async () => {
              const { error } = await supabase.rpc('kw_oznacz_do_odswiezenia', { p_org: orgId, p_numery: [numer] });
              if (error) say(bladPL(error), false); else { say('Oznaczono do ponownego pobrania.'); reload(); close(); }
            }}>Odśwież (pobierz ponownie)</button>
            <button className="sec sm" onClick={async () => {
              if (!confirm(`Usunąć ${numer} z projektu?`)) return;
              const { error } = await supabase.from('kw_ksiegi').delete().eq('org_id', orgId).eq('numer', numer);
              if (error) say(bladPL(error), false); else { say('Usunięto księgę.'); reload(); close(); }
            }}>Usuń</button>
          </div>
          {prev && (
            <div className="card" style={{ marginTop: 12 }}>
              <h3 style={{ marginTop: 0 }}>Historia zmian</h3>
              <p className="muted" style={{ margin: 0 }}>Księga czeka na ponowne pobranie. Poprzednia synchronizacja: {fmtDT(prev.pobrano_at)}. Zapamiętana jest tylko jedna poprzednia wersja.</p>
              {zmiany.length || zmDz.length ? <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                {zmiany.map(([k, l]) => <li key={k}>{l}: <s className="muted">{prev[k] || '—'}</s> → {kw[k] || '—'}</li>)}
                {zmDz.map((k) => <li key={k}>{k}: treść zmieniona względem poprzedniej wersji</li>)}
              </ul> : <p className="muted" style={{ margin: '6px 0 0' }}>Brak różnic w polach, które da się porównać.</p>}
            </div>
          )}
          <table className="ekw" style={{ marginTop: 12 }}><tbody>
            {POLA.map(([k, l]) => <tr key={k}><td className="ekw-l">{l}</td><td>{kw[k] || <span className="muted">—</span>}</td></tr>)}
          </tbody></table>
          {dz.map((k) => <div key={k}><h3 className="ekw-dz">{k}</h3><EkwTable v={d[k]} /></div>)}
          {!dz.length && <p className="muted">Brak pobranych działów – otwórz księgę w EKW z włączonym skryptem albo użyj „Odśwież”.</p>}
          {dz.some((k) => !parseRows(d[k])) && <p className="muted">Część działów pobrano starszą wersją skryptu (sam tekst) – „Odśwież” pobierze je w pełnym układzie.</p>}
        </>}
      </aside>
    </>
  );
}
