'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { DOMYSLNE, bladPL, wczytajUstawienia, zapiszUstawienia, type Ustawienia } from '@/lib/ustawienia';
import { IC, Ico } from './ui';

export type Org = { id: string; name: string; role: string };
type Ctx = {
  session: Session; orgs: Org[]; org: Org | null; setOrgId: (id: string) => void; reloadOrgs: () => Promise<void>;
  ust: Ustawienia | null; zapiszUst: (patch: Partial<Ustawienia>) => Promise<boolean>;
  access: { allowed: boolean; admin: boolean }; say: (t: string, ok?: boolean) => void;
};
const C = createContext<Ctx | null>(null);
export const usePanel = () => { const c = useContext(C); if (!c) throw new Error('usePanel poza Panel'); return c; };

const NAV: [string, string, ReactNode][] = [
  ['/', 'Przegląd', IC.home], ['/ksiegi', 'Księgi', IC.book], ['/priorytety', 'Priorytety', IC.star],
  ['/dziennik', 'Dziennik', IC.log], ['/skrypt', 'Skrypt i połączenie', IC.plug], ['/ustawienia', 'Ustawienia', IC.gear],
];

function applyTheme(motyw?: string, gestosc?: string) {
  const r = document.documentElement;
  if (motyw === 'jasny') r.dataset.theme = 'light'; else if (motyw === 'ciemny') r.dataset.theme = 'dark'; else delete r.dataset.theme;
  if (gestosc === 'zwarta') r.dataset.density = 'compact'; else delete r.dataset.density;
  try { localStorage.setItem('kw_wyglad', JSON.stringify({ motyw, gestosc })); } catch {}
}

export function Panel({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);
  useEffect(() => { // motyw z pamięci przeglądarki – bez błysku przed wczytaniem ustawień z bazy
    try { const v = JSON.parse(localStorage.getItem('kw_wyglad') || '{}'); applyTheme(v.motyw, v.gestosc); } catch {}
  }, []);
  if (!ready) return <div className="content" role="status">Ładowanie…</div>;
  if (!session) return <main className="content"><h1>KW-dane</h1><AuthForm /></main>;
  return <Shell session={session}>{children}</Shell>;
}

function AuthForm() {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  async function go(kind: 'login' | 'signup') {
    setBusy(true); setMsg('');
    const { data, error } = kind === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) setMsg(bladPL(error));
    else if (kind === 'signup' && !data.session) setMsg('Konto utworzone – potwierdź adres e-mail, a potem zaloguj się.');
  }
  return (
    <form className="card" style={{ maxWidth: 380 }} onSubmit={(e) => { e.preventDefault(); go('login'); }}>
      <h2>Logowanie</h2>
      <label className="f" htmlFor="em">E-mail</label>
      <input id="em" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
      <div style={{ height: 8 }} />
      <label className="f" htmlFor="pw">Hasło</label>
      <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      <div className="btns" style={{ marginTop: 12 }}>
        <button type="submit" disabled={busy}>Zaloguj</button>
        <button type="button" className="sec" disabled={busy} onClick={() => go('signup')}>Załóż konto</button>
      </div>
      {msg && <p className="no" role="alert">{msg}</p>}
    </form>
  );
}

