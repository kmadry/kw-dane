// ==UserScript==
// @name         EKW – zapis ksiąg wieczystych do bazy (kod parowania)
// @namespace    https://github.com/
// @version      5.15.0
// @description  Po sparowaniu z kontem (jednorazowy kod z aplikacji www) pobiera z Twojej bazy Supabase listę ksiąg bez kompletnych danych, a gdy sam je oglądasz w EUKW, zapisuje dane (dane identyfikacyjne + Działy I-O…IV) z powrotem do bazy. Dziennik zapisuje też Twoje akcje na stronie EUKW (kliknięcia, wciskane klawisze, ruch myszy, przełączanie kart, czas na stronie). Nie wysyła własnych zapytań do EUKW.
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

  // ----- panel -----
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;width:360px;background:#fff;border:2px solid #0a3d6b;border-radius:8px;padding:10px;font:13px/1.4 Arial;box-shadow:0 4px 16px #0005;color:#111';
  box.innerHTML = `
    <b>EKW → baza</b> <span style="font-size:11px;color:#666">v${(typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?'}</span> <a href="#" id="ekw-min" style="float:right">_</a>
    <div id="ekw-body">
      <div id="ekw-last" style="margin:4px 0"></div>
      <div id="ekw-auth" style="display:none">
        <div style="font-size:12px;margin-bottom:4px">Wpisz kod parowania z aplikacji (zakładka „Połącz skrypt z EKW”).</div>
        <input id="ekw-code" placeholder="KOD (8 znaków)" maxlength="8" style="width:100%;box-sizing:border-box;margin:2px 0;text-transform:uppercase">
        <button id="ekw-pair">Połącz</button>
      </div>
      <div id="ekw-main" style="display:none">
        <div style="font-size:12px;color:#555">Zalogowano: <span id="ekw-who"></span> <a href="#" id="ekw-logout">wyloguj</a></div>
        <div style="margin:6px 0"><button id="ekw-load">Odśwież kolejkę</button> <button id="ekw-fill">Następna niezsynchronizowana</button></div>
        <label style="font-size:12px"><input type="checkbox" id="ekw-auto"> Automat (sam przechodzi po księgach)</label>
        <div id="ekw-queue" style="max-height:110px;overflow:auto;font-size:12px"></div>
        <div style="margin-top:6px"><button id="ekw-logbtn">Dziennik</button> <button id="ekw-logdl">Pobierz CSV</button> <button id="ekw-logclr">Wyczyść</button></div>
        <div id="ekw-log" style="display:none;max-height:150px;overflow:auto;font:11px monospace;white-space:pre-wrap;border-top:1px solid #ccc;margin-top:4px"></div>
      </div>
      <div style="margin-top:6px;border-top:1px solid #ccc;padding-top:6px"><button id="ekw-clear">Wyczyść dane przeglądarki</button></div>
    </div>`;
  document.body.appendChild(box);
  const $ = (id) => box.querySelector('#' + id);
  const say = (s, ok = true) => { $('ekw-last').style.color = ok ? '#060' : '#b00'; $('ekw-last').textContent = s; };

  // ===== Dziennik zdarzeń (lokalnie, ostatnie 3000 wpisów): każdy ruch automatu i każda blokada =====
  const LOGKEY = 'kw_log';
  const getLog = () => { try { return JSON.parse(GM_getValue(LOGKEY, '[]')); } catch { return []; } };
  // Klawiatura i mysz (dużo drobnych wpisów) mają osobny bufor, żeby nie wypychać wpisów automatu; zapis wsadowy co 5 s.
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
      renderLog();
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
  const fmtT = (t) => new Date(t).toLocaleString('pl-PL', { hour12: false });
  const renderLog = () => {
    const el = box.querySelector('#ekw-log'); if (!el || el.style.display === 'none') return;
    el.textContent = getLog().slice(-40).reverse().map((e) => `${fmtT(e.t)}  [${e.type}] ${e.d}`).join('\n') || 'Dziennik pusty.';
  };
  // ===== Akcje użytkownika na stronie EUKW (typy „uz:…”) =====
  // Tylko prawdziwe zdarzenia (isTrusted) – kliknięcia automatu (el.click() ze skryptu) są nieufne i mają własny wpis „klik”.
  // Wartości pól zapisujemy tylko dla pól z numerem księgi; w pozostałych (np. captcha) – wyłącznie długość.
  const KW_FIELDS = /^(kodWydzialu|kodWydzialuInput|numerKw|nrKw|cyfraKontrolna|cyfraK|kodEci)$/;
  const uz = (type, d) => logEv('uz:' + type, d);
  const descr = (el) => {
    if (!el || !el.tagName) return '';
    const own = box.contains(el) ? '[panel] ' : '';
    const id = el.id ? '#' + el.id : el.name ? `[${el.name}]` : el.tagName.toLowerCase();
    const isBtn = /^(submit|button)$/i.test(el.type || '');
    const label = String((isBtn && el.value) || el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    return own + id + (label ? ` „${label}”` : '');
  };
  const pageT0 = Date.now(); let visMs = 0, visSince = document.visibilityState === 'visible' ? pageT0 : 0, lastScroll = 0;
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    uz('klik', descr((e.target.closest && e.target.closest('a,button,input,select,label,summary,[onclick]')) || e.target) + ` @${Math.round(e.clientX)},${Math.round(e.clientY)}`);
  }, true);
  document.addEventListener('change', (e) => {
    if (!e.isTrusted) return;
    const el = e.target, key = el.name || el.id || '';
    const val = el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? 'zaznaczone' : 'odznaczone')
      : KW_FIELDS.test(key) && el.type !== 'password' ? `„${el.value}”` : `(${String(el.value || '').length} znaków)`;
    uz('pole', `${descr(el)} = ${val}`);
  }, true);
  // Klawiatura: każdy wciśnięty klawisz z czasem (typ uz:znak). Pomijamy własny panel skryptu; w polach typu password zapisujemy tylko „•”.
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || box.contains(e.target)) return;
    const mods = (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.metaKey ? 'Meta+' : '');
    const k = e.target && e.target.type === 'password' ? '•' : e.key === ' ' ? 'Space' : e.key;
    logIn('uz:znak', `${mods}${k}${e.repeat ? ' (powt.)' : ''} w ${descr(e.target) || 'stronie'}`);
  }, true);
  // Mysz: ruch próbkowany co ≥50 ms, zapisywany jako ścieżka na odcinek ruchu (przerwa >0,5 s lub 40 punktów = nowy wpis).
  // Format: „N pkt, D ms: x,y,t;x,y,t…” (t = ms od początku odcinka; początek wpisu = jego czas − D).
  let seg = [], segT0 = 0, lastMv = 0, mvTimer = 0;
  const flushSeg = () => { clearTimeout(mvTimer); if (!seg.length) return; logIn('uz:mysz', `${seg.length} pkt, ${seg[seg.length - 1][2]} ms: ` + seg.map((q) => q.join(',')).join(';')); seg = []; };
  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return;
    const n = Date.now();
    if (seg.length && n - lastMv > 500) flushSeg();
    if (!seg.length) segT0 = n;
    if (!seg.length || n - lastMv >= 50) { seg.push([Math.round(e.clientX), Math.round(e.clientY), n - segT0]); lastMv = n; }
    if (seg.length >= 40) flushSeg();
    clearTimeout(mvTimer); mvTimer = setTimeout(flushSeg, 600);
  }, true);
  setInterval(commitIn, 5000);
  document.addEventListener('copy', (e) => { if (e.isTrusted) uz('schowek', `kopiowanie ${String(window.getSelection()).length} znaków`); }, true);
  document.addEventListener('paste', (e) => { if (e.isTrusted) uz('schowek', `wklejenie do ${descr(e.target)}`); }, true);
  window.addEventListener('scroll', () => { const n = Date.now(); if (n - lastScroll > 10000) { lastScroll = n; uz('przewijanie', `y=${Math.round(window.scrollY)}`); } }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState !== 'visible', n = Date.now();
    if (hidden && visSince) { visMs += n - visSince; visSince = 0; } else if (!hidden && !visSince) visSince = n;
    uz('karta', hidden ? 'karta ukryta (przełączono kartę/okno)' : 'karta widoczna');
  });
  window.addEventListener('blur', () => uz('okno', 'okno straciło fokus'));
  window.addEventListener('focus', () => uz('okno', 'okno odzyskało fokus'));
  // wyjście ze strony: ile czasu otwarta i ile z tego widoczna (zapisze się lokalnie, do bazy poleci przy następnym załadowaniu)
  window.addEventListener('pagehide', () => {
    const n = Date.now(); if (visSince) { visMs += n - visSince; visSince = 0; }
    uz('czas', `${location.pathname.replace(/^.*KsiegiWieczyste/, '') || '/'}: otwarta ${Math.round((n - pageT0) / 1000)} s, widoczna ${Math.round(visMs / 1000)} s`);
    flushSeg(); commitIn(); flushLog();
  });

  const autoOn = () => GM_getValue('kw_auto', true) !== false;
  $('ekw-auto').checked = autoOn();
  $('ekw-auto').onchange = (e) => { GM_setValue('kw_auto', e.target.checked); say(e.target.checked ? 'Automat włączony.' : 'Automat wyłączony.'); };
  $('ekw-min').onclick = (e) => { e.preventDefault(); const b = $('ekw-body'); b.style.display = b.style.display === 'none' ? '' : 'none'; };

  $('ekw-logbtn').onclick = () => { const el = $('ekw-log'); el.style.display = el.style.display === 'none' ? '' : 'none'; renderLog(); };
  $('ekw-logclr').onclick = () => { if (window.confirm('Wyczyścić dziennik?')) { GM_setValue(LOGKEY, '[]'); renderLog(); } };
  $('ekw-logdl').onclick = () => {
    const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const csv = 'czas;typ;opis;ksiegi_dzis\n' + (commitIn(), allLog()).map((e) => [new Date(e.t).toISOString(), e.type, q(e.d), e.n].join(';')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `ekw-dziennik-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  };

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
  const renderQueue = () => { const q = getQueue(); $('ekw-queue').innerHTML = q.length ? `Do uzupełnienia (${q.length}):<br>` + q.map((k, i) => (i === 0 ? '▶ ' : '• ') + k).join('<br>') : 'Kolejka pusta (lub niewczytana).'; };

  async function refresh(quiet) {
    if (!getSession()) return;
    try {
      const rows = await api('GET', '/rest/v1/kw_ksiegi?select=numer&status=not.in.(kompletne,nie_znaleziona)&order=created_at.asc,numer.asc');
      setQueue([...new Set(rows.map((r) => r.numer))]); renderQueue();
      if (!quiet) say('Kolejka wczytana z bazy.');
    } catch (e) { logEv('blad', 'baza: ' + e.message); say('Błąd bazy: ' + e.message, false); showState(); }
  }

  $('ekw-pair').onclick = async () => {
    try { await pair($('ekw-code').value.trim()); $('ekw-code').value = ''; say('Połączono z kontem.'); showState(); refresh(true); }
    catch (e) { say('Parowanie nieudane: ' + e.message, false); }
  };
  $('ekw-logout').onclick = (e) => { e.preventDefault(); setSession(null); setQueue([]); showState(); say('Wylogowano.'); };
  $('ekw-load').onclick = () => refresh(false);
  function fillNext() {
    const next = getQueue()[0];
    if (!next) return null;
    const [w, nr, c] = next.split('/');
    const set = (el, v) => { if (!el) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    set(document.querySelector('#kodWydzialuInput'), w);
    set(document.querySelector('#kodWydzialu'), w);
    set(document.querySelector('input[name=numerKw]'), nr);
    set(document.querySelector('#cyfraKontrolna'), c);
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
  const LIM = {
    perDay: 300,            // max ksiąg rozpoczętych w ciągu doby
    breakEvery: 25,         // co tyle ksiąg – dłuższa przerwa
    breakMs: [5 * 60e3, 12 * 60e3],
    gapMs: [8e3, 25e3],     // min. odstęp między kolejnymi księgami
    maxStreak: 3,           // tyle ksiąg pod rząd bez zapisu = stop
  };
  const rnd = ([a, b]) => a + Math.random() * (b - a);
  const stopAuto = (msg) => { logEv('stop', msg); GM_setValue('kw_auto', false); $('ekw-auto').checked = false; say(msg, false); };
  const fmtMin = (ms) => Math.max(1, Math.round(ms / 60000)) + ' min';

  // Strona z blokadą / limitem zapytań -> natychmiast wyłącz Automat. Captcha rozwiązujesz sam – automat tylko czeka.
  const pageProblem = () => {
    const txt = document.body.innerText || '';
    if (/zbyt wiele (żądań|zapytań)|too many requests|dostęp.{0,40}zablokowan|zablokowan.{0,40}dostęp|access denied|403 forbidden|your support id|(http|error|status)\s*(code)?:?\s*(429|403)\b/i.test(txt)) return 'block';
    if (document.querySelector('[id*=captcha i],[name*=captcha i],img[src*=captcha i]') && /kod z obrazka|captcha/i.test(txt)) return 'captcha';
    return null;
  };

  // Zwraca true, jeśli wolno rozpocząć kolejną księgę; w przeciwnym razie ustawia opis/odliczanie.
  function canStartBook() {
    const prob = pageProblem();
    if (prob === 'block') { logEv('blokada', 'komunikat blokady/limitu na stronie'); stopAuto('Serwer EKW zgłasza blokadę/limit – Automat wyłączony. Odczekaj i wznów ręcznie.'); return false; }
    if (prob === 'captcha') { logEv('captcha', 'wymagane ręczne rozwiązanie'); say('Wymagane captcha – rozwiąż je ręcznie; Automat czeka.', false); return false; }
    const now = Date.now();
    const day = new Date().toISOString().slice(0, 10);
    let st; try { st = JSON.parse(GM_getValue('kw_stats', '{}')); } catch { st = {}; }
    if (st.day !== day) st = { day, n: 0, sinceBreak: 0, last: 0, pauseUntil: 0 };
    if (st.pauseUntil > now) { logEv('pauza', `trwa, jeszcze ${fmtMin(st.pauseUntil - now)}`); say(`Przerwa – wznowienie za ${fmtMin(st.pauseUntil - now)}.`); setTimeout(autoNext, st.pauseUntil - now + 500); return false; }
    if (st.n >= LIM.perDay) { logEv('limit', `dzienny limit ${LIM.perDay}`); stopAuto(`Dzienny limit ${LIM.perDay} ksiąg osiągnięty – Automat wyłączony do jutra.`); return false; }
    if ((GM_getValue('kw_streak', 0) || 0) >= LIM.maxStreak) { stopAuto(`${LIM.maxStreak} księgi pod rząd bez zapisu – Automat wyłączony. Sprawdź ręcznie.`); return false; }
    const gap = st.last + rnd(LIM.gapMs) - now;
    if (gap > 0) { logEv('odstep', `czekam ${Math.ceil(gap / 1000)} s`); setTimeout(autoNext, gap); say(`Odstęp między księgami – ${Math.ceil(gap / 1000)} s.`); return false; }
    st.n++; st.sinceBreak++; st.last = now;
    if (st.sinceBreak >= LIM.breakEvery) { st.sinceBreak = 0; st.pauseUntil = now + rnd(LIM.breakMs); logEv('pauza', `start przerwy ${fmtMin(st.pauseUntil - now)}`); }
    GM_setValue('kw_stats', JSON.stringify(st));
    GM_setValue('kw_streak', (GM_getValue('kw_streak', 0) || 0) + 1);
    return true;
  }

  // Strona kryteriów: odśwież kolejkę z bazy, wpisz następną księgę i kliknij „Wyszukaj Księgę”.
  async function autoNext() {
    if (!autoOn() || !getSession()) return;
    const btn = document.querySelector('#wyszukaj');
    if (!btn || !document.querySelector('#kodWydzialuInput')) return;
    await refresh(true);
    const next = fillNext();
    if (!next) { say('Kolejka pusta – wszystkie księgi uzupełnione.'); return; }
    if (!canStartBook()) return;
    const tries = getTries(), t = tries[next];
    const n = t && Date.now() - t.t < 30 * 60 * 1000 ? t.n : 0;
    if (n >= 2) { logEv('limit', `${next}: ${n} próby bez zapisu`); say(`Zatrzymano: ${next} – ${n} próby bez zapisu. Sprawdź ręcznie (Automat wyłączony).`, false); GM_setValue('kw_auto', false); $('ekw-auto').checked = false; return; }
    tries[next] = { n: n + 1, t: Date.now() }; GM_setValue(tryKey, JSON.stringify(tries));
    logEv('start', `${next} (próba ${n + 1})`);
    say(`Szukam ${next}…`);
    clickLater(btn);
  }

  // ----- start: stan, auto-odświeżanie, zapis oglądanej strony -----
  showState();
  logEv('strona', location.pathname.replace(/^.*KsiegiWieczyste/, '') || '/');
  { const pr = pageProblem(); if (pr) logEv(pr === 'block' ? 'blokada' : 'captcha', 'wykryte przy wczytaniu strony'); }
  if (getSession()) refresh(true);
  autoNext();
  setInterval(() => refresh(true), 3 * 60 * 1000);
  setInterval(flushLog, 60 * 1000);
  flushLog();

  // Losowe opóźnienie imitujące człowieka: ~0,8–2,6 s (rozkład zbliżony do dzwonowego), czasem dłuższa „chwila zastanowienia”.
  const humanDelay = () => {
    let ms = 800 + (Math.random() + Math.random()) * 900;
    if (Math.random() < 0.12) ms += 1500 + Math.random() * 3000;
    return Math.round(ms);
  };
  const clickLater = (el) => { if (!autoOn()) return; const ms = humanDelay(); logEv('klik', `${(el.id || el.name || el.value || el.textContent || el.tagName || '').toString().trim().slice(0, 40)} za ${ms} ms`); setTimeout(() => el.click(), ms); };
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
    const btn = document.querySelector('button#przyciskWydrukZupelny');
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
      setQueue(getQueue().filter((k) => k !== numer)); renderQueue();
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
      if (st === 'kompletne') setQueue(getQueue().filter((k) => k !== r.numer));
      renderQueue();
    } catch (e) { logEv('blad', 'zapis: ' + e.message); say('Błąd zapisu: ' + e.message, false); }
  }
})();
