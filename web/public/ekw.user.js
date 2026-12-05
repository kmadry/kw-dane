// ==UserScript==
// @name         EKW – zapis ksiąg wieczystych do bazy (kod parowania)
// @namespace    https://github.com/
// @version      5.23.1
// @description  Po sparowaniu z kontem (jednorazowy kod z aplikacji www) pobiera z Twojej bazy Supabase listę ksiąg bez kompletnych danych, a gdy sam je oglądasz w EUKW, zapisuje dane (dane identyfikacyjne + Działy I-O…IV) z powrotem do bazy. Dziennik zapisuje też Twoje akcje na stronie EUKW (kliknięcia i wciskane klawisze). Nie wysyła własnych zapytań do EUKW.
// @match        https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      pcokxvhnouzskiwictxy.supabase.co
// @updateURL    https://kw-dane.vercel.app/ekw.user.js
// @downloadURL  https://kw-dane.vercel.app/ekw.user.js
// ==/UserScript==

(function () {
  'use strict';

  const SB_URL = 'https://pcokxvhnouzskiwictxy.supabase.co';
  const SB_KEY = 'sb_publishable_X6TBn1y2PNiCHc8ZUEaJHQ_N75-w0Pa'; // klucz publiczny (bezpieczny w kodzie); dane chroni logowanie + RLS

  // ===== RDZEŃ: wyciąganie danych z aktualnie wyświetlanej strony =====
  const DZ = { 'I-O': 'Dział I-O', 'I-SP': 'Dział I-Sp', 'II': 'Dział II', 'III': 'Dział III', 'IV': 'Dział IV' };

  function hiddenNumer(doc) {
    const v = (n) => doc.querySelector(`input[name="${n}"]`)?.value;
    const w = v('kodWydzialu'), nr = v('nrKw'), c = v('cyfraK');
    if (w && nr && c) return `${w}/${nr}/${c}`;
    const w2 = v('kodEci'), nr2 = v('numerKw'), c2 = v('cyfraKontrolna');
    return w2 && nr2 && c2 ? `${w2}/${nr2}/${c2}` : null;
  }
  // Struktura widoku: wiersze -> komórki (sam tekst, bez HTML), żeby panel odtworzył układ jak w EKW.
  // Nic nie gubimy: (1) nagłówek „TREŚĆ KSIĘGI WIECZYSTEJ NR …, STAN Z DNIA …” leży poza tabelami – dodajemy go jako pierwszy wiersz;
  // (2) `meta` niesie dla każdej komórki [klasa CSS, colspan, rowspan] (np. csMark = wartość zaznaczona/zmieniona, rowspan wiąże wiersze).
  function tableText(doc) {
    const rows = [], meta = [];
    const txt = (c) => (c.innerText || c.textContent || '').replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
    const h = doc.querySelector('h2');
    if (h && txt(h)) { rows.push([txt(h)]); meta.push([['h2', 1, 1]]); }
    doc.querySelectorAll('tr').forEach((tr) => {
      if (tr.querySelector('table')) return;
      const cells = [...tr.children];
      const t = cells.map(txt);
      if (t.some(Boolean)) { rows.push(t); meta.push(cells.map((c) => [c.className || '', c.colSpan || 1, c.rowSpan || 1])); }
    });
    return JSON.stringify({ v: 2, rows, meta });
  }
  function headerFields(doc) {
    const lines = doc.body.innerText.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const stop = /^(Data |Położenie|Właściciel|Przeglądanie|WRÓĆ)/;
    const after = (label) => { const i = lines.indexOf(label); return i >= 0 && lines[i + 1] && !stop.test(lines[i + 1]) ? lines[i + 1] : ''; };
    const between = (label) => { const i = lines.findIndex((l) => l.startsWith(label)); if (i < 0) return ''; const o = []; for (let j = i + 1; j < lines.length && !stop.test(lines[j]); j++) o.push(lines[j]); return o.join('; '); };
    return {
      typ: after('Typ księgi wieczystej'),
      wydzial: after('Oznaczenie wydziału prowadzącego księgę wieczystą'),
      data_zapisania: after('Data zapisania księgi wieczystej'),
      data_zamkniecia: after('Data zamknięcia księgi wieczystej'),
      polozenie: between('Położenie'),
      wlasciciel: between('Właściciel / użytkownik wieczysty'),
    };
  }
  // -> {numer, naglowek} | {numer, dzial, tekst} | null
  function extract(doc) {
    const numer = hiddenNumer(doc);
    if (!numer) return null;
    if (doc.querySelector('button[name=przyciskWydrukZwykly],button[name=przyciskWydrukZupelny]')) {
      const h = headerFields(doc);
      if (h.typ || h.wlasciciel) return { numer, naglowek: h };
    }
    const m = doc.body.innerText.match(/DZIAŁ\s+(I-O|I-SP|III|IV|II)\s*-/);
    if (m && DZ[m[1]]) return { numer, dzial: DZ[m[1]], tekst: tableText(doc) };
    // widok zupełnej treści zaczyna się od okładki (bez nagłówka „DZIAŁ …”)
    if (doc.querySelector('#nawigacja') && /OZNACZENIE KSIĘGI WIECZYSTEJ/.test(doc.body.innerText)) return { numer, dzial: 'Okładka', tekst: tableText(doc) };
    return null;
  }
  // ===== KONIEC RDZENIA =====

  // ----- Supabase: logowanie + REST (GM_xmlhttpRequest, bez CSP strony) -----
  function http(method, path, { body, token, prefer } = {}) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url: SB_URL + path,
        headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${token || SB_KEY}`, ...(prefer ? { Prefer: prefer } : {}) },
        data: body ? JSON.stringify(body) : undefined,
        onload: (r) => {
          let j = null; try { j = r.responseText ? JSON.parse(r.responseText) : null; } catch { j = r.responseText; }
          if (r.status >= 200 && r.status < 300) resolve(j);
          else { const e = new Error((j && (j.msg || j.message || j.error_description)) || `HTTP ${r.status}`); e.status = r.status; reject(e); }
        },
        onerror: () => reject(new Error('Brak połączenia z bazą')),
      });
    });
  }
  const getSession = () => { try { return JSON.parse(GM_getValue('kw_session', 'null')); } catch { return null; } };
  const setSession = (s) => GM_setValue('kw_session', JSON.stringify(s));
  const keep = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at || Math.floor(Date.now() / 1000) + (r.expires_in || 3600), email: r.user?.email });

  async function pair(code) {
    const r = await http('POST', '/functions/v1/kw-pair', { body: { code } });
    setSession({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at, email: r.email });
  }
  // Sparowanie jest trwałe: sesja leży w pamięci Tampermonkey tej przeglądarki i odnawia się sama.
  // Kasujemy ją tylko, gdy serwer jednoznacznie odrzuci token odświeżania (400/401/403);
  // błędy sieci i 5xx NIE rozparowują skryptu. Blokada chroni przed równoległym odświeżaniem w kilku kartach.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function accessToken() {
    let s = getSession();
    if (!s) throw new Error('Nie zalogowano');
    if (s.expires_at - 120 >= Date.now() / 1000) return s.access_token;

    for (let i = 0; i < 20; i++) {
      const lock = Number(GM_getValue('kw_refresh_lock', 0));
      if (!lock || Date.now() - lock > 20000) break;           // nikt nie odświeża (lub blokada stara)
      await sleep(500);                                         // inna karta odświeża – czekamy
      s = getSession();
      if (!s) throw new Error('Nie zalogowano');
      if (s.expires_at - 120 >= Date.now() / 1000) return s.access_token;
    }
    GM_setValue('kw_refresh_lock', Date.now());
    try {
      s = getSession();
      if (s.expires_at - 120 >= Date.now() / 1000) return s.access_token;
      const r = await http('POST', '/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } });
      s = { ...keep(r), email: s.email }; setSession(s);
      return s.access_token;
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 403) { setSession(null); throw new Error('Sesja została unieważniona – sparuj skrypt ponownie'); }
      throw new Error('Nie udało się odświeżyć sesji (' + e.message + ') – spróbuję ponownie');
    } finally { GM_setValue('kw_refresh_lock', 0); }
  }
  const api = async (method, path, opts = {}) => http(method, path, { ...opts, token: await accessToken() });

  const getQueue = () => { try { return JSON.parse(GM_getValue('kw_queue', '[]')); } catch { return []; } };
  const setQueue = (q) => GM_setValue('kw_queue', JSON.stringify(q));
  // priorytetowe (numery z kolejki, które mają priorytet), ręcznie wybrana księga i filtr „tylko priorytetowe”
  const getPrio = () => { try { return JSON.parse(GM_getValue('kw_prio', '[]')); } catch { return []; } };
  // ===== Ustawienia z panelu (tabela kw_ustawienia przez RPC kw_ustawienia_skryptu) =====
  // Odczyt przy każdym odświeżeniu kolejki. Wartości są dodatkowo przycinane do twardych granic = stałych z 5.19.0,
  // więc ustawienie z panelu może tylko zaostrzyć limity, nigdy ich poluzować. Brak połączenia = ostatnie znane ustawienia.
  const CFG_DEF = { limit_dzienny: 0, przerwa_co: 10, przerwa_min_s: 180, przerwa_max_s: 360, odstep_min_s: 30, odstep_max_s: 90,
    tylko_priorytetowe: false, okno_aktywne: false, okno_od: 8, okno_do: 20, kolejnosc_grupy: [0, 1, 2, 3, 4] };
  const clampN = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  function sanitizeCfg(c) {
    c = c && typeof c === 'object' ? c : {};
    const o = {
      limit_dzienny: clampN(c.limit_dzienny, 0, 32000, 0), przerwa_co: clampN(c.przerwa_co, 0, 10, 10),
      przerwa_min_s: clampN(c.przerwa_min_s, 180, 7200, 180), przerwa_max_s: clampN(c.przerwa_max_s, 180, 7200, 360),
      odstep_min_s: clampN(c.odstep_min_s, 30, 3600, 30), odstep_max_s: clampN(c.odstep_max_s, 30, 3600, 90),
      tylko_priorytetowe: c.tylko_priorytetowe === true, okno_aktywne: c.okno_aktywne === true,
      okno_od: clampN(c.okno_od, 0, 23, 8), okno_do: clampN(c.okno_do, 0, 24, 20),
      kolejnosc_grupy: Array.isArray(c.kolejnosc_grupy) ? [...new Set(c.kolejnosc_grupy.map(Number).filter((g) => g >= 0 && g <= 4 && Number.isInteger(g)))] : [0, 1, 2, 3, 4],
    };
    if (o.przerwa_max_s < o.przerwa_min_s) o.przerwa_max_s = o.przerwa_min_s;
    if (o.odstep_max_s < o.odstep_min_s) o.odstep_max_s = o.odstep_min_s;
    if (!o.kolejnosc_grupy.length) o.kolejnosc_grupy = [0, 1, 2, 3, 4];
    return o;
  }
  const getCfg = () => { try { return sanitizeCfg(JSON.parse(GM_getValue('kw_cfg', 'null')) || CFG_DEF); } catch { return sanitizeCfg(CFG_DEF); } };
  const onlyPrio = () => getCfg().tylko_priorytetowe || GM_getValue('kw_only_prio', false) === true;
  const getPick = () => GM_getValue('kw_pick', '') || '';
  const setPick = (n) => GM_setValue('kw_pick', n || '');
  // kolejka efektywna: (opcjonalnie tylko priorytetowe), ręcznie wybrana księga zawsze na początku
  const effQueue = () => {
    let q = getQueue();
    if (onlyPrio()) { const pr = new Set(getPrio()); q = q.filter((k) => pr.has(k)); }
    const pick = getPick();
    return pick ? [pick, ...q.filter((k) => k !== pick)] : q;
  };

  // ----- panel -----
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;width:360px;background:#fff;border:2px solid #0a3d6b;border-radius:8px;padding:10px;font:13px/1.4 Arial;box-shadow:0 4px 16px #0005;color:#111';
  box.innerHTML = `
    <b>EKW → baza</b> <span style="font-size:11px;color:#666">v${(typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?'}</span> <a href="#" id="ekw-min" style="float:right">_</a>
    <div id="ekw-body">
      <div id="ekw-last" style="margin:4px 0"></div>
      <div id="ekw-next" style="margin:2px 0;font-size:12px;color:#0a3d6b;font-weight:bold"></div>
      <div id="ekw-resp" style="font-size:11px;color:#666;margin:0 0 3px"></div>
      <button id="ekw-now" style="display:none;margin:0 0 4px" title="Pomija odliczanie i wykonuje zaplanowaną akcję od razu">▶ Wykonaj teraz</button>
      <div id="ekw-auth" style="display:none">
        <div style="font-size:12px;margin-bottom:4px">Wpisz kod parowania z aplikacji (zakładka „Połącz skrypt z EKW”).</div>
        <input id="ekw-code" placeholder="KOD (8 znaków)" maxlength="8" style="width:100%;box-sizing:border-box;margin:2px 0;text-transform:uppercase">
        <button id="ekw-pair">Połącz</button>
      </div>
      <div id="ekw-main" style="display:none">
        <div style="font-size:12px;color:#555">Zalogowano: <span id="ekw-who"></span> <a href="#" id="ekw-logout">wyloguj</a></div>
        <div style="margin:6px 0"><button id="ekw-load">Odśwież kolejkę</button> <button id="ekw-fill">Następna niezsynchronizowana</button></div>
        <label style="font-size:12px"><input type="checkbox" id="ekw-auto"> Automat (sam przechodzi po księgach)</label><br>
        <label style="font-size:12px"><input type="checkbox" id="ekw-prio"> Tylko priorytetowe ⭐</label>
        <label style="font-size:12px;margin-left:8px"><input type="checkbox" id="ekw-tel"> Telemetria</label>
        <div style="margin:4px 0"><input id="ekw-find" placeholder="Szukaj księgi (numer)…" style="width:62%;box-sizing:border-box"> <button id="ekw-findgo">Szukaj</button></div>
        <div id="ekw-found" style="font-size:12px;max-height:90px;overflow:auto"></div>
        <div style="margin:4px 0"><button id="ekw-rand">Wybierz losową</button> <a href="#" id="ekw-unpick" style="font-size:12px;display:none">anuluj wybór</a></div>
        <div id="ekw-queue" style="max-height:110px;overflow:auto;font-size:12px"></div>
      </div>
      <div style="margin-top:6px;border-top:1px solid #ccc;padding-top:6px"><button id="ekw-clear">Wyczyść dane przeglądarki</button></div>
    </div>`;
  document.body.appendChild(box);
  const $ = (id) => box.querySelector('#' + id);
  const say = (s, ok = true) => { $('ekw-last').style.color = ok ? '#060' : '#b00'; $('ekw-last').textContent = s; };

  // ===== Dziennik zdarzeń (lokalnie, ostatnie 3000 wpisów): każdy ruch automatu i każda blokada =====
  const LOGKEY = 'kw_log';
  const getLog = () => { try { return JSON.parse(GM_getValue(LOGKEY, '[]')); } catch { return []; } };
  // Klawisze (dużo drobnych wpisów) mają osobny bufor, żeby nie wypychać wpisów automatu; zapis wsadowy co 5 s.
  const INKEY = 'kw_log_input';
  const getIn = () => { try { return JSON.parse(GM_getValue(INKEY, '[]')); } catch { return []; } };
  let inBuf = [];
  const logIn = (type, d) => { inBuf.push({ t: Date.now(), type, d: String(d), n: 0 }); };
  const commitIn = () => { if (!inBuf.length) return; try { const b = inBuf; inBuf = []; GM_setValue(INKEY, JSON.stringify(getIn().concat(b).slice(-5000))); } catch {} };
  const allLog = () => getLog().concat(getIn()).sort((a, b) => a.t - b.t);
  const logEv = (type, d = '') => {
    try {
      const log = getLog(), now = Date.now();
      let st = {}; try { st = JSON.parse(GM_getValue('kw_stats', '{}')); } catch {}
      let extra = '';
      if (type === 'blokada' || type === 'captcha') {
        const prev = [...log].reverse().find((e) => e.type === 'blokada' || e.type === 'captcha');
        const sinceMin = prev ? Math.round((now - prev.t) / 60000) : null;
        const booksSince = log.filter((e) => e.type === 'start' && (!prev || e.t > prev.t)).length;
        extra = ` | dziś ksiąg: ${st.n || 0}, od poprzedniej blokady: ${sinceMin === null ? 'brak' : sinceMin + ' min'} / ${booksSince} ksiąg`;
      }
      log.push({ t: now, type, d: String(d) + extra, n: st.n || 0 });
      GM_setValue(LOGKEY, JSON.stringify(log.slice(-3000)));
      if (['blokada', 'captcha', 'stop', 'limit'].includes(type)) flushLog();
    } catch {}
  };
  // Wysyłka dziennika do bazy (kw_log): partiami, bez duplikatów; błędy ignorujemy – dziennik lokalny zostaje.
  let flushing = false;
  async function flushLog() {
    if (flushing || !getSession()) return;
    flushing = true;
    try {
      const synced = Number(GM_getValue('kw_log_synced', 0));
      commitIn();
      const batch = allLog().filter((e) => e.t > synced).slice(0, 200);
      if (!batch.length) return;
      const ver = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || null;
      await api('POST', '/rest/v1/kw_log?on_conflict=user_id,t,type,detail', {
        prefer: 'resolution=ignore-duplicates,return=minimal',
        body: batch.map((e) => ({ t: new Date(e.t).toISOString(), type: e.type, detail: e.d, n: e.n, ver })),
      });
      GM_setValue('kw_log_synced', batch[batch.length - 1].t);
      if (allLog().some((e) => e.t > batch[batch.length - 1].t)) setTimeout(flushLog, 1500);   // zaległe wpisy – kolejna partia
    } catch {} finally { flushing = false; }
  }
  // ===== Akcje użytkownika na stronie EUKW: kliknięcia (uz:klik) i klawisze (uz:znak); pełna telemetria (tel:*) poniżej =====
  // Tylko prawdziwe zdarzenia (isTrusted) – kliknięcia automatu (el.click() ze skryptu) są nieufne i mają własny wpis „klik”.
  // Klawisze: pomijamy własny panel skryptu; w polach typu password zapisujemy tylko „•”.
  const descr = (el) => {
    if (!el || !el.tagName) return '';
    const own = box.contains(el) ? '[panel] ' : '';
    const id = el.id ? '#' + el.id : el.name ? `[${el.name}]` : el.tagName.toLowerCase();
    const isBtn = /^(submit|button)$/i.test(el.type || '');
    const label = String((isBtn && el.value) || el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    return own + id + (label ? ` „${label}”` : '');
  };
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    logEv('uz:klik', descr((e.target.closest && e.target.closest('a,button,input,select,label,summary,[onclick]')) || e.target) + ` @${Math.round(e.clientX)},${Math.round(e.clientY)}`);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || box.contains(e.target)) return;
    const mods = (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.metaKey ? 'Meta+' : '');
    const k = e.target && e.target.type === 'password' ? '•' : e.key === ' ' ? 'Space' : e.key;
    logIn('uz:znak', `${mods}${k}${e.repeat ? ' (powt.)' : ''} w ${descr(e.target) || 'stronie'}`);
  }, true);
  // ===== Telemetria (tel:*): pełny obraz zachowania przeglądarki i strony – do diagnozy blokad antybotowych =====
  // Zapisujemy zachowanie i parametry środowiska; NIGDY wartości pól, ciasteczek ani storage (tylko nazwy/liczby), w URL-ach bez query.
  // Wyłączenie: pole „Telemetria” w panelu.
  const telOn = () => GM_getValue('kw_tel', true) !== false;
  const tel = (type, d) => { if (telOn()) logIn(type, typeof d === 'string' ? d : JSON.stringify(d)); };
  const pathOf = (u) => { try { const x = new URL(u, location.href); return (x.origin === location.origin ? '' : x.origin) + x.pathname; } catch { return String(u).slice(0, 80); } };
  const T0 = Date.now();
  const cnt = { ruchy: 0, klik: 0, klikNiezaufane: 0, znaki: 0, scroll: 0, wheel: 0, dotyk: 0 };
  let lastMove = 0, lastTrusted = 0, moves5 = [];
  const trusted = () => { lastTrusted = Date.now(); };

  // 1) środowisko (raz na wczytanie strony)
  setTimeout(() => {
    const n = navigator, sc = screen, conn = n.connection || {};
    const gm = (typeof GM_info !== 'undefined' && GM_info) || {};
    tel('tel:srodowisko', {
      ua: n.userAgent, platform: n.platform, jezyki: n.languages, rdzenie: n.hardwareConcurrency, pamiec: n.deviceMemory,
      webdriver: n.webdriver, plugins: n.plugins && n.plugins.length, mime: n.mimeTypes && n.mimeTypes.length,
      cookies: n.cookieEnabled, dnt: n.doNotTrack, dotyk: n.maxTouchPoints, chromeObj: !!window.chrome,
      ekran: `${sc.width}x${sc.height}`, dostepny: `${sc.availWidth}x${sc.availHeight}`, okno: `${innerWidth}x${innerHeight}`, zewn: `${outerWidth}x${outerHeight}`,
      dpr: devicePixelRatio, glebia: sc.colorDepth, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, tzOffset: new Date().getTimezoneOffset(),
      siec: { typ: conn.effectiveType, rtt: conn.rtt, down: conn.downlink, oszczedzanie: conn.saveData },
      tm: { wersja: gm.version, handler: gm.scriptHandler }, skrypt: gm.script && gm.script.version,
      referrer: pathOf(document.referrer || ''), historia: history.length, widocznosc: document.visibilityState, fokus: document.hasFocus(),
    });
  }, 500);

  // 2) struktura strony i nazwy ciasteczek/storage (bez wartości)
  const telStrona = () => {
    const scripts = [...document.scripts].map((x) => x.src).filter(Boolean).map(pathOf);
    tel('tel:strona', {
      sciezka: location.pathname, tytul: document.title.slice(0, 80), stan: document.readyState,
      formularze: document.forms.length, iframe: [...document.querySelectorAll('iframe')].map((f) => pathOf(f.src || '')).slice(0, 10),
      skryptyZewn: scripts.length, skrypty: scripts.slice(0, 12), przyciski: document.querySelectorAll('button,input[type=submit],input[type=button]').length,
      tresc: (document.body.innerText || '').length,
      ciasteczka: document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter(Boolean),
      ls: (() => { try { return Object.keys(localStorage).length; } catch { return null; } })(),
      ss: (() => { try { return Object.keys(sessionStorage).length; } catch { return null; } })(),
    });
  };
  // 3) czasy ładowania i zasoby (po załadowaniu)
  const telLoad = () => {
    setTimeout(() => {
      telStrona();
      try {
        const nav = performance.getEntriesByType('navigation')[0];
        if (nav) tel('tel:nawigacja', {
          typ: nav.type, przekierowania: nav.redirectCount, status: nav.responseStatus, protokol: nav.nextHopProtocol,
          dns: Math.round(nav.domainLookupEnd - nav.domainLookupStart), polaczenie: Math.round(nav.connectEnd - nav.connectStart),
          ttfb: Math.round(nav.responseStart - nav.requestStart), dom: Math.round(nav.domContentLoadedEventEnd), zaladowano: Math.round(nav.loadEventEnd),
          rozmiar: nav.transferSize, czas: Math.round(nav.duration),
        });
        const res = performance.getEntriesByType('resource');
        const by = {}; res.forEach((r) => { by[r.initiatorType] = (by[r.initiatorType] || 0) + 1; });
        tel('tel:zasoby', { liczba: res.length, wg: by, bajty: res.reduce((a, r) => a + (r.transferSize || 0), 0) });
      } catch {}
    }, 2500);
  };
  if (document.readyState === 'complete') telLoad(); else window.addEventListener('load', telLoad);
  // zapytania XHR/fetch i błędne zasoby w trakcie pracy strony
  try {
    new PerformanceObserver((list) => list.getEntries().forEach((r) => {
      if (r.initiatorType === 'xmlhttprequest' || r.initiatorType === 'fetch') tel('tel:zapytanie', `${r.initiatorType} ${pathOf(r.name)} ${Math.round(r.duration)} ms${r.responseStatus ? ' → ' + r.responseStatus : ''}`);
      else if (r.responseStatus >= 400) tel('tel:blad_zasobu', `${r.initiatorType} ${pathOf(r.name)} → ${r.responseStatus}`);
    })).observe({ type: 'resource', buffered: false });
  } catch {}

  // 4) mysz: agregat co 1 s (liczba ruchów, start/koniec, dystans) – bez zapisu każdego piksela
  let mv = null;
  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return;
    trusted(); cnt.ruchy++; lastMove = Date.now(); moves5.push(lastMove);
    if (!mv) mv = { n: 0, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, d: 0, t0: lastMove };
    mv.d += Math.hypot(e.clientX - mv.x, e.clientY - mv.y); mv.x = e.clientX; mv.y = e.clientY; mv.n++;
  }, { capture: true, passive: true });
  setInterval(() => {
    const now = Date.now(); moves5 = moves5.filter((t) => now - t < 5000);
    if (mv && now - mv.t0 >= 1000) { tel('tel:mysz', `${mv.n} ruchów, ${Math.round(mv.x0)},${Math.round(mv.y0)} → ${Math.round(mv.x)},${Math.round(mv.y)}, ${Math.round(mv.d)} px, ${now - mv.t0} ms`); mv = null; }
  }, 1000);

  // 5) przewijanie i kółko: agregat co 1 s
  let sc1 = null;
  let autoScrollUntil = 0;   // do tego momentu przewijanie pochodzi od automatu (scrollIntoView) – nie liczymy go jako ruchu człowieka
  const scrollTick = (kind, e) => {
    if (e && e.isTrusted === false) return;
    if (Date.now() < autoScrollUntil) return;
    trusted(); cnt[kind]++;
    if (!sc1) sc1 = { n: 0, w: 0, y0: Math.round(scrollY), t0: Date.now() };
    kind === 'wheel' ? sc1.w++ : sc1.n++;
  };
  window.addEventListener('scroll', (e) => scrollTick('scroll', e), { capture: true, passive: true });
  window.addEventListener('wheel', (e) => scrollTick('wheel', e), { capture: true, passive: true });
  setInterval(() => { if (sc1 && Date.now() - sc1.t0 >= 1000) { tel('tel:scroll', `scroll×${sc1.n} kółko×${sc1.w}, y ${sc1.y0} → ${Math.round(scrollY)}`); sc1 = null; } }, 1000);

  // 6) kliknięcia: zaufane i niezaufane (automat), z kontekstem ruchu myszy przed kliknięciem
  // + czas przytrzymania (pointerdown → pointerup) i odstęp od poprzedniego kliku tego samego rodzaju (zaufane / niezaufane)
  let pDown = 0, pUp = 0, pTr = null; const lastClickAt = { z: 0, n: 0 };
  document.addEventListener('pointerdown', (e) => { pDown = Date.now(); pTr = e.isTrusted; }, { capture: true, passive: true });
  document.addEventListener('pointerup', () => { pUp = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? (e.target.closest('a,button,input,select,label,summary,[onclick]') || e.target) : e.target;
    const now = Date.now();
    e.isTrusted ? (trusted(), cnt.klik++) : cnt.klikNiezaufane++;
    tel('tel:klik', `${e.isTrusted ? 'zaufane' : 'NIEZAUFANE'} ${descr(t)} @${Math.round(e.clientX)},${Math.round(e.clientY)} screen ${e.screenX},${e.screenY} detail=${e.detail} typ=${e.pointerType || '?'} od ostatniego ruchu myszy: ${lastMove ? now - lastMove + ' ms' : 'brak'}, ruchów w 5 s: ${moves5.length}, przytrzymanie: ${pDown && pTr === e.isTrusted && pUp >= pDown && now - pUp < 2000 ? pUp - pDown + ' ms' : 'brak'}, od poprzedniego kliku: ${lastClickAt[e.isTrusted ? 'z' : 'n'] ? now - lastClickAt[e.isTrusted ? 'z' : 'n'] + ' ms' : 'brak'}`);
    lastClickAt[e.isTrusted ? 'z' : 'n'] = now;
  }, true);
  document.addEventListener('keydown', (e) => { if (e.isTrusted) { trusted(); cnt.znaki++; } }, true);
  ['touchstart', 'pointerdown'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.isTrusted) { cnt.dotyk++; trusted(); } }, { capture: true, passive: true }));

  // 7) okno/karta/sieć/schowek (bez treści)
  const win = (d) => tel('tel:okno', d);
  document.addEventListener('visibilitychange', () => win('widoczność: ' + document.visibilityState));
  window.addEventListener('focus', () => win('fokus okna'));
  window.addEventListener('blur', () => win('utrata fokusu'));
  window.addEventListener('online', () => win('online'));
  window.addEventListener('offline', () => win('offline'));
  window.addEventListener('pageshow', (e) => win('pageshow' + (e.persisted ? ' (z cache)' : '')));
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => win(`rozmiar okna ${innerWidth}x${innerHeight}`), 500); });
  ['copy', 'cut', 'paste', 'contextmenu'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.isTrusted) { trusted(); win(ev); } }, true));

  // 8) błędy JS / CSP
  window.addEventListener('error', (e) => tel('tel:blad_js', `${String(e.message).slice(0, 120)} @ ${pathOf(e.filename || '')}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => tel('tel:blad_js', 'promise: ' + String(e.reason && e.reason.message || e.reason).slice(0, 120)));
  document.addEventListener('securitypolicyviolation', (e) => tel('tel:blad_js', `CSP ${e.violatedDirective} ${pathOf(e.blockedURI)}`));

  // 9) podsumowanie przy wyjściu ze strony
  window.addEventListener('pagehide', () => {
    tel('tel:podsumowanie', { naStronieMs: Date.now() - T0, ...cnt, odOstatniegoZaufanegoMs: lastTrusted ? Date.now() - lastTrusted : null, sciezka: location.pathname });
  });

  setInterval(commitIn, 5000);
  // przy wyjściu ze strony zapisz bufor klawiszy i spróbuj wysłać (reszta poleci przy następnym załadowaniu)
  window.addEventListener('pagehide', () => { commitIn(); flushLog(); });

  // Planowanie akcji z odliczaniem: pokazuje w panelu, co i za ile nastąpi.
  // Każda zaplanowana akcja odpala się dokładnie raz: z własnego setTimeout albo ze strażnika co 1 s
  // (gdy przeglądarka przyhamowała timery w tle). show = moment pokazywany w odliczaniu (może być późniejszy niż kolejne sprawdzenie).
  let nextAct = null, lastFire = Date.now(), clickBusy = false;
  function fireAct(a) {
    if (a.done) return;
    a.done = true; clearTimeout(a.h); lastFire = Date.now();
    tel('tel:auto_akcja', `${a.label}, spóźnienie względem planu ${lastFire - a.t} ms, widoczność: ${document.visibilityState}`);
    if (nextAct === a) nextAct = null;
    const bad = (e) => logEv('blad', `akcja „${a.label}”: ${e && e.name}: ${e && e.message} | ${String((e && e.stack) || '').split('\n').slice(1, 4).join(' | ').slice(0, 300)}`);
    try { const r = a.fn(); if (r && typeof r.catch === 'function') r.catch(bad); } catch (e) { bad(e); }
  }
  function schedule(label, ms, fn, shownMs) {
    const now = Date.now();
    const act = { t: now + ms, show: now + (shownMs == null ? ms : shownMs), label, fn, done: false };
    act.h = setTimeout(() => fireAct(act), ms);
    nextAct = act;
  }
  setInterval(() => { if (nextAct && !nextAct.done && Date.now() >= nextAct.t) fireAct(nextAct); }, 1000);
  // Tick z Web Workera: timery strony (setTimeout/setInterval) są w ukrytej karcie dławione (≥1 s, po kilku minutach nawet 1/min), a worker – nie.
  // Zaplanowaną akcję odpalamy według zegara (Date.now), więc nie czeka na dławiony timer. Gdy worker jest zablokowany (CSP), zostaje setTimeout + setInterval powyżej.
  try {
    const wk = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},500)'], { type: 'text/javascript' })));
    wk.onmessage = () => { if (nextAct && !nextAct.done && Date.now() >= nextAct.t) fireAct(nextAct); };
    wk.onerror = (e) => { logEv('diag', 'Worker tick: błąd ' + (e && e.message)); try { wk.terminate(); } catch {} };
  } catch (e) { logEv('diag', 'Worker tick niedostępny (CSP?): ' + (e && e.message)); }
  const fmtLeft = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`; };
  setInterval(() => {
    const el = $('ekw-next'); if (!el) return;
    { const nb = $('ekw-now'); if (nb) nb.style.display = GM_getValue('kw_auto', true) && nextAct && !nextAct.done ? '' : 'none'; }
    if (!GM_getValue('kw_auto', true)) el.textContent = '⏸ Automat wyłączony – brak zaplanowanych akcji';
    else if (nextAct && !nextAct.done) el.textContent = `⏱ Następna akcja za ${fmtLeft(nextAct.show - Date.now())} – ${nextAct.label}`;
    else el.textContent = '⏳ Trwa bieżący krok (strona w toku)…';
  }, 250);
  // ===== WATCHDOG (5.22.3): wykrywa zawieszenie na dowolnej stronie i zapisuje pełny stan do dziennika (kw_log, typ „zawieszenie”) =====
  const diagSnap = () => {
    const navs = [...document.querySelectorAll('input[type=submit],input[type=button],button')].filter((e) => /^(Okładka|Dział |Powrót|Wyszukaj)/.test((e.value || e.textContent || '').trim()))
      .map((e) => (e.value || e.textContent).trim() + (e.disabled ? '(dis)' : '')).join('|') || 'BRAK';
    let strazn = '?'; try { const jq = window.jQuery || (typeof unsafeWindow !== 'undefined' && unsafeWindow.jQuery); if (jq) strazn = [...document.forms].some((f) => jq(f).data('submitted')); } catch {}
    let st = {}; try { st = JSON.parse(GM_getValue('kw_stats', '{}')); } catch {}
    return `strona=${location.pathname.replace(/^.*KsiegiWieczyste/, '')} ready=${document.readyState} widoczna=${document.visibilityState} fokus=${document.hasFocus()} auto=${autoOn()} sesja=${!!getSession()} `
      + `przyciski=[${navs}] strażnik_submitted=${strazn} problem=${pageProblem() || '-'} nextAct=${nextAct ? (nextAct.done ? 'done:' : 'czeka:') + nextAct.label : 'brak'} `
      + `ostatnia_akcja=${Math.round((Date.now() - lastFire) / 1000)}s temu na_stronie=${Math.round((Date.now() - T0) / 1000)}s autoBusy=${autoBusy} pauza=${st.pauseUntil > Date.now() ? Math.round((st.pauseUntil - Date.now()) / 1000) + 's' : '-'} dziś=${st.n || 0}`;
  };
  let wdPrev = Date.now(), wdStuck = 0, wdRep = 0, errN = 0;
  setInterval(() => {
    const now = Date.now(), drift = now - wdPrev - 5000; wdPrev = now;
    if (drift > 3000) logEv('timery-wolne', `setInterval(5 s) spóźniony o ${drift} ms – karta dławiona (widoczna=${document.visibilityState}, fokus=${document.hasFocus()})`);
    const idle = autoOn() && getSession() && (!nextAct || nextAct.done) && !autoBusy && !clickBusy && !(document.querySelector('#wyszukaj') && document.querySelector('#kodWydzialuInput'));
    if (!idle) { wdStuck = 0; return; }
    if (!wdStuck) wdStuck = now;
    if (now - wdStuck >= 45000 && now - lastFire >= 45000 && now - wdRep >= 180000) { wdRep = now; logEv('zawieszenie', `brak zaplanowanej akcji od ${Math.round((now - wdStuck) / 1000)} s | ` + diagSnap()); }
  }, 5000);
  window.addEventListener('unhandledrejection', (e) => { if (errN++ < 5) logEv('blad', 'nieobsłużony promise: ' + String((e.reason && (e.reason.stack || e.reason.message)) || e.reason).slice(0, 300)); });
  window.addEventListener('error', (e) => { if (errN++ < 5) logEv('blad', `błąd JS: ${e.message} @${String(e.filename || '').slice(-40)}:${e.lineno}`); });

  // Strażnik zawieszenia: na stronie wyszukiwania, przy włączonym Automacie i bez żadnej zaplanowanej akcji przez 30 s – wznów cykl.
  setInterval(() => {
    if (!GM_getValue('kw_auto', true) || !getSession() || nextAct || clickBusy) return;
    if (Date.now() - lastFire < 30000 || Date.now() - T0 < 30000) return;
    if (!document.querySelector('#wyszukaj') || !document.querySelector('#kodWydzialuInput')) return;
    logEv('strażnik', 'brak zaplanowanej akcji – wznawiam cykl');
    autoNext();
  }, 15000);

  $('ekw-now').onclick = (e) => {
    e.preventDefault();
    if (!nextAct || nextAct.done) { say('Brak zaplanowanej akcji do wykonania.', false); return; }
    const a = nextAct; logEv('diag', `ręczne „Wykonaj teraz”: ${a.label} (do planu zostało ${Math.max(0, Math.round((a.t - Date.now()) / 1000))} s)`);
    $('ekw-now').style.display = 'none'; fireAct(a);
  };
  const autoOn = () => GM_getValue('kw_auto', true) !== false;
  $('ekw-auto').checked = autoOn();
  $('ekw-auto').onchange = (e) => { GM_setValue('kw_auto', e.target.checked); say(e.target.checked ? 'Automat włączony.' : 'Automat wyłączony.'); };
  $('ekw-min').onclick = (e) => { e.preventDefault(); const b = $('ekw-body'); b.style.display = b.style.display === 'none' ? '' : 'none'; };

  // Czyści dane strony EKW (localStorage, sessionStorage, ciasteczka, IndexedDB, cache, service workery, OPFS) i przeładowuje kartę.
  // Pamięć skryptu (GM_*: sparowanie, kolejka, dziennik) pozostaje nietknięta.
  async function clearBrowserData() {
    localStorage.clear(); sessionStorage.clear();
    document.cookie.split(';').forEach(c => {
      const n = c.split('=')[0].trim();
      ['', location.hostname, '.' + location.hostname].forEach(d =>
        document.cookie = `${n}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/${d ? ';domain=' + d : ''}`);
    });
    try { (await cookieStore.getAll()).forEach(c => cookieStore.delete({ name: c.name, path: c.path, domain: c.domain })); } catch {}
    try { (await indexedDB.databases()).forEach(db => indexedDB.deleteDatabase(db.name)); } catch {}
    try { (await caches.keys()).forEach(k => caches.delete(k)); } catch {}
    try { (await navigator.serviceWorker.getRegistrations()).forEach(r => r.unregister()); } catch {}
    try {
      const root = await navigator.storage.getDirectory();
      for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
    } catch {}
    location.reload();
  }
  $('ekw-clear').onclick = () => {
    if (!window.confirm('Wyczyścić dane przeglądarki dla tej strony (ciasteczka, storage, cache) i przeładować kartę?')) return;
    logEv('czyszczenie', 'dane przeglądarki wyczyszczone ręcznie');
    clearBrowserData();
  };

  function showState() {
    const s = getSession();
    $('ekw-auth').style.display = s ? 'none' : '';
    $('ekw-main').style.display = s ? '' : 'none';
    if (s) $('ekw-who').textContent = s.email || '';
    renderQueue();
  }
  const renderQueue = () => {
    const q = effQueue(), pr = new Set(getPrio()), pick = getPick();
    $('ekw-queue').innerHTML = q.length ? `Do uzupełnienia (${q.length}${onlyPrio() ? ', tylko priorytetowe' : ''}):<br>` + q.map((k, i) => (i === 0 ? '▶ ' : '• ') + (pr.has(k) ? '⭐ ' : '') + k + (k === pick ? ' (wybrana)' : '')).join('<br>') : 'Kolejka pusta (lub niewczytana).';
    $('ekw-unpick').style.display = pick ? '' : 'none';
  };

  async function refresh(quiet) {
    if (!getSession()) return;
    try {
      try { const c = await api('POST', '/rest/v1/rpc/kw_ustawienia_skryptu', { body: {} }); if (c && typeof c === 'object') GM_setValue('kw_cfg', JSON.stringify(sanitizeCfg(c))); }
      catch (e) { logEv('ustawienie', 'nie wczytano ustawień z panelu (użyto ostatnich znanych): ' + e.message); }
      { const pe = $('ekw-prio'); if (pe) { pe.checked = onlyPrio(); pe.disabled = getCfg().tylko_priorytetowe; pe.title = pe.disabled ? 'Wymuszone w ustawieniach panelu' : ''; } }
      const grupy = getCfg().kolejnosc_grupy;
      let rows;
      if (grupy.join() === '0,1,2,3,4') {
        rows = await api('GET', '/rest/v1/kw_ksiegi?select=numer,priorytet&status=not.in.(kompletne,nie_znaleziona)&order=kolejnosc.asc,priorytet.asc.nullslast,created_at.asc,numer.asc');
      } else {   // własna kolejność / pominięte grupy z panelu: jedno zapytanie na grupę, w zadanej kolejności
        rows = [];
        for (const g of grupy) {
          if (rows.length >= 1000) break;
          rows.push(...await api('GET', `/rest/v1/kw_ksiegi?select=numer,priorytet&status=not.in.(kompletne,nie_znaleziona)&kolejnosc=eq.${g}&order=priorytet.asc.nullslast,created_at.asc,numer.asc&limit=1000`));
        }
      }
      setQueue([...new Set(rows.map((r) => r.numer))]);
      GM_setValue('kw_prio', JSON.stringify([...new Set(rows.filter((r) => r.priorytet != null).map((r) => r.numer))]));
      renderQueue();
      if (!quiet) say('Kolejka wczytana z bazy.');
    } catch (e) { logEv('blad', 'baza: ' + e.message); say('Błąd bazy: ' + e.message, false); showState(); }
  }

  $('ekw-pair').onclick = async () => {
    try { await pair($('ekw-code').value.trim()); $('ekw-code').value = ''; say('Połączono z kontem.'); showState(); refresh(true); }
    catch (e) { say('Parowanie nieudane: ' + e.message, false); }
  };
  $('ekw-logout').onclick = (e) => { e.preventDefault(); setSession(null); setQueue([]); showState(); say('Wylogowano.'); };
  $('ekw-load').onclick = () => refresh(false);
  $('ekw-tel').checked = GM_getValue('kw_tel', true) !== false;
  $('ekw-tel').onchange = (e) => { GM_setValue('kw_tel', e.target.checked); logEv('ustawienie', 'telemetria: ' + e.target.checked); say(e.target.checked ? 'Telemetria włączona.' : 'Telemetria wyłączona.'); };
  $('ekw-prio').checked = onlyPrio();
  $('ekw-prio').onchange = (e) => { GM_setValue('kw_only_prio', e.target.checked); logEv('ustawienie', 'tylko priorytetowe: ' + e.target.checked); renderQueue(); say(e.target.checked ? 'Tylko priorytetowe.' : 'Wszystkie księgi z kolejki.'); };
  const choose = (numer) => { setPick(numer); logEv('wybor', numer); renderQueue(); const n = fillNext(); say(`Wybrano ${numer}${n ? ' – wpisano w formularz.' : ''}`); };
  $('ekw-unpick').onclick = (e) => { e.preventDefault(); setPick(''); renderQueue(); say('Anulowano wybór.'); };
  $('ekw-rand').onclick = () => {
    const q = effQueue().filter((k) => k !== getPick());
    const pool = q.length ? q : effQueue();
    if (!pool.length) { say(onlyPrio() ? 'Brak priorytetowych w kolejce.' : 'Kolejka pusta.', false); return; }
    choose(pool[Math.floor(Math.random() * pool.length)]);
  };
  async function findBooks() {
    const q = $('ekw-find').value.replace(/[^A-Za-z0-9\/]/g, '');
    const out = $('ekw-found');
    if (!q) { out.textContent = ''; return; }
    try {
      const rows = await api('GET', `/rest/v1/kw_ksiegi?select=numer,status,priorytet&numer=ilike.*${encodeURIComponent(q)}*&order=priorytet.asc.nullslast,numer.asc&limit=8`);
      out.innerHTML = rows.length ? rows.map((r) => `<div><a href="#" data-n="${r.numer}">${r.priorytet != null ? '⭐ ' : ''}${r.numer}</a> <span style="color:#666">${r.status}</span></div>`).join('') : 'Brak wyników.';
      out.querySelectorAll('a[data-n]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); choose(a.dataset.n); }; });
    } catch (e) { out.textContent = 'Błąd: ' + e.message; }
  }
  $('ekw-findgo').onclick = findBooks;
  $('ekw-find').onkeydown = (e) => { if (e.key === 'Enter') findBooks(); };
  function fillNext(src = 'panel') {
    const next = effQueue()[0];
    if (!next) return null;
    const [w, nr, c] = next.split('/');
    const filled = [];
    // do telemetrii tylko nazwa pola i długość wpisanej wartości (bez samej wartości)
    const set = (el, v) => { if (!el) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); filled.push(`${descr(el)} (${String(v).length} zn.)`); };
    set(document.querySelector('#kodWydzialuInput'), w);
    set(document.querySelector('#kodWydzialu'), w);
    set(document.querySelector('input[name=numerKw]'), nr);
    set(document.querySelector('#cyfraKontrolna'), c);
    tel('tel:auto_wpis', `${src}: ${filled.length} pól: ${filled.join(', ')}`);
    return next;
  }
  $('ekw-fill').onclick = () => {
    const next = fillNext();
    if (!next) { say('Kolejka pusta – nic do uzupełnienia.'); return; }
    say(`Wpisano ${next} – kliknij „Wyszukaj Księgę” i przejdź przez 5 działów.`);
  };

  // Zabezpieczenie przed pętlą: ta sama księga max 2 próby automatu w 30 min bez zapisu.
  const tryKey = 'kw_tries';
  const getTries = () => { try { return JSON.parse(GM_getValue(tryKey, '{}')); } catch { return {}; } };
  const clearTries = (numer) => { GM_setValue('kw_streak', 0); const t = getTries(); if (t[numer]) { delete t[numer]; GM_setValue(tryKey, JSON.stringify(t)); } };

  // ===== Bezpieczniki obciążenia: limity, przerwy i zatrzymanie przy problemach =====
  // Wartości z panelu (getCfg, przycięte do granic z 5.19.0); maxStreak jest stały.
  const LIM = {
    get perDay() { return getCfg().limit_dzienny; },            // max ksiąg rozpoczętych w ciągu doby (0 = bez limitu dobowego)
    get breakEvery() { return getCfg().przerwa_co; },           // co tyle ksiąg – dłuższa przerwa (0 = bez przerw; odstęp między księgami nadal obowiązuje)
    get breakMs() { const c = getCfg(); return [c.przerwa_min_s * 1e3, c.przerwa_max_s * 1e3]; },
    get gapMs() { const c = getCfg(); return [c.odstep_min_s * 1e3, c.odstep_max_s * 1e3]; },   // odstęp między księgami
    maxStreak: 3,           // tyle ksiąg pod rząd bez zapisu = stop
  };
  // Okno godzin pracy (czas lokalny przeglądarki). Tylko wstrzymuje start kolejnych ksiąg – nie wyłącza Automatu.
  const inWorkWindow = () => {
    const c = getCfg(); if (!c.okno_aktywne) return true;
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    return c.okno_od <= c.okno_do ? h >= c.okno_od && h < c.okno_do : h >= c.okno_od || h < c.okno_do;
  };
  const rnd = ([a, b]) => a + Math.random() * (b - a);
  const stopAuto = (msg) => { logEv('stop', msg); GM_setValue('kw_auto', false); $('ekw-auto').checked = false; say(msg, false); };
  const fmtMin = (ms) => Math.max(1, Math.round(ms / 60000)) + ' min';

  // Strona z blokadą / limitem zapytań -> natychmiast wyłącz Automat. Captcha rozwiązujesz sam – automat tylko czeka.
  const pageProblem = () => {
    const txt = document.body.innerText || '';
    if (document.querySelector('iframe[src*="_Incapsula_Resource"]')) return 'block';   // WAF Incapsula: komunikat siedzi w iframe, więc nie ma go w innerText
    if (/zbyt wiele (żądań|zapytań)|too many requests|dostęp.{0,40}zablokowan|zablokowan.{0,40}dostęp|access denied|403 forbidden|your (bot )?support id|bot support id|request rejected|the requested url was rejected|request unsuccessful|incapsula incident|(http|error|status)\s*(code)?:?\s*(429|403)\b/i.test(txt)) return 'block';
    if (document.querySelector('[id*=captcha i],[name*=captcha i],img[src*=captcha i]') && /kod z obrazka|captcha/i.test(txt)) return 'captcha';
    return null;
  };

  // Zwraca true, jeśli wolno rozpocząć kolejną księgę; w przeciwnym razie ustawia opis/odliczanie.
  function canStartBook() {
    const prob = pageProblem();
    if (prob === 'block') { logEv('blokada', 'komunikat blokady/limitu na stronie'); stopAuto('Serwer EKW zgłasza blokadę/limit – Automat wyłączony. Odczekaj i wznów ręcznie.'); return false; }
    if (prob === 'captcha') { logEv('captcha', 'wymagane ręczne rozwiązanie'); say('Wymagane captcha – rozwiąż je ręcznie; Automat czeka.', false); schedule('ponowne sprawdzenie captcha', 30e3, autoNext); return false; }
    if (!inWorkWindow()) { const c = getCfg(); say(`Poza oknem godzin pracy (${c.okno_od}:00–${c.okno_do}:00) – Automat czeka.`); const d = new Date(), op = new Date(d); op.setHours(c.okno_od, 0, 0, 0); if (op <= d) op.setDate(op.getDate() + 1);
      const toOpen = op - d; schedule(`otwarcie okna godzin pracy (${c.okno_od}:00)`, Math.min(toOpen, 10 * 60e3), autoNext, toOpen); return false; }
    const now = Date.now();
    const day = new Date().toISOString().slice(0, 10);
    let st; try { st = JSON.parse(GM_getValue('kw_stats', '{}')); } catch { st = {}; }
    if (st.day !== day) st = { day, n: 0, sinceBreak: 0, last: 0, pauseUntil: 0 };
    if (st.pauseUntil > now) { logEv('pauza', `trwa, jeszcze ${fmtMin(st.pauseUntil - now)}`); say(`Przerwa – wznowienie za ${fmtMin(st.pauseUntil - now)}.`); schedule('wznowienie po przerwie', st.pauseUntil - now + 500, autoNext); return false; }
    if (LIM.perDay > 0 && st.n >= LIM.perDay) { logEv('limit', `dzienny limit ${LIM.perDay}`); stopAuto(`Dzienny limit ${LIM.perDay} ksiąg osiągnięty – Automat wyłączony do jutra.`); return false; }
    if ((GM_getValue('kw_streak', 0) || 0) >= LIM.maxStreak) { stopAuto(`${LIM.maxStreak} księgi pod rząd bez zapisu – Automat wyłączony. Sprawdź ręcznie.`); return false; }
    const gap = st.last + rnd(LIM.gapMs) - now;
    if (gap > 0) { logEv('odstep', `czekam ${Math.ceil(gap / 1000)} s`); schedule('następna księga', gap, autoNext); say(`Odstęp między księgami – ${Math.ceil(gap / 1000)} s.`); return false; }
    st.n++; st.sinceBreak++; st.last = now;
    if (LIM.breakEvery > 0 && st.sinceBreak >= LIM.breakEvery) { st.sinceBreak = 0; st.pauseUntil = now + rnd(LIM.breakMs); logEv('pauza', `start przerwy ${fmtMin(st.pauseUntil - now)}`); }
    GM_setValue('kw_stats', JSON.stringify(st));
    GM_setValue('kw_streak', (GM_getValue('kw_streak', 0) || 0) + 1);
    return true;
  }

  // Strona kryteriów: odśwież kolejkę z bazy, wpisz następną księgę i kliknij „Wyszukaj Księgę”.
  let autoBusy = false;
  async function autoNext() {
    if (autoBusy) return;
    autoBusy = true;
    try { await autoNextInner(); } finally { autoBusy = false; }
  }
  async function autoNextInner() {
    if (!autoOn() || !getSession()) return;
    const btn = document.querySelector('#wyszukaj');
    if (!btn || !document.querySelector('#kodWydzialuInput')) return;
    await refresh(true);
    const next = fillNext('automat');
    if (!next) { say('Kolejka pusta – wszystkie księgi uzupełnione.'); schedule('ponowne sprawdzenie kolejki', 10 * 60e3, autoNext); return; }
    if (!canStartBook()) return;
    const tries = getTries(), t = tries[next];
    const n = t && Date.now() - t.t < 30 * 60 * 1000 ? t.n : 0;
    if (n >= 2) { logEv('limit', `${next}: ${n} próby bez zapisu`); say(`Zatrzymano: ${next} – ${n} próby bez zapisu. Sprawdź ręcznie (Automat wyłączony).`, false); GM_setValue('kw_auto', false); $('ekw-auto').checked = false; return; }
    tries[next] = { n: n + 1, t: Date.now() }; GM_setValue(tryKey, JSON.stringify(tries));
    logEv('start', `${next} (próba ${n + 1})`);
    say(`Szukam ${next}…`);
    clickLater(btn);
  }

  // ===== Czas odpowiedzi EKW (5.22.9): wpis „odpowiedz” przy każdym wczytaniu strony, „wolna-odpowiedz” gdy serwer zwleka =====
  // Mierzy: ttfb (czas do pierwszego bajtu), dom, całość oraz czas OD WYSŁANIA formularza do wczytania kolejnej strony (to widzi użytkownik).
  // Osobny wpis, gdy po wysłaniu formularza przez 15 s nie ma odpowiedzi albo submit zablokował strażnik strony (jQuery „submitted”).
  {
    const SLOW_TTFB = 2000, SLOW_LOAD = 6000, NO_ANSWER = 15000;
    const path = location.pathname.replace(/^.*KsiegiWieczyste/, '') || '/';
    document.addEventListener('submit', (e) => {
      const f = e.target, sub = e.submitter, lab = String((sub && (sub.value || sub.id || sub.name)) || (f && f.action || '').replace(/^.*\//, '')).slice(0, 40);
      const t = Date.now(); GM_setValue('kw_submit', JSON.stringify({ t, lab, auto: !e.isTrusted }));
      setTimeout(() => { if (e.defaultPrevented) { GM_setValue('kw_submit', 'null'); logEv('wolna-odpowiedz', `submit „${lab}” zablokowany przez stronę (strażnik „submitted” – wcześniejszy formularz nadal czeka na odpowiedź)`); } }, 0);
      setTimeout(() => { logEv('wolna-odpowiedz', `brak odpowiedzi EKW ${NO_ANSWER / 1000} s po wysłaniu „${lab}” (${f && (f.action || '').replace(/^.*\//, '')}) – strona nadal ta sama`); }, NO_ANSWER);
    }, true);
    const report = () => {
      try {
        const nav = performance.getEntriesByType('navigation')[0]; if (!nav) return;
        const ttfb = Math.round(nav.responseStart - nav.requestStart), dom = Math.round(nav.domContentLoadedEventEnd), load = Math.round(nav.loadEventEnd || nav.duration);
        let od = '', odMs = null; const sb = (() => { try { return JSON.parse(GM_getValue('kw_submit', 'null')); } catch { return null; } })();
        if (sb && Date.now() - sb.t < 10 * 60e3) { odMs = Date.now() - sb.t; od = ` | od wysłania „${sb.lab}”${sb.auto ? ' (automat)' : ''}: ${odMs} ms`; GM_setValue('kw_submit', 'null'); }
        const slow = ttfb > SLOW_TTFB || load > SLOW_LOAD || (odMs != null && odMs > NO_ANSWER);
        logEv(slow ? 'wolna-odpowiedz' : 'odpowiedz', `${path} ttfb=${ttfb} ms, dom=${dom} ms, całość=${load} ms, status=${nav.responseStatus || '?'}${od}`);
        const el = box.querySelector('#ekw-resp');
        if (el) { el.style.color = slow ? '#b00' : '#666'; el.textContent = `Odpowiedź EKW: ${odMs != null ? (odMs / 1000).toFixed(1) + ' s od kliku, ' : ''}ttfb ${ttfb} ms${slow ? ' – WOLNO' : ''}`; }
      } catch {}
    };
    if (document.readyState === 'complete') setTimeout(report, 300); else window.addEventListener('load', () => setTimeout(report, 300));
  }

  // ----- start: stan, auto-odświeżanie, zapis oglądanej strony -----
  showState();
  logEv('strona', location.pathname.replace(/^.*KsiegiWieczyste/, '') || '/');
  { const pr = pageProblem();
    if (pr) {
      const id = ((document.body.innerText || '').match(/support id[^0-9]{0,12}(\d{8,})/i) || [])[1];
      logEv(pr === 'block' ? 'blokada' : 'captcha', 'wykryte przy wczytaniu strony' + (id ? ' (support ID ' + id + ')' : ''));
      if (pr === 'block' && autoOn()) stopAuto('Serwer EKW zablokował dostęp' + (id ? ' (ID ' + id + ')' : '') + ' – Automat wyłączony. Odczekaj, wyczyść dane przeglądarki i wznów ręcznie.');
    } }
  if (getSession()) refresh(true);
  autoNext();
  setInterval(() => refresh(true), 3 * 60 * 1000);
  setInterval(flushLog, 60 * 1000);
  flushLog();

  // Losowe opóźnienie między krokami: ~4–10 s (rozkład zbliżony do dzwonowego), czasem dłuższa „chwila zastanowienia”.
  const humanDelay = () => {
    let ms = 4000 + (Math.random() + Math.random()) * 3000;          // ~4–10 s między krokami
    if (Math.random() < 0.1) ms += 5000 + Math.random() * 10000;     // czasem dłuższa „chwila zastanowienia” (+5–15 s)
    return Math.round(ms);
  };
  // Pełna sekwencja wskaźnika przed kliknięciem (zamiast gołego el.click()): ruch myszy po krzywej do punktu wewnątrz elementu
  // → over/enter → pointerdown/mousedown → (fokus) → pointerup/mouseup → click, wszystko z prawdziwymi współrzędnymi (clientX/Y, screenX/Y).
  // Zdarzenia z dispatchEvent są nadal nieufne (isTrusted=false) – patrz tel:klik.
  // `view` zdarzeń musi być prawdziwym obiektem Window. W sandboxie Tampermonkey `window` bywa proxy → new MouseEvent(..., {view: window}) rzuca TypeError
  // (wcześniej połykany – klik „wykonywał się”, ale nic nie dochodziło do strony). Bierzemy unsafeWindow, a gdy nic nie pasuje – zdarzenie bez `view`.
  const EVENT_VIEW = (() => {
    for (const w of [typeof unsafeWindow !== 'undefined' ? unsafeWindow : null, window]) {
      if (!w) continue;
      try { new MouseEvent('x', { view: w }); return w; } catch {}
    }
    return null;
  })();
  const rr = (a, b) => a + Math.random() * (b - a);
  let ptr = null;   // ostatnia znana pozycja wskaźnika {x,y}
  // ----- DIAGNOSTYKA klika (5.22.1): każdy krok trafia do konsoli ([EKW-diag]) i do dziennika (tel:diag) -----
  const dg = (msg) => { try { console.log('[EKW-diag]', msg); } catch {} tel('tel:diag', msg); };
  // W ukrytej karcie Chrome dławi setTimeout (≥1 s, a po kilku minutach nawet 1/min), więc ruch myszy z sleep(8–25 ms) trwał kilkadziesiąt sekund.
  // MessageChannel nie jest dławiony – w ukrytej karcie „śpimy” tylko oddając sterowanie pętli zdarzeń (bez realnego opóźnienia).
  const yieldNow = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
  const nap = (ms) => (document.hidden ? yieldNow() : sleep(ms));
  async function pointerClick(el) {
    clickBusy = true;
    try {
      dg(`start: ${descr(el)} | isConnected=${el && el.isConnected} disabled=${el && el.disabled} type=${el && el.type} form=${!!(el && el.form)} | PointerEvent=${typeof PointerEvent} unsafeWindow=${typeof unsafeWindow} | doc.hidden=${document.hidden} hasFocus=${document.hasFocus()}`);
      await pointerClickInner(el);
    } catch (e) { dg(`WYJĄTEK w pointerClick: ${e && e.name}: ${e && e.message}\n${(e && e.stack || '').split('\n').slice(0, 4).join(' | ')}`); }
    finally { clickBusy = false; }
  }
  async function pointerClickInner(el) {
    if (!el) { dg('STOP: el=null'); return; }
    if (!el.isConnected) { dg('STOP: element odpięty od DOM (strona się przebudowała?)'); return; }
    if (el.disabled) { dg('STOP: element ma disabled=true'); return; }
    const vis = () => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const tStart = Date.now();
    if (!vis()) {
      const y0s = Math.round(scrollY), t0s = Date.now();
      autoScrollUntil = t0s + 1500;
      try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
      await nap(rr(150, 350));
      tel('tel:auto_scroll', `scrollIntoView ${descr(el)}, y ${y0s} → ${Math.round(scrollY)}, ${Date.now() - t0s} ms`);
    }
    const r = el.getBoundingClientRect();
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    // punkt docelowy: środkowe ~60% elementu, w obrębie okna
    const tx = clamp(r.left + r.width * rr(0.2, 0.8), 1, innerWidth - 1), ty = clamp(r.top + r.height * rr(0.2, 0.8), 1, innerHeight - 1);
    if (!ptr) ptr = { x: rr(0.3, 0.9) * innerWidth, y: rr(0.2, 0.8) * innerHeight };
    const chromeY = Math.max(0, outerHeight - innerHeight);   // wysokość paska przeglądarki – do screenX/Y
    const base = (x, y) => ({
      bubbles: true, cancelable: true, composed: true, ...(EVENT_VIEW ? { view: EVENT_VIEW } : {}), clientX: x, clientY: y,
      screenX: Math.round(x + (window.screenX || 0)), screenY: Math.round(y + (window.screenY || 0) + chromeY),
    });
    const fire = (target, type, x, y, extra) => {
      const isPtr = type.startsWith('pointer');
      const init = { ...base(x, y), ...extra };
      if (isPtr) Object.assign(init, { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: (extra && extra.buttons) ? 0.5 : 0 });
      try { return target.dispatchEvent(isPtr ? new PointerEvent(type, init) : new MouseEvent(type, init)); }
      catch (e) { if (!fire.err) fire.err = {}; if (!fire.err[type]) { fire.err[type] = 1; dg(`BŁĄD dispatchEvent(${type}): ${e && e.name}: ${e && e.message}`); } return null; }
    };
    const hit = (x, y) => document.elementFromPoint(x, y) || el;
    // 1) ruch po łagodnej krzywej (kwadratowa Béziera z lekkim łukiem), 8–16 kroków co ~8–25 ms
    const steps = Math.round(rr(8, 16)), x0 = ptr.x, y0 = ptr.y;
    const d = Math.hypot(tx - x0, ty - y0), bow = rr(-0.15, 0.15) * d;
    const cx = (x0 + tx) / 2 - (ty - y0) / (d || 1) * bow, cy = (y0 + ty) / 2 + (tx - x0) / (d || 1) * bow;
    let prev = null, dist = 0, lx = x0, ly = y0;
    const tMove = Date.now();
    for (let i = 1; i <= steps; i++) {
      const u = i / steps, k = u * u * (3 - 2 * u);   // wygładzenie start/stop
      const x = Math.round((1 - k) * (1 - k) * x0 + 2 * (1 - k) * k * cx + k * k * tx), y = Math.round((1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * cy + k * k * ty);
      const t = hit(x, y);
      if (t !== prev) {
        if (prev) { fire(prev, 'pointerout', x, y); fire(prev, 'mouseout', x, y); }
        fire(t, 'pointerover', x, y); fire(t, 'mouseover', x, y); fire(t, 'pointerenter', x, y, { bubbles: false }); fire(t, 'mouseenter', x, y, { bubbles: false });
        prev = t;
      }
      fire(t, 'pointermove', x, y); fire(t, 'mousemove', x, y);
      ptr = { x, y };
      dist += Math.hypot(x - lx, y - ly); lx = x; ly = y;
      await nap(rr(8, 25));
    }
    tel('tel:auto_mysz', `${steps} ruchów, ${Math.round(x0)},${Math.round(y0)} → ${Math.round(lx)},${Math.round(ly)}, ${Math.round(dist)} px, ${Date.now() - tMove} ms`);
    // 2) naciśnięcie i zwolnienie w tym samym punkcie (krótkie przytrzymanie ~50–140 ms)
    const x = Math.round(tx), y = Math.round(ty);
    let t = hit(x, y); if (!(t === el || el.contains(t))) t = el;
    await nap(rr(40, 120));
    const tDown = Date.now();
    fire(t, 'pointerdown', x, y, { button: 0, buttons: 1, detail: 1 });
    fire(t, 'mousedown', x, y, { button: 0, buttons: 1, detail: 1 });
    try { if (typeof el.focus === 'function') el.focus({ preventScroll: true }); } catch {}
    await nap(rr(50, 140));
    fire(t, 'pointerup', x, y, { button: 0, buttons: 0, detail: 1 });
    fire(t, 'mouseup', x, y, { button: 0, buttons: 0, detail: 1 });
    // log przed click – click może od razu zmienić stronę (nawigacja), a wpis ma trafić do bufora
    tel('tel:auto_klik', `${descr(el)} @${x},${y}, przytrzymanie ${Date.now() - tDown} ms, całość ${Date.now() - tStart} ms`);
    // diagnostyka: czy click dotarł do elementu, czy ktoś zrobił preventDefault, co leży pod punktem kliknięcia
    const rc = el.getBoundingClientRect(), under = document.elementFromPoint(x, y);
    dg(`przed click: punkt ${x},${y} | rect el ${Math.round(rc.left)},${Math.round(rc.top)} ${Math.round(rc.width)}x${Math.round(rc.height)} | okno ${innerWidth}x${innerHeight} | pod punktem: ${descr(under)} | trafia w el: ${under === el || el.contains(under)} | target eventu: ${descr(t)}`);
    let got = null;
    const spy = (e) => { got = { trusted: e.isTrusted, target: descr(e.target), phase: e.eventPhase, prevented: e.defaultPrevented }; };
    document.addEventListener('click', spy, true);
    const urlBefore = location.href, ok = fire(t, 'click', x, y, { button: 0, buttons: 0, detail: 1 });   // click z współrzędnymi; wywołuje też domyślną akcję przycisku/linku
    document.removeEventListener('click', spy, true);
    dg(`po click: dispatchEvent zwrócił ${ok} (false = ktoś zrobił preventDefault, null = wyjątek) | event dotarł: ${got ? JSON.stringify(got) : 'NIE – brak zdarzenia click w dokumencie'}`);
    setTimeout(() => dg(`+2.5 s po click: ${location.href === urlBefore ? 'URL bez zmian' : 'URL zmieniony → ' + location.href} | el.isConnected=${el.isConnected}`), 2500);
    ptr = { x, y };
  }
  const clickLater = (el) => { if (!autoOn()) { logEv('diag', 'klik pominięty (Automat wyłączony): ' + descr(el)); return; } const ms = humanDelay(); logEv('klik', `${(el.id || el.name || el.value || el.textContent || el.tagName || '').toString().trim().slice(0, 40)} za ${ms} ms`); schedule('klik: ' + (el.id || el.name || el.value || el.textContent || el.tagName || '').toString().trim().slice(0, 30), ms, () => pointerClick(el)); };
  const DZ_ORDER = ['Dział I-O', 'Dział I-Sp', 'Dział II', 'Dział III', 'Dział IV'];
  // następna dostępna zakładka działu po bieżącym (pomija brakujące); null = to był ostatni
  const nextDzial = (cur) => {
    const ctrls = [...document.querySelectorAll('input[type=submit],input[type=button],button')];
    for (let i = DZ_ORDER.indexOf(cur) + 1; i < DZ_ORDER.length; i++) {
      const b = ctrls.find((e) => (e.value || e.textContent || '').trim() === DZ_ORDER[i]);
      if (b && !b.disabled) return b;
    }
    return null;
  };

  // Po wejściu na stronę księgi (z przyciskami) klika sam „Przeglądanie zupełnej treści KW” – dopiero po zapisie nagłówka, żeby nawigacja nie przerwała requestu.
  // (Wcześniej: #przyciskWydrukZwykly = aktualna treść.)
  const autoOpenCurrent = () => {
    const btn = document.querySelector('button#przyciskWydrukZupelny') || document.querySelector('button[name=przyciskWydrukZupelny]');
    const kand = [...document.querySelectorAll('button,input[type=submit],input[type=button],a')].filter((e) => /zupełn/i.test(e.value || e.textContent || '')).map((e) => descr(e) + ` (id=${e.id || '-'} name=${e.name || '-'} type=${e.type || '-'} dis=${!!e.disabled} form=${e.form ? (e.form.action || '').replace(/^.*\//, '') + ' target=' + (e.form.target || '-') : '-'})`);
    dg(`autoOpenCurrent: auto=${autoOn()} btn=${btn ? descr(btn) : 'BRAK'} disabled=${btn && btn.disabled} | kandydaci „zupełn”: ${kand.join(' ; ') || 'brak'}`);
    if (!btn || btn.disabled) return;
    clickLater(btn);
  };

  // Strona „Księga o numerze: XXXX / 00000000 / X nie została odnaleziona.” – zapisujemy status w bazie, żeby nie wracać do tej księgi.
  async function notFoundCheck() {
    const m = (document.body.innerText || '').match(/Księga o numerze:\s*([A-Z0-9]{4})\s*\/\s*(\d{8})\s*\/\s*(\d)\s+nie została odnaleziona/i);
    if (!m) return false;
    const numer = `${m[1]}/${m[2]}/${m[3]}`.toUpperCase();
    if (!getSession()) { say(`${numer} – nie odnaleziona w EKW, ale skrypt nie jest sparowany z kontem.`, false); return true; }
    try {
      const st = await api('POST', '/rest/v1/rpc/kw_oznacz_nieznaleziona', { body: { p_numer: numer } });
      if (st === 'nieznana') { say(`Księgi ${numer} nie ma na Twojej liście – dodaj ją w aplikacji www.`, false); return true; }
      logEv('nieodnaleziona', numer);
      say(`Zapisano do bazy: ${numer} – nie została odnaleziona w EKW`);
      clearTries(numer);
      setQueue(getQueue().filter((k) => k !== numer)); if (getPick() === numer) setPick(''); renderQueue();
    } catch (e) { logEv('blad', 'zapis: ' + e.message); say('Błąd zapisu: ' + e.message, false); }
    // po zapisie (udanym lub nie) wracamy do kryteriów, żeby można było wpisać kolejną księgę
    const back = document.querySelector('#powrotDoKryterii');
    if (back && !back.disabled) clickLater(back);
    return true;
  }

  (async function captureAndSend() {
    if (await notFoundCheck()) return;
    const r = extract(document);
    if (!r) return;
    const flow = (() => { try { return JSON.parse(GM_getValue('kw_flow_done', 'null')); } catch { return null; } })();
    if (r.naglowek) {
      try { await save(r); }
      finally {
        if (flow && flow.numer === r.numer && Date.now() - flow.t < 3 * 60 * 1000) {   // właśnie obeszliśmy wszystkie działy -> wracamy do kryteriów
          GM_setValue('kw_flow_done', 'null');
          const back = document.querySelector('#powrotDoKryterii');
          if (back) clickLater(back);
        } else autoOpenCurrent();
      }
      return;
    }
    // strona działu: zapis, potem następna zakładka; po ostatniej „Powrót”
    try { await save(r); }
    finally {
      const nx = nextDzial(r.dzial);
      logEv('diag', `po zapisie „${r.dzial}”: następny krok = ${nx ? descr(nx) : 'brak (ostatni dział → powrót)'}`);
      if (nx) clickLater(nx);
      else {
        GM_setValue('kw_flow_done', JSON.stringify({ numer: r.numer, t: Date.now() }));
        const back = document.querySelector('input[name=Wykaz]');
        if (back) clickLater(back);
      }
    }
  })();

  async function save(r) {
    if (!getSession()) { say('Widzę księgę, ale skrypt nie jest sparowany z kontem.', false); return; }
    try {
      const st = await api('POST', '/rest/v1/rpc/kw_zapisz', { body: { p_numer: r.numer, p_naglowek: r.naglowek || null, p_dzial: r.dzial || null, p_tekst: r.tekst || null, p_tryb: 'zupelna' } });
      if (st === 'nieznana') { say(`Księgi ${r.numer} nie ma na Twojej liście – dodaj ją w aplikacji www.`, false); return; }
      clearTries(r.numer);
      logEv('zapis', `${r.numer} – ${r.dzial || 'dane identyfikacyjne'} (${st})`);
      say(`Zapisano do bazy: ${r.numer} – ${r.dzial || 'dane identyfikacyjne'} (${st})`);
      if (st === 'kompletne') { setQueue(getQueue().filter((k) => k !== r.numer)); if (getPick() === r.numer) setPick(''); }
      renderQueue();
    } catch (e) { logEv('blad', 'zapis: ' + e.message); say('Błąd zapisu: ' + e.message, false); }
  }
})();
