'use client';
import { useEffect, useState } from 'react';
import { usePanel } from '@/components/Panel';
import { PageHead, Skeleton } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { GRUPY_KOLEJNOSCI, KOLUMNY, KOLUMNY_DOMYSLNE, bladPL, type Ustawienia } from '@/lib/ustawienia';

type Num = { k: keyof Ustawienia; l: string; min: number; max: number; unit?: string; hint?: string };
const LIMITY: Num[] = [
  { k: 'limit_dzienny', l: 'Limit ksiąg na dobę', min: 0, max: 32000, hint: '0 = bez limitu' },
  { k: 'przerwa_co', l: 'Przerwa co N ksiąg', min: 0, max: 10, hint: '0 = bez przerw, maks. 10' },
  { k: 'odstep_min_s', l: 'Odstęp między księgami – min.', min: 30, max: 3600, unit: 's', hint: 'min. 30 s' },
  { k: 'odstep_max_s', l: 'Odstęp między księgami – maks.', min: 30, max: 3600, unit: 's' },
  { k: 'przerwa_min_s', l: 'Długość przerwy – min.', min: 180, max: 7200, unit: 's', hint: 'min. 180 s' },
  { k: 'przerwa_max_s', l: 'Długość przerwy – maks.', min: 180, max: 7200, unit: 's' },
];

