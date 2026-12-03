'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const Ico = ({ d, size = 18 }: { d: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...P}>{d}</svg>
);
export const IC = {
  home: <><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></>,
  book: <><path d="M4 4h12a4 4 0 014 4v12H8a4 4 0 01-4-4z" /><path d="M8 4v16" /></>,
  star: <path d="M12 3l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.8 6.1 21l1.2-6.5L2.5 9.9 9.1 9z" />,
  log: <><path d="M4 6h16M4 12h16M4 18h10" /></>,
  plug: <><path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0z" /><path d="M12 18v4" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9a7 7 0 002 1.2l.4 2.6h4l.4-2.6a7 7 0 002-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 012-2h9" /></>,
  down: <><path d="M12 4v11M7 11l5 5 5-5" /><path d="M5 20h14" /></>,
  circle: <circle cx="12" cy="12" r="8" />, half: <><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></>, ban: <><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></>,
  alert: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>,
};

type Def = { cls: string; ico: ReactNode; txt: string; tip?: string };
export const STATUS: Record<string, Def> = {
  kompletne: { cls: 'b-ok', ico: IC.check, txt: 'Zsynchronizowana' },
  kompletne_aktualne: { cls: 'b-info', ico: IC.check, txt: 'Aktualna treść', tip: 'Pobrane z aktualnej treści KW – czeka na pobranie zupełnej' },
  czesciowe: { cls: 'b-warn', ico: IC.half, txt: 'Częściowo' },
  do_pobrania: { cls: 'b-neutral', ico: IC.circle, txt: 'Do pobrania' },
  nie_znaleziona: { cls: 'b-err', ico: IC.ban, txt: 'Nie odnaleziona w EKW' },
};
export const STATUS_ORDER = ['kompletne', 'kompletne_aktualne', 'czesciowe', 'do_pobrania', 'nie_znaleziona'];
export function StatusBadge({ s }: { s: string }) {
  const d = STATUS[s] || STATUS.do_pobrania;
  return <span className={`badge ${d.cls}`} title={d.tip}><Ico d={d.ico} size={14} />{d.txt}</span>;
}

export const fmtDT = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const fmtN = (n: number) => n.toLocaleString('pl-PL');
export function ago(iso: string | null | undefined) {
  if (!iso) return 'brak';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'przed chwilą'; if (s < 3600) return `${Math.floor(s / 60)} min temu`;
  if (s < 86400) return `${Math.floor(s / 3600)} godz. temu`; return `${Math.floor(s / 86400)} dn. temu`;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}
export const Skeleton = ({ rows = 4 }: { rows?: number }) => (
  <div aria-busy="true" aria-label="Ładowanie" style={{ display: 'grid', gap: 10, padding: 8 }}>
    {Array.from({ length: rows }, (_, i) => <div key={i} className="skel" style={{ width: `${95 - i * 9}%` }} />)}
  </div>
);
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{sub && <div className="muted">{sub}</div>}</div><div className="btns">{children}</div></div>;
}

/** Odświeżanie na żywo bez migotania: pierwsze ładowanie = szkielet, kolejne podmieniają dane po cichu;
 *  pauza gdy karta jest ukryta; błąd odświeżenia nie czyści danych. */
export function useLive<T>(load: () => Promise<T>, deps: unknown[], every = 20000) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [at, setAt] = useState<number>(0);
  const fn = useRef(load); fn.current = load;
  const seq = useRef(0);
  const run = useCallback(async () => {
    const my = ++seq.current;
    try { const d = await fn.current(); if (my === seq.current) { setData(d); setErr(''); setAt(Date.now()); } }
    catch (e: any) { if (my === seq.current) setErr(e?.message || String(e)); }
    finally { if (my === seq.current) setLoading(false); }
  }, []);
  useEffect(() => {
    setLoading(true); run();
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) run(); }, every);
    const v = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, err, loading, reload: run, at };
}
export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}
export async function kopiuj(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
