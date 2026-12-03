'use client';
import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { bladPL } from '@/lib/ustawienia';
import { buduj, cyfraKontrolna, grupySadow, nazwaSadu, pad8, policz } from '@/lib/kw';

const NUM_RE = /^[A-Z0-9]{4}\/\d{8}\/\d$/;
export function AddKw({ orgId, uid, reload, say }: { orgId: string; uid: string; reload: () => void; say: (t: string, ok?: boolean) => void }) {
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
      if (error) { say(`Błąd po ${i} księgach: ${bladPL(error)}`, false); reload(); return false; }
      if (nums.length > N) say(`Dodawanie… ${Math.min(i + N, nums.length)} / ${nums.length}`);
    }
    say(`Dodano: ${nums.length} (duplikaty pominięte).`); reload(); return true;
  }
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);
  const cyfra = kod && od ? cyfraKontrolna(kod, pad8(od)) : null;

  return (
    <div className="card">
      <h2>Dodaj księgi</h2>
      <div className="grid g2">
        <div>
          <label className="f">Sąd (kod wydziału)</label>
          <input placeholder="Szukaj: kod lub miasto, np. PO1P albo Poznań" value={filtr} onChange={(e) => setFiltr(e.target.value)} />
          <div style={{ marginTop: 6, maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--surface)' }}>
            {grupy.map((g) => (
              <div key={g.prefix}>
                <div style={{ position: 'sticky', top: 0, background: 'var(--surface-2)', fontWeight: 600, fontSize: 12, padding: '3px 8px' }}>{g.prefix} – {g.nazwa || 'okręg'}</div>
                {g.sady.map(([c, n]) => {
                  const on = c === kod;
                  return (
                    <div key={c} role="option" aria-selected={on} onClick={() => setKod(c)}
                      style={{ padding: '4px 8px', cursor: 'pointer', background: on ? 'var(--accent)' : 'transparent', color: on ? 'var(--on-accent)' : 'inherit', fontWeight: on ? 600 : 400 }}>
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
          <label className="f">Numer księgi (uzupełniany zerami do 8 cyfr) – pojedynczy lub zakres</label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input inputMode="numeric" placeholder="od, np. 40000" value={od} onChange={(e) => setOd(digits(e.target.value))} onBlur={() => od && setOd(pad8(od))} />
            <input inputMode="numeric" placeholder="do (opcjonalnie)" value={doo} onChange={(e) => setDoo(digits(e.target.value))} onBlur={() => doo && setDoo(pad8(doo))} />
          </div>
          <p className="muted" style={{ margin: '6px 0' }}>
            {kod ? <>Wybrano: <b>{kod}</b> – {nazwaSadu(kod)}. </> : 'Wybierz sąd z listy. '}
            Cyfra kontrolna jest wyliczana automatycznie{cyfra !== null ? <> (dla pierwszej: <b>{cyfra}</b>)</> : null}.
          </p>
          {z.blad && od && <p className="no" role="alert">{z.blad}</p>}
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
