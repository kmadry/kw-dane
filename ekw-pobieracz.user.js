// ==UserScript==
// @name         EKW – zapis ksiąg wieczystych do bazy (z logowaniem)
// @namespace    https://github.com/
// @version      4.0.0
// @description  Po zalogowaniu (e-mail + hasło) pobiera z Twojej bazy Supabase listę ksiąg bez kompletnych danych, a gdy sam je oglądasz w EUKW, zapisuje dane (dane identyfikacyjne + Działy I-O…IV) z powrotem do bazy. Nie wysyła własnych zapytań do EUKW.
// @match        https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      pcokxvhnouzskiwictxy.supabase.co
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
  function tableText(doc) {
    const rows = [];
    doc.querySelectorAll('tr').forEach((tr) => {
      if (tr.querySelector('table')) return;
      const cells = [...tr.children].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (cells.length) rows.push(cells.join(' | '));
    });
    return rows.join('\n');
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
    if (doc.querySelector('[name=przyciskWydrukZwykly]')) {
      const h = headerFields(doc);
      if (h.typ || h.wlasciciel) return { numer, naglowek: h };
    }
    const m = doc.body.innerText.match(/DZIAŁ\s+(I-O|I-SP|III|IV|II)\s*-/);
    if (m && DZ[m[1]]) return { numer, dzial: DZ[m[1]], tekst: tableText(doc) };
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

  async function login(email, password) {
    const r = await http('POST', '/auth/v1/token?grant_type=password', { body: { email, password } });
    setSession(keep(r));
  }
  async function signup(email, password) {
    const r = await http('POST', '/auth/v1/signup', { body: { email, password } });
    if (r && r.access_token) { setSession(keep(r)); return true; }
    return false; // wymagane potwierdzenie e-mail
  }
  async function accessToken() {
    let s = getSession();
    if (!s) throw new Error('Nie zalogowano');
    if (s.expires_at - 60 < Date.now() / 1000) {
      try { const r = await http('POST', '/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } }); s = { ...keep(r), email: s.email }; setSession(s); }
      catch (e) { setSession(null); throw new Error('Sesja wygasła – zaloguj się ponownie'); }
    }
    return s.access_token;
  }
  const api = async (method, path, opts = {}) => http(method, path, { ...opts, token: await accessToken() });

  const getQueue = () => { try { return JSON.parse(GM_getValue('kw_queue', '[]')); } catch { return []; } };
  const setQueue = (q) => GM_setValue('kw_queue', JSON.stringify(q));

  // ----- panel -----
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;width:360px;background:#fff;border:2px solid #0a3d6b;border-radius:8px;padding:10px;font:13px/1.4 Arial;box-shadow:0 4px 16px #0005;color:#111';
  box.innerHTML = `
    <b>EKW → baza</b> <a href="#" id="ekw-min" style="float:right">_</a>
    <div id="ekw-body">
      <div id="ekw-last" style="margin:4px 0"></div>
      <div id="ekw-auth" style="display:none">
        <input id="ekw-email" type="email" placeholder="e-mail" autocomplete="username" style="width:100%;box-sizing:border-box;margin:2px 0">
        <input id="ekw-pass" type="password" placeholder="hasło" autocomplete="current-password" style="width:100%;box-sizing:border-box;margin:2px 0">
        <button id="ekw-login">Zaloguj</button> <button id="ekw-signup">Załóż konto</button>
      </div>
      <div id="ekw-main" style="display:none">
        <div style="font-size:12px;color:#555">Zalogowano: <span id="ekw-who"></span> <a href="#" id="ekw-logout">wyloguj</a></div>
        <div style="margin:6px 0"><button id="ekw-load">Odśwież kolejkę</button> <button id="ekw-fill">Wpisz następną</button></div>
        <div id="ekw-queue" style="max-height:110px;overflow:auto;font-size:12px"></div>
        <details style="margin-top:6px"><summary>Dodaj numery do bazy</summary>
          <textarea id="ekw-add" rows="3" style="width:100%;box-sizing:border-box" placeholder="PO1P/00000142/1&#10;PO1P/00000520/5"></textarea>
          <button id="ekw-addgo">Dodaj</button>
        </details>
      </div>
    </div>`;
  document.body.appendChild(box);
  const $ = (id) => box.querySelector('#' + id);
  const say = (s, ok = true) => { $('ekw-last').style.color = ok ? '#060' : '#b00'; $('ekw-last').textContent = s; };
  $('ekw-min').onclick = (e) => { e.preventDefault(); const b = $('ekw-body'); b.style.display = b.style.display === 'none' ? '' : 'none'; };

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
      const rows = await api('GET', '/rest/v1/kw_ksiegi?select=numer&status=neq.kompletne&order=created_at.asc,numer.asc');
      setQueue(rows.map((r) => r.numer)); renderQueue();
      if (!quiet) say('Kolejka wczytana z bazy.');
    } catch (e) { say('Błąd bazy: ' + e.message, false); showState(); }
  }

  $('ekw-login').onclick = async () => {
    try { await login($('ekw-email').value.trim(), $('ekw-pass').value); $('ekw-pass').value = ''; say('Zalogowano.'); showState(); refresh(true); }
    catch (e) { say('Logowanie nieudane: ' + e.message, false); }
  };
  $('ekw-signup').onclick = async () => {
    try {
      const ok = await signup($('ekw-email').value.trim(), $('ekw-pass').value); $('ekw-pass').value = '';
      if (ok) { say('Konto założone i zalogowano.'); showState(); refresh(true); } else say('Konto założone – potwierdź e-mail, potem zaloguj się.');
    } catch (e) { say('Rejestracja nieudana: ' + e.message, false); }
  };
  $('ekw-logout').onclick = (e) => { e.preventDefault(); setSession(null); setQueue([]); showState(); say('Wylogowano.'); };
  $('ekw-load').onclick = () => refresh(false);
  $('ekw-addgo').onclick = async () => {
    const nums = $('ekw-add').value.split('\n').map((s) => s.trim().toUpperCase()).filter(Boolean);
    const bad = nums.filter((n) => !/^[A-Z0-9]{4}\/\d{8}\/\d$/.test(n));
    if (bad.length) { say('Zły format: ' + bad.join(', '), false); return; }
    try { await api('POST', '/rest/v1/kw_ksiegi', { body: nums.map((numer) => ({ numer })), prefer: 'resolution=ignore-duplicates' }); say(`Dodano numery (duplikaty pominięte): ${nums.length}.`); $('ekw-add').value = ''; refresh(true); }
    catch (e) { say('Błąd bazy: ' + e.message, false); }
  };
  $('ekw-fill').onclick = () => {
    const next = getQueue()[0];
    if (!next) { say('Kolejka pusta – nic do uzupełnienia.'); return; }
    const [w, nr, c] = next.split('/');
    const set = (el, v) => { if (!el) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    set(document.querySelector('#kodWydzialuInput'), w);
    set(document.querySelector('#kodWydzialu'), w);
    set(document.querySelector('input[name=numerKw]'), nr);
    set(document.querySelector('#cyfraKontrolna'), c);
    say(`Wpisano ${next} – kliknij „Wyszukaj Księgę” i przejdź przez 5 działów.`);
  };

  // ----- start: stan, auto-odświeżanie, zapis oglądanej strony -----
  showState();
  if (getSession()) refresh(true);
  setInterval(() => refresh(true), 3 * 60 * 1000);

  (async function captureAndSend() {
    const r = extract(document);
    if (!r) return;
    if (!getSession()) { say('Widzę księgę, ale nie jesteś zalogowany.', false); return; }
    try {
      const st = await api('POST', '/rest/v1/rpc/kw_zapisz', { body: { p_numer: r.numer, p_naglowek: r.naglowek || null, p_dzial: r.dzial || null, p_tekst: r.tekst || null } });
      say(`Zapisano do bazy: ${r.numer} – ${r.dzial || 'dane identyfikacyjne'} (${st})`);
      if (st === 'kompletne') setQueue(getQueue().filter((k) => k !== r.numer));
      renderQueue();
    } catch (e) { say('Błąd zapisu: ' + e.message, false); }
  })();
})();
