'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePanel } from '@/components/Panel';
import { AddKw } from '@/components/AddKw';
import { Detail, EKW_URL } from '@/components/Detail';
import { Empty, IC, Ico, PageHead, STATUS, STATUS_ORDER, Skeleton, StatusBadge, fmtDT, fmtN, kopiuj, useDebounced, useLive } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { KOLUMNY, KOLUMNY_DOMYSLNE, bladPL, type Widok } from '@/lib/ustawienia';
import { pobierzCsv, toCsv } from '@/lib/csv';

const PAGE = 50;
const SORTS: Record<string, string> = { numer: 'Numer KW', kolejnosc: 'Kolejność pobierania', pobrano_at: 'Data synchronizacji' };
const SEL = 'numer,wydzial,polozenie,wlasciciel,status,priorytet,kw_lokalu,budynek_kw,pobrano_at';
type Row = { numer: string; wydzial: string | null; polozenie: string | null; wlasciciel: string | null; status: string; priorytet: number | null; kw_lokalu: boolean; budynek_kw: string | null; pobrano_at: string | null };
type F = { q: string; status: string; prio: string; lokal: string; sort: string; asc: boolean };
const F0: F = { q: '', status: '', prio: '', lokal: '', sort: 'numer', asc: true };

function zapytanie(orgId: string, f: F, sel: string, count?: 'exact' | 'estimated') {
  const t = f.q.replace(/[,()%*\\]/g, ' ').trim();
  let qy = supabase.from('kw_ksiegi').select(sel, count ? { count } : undefined).eq('org_id', orgId);
  if (t) qy = qy.or(`numer.ilike.%${t}%,wlasciciel.ilike.%${t}%,polozenie.ilike.%${t}%,wydzial.ilike.%${t}%`);
  if (f.status) qy = qy.eq('status', f.status);
  if (f.prio === 'tak') qy = qy.not('priorytet', 'is', null); else if (f.prio === 'nie') qy = qy.is('priorytet', null);
  if (f.lokal === 'tak') qy = qy.eq('kw_lokalu', true); else if (f.lokal === 'nie') qy = qy.eq('kw_lokalu', false);
  if (f.sort === 'pobrano_at') qy = qy.not('pobrano_at', 'is', null);   // indeks częściowy – tylko pobrane
  qy = qy.order(f.sort, { ascending: f.asc, nullsFirst: false });
  if (f.sort !== 'numer') qy = qy.order('numer', { ascending: true });
  return qy;
}

