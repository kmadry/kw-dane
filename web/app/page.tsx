'use client';
import Link from 'next/link';
import { usePanel } from '@/components/Panel';
import { Empty, PageHead, STATUS, STATUS_ORDER, Skeleton, ago, fmtDT, fmtN, useLive } from '@/components/ui';
import { LOG_BLOCK, dzisOd, logOd, ostatniaAktywnosc, statystyki } from '@/lib/dane';

const SEG: Record<string, string> = { kompletne: 'seg-ok', kompletne_aktualne: 'seg-info', czesciowe: 'seg-warn', do_pobrania: 'seg-neutral', nie_znaleziona: 'seg-err' };

function Stacked({ wart }: { wart: Record<string, number> }) {
  const sum = STATUS_ORDER.reduce((a, s) => a + (wart[s] || 0), 0);
  return (
    <>
      <div className="bar" role="img" aria-label={STATUS_ORDER.map((s) => `${STATUS[s].txt}: ${fmtN(wart[s] || 0)}`).join(', ')}>
        {STATUS_ORDER.map((s) => (wart[s] ? <span key={s} className={SEG[s]} style={{ width: `${(100 * wart[s]) / (sum || 1)}%` }} /> : null))}
      </div>
      <div className="legend">
        {STATUS_ORDER.map((s) => <span key={s}><i className={SEG[s]} />{STATUS[s].txt}: <b>{fmtN(wart[s] || 0)}</b></span>)}
      </div>
    </>
  );
}

export default function Przeglad() {
  const { org, ust } = usePanel();
  const orgId = org!.id;
  const st = useLive(() => statystyki(orgId), [orgId], 30000);
  const blok = useLive(() => logOd(dzisOd(), LOG_BLOCK, 200), [], 30000);
  const last = useLive(ostatniaAktywnosc, [], 20000);

  const s = st.data;
  const total = s ? STATUS_ORDER.reduce((a, k) => a + (s.wg_statusu[k] || 0), 0) : 0;
  const gotowe = s ? (s.wg_statusu.kompletne || 0) : 0;
  const prioTotal = s ? Object.values(s.priorytet_wg_statusu).reduce((a, b) => a + b, 0) : 0;
  const prioOther: Record<string, number> = {};
  if (s) for (const k of STATUS_ORDER) prioOther[k] = (s.wg_statusu[k] || 0) - (s.priorytet_wg_statusu[k] || 0);
  const otherTotal = total - prioTotal;
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const limitDzis = ust?.limit_dzienny ?? 0;

  return (
    <>
      <PageHead title="Przegląd" sub={<><span className={'livedot' + (st.err ? ' stale' : '')} />{st.err ? 'Ostatnie odświeżenie nieudane' : `Odświeżono ${ago(st.at ? new Date(st.at).toISOString() : null)}`} · {org!.name}</>}>
        <button className="sec" onClick={() => { st.reload(); blok.reload(); last.reload(); }}>Odśwież</button>
      </PageHead>
      {st.err && <div className="msg no" role="alert">Nie udało się wczytać liczników: {st.err}</div>}

      <div className="grid g5" style={{ marginBottom: 16 }}>
        <div className="card stat"><span className="l">Zsynchronizowane (zupełna treść)</span>
          <span className="v">{s ? fmtN(gotowe) : '…'}</span><span className="l">{s ? `${pct(gotowe, total)} z ${fmtN(total)} ksiąg` : ''}</span></div>
        <div className="card stat"><span className="l">KW lokali (najniższy priorytet)</span>
          <span className="v">{s ? fmtN(s.lokale) : '…'}</span><span className="l">{s ? `${pct(s.lokale, total)} z ${fmtN(total)} ksiąg` : ''}</span></div>
        <div className="card stat"><span className="l">Dziś pobrano</span>
          <span className="v">{s ? fmtN(s.dzis) : '…'}</span><span className="l">{limitDzis > 0 ? `limit automatu: ${limitDzis} / dobę` : 'bez limitu dobowego'}</span></div>
        <div className="card stat"><span className="l">Blokady i captcha dziś</span>
          <span className={'v ' + (blok.data?.length ? 'no' : 'ok')}>{blok.data ? blok.data.length : '…'}</span>
          <span className="l">{blok.data?.[0] ? `ostatnia ${fmtDT(blok.data[0].t)}` : 'brak'}</span></div>
        <div className="card stat"><span className="l">Ostatnia aktywność skryptu</span>
          <span className="v" style={{ fontSize: 20 }}>{last.data ? ago(last.data.t) : last.loading ? '…' : 'brak'}</span>
          <span className="l" style={{ overflowWrap: 'anywhere' }}>{last.data ? `${last.data.type}: ${last.data.detail}` : 'Skrypt jeszcze nic nie zapisał'}</span></div>
      </div>

      <div className="card">
        <h2>Postęp pobierania – wszystkie księgi</h2>
        {!s ? <Skeleton rows={2} /> : total === 0
          ? <Empty title="Brak ksiąg w projekcie"><Link href="/ksiegi">Dodaj księgi na ekranie Księgi</Link></Empty>
          : <Stacked wart={s.wg_statusu} />}
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Lista priorytetowa <span className="muted">({s ? fmtN(prioTotal) : '…'} ksiąg)</span></h2>
          {!s ? <Skeleton rows={2} /> : prioTotal === 0
            ? <Empty title="Lista priorytetowa jest pusta"><Link href="/priorytety">Wklej numery na ekranie Priorytety</Link></Empty>
            : <><p className="muted" style={{ marginTop: 0 }}>Gotowe: {fmtN(s.priorytet_wg_statusu.kompletne || 0)} z {fmtN(prioTotal)} ({pct(s.priorytet_wg_statusu.kompletne || 0, prioTotal)})</p><Stacked wart={s.priorytet_wg_statusu} /></>}
        </div>
        <div className="card">
          <h2>Pozostałe księgi <span className="muted">({s ? fmtN(otherTotal) : '…'})</span></h2>
          {!s ? <Skeleton rows={2} /> : <><p className="muted" style={{ marginTop: 0 }}>Gotowe: {fmtN(prioOther.kompletne || 0)} z {fmtN(otherTotal)} ({pct(prioOther.kompletne || 0, otherTotal)})</p><Stacked wart={prioOther} /></>}
        </div>
      </div>
    </>
  );
}
