'use client';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { buduj, cyfraKontrolna, grupySadow, nazwaSadu, pad8, policz } from '@/lib/kw';

const EKW_URL = 'https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/wyszukiwanieKW';
const NUM_RE = /^[A-Z0-9]{4}\/\d{8}\/\d$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type SortKey = 'numer' | 'priorytet' | 'kolejnosc' | 'pobrano_at' | 'wlasciciel' | 'polozenie';
const SORTS: Record<SortKey, string> = {
  numer: 'Numer KW', priorytet: 'Priorytet', kolejnosc: 'Kolejność pobierania',
  pobrano_at: 'Data synchronizacji', wlasciciel: 'Właściciel', polozenie: 'Położenie',
};
const STATUSY: [string, string][] = [
  ['kompletne', '✅ zsynchronizowana'], ['kompletne_aktualne', '☑️ zsynchronizowana (aktualna)'],
  ['czesciowe', '🟡 częściowo'], ['do_pobrania', '⬜ brak danych'], ['nie_znaleziona', '🚫 nie odnaleziona w EKW'],
];

type Org = { id: string; name: string; role: string };
type Kw = {
  org_id: string; numer: string; etykieta: string | null; typ: string | null; wydzial: string | null;
  data_zapisania: string | null; data_zamkniecia: string | null;
  polozenie: string | null; wlasciciel: string | null; dzialy?: Record<string, string>; status: string; priorytet?: number | null; kw_lokalu?: boolean; budynek_kw?: string | null;
  pobrano_at: string | null; poprzednie: any;
};

const PAGE = 50;
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL') : '');
const statusLabel = (s: string) =>
  s === 'kompletne' ? <span className="ok">✅ zsynchronizowana</span>
  : s === 'kompletne_aktualne' ? <span className="warn" title="Pobrane z aktualnej treści KW – czeka na pobranie zupełnej">☑️ zsynchronizowana (aktualna)</span>
  : s === 'nie_znaleziona' ? <span className="no">🚫 nie odnaleziona w EKW</span>
  : s === 'czesciowe' ? <span className="warn">🟡 częściowo</span>
  : <span className="no">⬜ brak danych</span>;

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (!ready) return <main>Ładowanie…</main>;
  return <main><h1>KW-dane</h1>{session ? <Dashboard session={session} /> : <AuthForm />}</main>;
}

function AuthForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function go(kind: 'login' | 'signup') {
    setBusy(true); setMsg('');
    const { data, error } = kind === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (kind === 'signup' && !data.session) setMsg('Konto utworzone – potwierdź adres e-mail, a potem zaloguj się.');
  }
  return (
    <div className="card" style={{ maxWidth: 380 }}>
      <h2>Logowanie</h2>
      <input type="email" placeholder="e-mail" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
      <div style={{ height: 8 }} />
      <input type="password" placeholder="hasło" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password"
        onKeyDown={(e) => e.key === 'Enter' && go('login')} />
      <div style={{ height: 8 }} />
      <button disabled={busy} onClick={() => go('login')}>Zaloguj</button>
      <button disabled={busy} className="sec" onClick={() => go('signup')}>Załóż konto</button>
      {msg && <p className="no">{msg}</p>}
    </div>
  );
}