function Shell({ session, children }: { session: Session; children: ReactNode }) {
  const uid = session.user.id;
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgIdS] = useState('');
  const [ust, setUst] = useState<Ustawienia | null>(null);
  const [access, setAccess] = useState({ allowed: false, admin: false });
  const [toast, setToast] = useState<{ t: string; ok: boolean } | null>(null);
  const say = useCallback((t: string, ok = true) => setToast({ t, ok }), []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.ok ? 4000 : 8000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { setOpen(false); }, [path]);

  const reloadOrgs = useCallback(async () => {
    const { data: mem, error } = await supabase.from('kw_org_members').select('org_id, role').eq('user_id', uid);
    if (error) { say(bladPL(error), false); return; }
    const ids = (mem || []).map((m: any) => m.org_id);
    if (!ids.length) { setOrgs([]); return; }
    const { data: o } = await supabase.from('kw_organizations').select('id, name').in('id', ids).order('created_at');
    const list = (o || []).map((x: any) => ({ id: x.id, name: x.name, role: (mem || []).find((m: any) => m.org_id === x.id)?.role }));
    setOrgs(list);
    let saved = ''; try { saved = localStorage.getItem('kw_org') || ''; } catch {}
    setOrgIdS((cur) => cur && list.some((l) => l.id === cur) ? cur : list.some((l) => l.id === saved) ? saved : list[0]?.id || '');
  }, [uid, say]);
  useEffect(() => { reloadOrgs(); }, [reloadOrgs]);
  useEffect(() => { supabase.rpc('kw_my_access').then(({ data }) => data && setAccess(data)); }, [uid]);
  const setOrgId = (id: string) => { setOrgIdS(id); try { localStorage.setItem('kw_org', id); } catch {} };

  useEffect(() => {
    if (!orgId) { setUst(null); return; }
    let live = true;
    wczytajUstawienia(orgId).then((u) => { if (live) { setUst(u); applyTheme(u.wyglad?.motyw, u.wyglad?.gestosc); } })
      .catch((e) => { if (live) { setUst({ ...DOMYSLNE, org_id: orgId }); say('Nie wczytano ustawień (użyto domyślnych): ' + bladPL(e), false); } });
    return () => { live = false; };
  }, [orgId, say]);

  const zapiszUst = useCallback(async (patch: Partial<Ustawienia>) => {
    if (!ust) return false;
    const next = { ...ust, ...patch };
    try { await zapiszUstawienia(next); setUst(next); applyTheme(next.wyglad?.motyw, next.wyglad?.gestosc); return true; }
    catch (e) { say('Nie zapisano ustawień: ' + bladPL(e), false); return false; }
  }, [ust, say]);

  const org = useMemo(() => orgs.find((o) => o.id === orgId) || null, [orgs, orgId]);
  const value: Ctx = { session, orgs, org, setOrgId, reloadOrgs, ust, zapiszUst, access, say };

  return (
    <C.Provider value={value}>
      <a className="skip" href="#glowna">Przejdź do treści</a>
      <div className="shell">
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <nav className={'nav' + (open ? ' open' : '')} aria-label="Główna nawigacja">
          <div className="brand">KW-dane</div>
          {orgs.length > 0 && (
            <div style={{ padding: '0 4px 8px' }}>
              <label className="f" htmlFor="orgsel">Projekt</label>
              <select id="orgsel" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
          )}
          {NAV.map(([href, label, ico]) => (
            <Link key={href} href={href} className="item" aria-current={(href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined}>
              <Ico d={ico} />{label}
            </Link>
          ))}
          <div className="spacer" />
          <div className="muted" style={{ padding: '0 10px', wordBreak: 'break-all' }}>{session.user.email}</div>
          <button className="sec" onClick={() => supabase.auth.signOut()}>Wyloguj</button>
        </nav>
        <div style={{ minWidth: 0 }}>
          <div className="topbar">
            <button className="ghost" aria-label="Otwórz menu" aria-expanded={open} onClick={() => setOpen(true)}><Ico d={IC.menu} /></button>
            <b>KW-dane</b>
          </div>
          <main id="glowna" className="content">
            {org ? children : orgs.length === 0 ? <NoOrg /> : null}
          </main>
        </div>
      </div>
      {toast && <div className={'toast ' + (toast.ok ? 'ok' : 'no')} role={toast.ok ? 'status' : 'alert'}>{toast.t}</div>}
    </C.Provider>
  );
}

function NoOrg() {
  const { access, say, reloadOrgs } = usePanel();
  const [name, setName] = useState('');
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h2>Brak projektu</h2>
      <p className="muted">Nie należysz jeszcze do żadnego projektu. Poproś właściciela, żeby dodał Cię po adresie e-mail{access.allowed ? ', albo utwórz własny:' : '.'}</p>
      {access.allowed && <div className="btns">
        <input aria-label="Nazwa nowego projektu" placeholder="Nazwa nowego projektu" value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 280 }} />
        <button disabled={!name.trim()} onClick={async () => {
          const { error } = await supabase.rpc('kw_create_org', { p_name: name });
          if (error) say(bladPL(error), false); else { say('Projekt utworzony.'); reloadOrgs(); }
        }}>Utwórz projekt</button>
      </div>}
    </div>
  );
}
