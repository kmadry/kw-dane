// ==UserScript==
// @name         EKW – zapis ksiąg wieczystych do bazy
// @namespace    https://github.com/
// @version      3.0.0
// @description  Pobiera z Twojej bazy Supabase listę ksiąg bez kompletnych danych, a gdy sam je oglądasz w EUKW, zapisuje dane (dane identyfikacyjne + Działy I-O…IV) z powrotem do bazy. Nie wysyła własnych zapytań do EUKW.
// @match        https://przegladarka-ekw.ms.gov.pl/eukw_prz/KsiegiWieczyste/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      pcokxvhnouzskiwictxy.supabase.co
// ==/UserScript==

(function () {
  'use strict';

  const SB_URL = 'https://pcokxvhnouzskiwictxy.supabase.co';
  const SB_KEY = 'sb_publishable_X6TBn1y2PNiCHc8ZUEaJHQ_N75-w0Pa'; // klucz publiczny; dostęp chroni token skryptu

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

  // ----- Supabase (przez GM_xmlhttpRequest, bez CSP strony) -----
  function rpc(fn, args) {
    const token = GM_getValue('kw_token', '');
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url: `${SB_URL}/rest/v1/rpc/${fn}`,
        headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
        data: JSON.stringify({ p_token: token, ...args }),
        onload: (r) => {
          let body; try { body = JSON.parse(r.responseText); } catch { body = r.responseText; }
          if (r.status >= 200 && r.status < 300) resolve(body);
          else reject(new Error(body?.message || `HTTP ${r.status}`));
        },
        onerror: () => reject(new Error('Brak połączenia z bazą')),
      });
    });
  }
  const getQueue = () => { try { return JSON.parse(GM_getValue('kw_queue', '[]')); } catch { return []; } };
  const setQueue = (q) => GM_setValue('kw_queue', JSON.stringify(q));

  // ----- panel -----
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;width:360px;background:#fff;border:2px solid #0a3d6b;border-radius:8px;padding:10px;font:13px/1.4 Arial;box-shadow:0 4px 16px #0005;color:#111';
  box.innerHTML = `
    <b>EKW → baza</b> <a href="#" id="ekw-min" style="float:right">_</a>
    <div id="ekw-body">
      <div id="ekw-last" style="margin:4px 0"></div>
      <div style="margin:6px 0">
        <button id="ekw-token">Token</button>
        <button id="ekw-load">Odśwież kolejkę</button>
        <button id="ekw-fill">Wpisz następną</button>
      </div>
      <div id="ekw-queue" style="max-height:110px;overflow:auto;font-size:12px"></div>
      <details style="margin-top:6px"><summary>Dodaj numery do bazy</summary>
        <textarea id="ekw-add" rows="3" style="width:100%;box-sizing:border-box" placeholder="PO1P/00000142/1&#10;PO1P/00000520/5"></textarea>
        <button id="ekw-addgo">Dodaj</button>
      </details>
    </div>`;
  document.body.appendChild(box);
  const $ = (id) => box.querySelector('#' + id);
  const say = (s, ok = true) => { $('ekw-last').style.color = ok ? '#060' : '#b00'; $('ekw-last').textContent = s; };
  $('ekw-min').onclick = (e) => { e.preventDefault(); const b = $('ekw-body'); b.style.display = b.style.display === 'none' ? '' : 'none'; };

  const renderQueue = () => { const q = getQueue(); $('ekw-queue').innerHTML = q.length ? `Do uzupełnienia (${q.length}):<br>` + q.map((k, i) => (i === 0 ? '▶ ' : '• ') + k).join('<br>') : 'Kolejka pusta (lub niewczytana).'; };

  async function refresh() {
    if (!GM_getValue('kw_token', '')) { say('Ustaw token (przycisk „Token”).', false); return; }
    try { setQueue(await rpc('kw_kolejka', {})); renderQueue(); say('Kolejka wczytana z bazy.'); }
    catch (e) { say('Błąd bazy: ' + e.message, false); }
  }

  $('ekw-token').onclick = () => {
    const t = prompt('Wklej token skryptu do bazy:', GM_getValue('kw_token', ''));
    if (t !== null) { GM_setValue('kw_token', t.trim()); refresh(); }
  };
  $('ekw-load').onclick = refresh;
  $('ekw-addgo').onclick = async () => {
    const nums = $('ekw-add').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const bad = nums.filter((n) => !/^[A-Za-z0-9]{4}\/\d{8}\/\d$/.test(n));
    if (bad.length) { say('Zły format: ' + bad.join(', '), false); return; }
    try { const n = await rpc('kw_dodaj', { p_numery: nums }); say(`Dodano ${n} nowych.`); $('ekw-add').value = ''; refresh(); }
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

  // ----- automatyczny zapis oglądanej strony -----
  (async function captureAndSend() {
    renderQueue();
    const r = extract(document);
    if (!r) return;
    if (!GM_getValue('kw_token', '')) { say('Widzę księgę, ale brak tokenu – ustaw go.', false); return; }
    try {
      const st = await rpc('kw_zapisz', { p_numer: r.numer, p_naglowek: r.naglowek || null, p_dzial: r.dzial || null, p_tekst: r.tekst || null });
      say(`Zapisano do bazy: ${r.numer} – ${r.dzial || 'dane identyfikacyjne'} (${st})`);
      if (st === 'kompletne') setQueue(getQueue().filter((k) => k !== r.numer));
      renderQueue();
    } catch (e) { say('Błąd zapisu: ' + e.message, false); }
  })();
})();