function Dashboard({ session }: { session: Session }) {
  const uid = session.user.id;
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgId] = useState<string>('');
  const [kws, setKws] = useState<Kw[]>([]);
  const [sel, setSel] = useState<Kw | null>(null);
  const [access, setAccess] = useState<{ allowed: boolean; admin: boolean }>({ allowed: false, admin: false });
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const say = (t: string, ok = true) => setMsg({ t, ok });

  const loadOrgs = useCallback(async () => {
    const { data: mem } = await supabase.from('kw_org_members').select('org_id, role').eq('user_id', uid);
    const ids = (mem || []).map((m: any) => m.org_id);
    if (!ids.length) { setOrgs([]); return; }
    const { data: o } = await supabase.from('kw_organizations').select('id, name').in('id', ids).order('created_at');
    const list = (o || []).map((x: any) => ({ id: x.id, name: x.name, role: (mem || []).find((m: any) => m.org_id === x.id)?.role }));
    setOrgs(list);
    setOrgId((cur) => cur && list.some((l) => l.id === cur) ? cur : list[0]?.id || '');
  }, [uid]);

  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fPrio, setFPrio] = useState('');
  const [fLokal, setFLokal] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('numer');
  const [sortAsc, setSortAsc] = useState(true);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem('kw_widok') || '{}');
      if (typeof v.fStatus === 'string') setFStatus(v.fStatus);
      if (typeof v.fPrio === 'string') setFPrio(v.fPrio);
      if (typeof v.fLokal === 'string') setFLokal(v.fLokal);
      if (v.sortKey in SORTS) setSortKey(v.sortKey);
      if (typeof v.sortAsc === 'boolean') setSortAsc(v.sortAsc);
    } catch {}
  }, []);
  useEffect(() => {
    try { localStorage.setItem('kw_widok', JSON.stringify({ fStatus, fPrio, fLokal, sortKey, sortAsc })); } catch {}
  }, [fStatus, fPrio, fLokal, sortKey, sortAsc]);
  const [qd, setQd] = useState('');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [okN, setOk] = useState(0);
  const [okA, setOkA] = useState(0);
  const loadKws = useCallback(async () => {
    if (!orgId) { setKws([]); setTotal(0); setOk(0); setOkA(0); return; }
    const t = qd.replace(/[,()%*\\]/g, ' ').trim();
    let qy = supabase.from('kw_ksiegi')
      .select('org_id,numer,etykieta,typ,wydzial,data_zapisania,data_zamkniecia,polozenie,wlasciciel,status,priorytet,kw_lokalu,budynek_kw,pobrano_at,poprzednie', { count: 'exact' })
      .eq('org_id', orgId);
    if (t) qy = qy.or(`numer.ilike.%${t}%,wlasciciel.ilike.%${t}%,polozenie.ilike.%${t}%,wydzial.ilike.%${t}%`);
    if (fStatus) qy = qy.eq('status', fStatus);
    if (fPrio === 'tak') qy = qy.not('priorytet', 'is', null);
    if (fPrio === 'nie') qy = qy.is('priorytet', null);
    if (fLokal === 'tak') qy = qy.eq('kw_lokalu', true);
    if (fLokal === 'nie') qy = qy.eq('kw_lokalu', false);
    // sortowanie po kolumnach tekstowych / dacie ma sens (i jest szybkie) tylko dla pobranych ksiąg
    if (sortKey === 'wlasciciel' || sortKey === 'polozenie' || sortKey === 'pobrano_at') qy = qy.not('pobrano_at', 'is', null);
    qy = qy.order(sortKey, { ascending: sortAsc, nullsFirst: false });
    if (sortKey !== 'numer') qy = qy.order('numer', { ascending: true });
    const { data, error, count } = await qy.range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) say(error.message, false); else { setKws(data as unknown as Kw[]); setTotal(count || 0); }
    const r = await supabase.from('kw_ksiegi').select('numer', { count: 'exact', head: true }).eq('org_id', orgId).eq('status', 'kompletne');
    setOk(r.count || 0);
    const ra = await supabase.from('kw_ksiegi').select('numer', { count: 'exact', head: true }).eq('org_id', orgId).eq('status', 'kompletne_aktualne');
    setOkA(ra.count || 0);
  }, [orgId, page, qd, fStatus, fPrio, fLokal, sortKey, sortAsc]);

  async function otworz(k: Kw) {
    const { data, error } = await supabase.from('kw_ksiegi').select('*').eq('org_id', k.org_id).eq('numer', k.numer).single();
    if (error) say(error.message, false); else setSel(data as Kw);
  }

  useEffect(() => { loadOrgs(); }, [loadOrgs]);
  useEffect(() => { supabase.rpc('kw_my_access').then(({ data }) => data && setAccess(data)); }, [uid]);
  useEffect(() => { const t = setTimeout(() => { setQd(q); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setPage(0); setQ(''); setQd(''); setSel(null); }, [orgId]);
  useEffect(() => { setPage(0); }, [fStatus, fPrio, fLokal, sortKey, sortAsc]);
  useEffect(() => { loadKws(); const t = setInterval(loadKws, 20000); return () => clearInterval(t); }, [loadKws]);

  const org = useMemo(() => orgs.find((o) => o.id === orgId), [orgs, orgId]);
  const grouped = useMemo(() => {
    const m = new Map<string, Kw[]>();
    if (sortKey !== 'numer') return [['', kws]] as [string, Kw[]][];   // przy innym sortowaniu – jedna płaska lista
    for (const k of kws) { const c = k.numer.split('/')[0]; if (!m.has(c)) m.set(c, []); m.get(c)!.push(k); }
    const dir = sortAsc ? 1 : -1;
    return [...m.entries()].sort((a, b) => dir * a[0].localeCompare(b[0])).map(([c, l]) => [c, l.sort((x, y) => dir * x.numer.localeCompare(y.numer))] as [string, Kw[]]);
  }, [kws, sortKey, sortAsc]);
  const filtrAktywny = !!(qd || fStatus || fPrio || fLokal);
  const sortuj = (k: SortKey) => { if (k === sortKey) setSortAsc((a) => !a); else { setSortKey(k); setSortAsc(true); } };
  const strzalka = (k: SortKey) => (k === sortKey ? (sortAsc ? ' ▲' : ' ▼') : '');
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span>Zalogowano: <b>{session.user.email}</b></span>
          <button className="sec" onClick={() => supabase.auth.signOut()}>Wyloguj</button>
        </div>
      </div>

      <OrgPanel orgs={orgs} orgId={orgId} setOrgId={setOrgId} org={org} reload={loadOrgs} say={say} canCreate={access.allowed} />
      {access.admin && <AdminPanel say={say} />}
      {msg && <p className={msg.ok ? 'ok' : 'no'}>{msg.t}</p>}

      {org && (
        <>
          <div className="card">
            <h2>Księgi wieczyste – {org.name}</h2>
            <p className="muted">
              Masz dostęp do tego wspólnego projektu jako {org.role === 'owner' ? 'właściciel' : 'członek'}.
              Zsynchronizowane (zupełna treść): {okN.toLocaleString('pl-PL')}{okA ? `, (aktualna treść): ${okA.toLocaleString('pl-PL')}` : ''} z {(filtrAktywny ? '…' : total.toLocaleString('pl-PL'))}{filtrAktywny ? ` (wyników dla filtra: ${total.toLocaleString('pl-PL')})` : ''}.
            </p>
            <button onClick={async () => {
              const { data, error } = await supabase.rpc('kw_oznacz_do_odswiezenia', { p_org: orgId });
              if (error) say(error.message, false); else { say(`Oznaczono do ponownego pobrania: ${data}. Otwórz EKW – skrypt poprowadzi po kolejnych księgach.`); loadKws(); }
            }}>Odśwież wszystkie</button>
            <a href={EKW_URL} target="_blank" rel="noreferrer"><button className="sec">Otwórz EKW (pobierz niezsynchronizowane)</button></a>
            <input style={{ marginTop: 10 }} placeholder="Szukaj: numer, właściciel, położenie, wydział…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
              <select style={{ width: 'auto' }} value={fStatus} onChange={(e) => setFStatus(e.target.value)} title="Status">
                <option value="">Status: wszystkie</option>
                {STATUSY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select style={{ width: 'auto' }} value={fPrio} onChange={(e) => setFPrio(e.target.value)} title="Lista priorytetowa">
                <option value="">Priorytet: wszystkie</option>
                <option value="tak">⭐ tylko priorytetowe</option>
                <option value="nie">bez priorytetu</option>
              </select>
              <select style={{ width: 'auto' }} value={fLokal} onChange={(e) => setFLokal(e.target.value)} title="KW lokali">
                <option value="">Lokale: wszystkie</option>
                <option value="nie">bez KW lokali</option>
                <option value="tak">🏢 tylko KW lokali</option>
              </select>
              <select style={{ width: 'auto' }} value={sortKey} onChange={(e) => { setSortKey(e.target.value as SortKey); setSortAsc(true); }} title="Sortowanie">
                {(Object.keys(SORTS) as SortKey[]).map((k) => <option key={k} value={k}>Sortuj: {SORTS[k]}</option>)}
              </select>
              <button className="sec" onClick={() => setSortAsc((a) => !a)} title="Kierunek sortowania">{sortAsc ? '▲ rosnąco' : '▼ malejąco'}</button>
              {(fStatus || fPrio || fLokal || q) && <button className="sec" onClick={() => { setFStatus(''); setFPrio(''); setFLokal(''); setQ(''); }}>Wyczyść filtry</button>}
            </div>
            {(sortKey === 'wlasciciel' || sortKey === 'polozenie' || sortKey === 'pobrano_at') && <p className="muted" style={{ margin: '6px 0 0' }}>Sortowanie po tej kolumnie pokazuje tylko księgi, które mają już pobrane dane.</p>}
            <table style={{ marginTop: 10 }}>
              <thead><tr>
                <th style={{ cursor: 'pointer' }} onClick={() => sortuj('numer')}>Numer KW{strzalka('numer')}</th>
                <th style={{ cursor: 'pointer' }} onClick={() => sortuj('wlasciciel')}>Właściciel{strzalka('wlasciciel')}</th>
                <th style={{ cursor: 'pointer' }} onClick={() => sortuj('polozenie')}>Położenie{strzalka('polozenie')}</th>
                <th style={{ cursor: 'pointer' }} onClick={() => sortuj('kolejnosc')}>Status{strzalka('kolejnosc')}</th>
                <th style={{ cursor: 'pointer' }} onClick={() => sortuj('pobrano_at')}>Synchronizacja{strzalka('pobrano_at')}</th>
              </tr></thead>
              <tbody>
                {grouped.map(([kod, list]) => (
                  <Fragment key={kod}>
                    {kod && <tr><td colSpan={5} style={{ background: '#eef3f8', fontWeight: 600 }}>{kod} – {nazwaSadu(kod) || 'wydział'} ({list.length})</td></tr>}
                    {list.map((k) => (
                      <tr key={k.numer} className="row" onClick={() => otworz(k)}>
                        <td>{k.priorytet != null && <span title={`Priorytet #${k.priorytet}`}>⭐ </span>}{k.kw_lokalu && <span className="warn" title={k.budynek_kw ? `KW lokalu w budynku ${k.budynek_kw} – najniższy priorytet` : 'KW lokalu – najniższy priorytet'}>🏢 lokal </span>}{k.numer}</td><td>{k.wlasciciel || ''}</td><td>{k.polozenie || ''}</td>
                        <td>{statusLabel(k.status)}</td>
                        <td>{k.pobrano_at ? fmt(k.pobrano_at) : <span className="no">brak danych</span>}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
                {!kws.length && <tr><td colSpan={5} className="muted">{filtrAktywny ? 'Brak wyników.' : 'Brak ksiąg – dodaj je poniżej.'}</td></tr>}
              </tbody>
            </table>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              <button className="sec" disabled={page === 0} onClick={() => setPage(0)}>«</button>
              <button className="sec" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹ Poprzednia</button>
              <span className="muted">Strona {page + 1} z {pages} · {total ? `${page * PAGE + 1}–${Math.min(total, page * PAGE + PAGE)}` : '0'} z {total.toLocaleString('pl-PL')}</span>
              <button className="sec" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Następna ›</button>
              <button className="sec" disabled={page + 1 >= pages} onClick={() => setPage(pages - 1)}>»</button>
            </div>
          </div>

          {sel && <Detail kw={sel} close={() => setSel(null)} reload={loadKws} say={say} />}
          <PriorityList orgId={orgId} reload={loadKws} say={say} />
          <AddKw orgId={orgId} uid={uid} reload={loadKws} say={say} />
        </>
      )}

      <LogPanel />
      <Connect />
    </>
  );
}

function OrgPanel({ orgs, orgId, setOrgId, org, reload, say, canCreate }: any) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  return (
    <div className="card">
      <h2>Projekt (organizacja)</h2>
      <div className="row2">
        <div>
          {orgs.length > 0 && (
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o: Org) => <option key={o.id} value={o.id}>{o.name} ({o.role === 'owner' ? 'właściciel' : 'członek'})</option>)}
            </select>
          )}
          <div style={{ height: 8 }} />
          {!canCreate && !orgs.length && <p className="muted">Nie należysz jeszcze do żadnego projektu. Poproś właściciela projektu, żeby dodał Cię po adresie e-mail.</p>}
          {canCreate && <>
          <input placeholder="Nazwa nowego projektu" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={!name.trim()} onClick={async () => {
            const { data, error } = await supabase.rpc('kw_create_org', { p_name: name });
            if (error) say(error.message.includes('not_allowed') ? 'Tworzenie projektów jest ograniczone do zaproszonych kont. Poproś właściciela, żeby dodał Cię do swojego projektu.' : error.message, false); else { setName(''); say('Projekt utworzony.'); await reload(); setOrgId(data); }
          }}>Utwórz projekt</button>
          </>}
        </div>
        {org?.role === 'owner' && (
          <div>
            <p className="muted" style={{ margin: '0 0 6px' }}>Udostępnij projekt (osoba musi mieć już konto):</p>
            <input type="email" placeholder="e-mail osoby" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button disabled={!email.trim()} onClick={async () => {
              const { error } = await supabase.rpc('kw_add_member', { p_org: orgId, p_email: email });
              if (error) say(error.message === 'user_not_found' ? 'Nie ma konta z takim e-mailem – niech najpierw się zarejestruje.' : error.message, false);
              else { setEmail(''); say('Dodano do projektu.'); }
            }}>Dodaj do projektu</button>
          </div>
        )}
      </div>
    </div>
  );
}

function PriorityList({ orgId, reload, say }: any) {
  const [txt, setTxt] = useState('');
  const [cnt, setCnt] = useState<number | null>(null);
  useEffect(() => {
    supabase.from('kw_ksiegi').select('numer', { count: 'exact', head: true }).eq('org_id', orgId).not('priorytet', 'is', null)
      .then(({ count }) => setCnt(count || 0));
  }, [orgId, reload]);
  async function zapisz() {
    const nums = txt.split(/[\s,;]+/).filter((x) => /\d/.test(x));
    if (nums.length && !window.confirm(`Zastąpić listę priorytetową (${nums.length} pozycji w kolejności wpisania)?`)) return;
    const { data, error } = await supabase.rpc('kw_ustaw_priorytet', { p_org: orgId, p_numery: nums });
    if (error) { say(error.message, false); return; }
    say(`Lista priorytetowa: ${data} ksiąg (z ${nums.length} podanych numerów).`);
    setTxt(''); reload();
  }
  return (
    <div className="card">
      <h3>⭐ Lista priorytetowa {cnt != null && <span className="muted">({cnt} ksiąg)</span>}</h3>
      <div className="muted">Wklej numery (same środkowe, np. 1645, albo pełne PO1P/00001645/4) – po spacji, przecinku lub w nowych liniach. Kolejność = kolejność pobierania; zastępuje poprzednią listę. Pusta lista czyści priorytety.</div>
      <textarea rows={5} style={{ width: '100%', boxSizing: 'border-box', marginTop: 6 }} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="1645 250446 112739 …" />
      <button onClick={zapisz}>Zapisz listę priorytetową</button>
    </div>
  );
}

function AddKw({ orgId, uid, reload, say }: any) {
  const [filtr, setFiltr] = useState('');
  const [kodSel, setKod] = useState('');
  const [od, setOd] = useState('');
  const [doo, setDoo] = useState('');
  const [text, setText] = useState('');
  const grupy = useMemo(() => grupySadow(filtr), [filtr]);
  const wszystkie = grupy.flatMap((g) => g.sady);
  const dokladny = wszystkie.find((x) => x[0] === filtr.trim().toUpperCase());
  // wybór ręczny, a gdy go brak: dokładny kod z pola szukania lub jedyny wynik filtra
  const kod = kodSel && wszystkie.some((x) => x[0] === kodSel) ? kodSel : dokladny ? dokladny[0] : wszystkie.length === 1 ? wszystkie[0][0] : '';
  const z = useMemo(() => (od ? policz(kod, od, doo) : { ile: 0, blad: '' } as { ile: number; pierwszy?: string; ostatni?: string; blad?: string }), [kod, od, doo]);

  async function dodaj(nums: string[]) {
    const N = 1000;
    for (let i = 0; i < nums.length; i += N) {
      const { error } = await supabase.from('kw_ksiegi').upsert(
        nums.slice(i, i + N).map((numer) => ({ org_id: orgId, numer, added_by: uid })),
        { onConflict: 'org_id,numer', ignoreDuplicates: true });
      if (error) { say(`Błąd po ${i} ksiegach: ${error.message}`, false); reload(); return false; }
      if (nums.length > N) say(`Dodawanie… ${Math.min(i + N, nums.length)} / ${nums.length}`);
    }
    say(`Dodano: ${nums.length} (duplikaty pominięte).`); reload(); return true;
  }
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);
  const cyfra = kod && od ? cyfraKontrolna(kod, pad8(od)) : null;

  return (
    <div className="card">
      <h2>Dodaj księgi</h2>
      <div className="row2">
        <div>
          <label className="muted">Sąd (kod wydziału)</label>
          <input placeholder="Szukaj: kod lub miasto, np. PO1P albo Poznań" value={filtr} onChange={(e) => setFiltr(e.target.value)} />
          <div style={{ marginTop: 6, maxHeight: 220, overflowY: 'auto', border: '1px solid #cfd8e3', borderRadius: 6, background: '#fff' }}>
            {grupy.map((g) => (
              <div key={g.prefix}>
                <div style={{ position: 'sticky', top: 0, background: '#eef3f8', fontWeight: 600, fontSize: 12, padding: '3px 8px' }}>{g.prefix} – {g.nazwa || 'okręg'}</div>
                {g.sady.map(([c, n]) => {
                  const on = c === kod;
                  return (
                    <div key={c} role="option" aria-selected={on} onClick={() => setKod(c)}
                      style={{ padding: '4px 8px', cursor: 'pointer', background: on ? '#1f6feb' : 'transparent', color: on ? '#fff' : 'inherit', fontWeight: on ? 600 : 400 }}>
                      {on ? '✓ ' : ''}{c} – {n}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {!grupy.length && <p className="muted">Brak sądu pasującego do „{filtr}”.</p>}
        </div>
        <div>
          <label className="muted">Numer księgi (uzupełniany zerami do 8 cyfr) – pojedynczy lub zakres</label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input inputMode="numeric" placeholder="od, np. 40000" value={od} onChange={(e) => setOd(digits(e.target.value))} onBlur={() => od && setOd(pad8(od))} />
            <input inputMode="numeric" placeholder="do (opcjonalnie)" value={doo} onChange={(e) => setDoo(digits(e.target.value))} onBlur={() => doo && setDoo(pad8(doo))} />
          </div>
          <p className="muted" style={{ margin: '6px 0' }}>
            {kod ? <>Wybrano: <b>{kod}</b> – {nazwaSadu(kod)}. </> : 'Wybierz sąd z listy. '}
            Cyfra kontrolna jest wyliczana automatycznie{cyfra !== null ? <> (dla pierwszej: <b>{cyfra}</b>)</> : null}.
          </p>
          {z.blad && od && <p className="no">{z.blad}</p>}
          {z.ile > 0 && (
            <p className="muted">
              Zostanie dodanych: <b>{z.ile.toLocaleString('pl-PL')}</b> · {z.pierwszy}{z.ile > 1 ? ` … ${z.ostatni}` : ''}
            </p>
          )}
          <button disabled={!z.ile} onClick={async () => { if (z.ile > 5000 && !window.confirm(`Dodać ${z.ile.toLocaleString('pl-PL')} ksiąg?`)) return; if (await dodaj(buduj(kod, od, doo).numery)) { setOd(''); setDoo(''); } }}>
            Dodaj {z.ile > 1 ? `${z.ile.toLocaleString('pl-PL')} ksiąg` : 'księgę'}
          </button>
        </div>
      </div>
      <details style={{ marginTop: 10 }}>
        <summary>Wklej listę numerów</summary>
        <textarea placeholder={'Jedna w linii, np.\nPO1P/00000142/1'} value={text} onChange={(e) => setText(e.target.value)} />
        <button disabled={!text.trim()} onClick={async () => {
          const nums = [...new Set<string>(text.split('\n').map((x) => x.trim().toUpperCase()).filter(Boolean))];
          const bad = nums.filter((n) => !NUM_RE.test(n));
          if (bad.length) return say('Zły format: ' + bad.join(', '), false);
          if (await dodaj(nums)) setText('');
        }}>Dodaj z listy</button>
      </details>
    </div>
  );
}

const DZIALY = ['Okładka', 'Dział I-O', 'Dział I-Sp', 'Dział II', 'Dział III', 'Dział IV'];
function parseRows(v: string): string[][] | null {
  try { const j = JSON.parse(v); if (j && j.v === 2 && Array.isArray(j.rows)) return j.rows; } catch { /* stary format: zwykły tekst */ }
  return null;
}
function EkwTable({ v }: { v: string }) {
  const rows = parseRows(v);
  if (!rows) return <pre>{v}</pre>;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return (
    <table className="ekw">
      <tbody>
        {rows.map((r, i) => {
          const filled = r.filter(Boolean);
          if (filled.length === 1) return <tr key={i}><td colSpan={cols} className="ekw-h">{filled[0]}</td></tr>;
          return (
            <tr key={i}>
              {r.map((c, j) => <td key={j} colSpan={j === r.length - 1 ? cols - j : 1} style={{ whiteSpace: 'pre-wrap' }}>{c}</td>)}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Detail({ kw, close, reload, say }: { kw: Kw; close: () => void; reload: () => void; say: any }) {
  const d = (kw.dzialy || {}) as Record<string, string>;
  const dz = [...DZIALY.filter((k) => d[k]), ...Object.keys(d).filter((k) => !DZIALY.includes(k))];
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f);
  }, [close]);
  const pola: [string, string | null | undefined][] = [
    ['Numer księgi wieczystej', kw.numer], ['Typ księgi wieczystej', kw.typ],
    ['Oznaczenie wydziału prowadzącego księgę wieczystą', kw.wydzial],
    ['Data zapisania księgi wieczystej', kw.data_zapisania], ['Data zamknięcia księgi wieczystej', kw.data_zamkniecia],
    ['Położenie', kw.polozenie], ['Właściciel / użytkownik wieczysty', kw.wlasciciel],
  ];
  return (
    <div className="ekw-overlay" onClick={close}>
      <div className="ekw-page" onClick={(e) => e.stopPropagation()}>
        <div className="ekw-bar">
          <b>Księga wieczysta {kw.numer}</b>
          <span>
            <button onClick={async () => {
              const { error } = await supabase.rpc('kw_oznacz_do_odswiezenia', { p_org: kw.org_id, p_numery: [kw.numer] });
              if (error) say(error.message, false); else { say('Oznaczono do ponownego pobrania.'); reload(); close(); }
            }}>Odśwież</button>
            <button className="sec" onClick={async () => {
              if (!confirm(`Usunąć ${kw.numer} z projektu?`)) return;
              const { error } = await supabase.from('kw_ksiegi').delete().eq('org_id', kw.org_id).eq('numer', kw.numer);
              if (error) say(error.message, false); else { reload(); close(); }
            }}>Usuń</button>
            <button className="sec" onClick={close}>Zamknij ✕</button>
          </span>
        </div>
        <p className="muted">Synchronizacja: {kw.pobrano_at ? fmt(kw.pobrano_at) : 'brak'}</p>
        {kw.poprzednie && <p className="warn">Czeka na ponowne pobranie (poprzednia synchronizacja: {fmt(kw.poprzednie.pobrano_at)}).</p>}
        <table className="ekw">
          <tbody>
            {pola.map(([l, v]) => <tr key={l}><td className="ekw-l">{l}</td><td>{v || <span className="no">—</span>}</td></tr>)}
          </tbody>
        </table>
        {dz.map((k) => (<div key={k}><h3 className="ekw-dz">{k}</h3><EkwTable v={d[k]} /></div>))}
        {!dz.length && <p className="muted">Brak pobranych działów – otwórz księgę w EKW z włączonym skryptem albo użyj „Odśwież”.</p>}
        {dz.some((k) => !parseRows(d[k])) && <p className="muted">Część działów pobrano starszą wersją skryptu (sam tekst) – „Odśwież” pobierze je w pełnym układzie.</p>}
      </div>
    </div>
  );
}

type LogRow = { id: number; t: string; type: string; detail: string; n: number; ver: string | null };
const LOG_ALERT = ['blokada', 'captcha', 'stop', 'limit', 'blad'];
function LogPanel() {
  const [rows, setRows] = useState<LogRow[]>([]);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [kind, setKind] = useState<'wszystko' | 'automat' | 'uzytkownik' | 'klawisze' | 'telemetria' | 'tel_klik' | 'tel_ruch' | 'tel_srodowisko'>('wszystko');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    let q = supabase.from('kw_log').select('id,t,type,detail,n,ver').order('t', { ascending: false }).limit(200);
    if (onlyAlerts) q = q.in('type', LOG_ALERT);
    if (kind === 'uzytkownik') q = q.eq('type', 'uz:klik');
    else if (kind === 'klawisze') q = q.eq('type', 'uz:znak');
    else if (kind === 'telemetria') q = q.like('type', 'tel:%');
    else if (kind === 'tel_klik') q = q.eq('type', 'tel:klik');
    else if (kind === 'tel_ruch') q = q.in('type', ['tel:mysz', 'tel:scroll']);
    else if (kind === 'tel_srodowisko') q = q.in('type', ['tel:srodowisko', 'tel:strona', 'tel:nawigacja', 'tel:zasoby', 'tel:podsumowanie']);
    else if (kind === 'automat') q = q.not('type', 'like', 'uz:%').not('type', 'like', 'tel:%');
    else q = q.neq('type', 'uz:znak').not('type', 'like', 'tel:%');
    const { data, error } = await q;
    if (error) setErr(error.message); else { setErr(''); setRows((data as LogRow[]) || []); }
  }, [onlyAlerts, kind]);
  useEffect(() => { load(); }, [load]);
  const today = new Date().toDateString();
  const blocks = rows.filter((r) => (r.type === 'blokada' || r.type === 'captcha') && new Date(r.t).toDateString() === today).length;
  const lastBlock = rows.find((r) => r.type === 'blokada' || r.type === 'captcha');
  const maxN = rows.reduce((m, r) => (new Date(r.t).toDateString() === today ? Math.max(m, r.n) : m), 0);
  return (
    <div className="card">
      <h2>Dziennik skryptu EKW</h2>
      <p className="muted">Ruchy automatu, blokady, Twoje kliknięcia (uz:klik), klawisze (uz:znak) oraz pełna telemetria przeglądarki (tel:*: środowisko, mysz, przewijanie, ładowanie, okno, błędy) na stronie EUKW wysyłane ze skryptu (co minutę, a przy blokadzie od razu). Wpisy „blokada/captcha” zawierają tempo, przy którym wystąpiły.</p>
      <p>Dziś: <b>{maxN}</b> ksiąg rozpoczętych, <b className={blocks ? 'no' : 'ok'}>{blocks}</b> blokad/captcha.
        {lastBlock && <> Ostatnia: {fmt(lastBlock.t)} – {lastBlock.detail}</>}</p>
      <label style={{ fontSize: 13 }}><input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} /> tylko blokady, limity, stopy i błędy</label>{' '}
      {' '}<select value={kind} onChange={(e) => setKind(e.target.value as any)} style={{ fontSize: 13 }}>
        <option value="wszystko">wszystkie (bez klawiszy)</option>
        <option value="automat">tylko automat i blokady</option>
        <option value="uzytkownik">moje kliknięcia (uz:klik)</option>
        <option value="klawisze">moje klawisze (uz:znak)</option>
        <option value="telemetria">telemetria – wszystko (tel:*)</option>
        <option value="tel_klik">telemetria – kliknięcia (zaufane / niezaufane)</option>
        <option value="tel_ruch">telemetria – mysz i przewijanie</option>
        <option value="tel_srodowisko">telemetria – środowisko, strona, ładowanie</option>
      </select>{' '}
      <button className="sec" onClick={load}>Odśwież</button>
      {err && <p className="no">{err}</p>}
      <div style={{ maxHeight: 320, overflow: 'auto', marginTop: 8 }}>
        <table>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmt(r.t)}</td>
                <td className={LOG_ALERT.includes(r.type) ? 'no' : ''}>{r.type}</td>
                <td>{r.detail}</td>
              </tr>
            ))}
            {!rows.length && <tr><td className="muted">Brak wpisów.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Connect() {
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!left) return;
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  async function gen() {
    setMsg('');
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const c = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
    const { error } = await supabase.from('kw_pairings').insert({ code: c });
    if (error) return setMsg(error.message);
    setCode(c); setLeft(600);
  }

  return (
    <div className="card">
      <h2>Połącz skrypt z EKW</h2>
      <ol>
        <li>Zainstaluj dodatek <a href="https://www.tampermonkey.net/" target="_blank" rel="noreferrer">Tampermonkey</a> w przeglądarce (tylko raz).</li>
        <li>Kliknij <a href="/ekw.user.js"><b>instalację skryptu</b></a> i potwierdź w Tampermonkey (tylko raz; skrypt aktualizuje się sam).</li>
        <li>Otwórz <a href={EKW_URL} target="_blank" rel="noreferrer">stronę EKW</a>. W panelu skryptu (prawy dolny róg) wpisz poniższy kod. Kod jest jednorazowy i ważny 10 minut.</li>
        <li>Skrypt pokaże listę Twoich ksiąg do uzupełnienia. „Wpisz następną” wypełnia formularz, Ty klikasz „Wyszukaj Księgę”, „Przeglądanie aktualnej treści” i pięć zakładek działów. Dane zapisują się same.</li>
      </ol>
      <button onClick={gen}>Wygeneruj kod parowania</button>
      {code && left > 0 && <div className="code">{code}</div>}
      {code && left > 0 && <span className="muted">ważny jeszcze {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}
      {code && left === 0 && <p className="muted">Kod wygasł – wygeneruj nowy.</p>}
      {msg && <p className="no">{msg}</p>}
      <p className="muted">Skrypt nie wysyła własnych zapytań do EKW – tylko zapisuje to, co sam przeglądasz. EKW ma ochronę przed automatami, więc przejście przez księgę jest ręczne.</p>
    </div>
  );
}

function AdminPanel({ say }: { say: (t: string, ok?: boolean) => void }) {
  const [list, setList] = useState<{ email: string; admin: boolean }[]>([]);
  const [email, setEmail] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('kw_list_allowed');
    if (error) say(error.message, false); else setList(data || []);
  }, [say]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="card">
      <h2>Panel administratora – kto może zakładać projekty</h2>
      <p className="muted">Rejestracja kont jest otwarta (wspólny projekt Supabase), ale własne projekty z księgami mogą tworzyć tylko adresy z tej listy. Do cudzego projektu można być dodanym bez wpisu na liście.</p>
      <table>
        <tbody>
          {list.map((a) => (
            <tr key={a.email}>
              <td>{a.email}{a.admin ? ' (admin)' : ''}</td>
              <td style={{ textAlign: 'right' }}>
                {!a.admin && <button className="sec" onClick={async () => {
                  const { error } = await supabase.rpc('kw_disallow_email', { p_email: a.email });
                  if (error) say(error.message, false); else load();
                }}>Usuń</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input type="email" placeholder="e-mail do dodania" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button disabled={!email.trim()} onClick={async () => {
          const { error } = await supabase.rpc('kw_allow_email', { p_email: email });
          if (error) say(error.message === 'bad_email' ? 'Niepoprawny adres e-mail.' : error.message, false); else { setEmail(''); load(); }
        }}>Dodaj</button>
      </div>
    </div>
  );
}
