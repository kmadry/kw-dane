'use client';
import { useMemo, useState } from 'react';
import { Empty, PageHead, Skeleton, fmtDT, fmtN, useLive } from '@/components/ui';
import { LOG_ALERT, LOG_BLOCK, logOd, type LogRow } from '@/lib/dane';
import { supabase } from '@/lib/supabase';
import { bladPL } from '@/lib/ustawienia';

const KINDS: [string, string][] = [['automat', 'Automat'], ['uzytkownik', 'Użytkownik (kliknięcia)'], ['klawisze', 'Klawisze'], ['telemetria', 'Telemetria']];
const COND: Record<string, string> = {
  automat: 'and(type.not.like.uz:*,type.not.like.tel:*)', uzytkownik: 'type.eq.uz:klik', klawisze: 'type.eq.uz:znak', telemetria: 'type.like.tel:*',
};
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Lekki wykres słupkowy w SVG (bez biblioteki). */
function Bars({ labels, vals, unit }: { labels: string[]; vals: number[]; unit: string }) {
  const W = 640, H = 170, pl = 30, pb = 22, max = Math.max(1, ...vals);
  const bw = (W - pl) / vals.length;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" style={{ width: '100%', height: 'auto' }}
      aria-label={`Wykres: ${labels.map((l, i) => `${l} – ${vals[i]} ${unit}`).join('; ')}`}>
      <line className="axis" x1={pl} x2={W} y1={H - pb} y2={H - pb} />
      <text x={pl - 4} y={12} textAnchor="end">{max}</text><text x={pl - 4} y={H - pb} textAnchor="end">0</text>
      {vals.map((v, i) => {
        const h = ((H - pb - 16) * v) / max;
        return (<g key={i}>
          <rect className="bar-r" x={pl + i * bw + 2} y={H - pb - h} width={Math.max(2, bw - 4)} height={h} rx={2}><title>{labels[i]}: {v} {unit}</title></rect>
          {(vals.length <= 14 || i % 2 === 0) && <text x={pl + i * bw + bw / 2} y={H - 6} textAnchor="middle">{labels[i]}</text>}
        </g>);
      })}
    </svg>
  );
}

