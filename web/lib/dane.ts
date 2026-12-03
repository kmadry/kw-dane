import { supabase } from './supabase';

export type Stat = {
  wg_statusu: Record<string, number>; priorytet_wg_statusu: Record<string, number>; lokale: number; dzis: number;
};
const STATUSY = ['kompletne', 'kompletne_aktualne', 'czesciowe', 'do_pobrania', 'nie_znaleziona'];

/** Liczniki Przeglądu: RPC kw_statystyki (migracja 010); gdy jeszcze nie wdrożona – wolniejsze zapytania count. */
export async function statystyki(org: string): Promise<Stat> {
  const r = await supabase.rpc('kw_statystyki', { p_org: org });
  if (!r.error) return r.data as Stat;
  if (!/PGRST202|Could not find|does not exist/.test(r.error.message + (r.error.code || ''))) throw r.error;
  const cnt = async (f: (q: any) => any) => {
    const { count, error } = await f(supabase.from('kw_ksiegi').select('numer', { count: 'estimated', head: true }).eq('org_id', org));
    if (error) throw error; return count || 0;
  };
  const wg: Record<string, number> = {}, pr: Record<string, number> = {};
  for (const s of STATUSY) { wg[s] = await cnt((q) => q.eq('status', s)); pr[s] = await cnt((q) => q.eq('status', s).not('priorytet', 'is', null)); }
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  return { wg_statusu: wg, priorytet_wg_statusu: pr, lokale: await cnt((q) => q.eq('kw_lokalu', true)), dzis: await cnt((q) => q.gte('pobrano_at', d0.toISOString())) };
}

export type LogRow = { id: number; t: string; type: string; detail: string; n: number; ver: string | null };
export const LOG_ALERT = ['blokada', 'captcha', 'stop', 'limit', 'blad'];
export const LOG_BLOCK = ['blokada', 'captcha'];

export async function logOd(od: Date, typy: string[], limit = 500): Promise<LogRow[]> {
  const { data, error } = await supabase.from('kw_log').select('id,t,type,detail,n,ver').in('type', typy).gte('t', od.toISOString()).order('t', { ascending: false }).limit(limit);
  if (error) throw error; return (data as LogRow[]) || [];
}
export async function ostatniaAktywnosc(): Promise<LogRow | null> {
  const { data, error } = await supabase.from('kw_log').select('id,t,type,detail,n,ver').not('type', 'like', 'tel:%').not('type', 'like', 'uz:%').order('t', { ascending: false }).limit(1);
  if (error) throw error; return (data as LogRow[])?.[0] || null;
}
export const dzisOd = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