export default function Ksiegi() {
  const { org, ust, zapiszUst, say, session } = usePanel();
  const orgId = org!.id;
  const [f, setF] = useState<F>(F0);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [vName, setVName] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const qd = useDebounced(f.q);

  useEffect(() => { try { const v = JSON.parse(localStorage.getItem('kw_widok2') || '{}'); setF((c) => ({ ...c, ...v, q: '' })); } catch {} }, []);
  useEffect(() => { try { const { q, ...r } = f; localStorage.setItem('kw_widok2', JSON.stringify(r)); } catch {} }, [f]);
  useEffect(() => { setPage(0); }, [qd, f.status, f.prio, f.lokal, f.sort, f.asc, orgId]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag || '') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); search.current?.focus(); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  const eff = useMemo<F>(() => ({ ...f, q: qd }), [f, qd]);
  const aktywny = !!(eff.q || eff.status || eff.prio || eff.lokal);
  const live = useLive(async () => {
    const { data, error, count } = await zapytanie(orgId, eff, SEL, aktywny ? 'exact' : 'estimated').range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(bladPL(error));
    return { rows: data as unknown as Row[], total: count || 0 };
  }, [orgId, eff.q, eff.status, eff.prio, eff.lokal, eff.sort, eff.asc, page], 20000);

  const kolumny = (ust?.wyglad?.kolumny?.length ? ust.wyglad.kolumny : KOLUMNY_DOMYSLNE).filter((k) => k in KOLUMNY);
  const rows = live.data?.rows || [];
  const total = live.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const set = (p: Partial<F>) => setF((c) => ({ ...c, ...p }));
  const sortuj = (k: string) => f.sort === k ? set({ asc: !f.asc }) : set({ sort: k, asc: true });
  const sortable: Record<string, string> = { numer: 'numer', status: 'kolejnosc', pobrano_at: 'pobrano_at' };

  const cell = (r: Row, k: string) => {
    switch (k) {
      case 'numer': return <td key={k} className="num">
        {r.priorytet != null && <span className="badge b-info" title={`Priorytet #${r.priorytet}`} style={{ marginRight: 6 }}>#{r.priorytet}</span>}
        {r.kw_lokalu && <span className="badge b-warn" title={r.budynek_kw ? `KW lokalu w budynku ${r.budynek_kw}` : 'KW lokalu'} style={{ marginRight: 6 }}>lokal</span>}
        {r.numer}
        <button className="ghost sm" style={{ minHeight: 24, padding: '0 4px' }} aria-label={`Kopiuj numer ${r.numer}`} title="Kopiuj numer KW"
          onClick={async (e) => { e.stopPropagation(); say((await kopiuj(r.numer)) ? `Skopiowano ${r.numer}` : 'Nie udało się skopiować.', true); }}><Ico d={IC.copy} size={14} /></button></td>;
      case 'wlasciciel': return <td key={k}>{r.wlasciciel || <span className="muted">—</span>}</td>;
      case 'polozenie': return <td key={k}>{r.polozenie || <span className="muted">—</span>}</td>;
      case 'wydzial': return <td key={k}>{r.wydzial || <span className="muted">—</span>}</td>;
      case 'priorytet': return <td key={k} className="num">{r.priorytet ?? ''}</td>;
      case 'status': return <td key={k}><StatusBadge s={r.status} /></td>;
      case 'pobrano_at': return <td key={k}>{r.pobrano_at ? fmtDT(r.pobrano_at) : <span className="muted">brak danych</span>}</td>;
    }
  };

  const eksport = useCallback(async () => {
    const MAX = 5000;
    if (total > MAX && !confirm(`Widok ma ${fmtN(total)} wierszy – do pliku trafi pierwszych ${fmtN(MAX)}. Zawęź filtry, jeśli potrzebujesz konkretnego zestawu. Kontynuować?`)) return;
    say('Przygotowuję plik CSV…');
    const out: Row[] = [];
    for (let i = 0; i < MAX; i += 1000) {
      const { data, error } = await zapytanie(orgId, eff, SEL).range(i, i + 999);
      if (error) { say('Eksport nieudany: ' + bladPL(error), false); return; }
      out.push(...(data as unknown as Row[])); if ((data?.length || 0) < 1000) break;
    }
    const val = (r: Row, k: string) => k === 'status' ? STATUS[r.status]?.txt : k === 'pobrano_at' ? fmtDT(r.pobrano_at) : (r as any)[k];
    pobierzCsv(`ksiegi-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(kolumny.map((k) => KOLUMNY[k]), out.map((r) => kolumny.map((k) => val(r, k)))));
    say(`Wyeksportowano ${fmtN(out.length)} wierszy.`);
  }, [orgId, eff, total, kolumny, say]);

  const widoki = ust?.widoki || [];
  const zapiszWidok = async () => {
    const nazwa = vName.trim(); if (!nazwa) return;
    const w: Widok = { nazwa, q: f.q, status: f.status, prio: f.prio, lokal: f.lokal, sort: f.sort, asc: f.asc };
    if (await zapiszUst({ widoki: [...widoki.filter((x) => x.nazwa !== nazwa), w].slice(-30) })) { setVName(''); say('Zapisano widok.'); }
  };

  return (
    <>
      <PageHead title="Księgi" sub={<>Skrót: <kbd>/</kbd> wyszukiwanie · <kbd>Enter</kbd> otwiera zaznaczony wiersz · <kbd>Esc</kbd> zamyka szczegóły</>}>
        <button className="sec" onClick={eksport} disabled={!total}><Ico d={IC.down} size={16} />Eksport CSV</button>
        <button className="sec" aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}>Dodaj księgi</button>
        <a className="btn sec" href={EKW_URL} target="_blank" rel="noreferrer">Otwórz EKW</a>
      </PageHead>
      {addOpen && <AddKw orgId={orgId} uid={session.user.id} reload={live.reload} say={say} />}

      <div className="filters">
        <div className="grow"><label className="f" htmlFor="szukaj">Szukaj</label>
          <input id="szukaj" ref={search} type="search" placeholder="numer, właściciel, położenie, wydział…" value={f.q}
            onChange={(e) => set({ q: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && (set({ q: '' }), (e.target as HTMLElement).blur())} /></div>
        <div><label className="f" htmlFor="fs">Status</label>
          <select id="fs" value={f.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">wszystkie</option>{STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS[s].txt}</option>)}</select></div>
        <div><label className="f" htmlFor="fp">Priorytet</label>
          <select id="fp" value={f.prio} onChange={(e) => set({ prio: e.target.value })}>
            <option value="">wszystkie</option><option value="tak">tylko priorytetowe</option><option value="nie">bez priorytetu</option></select></div>
        <div><label className="f" htmlFor="fl">KW lokali</label>
          <select id="fl" value={f.lokal} onChange={(e) => set({ lokal: e.target.value })}>
            <option value="">wszystkie</option><option value="nie">bez KW lokali</option><option value="tak">tylko KW lokali</option></select></div>
        <div><label className="f" htmlFor="so">Sortuj</label>
          <select id="so" value={f.sort} onChange={(e) => set({ sort: e.target.value, asc: true })}>
            {Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <button className="sec" onClick={() => set({ asc: !f.asc })} aria-label="Zmień kierunek sortowania">{f.asc ? '▲ rosnąco' : '▼ malejąco'}</button>
        {aktywny && <button className="ghost" onClick={() => setF((c) => ({ ...F0, sort: c.sort, asc: c.asc }))}>Wyczyść filtry</button>}
      </div>

      <div className="filters" style={{ alignItems: 'center' }}>
        <span className="muted">Zapisane widoki:</span>
        <div className="chips">
          {widoki.map((w) => (
            <span key={w.nazwa} className="btns" style={{ gap: 0 }}>
              <button className="chip" onClick={() => setF({ q: w.q, status: w.status, prio: w.prio, lokal: w.lokal, sort: w.sort in SORTS ? w.sort : 'numer', asc: w.asc })}>{w.nazwa}</button>
              <button className="ghost sm" aria-label={`Usuń widok ${w.nazwa}`} style={{ minHeight: 24, padding: '0 4px' }} onClick={() => zapiszUst({ widoki: widoki.filter((x) => x.nazwa !== w.nazwa) })}><Ico d={IC.x} size={12} /></button>
            </span>
          ))}
          {!widoki.length && <span className="muted">brak</span>}
        </div>
        <input aria-label="Nazwa nowego widoku" placeholder="Nazwa widoku" value={vName} onChange={(e) => setVName(e.target.value)} style={{ maxWidth: 180 }} maxLength={40} />
        <button className="sec sm" disabled={!vName.trim()} onClick={zapiszWidok}>Zapisz bieżący widok</button>
      </div>
      {f.sort === 'pobrano_at' && <p className="muted">Sortowanie po dacie synchronizacji pokazuje tylko księgi, które mają już pobrane dane.</p>}
      {live.err && <div className="msg no" role="alert">Nie udało się wczytać listy: {live.err} {live.data && '(pokazano ostatnio wczytane dane)'}</div>}

      <div className="tablewrap">
        <table className="t">
          <thead><tr>{kolumny.map((k) => (
            <th key={k} aria-sort={sortable[k] === f.sort ? (f.asc ? 'ascending' : 'descending') : undefined}>
              {sortable[k] ? <button onClick={() => sortuj(sortable[k])}>{KOLUMNY[k]}{sortable[k] === f.sort ? (f.asc ? ' ▲' : ' ▼') : ''}</button> : KOLUMNY[k]}
            </th>))}</tr></thead>
          <tbody>
            {live.loading && !live.data && <tr><td colSpan={kolumny.length}><Skeleton rows={6} /></td></tr>}
            {rows.map((r) => (
              <tr key={r.numer} className="row" tabIndex={0} aria-selected={sel === r.numer} onClick={() => setSel(r.numer)}
                onKeyDown={(e) => { if (e.key === 'Enter') setSel(r.numer); }}>
                {kolumny.map((k) => cell(r, k))}
              </tr>
            ))}
            {live.data && !rows.length && <tr><td colSpan={kolumny.length}><Empty title={aktywny ? 'Brak wyników dla tych filtrów' : 'Brak ksiąg w projekcie'}>
              {aktywny ? 'Zmień lub wyczyść filtry.' : 'Użyj przycisku „Dodaj księgi”.'}</Empty></td></tr>}
          </tbody>
        </table>
      </div>

      <div className="pager">
        <button className="sec sm" disabled={page === 0} onClick={() => setPage(0)} aria-label="Pierwsza strona">«</button>
        <button className="sec sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹ Poprzednia</button>
        <span className="muted" aria-live="polite">Strona {page + 1} z {pages} · {total ? `${fmtN(page * PAGE + 1)}–${fmtN(Math.min(total, page * PAGE + PAGE))}` : '0'} z {aktywny ? '' : '~'}{fmtN(total)}</span>
        <button className="sec sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Następna ›</button>
        <button className="sec sm" disabled={page + 1 >= pages} onClick={() => setPage(pages - 1)} aria-label="Ostatnia strona">»</button>
      </div>

      {sel && <Detail orgId={orgId} numer={sel} close={() => setSel(null)} reload={live.reload} say={say} />}
    </>
  );
}