export default function Ustawienia() {
  const { ust, zapiszUst, say, org, orgs, setOrgId, reloadOrgs, access } = usePanel();
  const [d, setD] = useState<Ustawienia | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (ust) setD(ust); }, [ust?.org_id]);   // edycja lokalna; zapis przyciskiem
  if (!d || !ust) return <Skeleton rows={6} />;
  const set = (p: Partial<Ustawienia>) => setD((c) => ({ ...c!, ...p }));
  const bledy: string[] = [];
  for (const n of LIMITY) { const v = d[n.k] as number; if (!Number.isFinite(v) || v < n.min || v > n.max) bledy.push(`${n.l}: wartość od ${n.min} do ${n.max}.`); }
  if (d.odstep_max_s < d.odstep_min_s) bledy.push('Maksymalny odstęp nie może być krótszy od minimalnego.');
  if (d.przerwa_max_s < d.przerwa_min_s) bledy.push('Maksymalna przerwa nie może być krótsza od minimalnej.');
  if (!d.kolejnosc_grupy.length) bledy.push('Kolejność: zaznacz przynajmniej jedną grupę.');
  const dirty = JSON.stringify(d) !== JSON.stringify(ust);
  const save = async () => { setSaving(true); const ok = await zapiszUst(d); setSaving(false); if (ok) say('Zapisano ustawienia. Skrypt odczyta je przy najbliższym odświeżeniu kolejki.'); };

  const wyg = d.wyglad || {};
  const kol = wyg.kolumny?.length ? wyg.kolumny : KOLUMNY_DOMYSLNE;
  const toggleKol = (k: string) => set({ wyglad: { ...wyg, kolumny: kol.includes(k) ? kol.filter((x) => x !== k) : Object.keys(KOLUMNY).filter((x) => kol.includes(x) || x === k) } });
  const grupy = d.kolejnosc_grupy;
  const wszystkie = [...grupy, ...[0, 1, 2, 3, 4].filter((g) => !grupy.includes(g))];
  const przesun = (g: number, dir: -1 | 1) => { const i = grupy.indexOf(g), j = i + dir; if (i < 0 || j < 0 || j >= grupy.length) return; const n = [...grupy]; [n[i], n[j]] = [n[j], n[i]]; set({ kolejnosc_grupy: n }); };

  return (
    <>
      <PageHead title="Ustawienia" sub={<>Zapisywane w bazie dla projektu <b>{org!.name}</b>.</>}>
        {dirty && <button className="sec" onClick={() => setD(ust)}>Cofnij zmiany</button>}
        <button disabled={!dirty || saving || bledy.length > 0} onClick={save}>{saving ? 'Zapisywanie…' : 'Zapisz ustawienia'}</button>
      </PageHead>
      {bledy.length > 0 && <div className="msg no" role="alert"><ul style={{ margin: 0, paddingLeft: 18 }}>{bledy.map((b) => <li key={b}>{b}</li>)}</ul></div>}

      <div className="card">
        <h2>Automat (czytane przez skrypt)</h2>
        <p className="muted" style={{ marginTop: 0 }}>Granice są twarde: panel nie pozwala poluzować bezpieczników ponad wartości z wersji 5.19.0. Wykrywanie blokad i zatrzymanie po błędach działa zawsze.</p>
        <div className="grid g3">
          {LIMITY.map((n) => (
            <div key={n.k}><label className="f" htmlFor={n.k}>{n.l}{n.unit ? ` (${n.unit})` : ''}</label>
              <input id={n.k} type="number" min={n.min} max={n.max} value={Number.isFinite(d[n.k] as number) ? (d[n.k] as number) : ''}
                onChange={(e) => set({ [n.k]: e.target.value === '' ? NaN : Number(e.target.value) } as any)} />
              {n.hint && <span className="muted">{n.hint}</span>}</div>
          ))}
        </div>
        <div style={{ marginTop: 14 }}>
          <label><input type="checkbox" checked={d.tylko_priorytetowe} onChange={(e) => set({ tylko_priorytetowe: e.target.checked })} /> Tryb „tylko priorytetowe” (automat pobiera wyłącznie księgi z listy priorytetowej)</label>
        </div>
        <div style={{ marginTop: 10 }}>
          <label><input type="checkbox" checked={d.okno_aktywne} onChange={(e) => set({ okno_aktywne: e.target.checked })} /> Pracuj tylko w oknie godzin (czas lokalny przeglądarki ze skryptem)</label>
          {d.okno_aktywne && <div className="btns" style={{ marginTop: 8 }}>
            <label htmlFor="od">od</label><input id="od" type="number" min={0} max={23} value={d.okno_od} onChange={(e) => set({ okno_od: Number(e.target.value) })} style={{ width: 80 }} />
            <label htmlFor="do">do</label><input id="do" type="number" min={0} max={24} value={d.okno_do} onChange={(e) => set({ okno_do: Number(e.target.value) })} style={{ width: 80 }} />
            <span className="muted">godz.; „od” większe niż „do” = okno przez północ</span></div>}
        </div>
      </div>

      <div className="card">
        <h2>Kolejność pobierania</h2>
        <p className="muted" style={{ marginTop: 0 }}>Skrypt bierze księgi grupami, od góry. Odznaczona grupa jest pomijana. Domyślnie: wszystkie, w kolejności jak poniżej.</p>
        <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {wszystkie.map((g) => { const on = grupy.includes(g), i = grupy.indexOf(g); return (
            <li key={g} className="btns" style={{ padding: '4px 0', borderBottom: '1px solid var(--border)', opacity: on ? 1 : .6 }}>
              <label style={{ flex: 1 }}><input type="checkbox" checked={on} onChange={() => set({ kolejnosc_grupy: on ? grupy.filter((x) => x !== g) : [...grupy, g] })} /> {on ? `${i + 1}. ` : ''}{GRUPY_KOLEJNOSCI[g]}</label>
              <button className="ghost sm" disabled={!on || i === 0} onClick={() => przesun(g, -1)} aria-label={`${GRUPY_KOLEJNOSCI[g]} – wyżej`}>▲</button>
              <button className="ghost sm" disabled={!on || i === grupy.length - 1} onClick={() => przesun(g, 1)} aria-label={`${GRUPY_KOLEJNOSCI[g]} – niżej`}>▼</button>
            </li>); })}
        </ol>
      </div>

      <div className="card">
        <h2>Wygląd</h2>
        <div className="grid g2">
          <div><label className="f" htmlFor="motyw">Motyw</label>
            <select id="motyw" value={wyg.motyw || 'auto'} onChange={(e) => set({ wyglad: { ...wyg, motyw: e.target.value as any } })}>
              <option value="auto">zgodnie z systemem</option><option value="jasny">jasny</option><option value="ciemny">ciemny</option></select></div>
          <div><label className="f" htmlFor="gest">Gęstość tabel</label>
            <select id="gest" value={wyg.gestosc || 'normalna'} onChange={(e) => set({ wyglad: { ...wyg, gestosc: e.target.value as any } })}>
              <option value="normalna">normalna</option><option value="zwarta">zwarta</option></select></div>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}><legend className="f">Kolumny w tabeli Księgi</legend>
          <div className="btns">{Object.entries(KOLUMNY).map(([k, l]) => <label key={k}><input type="checkbox" checked={kol.includes(k)} disabled={kol.includes(k) && kol.length === 1} onChange={() => toggleKol(k)} /> {l}</label>)}</div>
        </fieldset>
        <p className="muted">Zapisane widoki filtrów ({d.widoki.length}) tworzysz na ekranie Księgi.</p>
      </div>

      <Organizacje />
      {access.admin && <Admin />}
    </>
  );
}