export default function Dziennik() {
  const [kinds, setKinds] = useState<string[]>(['automat', 'uzytkownik']);
  const [alerts, setAlerts] = useState(false);
  const [limit, setLimit] = useState(200);
  const [zakres, setZakres] = useState<'dni' | 'godziny'>('dni');

  const lista = useLive(async () => {
    let q = supabase.from('kw_log').select('id,t,type,detail,n,ver').order('t', { ascending: false }).limit(limit);
    if (alerts) q = q.in('type', LOG_ALERT);
    if (kinds.length && kinds.length < 4) q = q.or(kinds.map((k) => COND[k]).join(','));
    if (!kinds.length) return [] as LogRow[];
    const { data, error } = await q; if (error) throw new Error(bladPL(error));
    return data as LogRow[];
  }, [kinds.join(), alerts, limit], 20000);

  const od = useMemo(() => { const d = new Date(); d.setDate(d.getDate() - 13); d.setHours(0, 0, 0, 0); return d; }, []);
  const starty = useLive(() => logOd(od, ['start'], 5000), [], 60000);
  const blokady = useLive(() => { const d = new Date(); d.setDate(d.getDate() - 30); return logOd(d, LOG_BLOCK, 200); }, [], 60000);

  const wykres = useMemo(() => {
    const rows = starty.data || [];
    if (zakres === 'dni') {
      const labels: string[] = [], vals: number[] = [];
      for (let i = 0; i < 14; i++) { const d = new Date(od); d.setDate(d.getDate() + i); labels.push(`${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`); vals.push(rows.filter((r) => dayKey(new Date(r.t)) === dayKey(d)).length); }
      return { labels, vals, unit: 'ksiąg' };
    }
    const today = dayKey(new Date()), vals = Array(24).fill(0);
    rows.forEach((r) => { const t = new Date(r.t); if (dayKey(t) === today) vals[t.getHours()]++; });
    return { labels: vals.map((_, h) => String(h)), vals, unit: 'ksiąg' };
  }, [starty.data, zakres, od]);
  const suma = wykres.vals.reduce((a, b) => a + b, 0);
  const toggle = (k: string) => setKinds((c) => c.includes(k) ? c.filter((x) => x !== k) : [...c, k]);

  return (
    <>
      <PageHead title="Dziennik" sub="Zdarzenia skryptu EKW: ruchy automatu, blokady, Twoje kliknięcia i klawisze oraz telemetria przeglądarki.">
        <button className="sec" onClick={() => { lista.reload(); starty.reload(); blokady.reload(); }}>Odśwież</button>
      </PageHead>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="page-head" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Tempo pobierania</h2>
            <div className="chips" role="group" aria-label="Zakres wykresu">
              <button className="chip" aria-pressed={zakres === 'dni'} onClick={() => setZakres('dni')}>14 dni</button>
              <button className="chip" aria-pressed={zakres === 'godziny'} onClick={() => setZakres('godziny')}>Dziś (godziny)</button>
            </div>
          </div>
          {starty.loading && !starty.data ? <Skeleton rows={4} /> : starty.err ? <p className="no" role="alert">{starty.err}</p> : suma === 0
            ? <Empty title="Brak rozpoczętych ksiąg w tym zakresie" />
            : <><Bars {...wykres} /><p className="muted" style={{ margin: 0 }}>Razem: {fmtN(suma)} ksiąg rozpoczętych (wpisy „start” automatu).</p></>}
        </div>

        <div className="card">
          <h2>Oś czasu blokad (30 dni)</h2>
          {blokady.loading && !blokady.data ? <Skeleton rows={3} /> : !blokady.data?.length
            ? <Empty title="Brak blokad i captcha">Dobra wiadomość – w ostatnich 30 dniach nic nie wykryto.</Empty>
            : <ul className="timeline" style={{ maxHeight: 260, overflow: 'auto' }}>
              {blokady.data.map((b) => (
                <li key={b.id}><b className="no">{b.type === 'captcha' ? 'Captcha' : 'Blokada'}</b> <span className="muted">{fmtDT(b.t)}</span>
                  <div style={{ overflowWrap: 'anywhere' }}>{b.detail}</div></li>
              ))}
            </ul>}
        </div>
      </div>

      <div className="card">
        <h2>Wpisy</h2>
        <div className="filters" style={{ alignItems: 'center' }}>
          <div className="chips" role="group" aria-label="Rodzaje wpisów">
            {KINDS.map(([k, l]) => <button key={k} className="chip" aria-pressed={kinds.includes(k)} onClick={() => toggle(k)}>{l}</button>)}
          </div>
          <label><input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} /> tylko blokady, limity, stopy i błędy</label>
        </div>
        {lista.err && <div className="msg no" role="alert">Nie udało się wczytać dziennika: {lista.err}</div>}
        <div className="tablewrap" style={{ maxHeight: 420, overflow: 'auto' }}>
          <table className="t">
            <thead><tr><th>Czas</th><th>Typ</th><th>Szczegóły</th></tr></thead>
            <tbody>
              {lista.loading && !lista.data && <tr><td colSpan={3}><Skeleton rows={5} /></td></tr>}
              {lista.data?.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDT(r.t)}</td>
                  <td><span className={'badge ' + (LOG_ALERT.includes(r.type) ? 'b-err' : 'b-neutral')}>{r.type}</span></td>
                  <td style={{ overflowWrap: 'anywhere' }}>{r.detail}</td>
                </tr>
              ))}
              {lista.data && !lista.data.length && <tr><td colSpan={3}><Empty title={kinds.length ? 'Brak wpisów dla tych filtrów' : 'Wybierz przynajmniej jeden rodzaj wpisów'} /></td></tr>}
            </tbody>
          </table>
        </div>
        {lista.data && lista.data.length >= limit && <div className="pager"><button className="sec" onClick={() => setLimit((l) => l + 200)}>Pokaż starsze (+200)</button></div>}
      </div>
    </>
  );
}
