'use client';
import { useState } from 'react';
import { usePanel } from '@/components/Panel';
import { Empty, IC, Ico, PageHead, Skeleton, StatusBadge, fmtN, useLive } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { bladPL } from '@/lib/ustawienia';

const PAGE = 100;
type Row = { numer: string; priorytet: number; status: string; wlasciciel: string | null; polozenie: string | null };

export default function Priorytety() {
  const { org, say } = usePanel();
  const orgId = org!.id;
  const [page, setPage] = useState(0);
  const [txt, setTxt] = useState('');
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const live = useLive(async () => {
    const { data, error, count } = await supabase.from('kw_ksiegi').select('numer,priorytet,status,wlasciciel,polozenie', { count: 'exact' })
      .eq('org_id', orgId).not('priorytet', 'is', null).order('priorytet', { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(bladPL(error));
    const done = await supabase.from('kw_ksiegi').select('numer', { count: 'exact', head: true }).eq('org_id', orgId).not('priorytet', 'is', null).eq('status', 'kompletne');
    return { rows: data as Row[], total: count || 0, done: done.count || 0 };
  }, [orgId, page], 30000);
  const rows = live.data?.rows || [], total = live.data?.total || 0, done = live.data?.done || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const nums = () => txt.split(/[\s,;]+/).filter((x) => /\d/.test(x));

  async function rpc(fn: string, args: object, ok: (d: any) => string) {
    setBusy(true);
    const { data, error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { say(/PGRST202|Could not find/.test(error.message + error.code) ? 'Ta operacja wymaga migracji 011 w bazie (jeszcze niewdrożona).' : bladPL(error), false); return false; }
    say(ok(data)); live.reload(); return true;
  }
  async function zastap() {
    const n = nums();
    if (n.length && !confirm(`Zastąpić całą listę priorytetową (${fmtN(n.length)} numerów w kolejności wpisania)?`)) return;
    if (!n.length && !confirm('Pusta lista wyczyści wszystkie priorytety. Kontynuować?')) return;
    if (await rpc('kw_ustaw_priorytet', { p_org: orgId, p_numery: n }, (d) => `Lista priorytetowa: ${fmtN(d)} ksiąg (z ${fmtN(n.length)} podanych numerów).`)) setTxt('');
  }
  async function dolacz() {
    const n = nums(); if (!n.length) return;
    if (await rpc('kw_dolacz_priorytet', { p_org: orgId, p_numery: n }, (d) => `Dopisano na koniec listy: ${fmtN(d)} ksiąg (z ${fmtN(n.length)} numerów; już priorytetowe pominięto).`)) setTxt('');
  }
  const przesun = (numer: string, cel: string) => numer !== cel && rpc('kw_przesun_priorytet', { p_org: orgId, p_numer: numer, p_cel: cel }, () => `Przesunięto ${numer}.`);
  async function usun(numer: string) {
    const { error } = await supabase.from('kw_ksiegi').update({ priorytet: null }).eq('org_id', orgId).eq('numer', numer);
    if (error) say(bladPL(error), false); else { say(`Usunięto ${numer} z listy priorytetowej.`); live.reload(); }
  }

  return (
    <>
      <PageHead title="Priorytety" sub={<>Kolejność na liście = kolejność pobierania (pierwsza pozycja najpierw). {total ? `Gotowe: ${fmtN(done)} z ${fmtN(total)} (${Math.round((100 * done) / total)}%).` : ''}</>} />
      {total > 0 && <div className="bar" style={{ marginBottom: 16 }} role="img" aria-label={`Postęp listy priorytetowej: ${done} z ${total}`}><span className="seg-ok" style={{ width: `${(100 * done) / total}%` }} /></div>}
      {live.err && <div className="msg no" role="alert">Nie udało się wczytać listy: {live.err}</div>}

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2>Dodaj numery</h2>
          <label className="f" htmlFor="pnum">Same środkowe numery (np. 1645) albo pełne (PO1P/00001645/4) – po spacji, przecinku lub w nowych liniach</label>
          <textarea id="pnum" rows={6} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="1645 250446 112739 …" />
          <p className="muted">{nums().length ? `Rozpoznano pozycji: ${fmtN(nums().length)}` : 'Kolejność wpisania = kolejność pobierania.'}</p>
          <div className="btns">
            <button disabled={busy || !nums().length} onClick={dolacz}>Dopisz na koniec listy</button>
            <button className="sec" disabled={busy} onClick={zastap}>Zastąp całą listę</button>
          </div>
        </div>

        <div className="card">
          <h2>Lista ({fmtN(total)})</h2>
          <p className="muted" style={{ marginTop: 0 }}>Przeciągnij wiersz na miejsce innego albo użyj strzałek.</p>
          {live.loading && !live.data ? <Skeleton rows={6} /> : !rows.length ? <Empty title="Lista priorytetowa jest pusta">Wklej numery po lewej stronie.</Empty> : (
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {rows.map((r, i) => (
                <li key={r.numer} draggable={!busy}
                  onDragStart={() => setDrag(r.numer)} onDragEnd={() => { setDrag(null); setOver(null); }}
                  onDragOver={(e) => { if (drag && drag !== r.numer) { e.preventDefault(); setOver(r.numer); } }}
                  onDrop={(e) => { e.preventDefault(); if (drag) przesun(drag, r.numer); setDrag(null); setOver(null); }}
                  className={over === r.numer ? 'dnd-over' : ''}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', borderBottom: '1px solid var(--border)', opacity: drag === r.numer ? .5 : 1, flexWrap: 'wrap' }}>
                  <span className="muted" style={{ width: 44, textAlign: 'right' }}>#{r.priorytet}</span>
                  <span className="num" style={{ fontFamily: 'ui-monospace, monospace' }}>{r.numer}</span>
                  <StatusBadge s={r.status} />
                  <span className="btns" style={{ marginLeft: 'auto', gap: 2 }}>
                    <button className="ghost sm" disabled={busy || i === 0} aria-label={`Przesuń ${r.numer} wyżej`} onClick={() => przesun(r.numer, rows[i - 1].numer)}>▲</button>
                    <button className="ghost sm" disabled={busy || i === rows.length - 1} aria-label={`Przesuń ${r.numer} niżej`} onClick={() => przesun(r.numer, rows[i + 1].numer)}>▼</button>
                    <button className="ghost sm" aria-label={`Usuń ${r.numer} z listy`} onClick={() => usun(r.numer)}><Ico d={IC.x} size={14} /></button>
                  </span>
                </li>
              ))}
            </ol>
          )}
          <div className="pager">
            <button className="sec sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹ Poprzednia</button>
            <span className="muted">Strona {page + 1} z {pages}</span>
            <button className="sec sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Następna ›</button>
          </div>
        </div>
      </div>
    </>
  );
}