function Organizacje() {
  const { say, org, orgs, setOrgId, reloadOrgs, access } = usePanel();
  const [name, setName] = useState(''); const [email, setEmail] = useState('');
  return (
    <div className="card">
      <h2>Organizacje i członkowie</h2>
      <div className="grid g2">
        <div>
          <label className="f" htmlFor="orgs">Aktywny projekt</label>
          <select id="orgs" value={org!.id} onChange={(e) => setOrgId(e.target.value)}>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.role === 'owner' ? 'właściciel' : 'członek'})</option>)}</select>
          {access.allowed && <div className="btns" style={{ marginTop: 10 }}>
            <input aria-label="Nazwa nowego projektu" placeholder="Nazwa nowego projektu" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1 }} />
            <button disabled={!name.trim()} onClick={async () => {
              const { data, error } = await supabase.rpc('kw_create_org', { p_name: name });
              if (error) say(error.message.includes('not_allowed') ? 'Tworzenie projektów jest ograniczone do zaproszonych kont.' : bladPL(error), false);
              else { setName(''); say('Projekt utworzony.'); await reloadOrgs(); setOrgId(data); }
            }}>Utwórz projekt</button></div>}
        </div>
        {org!.role === 'owner' ? (
          <div>
            <label className="f" htmlFor="memail">Dodaj członka (osoba musi mieć już konto)</label>
            <div className="btns"><input id="memail" type="email" placeholder="e-mail osoby" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1 }} />
              <button disabled={!email.trim()} onClick={async () => {
                const { error } = await supabase.rpc('kw_add_member', { p_org: org!.id, p_email: email });
                if (error) say(error.message === 'user_not_found' ? 'Nie ma konta z takim e-mailem – niech najpierw się zarejestruje.' : bladPL(error), false);
                else { setEmail(''); say('Dodano do projektu.'); }
              }}>Dodaj</button></div>
          </div>
        ) : <p className="muted">Członków dodaje właściciel projektu.</p>}
      </div>
    </div>
  );
}

function Admin() {
  const { say } = usePanel();
  const [list, setList] = useState<{ email: string; admin: boolean }[]>([]); const [email, setEmail] = useState('');
  const load = async () => { const { data, error } = await supabase.rpc('kw_list_allowed'); if (error) say(bladPL(error), false); else setList(data || []); };
  useEffect(() => { load(); }, []);
  return (
    <div className="card">
      <h2>Administrator – kto może zakładać projekty</h2>
      <p className="muted" style={{ marginTop: 0 }}>Własne projekty mogą tworzyć tylko adresy z tej listy. Do cudzego projektu można być dodanym bez wpisu.</p>
      <div className="tablewrap"><table className="t"><tbody>
        {list.map((a) => <tr key={a.email}><td>{a.email}{a.admin ? ' (admin)' : ''}</td><td style={{ textAlign: 'right' }}>
          {!a.admin && <button className="sec sm" onClick={async () => { const { error } = await supabase.rpc('kw_disallow_email', { p_email: a.email }); if (error) say(bladPL(error), false); else load(); }}>Usuń</button>}</td></tr>)}
      </tbody></table></div>
      <div className="btns" style={{ marginTop: 10 }}>
        <input type="email" aria-label="E-mail do dodania" placeholder="e-mail do dodania" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1 }} />
        <button disabled={!email.trim()} onClick={async () => {
          const { error } = await supabase.rpc('kw_allow_email', { p_email: email });
          if (error) say(error.message === 'bad_email' ? 'Niepoprawny adres e-mail.' : bladPL(error), false); else { setEmail(''); load(); }
        }}>Dodaj</button></div>
    </div>
  );
}
