/*
 * Einkaufsliste, Rezepte und Kalender-Übernahme
 * - Einkaufsliste und eigene Rezepte werden wie alles Gemeinsame Ende-zu-Ende-verschlüsselt abgeglichen.
 * - Preis-Hinweise kommen ausschließlich aus euren eigenen Kassenbons (nichts geht an fremde Dienste).
 * - Kalender: erzeugt eine .ics-Datei, die das iPhone in den Kalender übernimmt (kein Dauerzugriff nötig).
 */
const Shop = (() => {
  let bound = false, tab = 'list', tagFilter = new Set(), curRecipe = null, editRecipeId = null;

  const PANTRY = /\b(salz|pfeffer|wasser|zimt|gewürz|oregano|paprikapulver|kreuzkümmel|curry(pulver)?|muskat|backpulver|chiligewürz|kurkuma)\b|(oliven|raps|sesam)?öl\b/i;
  const UNIT = '(?:x|×|stk\\.?|stück|g|gr|kg|ml|l|liter|pck\\.?|packung(?:en)?|pack|dose[n]?|becher|flasche[n]?|bund|el|tl|prise|glas|gläser|kopf|zehe[n]?|scheibe[n]?|handvoll|beutel|netz)';
  const QTY_RE = new RegExp(`^\\s*((?:\\d+[.,]?\\d*|½|¼|¾|ein|eine|zwei|drei|vier|fünf)\\s*${UNIT}?\\.?)\\s+(.+)$`, 'i');

  const norm = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  /** „2 Butter“ → { qty: '2', name: 'Butter' } */
  function splitQty(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const m = t.match(QTY_RE);
    if (m && m[2].length > 1) return { qty: m[1].trim(), name: m[2].replace(/\s*\(.*?\)\s*$/, '').trim() };
    return { qty: '', name: t };
  }

  /** Eingabe (auch diktiert) in einzelne Artikel zerlegen: „Milch, 2 Butter und Eier“ */
  function splitInput(text) {
    return String(text || '').split(/\n|,|;|\s+und\s+|\s+sowie\s+|\s+plus\s+/i)
      .map((x) => x.trim().replace(/^(?:[-•*·]|\d+[.)])\s*/, '').trim()).filter((x) => x.length > 1); // Aufzählungszeichen weg, Mengen bleiben
  }

  // ---------- Preis-Hinweis aus den eigenen Bons ----------
  let priceIdx = null, priceIdxAt = 0;
  function priceIndex() {
    if (priceIdx && Date.now() - priceIdxAt < 5000) return priceIdx;
    const rows = [];
    state.expenses.filter((e) => !e.private || isMine(e)).forEach((e) => (e.items || []).forEach((it) => {
      if (!it.name || !(it.price > 0)) return;
      rows.push({ n: norm(it.name), name: it.name, each: it.qty && it.unit ? it.unit : it.price, store: storeOf(e.merchant), date: e.date });
    }));
    priceIdx = rows; priceIdxAt = Date.now();
    return rows;
  }
  function priceInfo(name, store) {
    const words = norm(name).split(' ').filter((w) => w.length > 2);
    if (!words.length) return null;
    const hits = priceIndex().filter((r) => words.every((w) => r.n.includes(w)));
    if (!hits.length) return null;
    const here = store ? hits.filter((h) => norm(h.store).replace(/ /g, '') === norm(store).replace(/ /g, '') || norm(store).startsWith(norm(h.store))) : [];
    const last = (here.length ? here : hits).reduce((a, b) => (b.date > a.date ? b : a));
    const cheap = hits.reduce((a, b) => (b.each < a.each ? b : a));
    return { last, cheap, n: hits.length };
  }
  const priceText = (p) => !p ? '' : (p.cheap.each < p.last.each - 0.004
    ? `zuletzt ${fmt(p.last.each)} (${p.last.store}) · günstigst ${fmt(p.cheap.each)} bei ${p.cheap.store}`
    : `zuletzt ${fmt(p.last.each)} bei ${p.last.store}`);

  // ---------- Einkaufsliste ----------
  // ---------- Läden (Abzeichen in typischen Ladenfarben – keine echten Logos/Marken) ----------
  const STORE_BADGES = {
    'ALDI SÜD': ['#00205b', '#ffffff', '#f39200'], 'ALDI Nord': ['#00a5e3', '#ffffff', '#003a7d'], 'LIDL': ['#0050aa', '#fff000', '#e60a14'],
    'REWE': ['#cc071e', '#ffffff'], 'EDEKA': ['#ffd400', '#1a3d8f'], 'Marktkauf': ['#4a3a2c', '#ffffff'], 'Netto': ['#ffe600', '#e2001a'],
    'Penny': ['#cd1414', '#ffffff'], 'Kaufland': ['#e10915', '#ffffff'], 'Mix Markt': ['#e30613', '#ffffff'], 'dm': ['#ffffff', '#1e3d8f', '#f7c600'],
    'Rossmann': ['#c70f2e', '#ffffff'], 'Trinkgut': ['#0a7a3a', '#ffffff'], 'Fressnapf': ['#2a8c3c', '#ffffff'],
  };
  const DEFAULT_STORES = ['ALDI SÜD', 'LIDL', 'REWE', 'EDEKA', 'Marktkauf', 'Netto', 'Penny', 'Kaufland', 'dm', 'Rossmann'];
  const sameStore = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return false; if (x === y) return true; const [x0, ...xr] = x.split(' '), [y0, ...yr] = y.split(' '); return x0 === y0 && (!xr.length || !yr.length); }; // „Aldi“ = „ALDI SÜD“, aber nicht „ALDI Nord“
  const storeList = () => (Array.isArray(state.settings.shopStores) && state.settings.shopStores.length ? state.settings.shopStores : DEFAULT_STORES);
  const logoOk = (l) => l && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l) ? l : '';
  const logoOf = (name) => {
    const all = state.settings.storeLogos || {}; if (logoOk(all[name])) return all[name];
    const n = norm(name), first = n.split(' ')[0];
    const k = Object.keys(all).find((x) => norm(x) === n) || Object.keys(all).find((x) => first.length >= 2 && sameStore(x, name));
    return k ? logoOk(all[k]) : '';
  };
  function storeBadge(name, big) {
    if (!name) return '';
    const logo = logoOf(name);
    if (logo) return `<span class="store-badge store-logo ${big ? 'big' : ''}"><img src="${logo}" alt="${esc(name)}"></span>`;
    const c = STORE_BADGES[name] || ['#8a6f55', '#4a3a2c'];
    // gedämpft: helle, warme Fläche, Ladenfarbe nur als Rand und Schrift (blendet nicht)
    const lum = (hx) => { const n = parseInt(hx.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)); };
    const ink = [c[0], c[1]].sort((a, b) => lum(a) - lum(b))[0];
    return `<span class="store-badge ${big ? 'big' : ''}" style="background:#f4ece0;color:${ink};border:2px solid ${c[0] === '#ffffff' ? ink : c[0]};border-left-width:8px">${esc(name)}</span>`;
  }
  let shopStore = '';
  try { shopStore = localStorage.getItem('shop-store') || ''; } catch (e) { /* egal */ }
  function setShopStore(v) { shopStore = v; try { localStorage.setItem('shop-store', v); } catch (e) { /* egal */ } render(); }
  function renderStoreRow() {
    const open = state.shopping.filter((x) => !x.done);
    const cnt = (st) => open.filter((x) => x.store && sameStore(x.store, st)).length;
    $('#shopStores').innerHTML = `<button type="button" class="store-pick ${!shopStore ? 'on' : ''}" data-st=""><span class="store-badge" style="background:#f6efe4;color:#4a3a2c">🛒 Alle</span>${open.length ? `<b>${open.length}</b>` : ''}</button>`
      // Läden mit offenen Einträgen zuerst (meiste oben), danach alle anderen alphabetisch
      + [...storeList()].sort((a, b) => (cnt(b) > 0) - (cnt(a) > 0) || cnt(b) - cnt(a) || a.localeCompare(b, 'de', { sensitivity: 'base' })).map((st) => `<button type="button" class="store-pick ${shopStore === st ? 'on' : ''}" data-st="${esc(st)}">${storeBadge(st)}${cnt(st) ? `<b>${cnt(st)}</b>` : ''}</button>`).join('')
      + '<button type="button" class="store-pick" data-st="__edit"><span class="store-badge" style="background:#efe5d6;color:#4a3a2c">✏️ Läden &amp; Logos</span></button>';
    $('#shopStoreHint').innerHTML = shopStore ? `${storeBadge(shopStore, true)} <span>Neue Einträge kommen auf diese Liste. Einträge ohne Laden („egal wo“) stehen auch hier.</span>` : '';
  }
  // Läden verwalten: eigenes Logo-Bild je Laden (z. B. Screenshot von der Website), hinzufügen, entfernen
  function openStoreDialog() {
    $('#storeDlgList').innerHTML = storeList().map((st, i) => `<li data-i="${i}">${storeBadge(st)}
      <label class="btn btn-sm btn-file">🖼️ Logo<input type="file" accept="image/*" data-logo="${esc(st)}"></label>
      ${logoOf(st) ? `<button type="button" class="btn btn-sm btn-ghost" data-nologo="${esc(st)}">Logo weg</button>` : ''}
      <button type="button" class="sh-del" data-rm="${esc(st)}" aria-label="Laden entfernen">✕</button></li>`).join('');
    if (!$('#storeDlg').open) $('#storeDlg').showModal();
  }
  function setLogo(name, file) {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const H = 64, W = Math.min(240, Math.round(img.naturalWidth * H / img.naturalHeight)) || H;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      c.getContext('2d').drawImage(img, 0, 0, W, H); URL.revokeObjectURL(url);
      state.settings.storeLogos = { ...(state.settings.storeLogos || {}), [name]: c.toDataURL('image/png') };
      save(); render(); openStoreDialog(); toast('Logo gespeichert ✓');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Bild konnte nicht geöffnet werden'); };
    img.src = url;
  }

  function onStorePick(e) {
    const b = e.target.closest('[data-st]'); if (!b) return;
    if (b.dataset.st === '__edit') { openStoreDialog(); return; }
    if (b.dataset.st === '__add') {
      const n = (prompt('Name des Ladens (z. B. „Hit“, „Wochenmarkt“):') || '').trim().slice(0, 30);
      if (!n) return;
      const list = [...storeList()]; if (!list.some((x) => x.toLowerCase() === n.toLowerCase())) list.push(n);
      state.settings.shopStores = list; save(); setShopStore(n); return;
    }
    setShopStore(shopStore === b.dataset.st ? '' : b.dataset.st);
  }

  // ---------- Senden & Drucken (aktueller Laden oder alles, nach Laden und Gruppe sortiert) ----------
  function exportGroups() {
    const open = state.shopping.filter((x) => !x.done && (!shopStore || !x.store || sameStore(x.store, shopStore)));
    const byStore = new Map();
    const stores = shopStore ? [shopStore] : [...new Set(open.map((x) => x.store || ''))].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b, 'de'));
    stores.forEach((st) => byStore.set(st, open.filter((x) => (shopStore ? true : (x.store || '') === st))));
    return [...byStore.entries()].filter(([, l]) => l.length).map(([st, l]) => {
      const groups = new Map();
      l.forEach((x) => { const g = itemGroup(x.name); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); });
      return { store: st || 'Egal wo', groups: GROUP_ORDER.filter((g) => groups.has(g)).map((g) => ({ label: GROUP_LABEL[g], items: groups.get(g) })) };
    });
  }
  const line = (x) => `${x.qty ? x.qty + ' ' : ''}${x.name}${shopStore && !x.store ? ' (egal wo)' : ''}`;
  async function shareList() {
    const parts = exportGroups();
    if (!parts.length) { toast('Die Liste ist leer'); return; }
    const title = shopStore ? `🛒 Einkaufsliste ${shopStore}` : '🛒 Einkaufsliste';
    const text = title + '\n' + parts.map((p) => (shopStore ? '' : `\n■ ${p.store}\n`) + p.groups.map((g) => `${g.label.replace(/^\S+\s/, '')}:\n` + g.items.map((x) => `☐ ${line(x)}`).join('\n')).join('\n')).join('\n');
    try { if (navigator.share) { await navigator.share({ title, text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Liste kopiert ✓ – zum Einfügen z. B. in Nachrichten'); } catch (e) { prompt('Liste kopieren:', text); }
  }
  function printList() {
    const parts = exportGroups();
    if (!parts.length) { toast('Die Liste ist leer'); return; }
    const d = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const area = $('#shopPrintArea');
    area.innerHTML = `<h1>🛒 Einkaufsliste${shopStore ? ' ' + esc(shopStore) : ''}</h1><p class="pr-date">${esc(d)}</p>`
      + parts.map((p) => `<section>${shopStore ? '' : `<h2>${storeBadge(p.store === 'Egal wo' ? '' : p.store) || ''} ${p.store === 'Egal wo' ? 'Egal wo' : ''}</h2>`}`
        + p.groups.map((g) => `<h3>${esc(g.label)}</h3><ul>${g.items.map((x) => `<li><span class="pr-box"></span>${esc(line(x))}</li>`).join('')}</ul>`).join('') + '</section>').join('');
    area.hidden = false;
    document.body.classList.add('print-shop');
    const done = () => { document.body.classList.remove('print-shop'); area.hidden = true; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1500); }, 50);
  }

  function addItems(texts, source, opts = {}) {
    const where = 'store' in opts ? opts.store || '' : shopStore || '';
    let n = 0;
    for (const raw of texts) {
      const sp = splitQty(raw), qty = sp.qty;
      const name = sp.name.replace(/\bfür mich\b/i, `für ${state.settings.me || 'mich'}`).replace(/\s+(beutel|packung|stück|stk)?\s*\d+[.,]\d{2}\s?€.*$/i, '').trim(); // Preisangaben aus geteilten Listen weg // „für mich“ → „für Ute“, damit der andere weiß, für wen
      if (!name) continue;
      const k = norm(name);
      const same = state.shopping.find((x) => !x.done && norm(x.name) === k && (x.store || '') === where);
      if (same) { if (qty) same.qty = same.qty ? `${same.qty} + ${qty}` : qty; if (source) same.note = same.note || source; continue; }
      state.shopping.push({ id: uid(), name: name.slice(0, 80), qty: qty.slice(0, 30), note: source || '', store: where, ...(opts.pid ? { pid: opts.pid } : {}), ...(opts.bk ? { bk: opts.bk } : {}), done: false, by: state.settings.me, at: new Date().toISOString() });
      n++;
    }
    save(); render();
    return n;
  }

  function renderList() {
    if (shopStore && !storeList().includes(shopStore)) { shopStore = ''; try { localStorage.setItem('shop-store', ''); } catch (e) { /* egal */ } } // gewählter Laden gibt es nicht mehr (z. B. nach dem Zusammenführen) → „Alle“
    renderStoreRow();
    const inStore = (x) => !shopStore || !x.store || sameStore(x.store, shopStore);
    const open = state.shopping.filter((x) => !x.done && inStore(x)).sort((a, b) => !!a.cart - !!b.cart); // im Wagen: durchgestrichen, unten in der Gruppe
    const cart = open.filter((x) => x.cart);
    const done = state.shopping.filter((x) => x.done && inStore(x)).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
    $('#shopCount').textContent = open.length ? `${open.length - cart.length} offen${cart.length ? ` · ${cart.length} im Wagen` : ''}` : 'alles erledigt';
    const groups = new Map();
    open.forEach((x) => { const g = itemGroup(x.name); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); });
    const order = GROUP_ORDER;
    const item = (x) => {
      const p = priceInfo(x.name, shopStore || x.store);
      return `<li class="sh-item ${x.done ? 'done' : ''} ${x.cart && !x.done ? 'in-cart' : ''}" data-id="${esc(x.id)}">
        <button class="sh-check" data-act="toggle" aria-label="${x.done ? 'wieder offen' : x.cart ? 'aus dem Wagen nehmen' : 'in den Wagen'}">${x.done || x.cart ? '✓' : ''}</button>
        ${(() => { const im = typeof Catalog !== 'undefined' ? Catalog.imgForItem(x) : ''; return `<label class="sh-pic${im ? '' : ' empty'}" aria-label="Produktfoto">${im ? `<img src="${esc(im)}" alt="">` : '📷'}<input type="file" class="sh-photo" accept="image/*" capture="environment"></label>`; })()}
        <span class="sh-main" data-act="edit"><span class="sh-name">${esc(x.name)}${x.qty ? ` <span class="sh-qty">${esc(x.qty)}</span>` : ''}</span>
          ${x.done ? '' : `<button type="button" class="sh-store-btn" data-act="store" aria-label="Laden ändern">${x.store ? storeBadge(x.store) : '<span class="sh-any">egal wo</span>'} <span class="sh-swap">⇄</span></button>`}
          ${x.done ? `<span class="sh-sub">${x.doneBy ? 'gekauft von ' + esc(x.doneBy) : 'gekauft'}</span>`
            : `${p ? `<span class="sh-price">💶 ${esc(priceText(p))}</span>` : ''}${x.note || (x.by && x.by !== state.settings.me) ? `<span class="sh-sub">${[x.note, x.by && x.by !== state.settings.me ? 'von ' + x.by : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}`}
        </span>
        <button class="sh-del" data-act="del" aria-label="Entfernen">✕</button></li>`;
    };
    let html = '';
    if (!open.length && !cart.length) html += '<div class="empty-state">Die Liste ist leer.<br>Oben eintippen – weitere Wege (Sprechen, Zettel) unter ⋯</div>';
    const groupHtml = (arr) => { const gm = new Map(); arr.forEach((x) => { const g = itemGroup(x.name); if (!gm.has(g)) gm.set(g, []); gm.get(g).push(x); });
      return order.filter((g) => gm.has(g)).map((g) => `<div class="sh-group">${esc(GROUP_LABEL[g])}</div><ul class="sh-list">${gm.get(g).map(item).join('')}</ul>`).join(''); };
    const storesUsed = [...new Set(open.map((x) => x.store || ''))];
    if (!shopStore && storesUsed.length > 1) {
      // Reihenfolge wie in der Laden-Leiste, „egal wo“ zuletzt
      const rank = (st) => { if (!st) return 999; const i = storeList().findIndex((s) => sameStore(s, st)); return i < 0 ? 500 : i; };
      storesUsed.sort((a, b) => rank(a) - rank(b));
      html += `<div class="sh-stores-sum">${storesUsed.filter(Boolean).map((st) => storeBadge(st)).join('')}</div>`;
      for (const st of storesUsed) {
        const arr = open.filter((x) => (x.store || '') === st);
        html += `<div class="sh-store-head">${st ? storeBadge(st, true) : '🛒'} <b>${esc(st || 'Egal wo')}</b> <span class="muted">${arr.filter((x) => !x.cart).length} offen</span></div>${groupHtml(arr)}`;
      }
    } else html += groupHtml(open);
    if (cart.length) html += `<button class="btn btn-primary cart-done" id="shCartDone">✓ Einkauf fertig – ${cart.length} ${cart.length === 1 ? 'Artikel' : 'Artikel'} im Wagen gekauft</button>`;
    if (done.length) html += `<details class="sh-done"><summary>✓ Erledigt (${done.length})</summary><ul class="sh-list">${done.map(item).join('')}</ul>
      <button class="btn btn-ghost btn-sm" id="shClearDone">Erledigte löschen</button></details>`;
    $('#shopList').innerHTML = html;
    // Vorschläge: bisherige Artikel und Listeneinträge
    const names = new Set();
    state.shopping.forEach((x) => names.add(x.name));
    priceIndex().slice(-400).forEach((r) => names.add(r.name));
    $('#shopSuggest').innerHTML = [...names].slice(0, 300).map((n) => `<option value="${esc(n)}">`).join('');
  }

  function onListClick(e) {
    if (e.target.id === 'shCartDone') { // alles im Wagen ist gekauft
      const now = new Date().toISOString();
      state.shopping.forEach((x) => { if (x.cart && !x.done) { x.done = true; x.cart = false; x.doneBy = state.settings.me; x.doneAt = now; } });
      save(); render(); toast('✓ Einkauf erledigt'); return;
    }
    if (e.target.id === 'shClearDone') {
      if (!confirm('Alle erledigten Einträge löschen?')) return;
      state.shopping = state.shopping.filter((x) => !x.done); save(); render(); return;
    }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const li = b.closest('[data-id]'); const x = state.shopping.find((s) => s.id === li.dataset.id); if (!x) return;
    if (b.dataset.act === 'store') { // Laden schnell wechseln
      storePicking = x;
      $('#stPickTitle').textContent = x.name;
      $('#stPickList').innerHTML = storeList().map((st) => `<button type="button" class="btn st-pick" data-st="${esc(st)}" aria-pressed="${!!x.store && sameStore(x.store, st)}">${storeBadge(st)} ${esc(st)}</button>`).join('')
        + `<button type="button" class="btn btn-ghost st-pick" data-st="" aria-pressed="${!x.store}">🛒 Egal wo</button>`;
      $('#stPickDialog').showModal(); return;
    }
    if (b.dataset.act === 'toggle') {
      if (x.done) { x.done = false; x.doneBy = ''; x.doneAt = ''; x.cart = false; } // aus „Erledigt“ zurück auf die Liste
      else { x.cart = !x.cart; x.cartBy = x.cart ? state.settings.me : ''; x.cartAt = x.cart ? new Date().toISOString() : ''; } // in den Wagen / wieder raus
      save(); render();
    } else if (b.dataset.act === 'del') {
      state.shopping = state.shopping.filter((s) => s.id !== x.id); save(); render();
    } else if (b.dataset.act === 'edit') {
      shEditing = x;
      const f = $('#shEditForm');
      f.text.value = x.name;
      // Anzahl zum Auswählen (iPhone zeigt ein Drehrad); vorhandene Angaben wie „150 g“ bleiben wählbar
      const q = String(x.qty || '').replace(/\s*[x×]\s*$/i, '').trim();
      const opts = ['', ...Array.from({ length: 30 }, (_, i) => String(i + 1)), '250 g', '500 g', '1 kg', '1 l', '1 Packung', '1 Bund'];
      if (q && !opts.includes(q)) opts.splice(1, 0, q);
      f.qty.innerHTML = opts.map((o) => `<option value="${esc(o)}">${o ? esc(o) : '— keine Angabe —'}</option>`).join('');
      f.qty.value = q;
      f.group.innerHTML = GROUP_ORDER.map((g) => `<option value="${g}">${esc(GROUP_LABEL[g])}</option>`).join('');
      f.group.value = itemGroup(x.name);
      const sl = storeList().concat(x.store && !storeList().includes(x.store) ? [x.store] : []); // eigener Laden des Eintrags immer wählbar (sonst würde er beim Speichern geändert)
      f.store.innerHTML = '<option value="">— egal wo —</option>' + sl.map((st) => `<option>${esc(st)}</option>`).join('');
      f.store.value = x.store || '';
      const im = Catalog.imgForItem(x);
      $('#shEditPic').innerHTML = im ? `<img src="${esc(im)}" alt="">` : '<span>📷</span>';
      $('#shEditDialog').showModal();
    }
  }

  let shEditing = null, storePicking = null;
  function saveShEdit(ev) {
    ev.preventDefault();
    const x = shEditing; if (!x) return;
    const f = $('#shEditForm');
    const v = f.text.value.trim();
    if (!v) state.shopping = state.shopping.filter((s) => s.id !== x.id);
    else {
      const sp = splitQty(v); x.name = sp.name.slice(0, 80); x.qty = (sp.qty || f.qty.value).slice(0, 30); x.store = f.store.value; // Menge im Text geht vor, sonst Auswahl
      if (f.group.value !== itemGroup(x.name)) state.rules['grp:' + normItem(x.name)] = f.group.value; // gemerkt – auch für Artikel & Preise
    }
    save(); $('#shEditDialog').close(); shEditing = null; render(); toast('Gespeichert ✓');
  }

  /** Mehrzeiligen Text übernehmen (z. B. von iPhone-„Live Text“ eines Handzettels): Überschriften wie „Aldi“, „Rossmann:“ wählen den Laden */
  function addFromText(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const known = storeList();
    const asStore = (l) => {
      const t = l.replace(/[:：]\s*$/, '').trim();
      if (t.length > 25 || /\d/.test(t)) return null;
      const n = norm(t);
      const hit = known.find((st) => { const k = norm(st); return k === n || k.split(' ')[0] === n || n.startsWith(k.split(' ')[0]); });
      if (hit) return hit;
      return /[:：]\s*$/.test(l) ? t : null; // unbekannter Laden mit Doppelpunkt → neu anlegen
    };
    const before = shopStore; let n = 0, stores = new Set();
    for (let l of lines) {
      const inl = l.match(/^([^:：]{2,25})[:：]\s*(.+)$/); // „Rossmann: Alufolie, Zahnseide“
      if (inl && asStore(inl[1] + ':')) { const st0 = asStore(inl[1] + ':'); if (!known.includes(st0)) { state.settings.shopStores = [...storeList(), st0]; known.push(st0); } shopStore = st0; stores.add(st0); l = inl[2]; }
      const st = inl ? null : asStore(l);
      if (st) {
        if (!known.includes(st)) { state.settings.shopStores = [...storeList(), st]; known.push(st); }
        shopStore = st; stores.add(st); continue;
      }
      n += addItems(splitInput(l));
    }
    shopStore = before; save(); render();
    return { n, stores: [...stores] };
  }

  function submitInput(ev) {
    ev.preventDefault();
    const inp = $('#shopInput');
    const q = $('#shopQty').value;
    const parts = splitInput(inp.value);
    const n = addItems(q && parts.length === 1 && !splitQty(parts[0]).qty ? [`${q} ${parts[0]}`] : parts); // gewählte Menge, wenn keine eingetippt
    inp.value = ''; $('#shopQty').value = '';
    if (n) toast(n === 1 ? '🛒 hinzugefügt' : `🛒 ${n} Einträge hinzugefügt`);
  }

  // ---------- Sprache ----------
  function voice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { $('#shopInput').focus(); toast('Tipp: Auf der Tastatur das 🎤 Mikrofon antippen und sprechen'); return; }
    const r = new SR(); r.lang = 'de-DE'; r.interimResults = false; r.maxAlternatives = 1;
    const btn = $('#shopVoice'); btn.classList.add('listening'); toast('🎤 Sprich jetzt – z. B. „Milch, Eier und zwei Butter“');
    r.onresult = (e) => { const t = e.results[0][0].transcript; const n = addItems(splitInput(t)); toast(`🎤 „${t}“ → ${n} Eintrag/Einträge`); };
    r.onerror = () => { $('#shopInput').focus(); toast('Spracheingabe nicht möglich – das 🎤 der Tastatur nutzen'); };
    r.onend = () => btn.classList.remove('listening');
    try { r.start(); } catch (e) { btn.classList.remove('listening'); $('#shopInput').focus(); }
  }

  // ---------- Bild (Zettel, Verpackung, Rezept) ----------
  async function ocrInto(file, target, hint) {
    const box = $(target);
    const prog = (p, txt) => { $('#ocrStatus').textContent = txt || `Lese Text … ${Math.round(p * 100)} %`; };
    $('#ocrStatus').hidden = false; prog(0.05, 'Bereite Bild auf …');
    try {
      const text = await Receipt.ocrFile(file, prog);
      const clean = text.split('\n').map((l) => l.replace(/\s{2,}/g, ' ').trim()).filter((l) => l.length > 1 && !/^[\W\d\s]+$/.test(l)).join('\n');
      box.value = (box.value ? box.value + '\n' : '') + clean;
      $('#ocrStatus').textContent = clean ? (hint || 'Erkannt – bitte kurz prüfen und korrigieren.') : 'Kein Text erkannt – bitte ein schärferes Foto versuchen.';
    } catch (e) { $('#ocrStatus').textContent = '⚠️ ' + e.message; }
  }
  function openImport(file) {
    $('#shopImportText').value = '';
    $('#shopImportDialog').showModal();
    if (file) ocrInto(file, '#shopImportText', 'Erkannt – jede Zeile wird ein Eintrag. Bitte prüfen.');
  }

  // ---------- Rezepte ----------
  const allRecipes = () => state.recipes.map((r) => ({ ...r, own: true })).concat((window.RECIPE_BASE || []).map((r) => ({ ...r, own: false })));
  function renderRecipes() {
    const q = norm($('#recipeSearch').value);
    const all = allRecipes();
    const tags = [...new Set(all.flatMap((r) => r.tags || []))].sort((a, b) => a.localeCompare(b, 'de'));
    $('#recipeTags').innerHTML = tags.map((t) => `<button type="button" class="chip ${tagFilter.has(t) ? 'selected' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`).join('');
    const list = all.filter((r) => [...tagFilter].every((t) => (r.tags || []).includes(t)))
      .filter((r) => !q || norm(`${r.title} ${(r.tags || []).join(' ')} ${(r.ingredients || []).join(' ')}`).includes(q))
      .sort((a, b) => (b.own - a.own) || a.title.localeCompare(b.title, 'de'));
    $('#recipeList').innerHTML = list.length ? list.map((r) => `<li class="rc-card" data-rid="${esc(r.id)}">
        <div class="rc-title">${esc(r.title)}${r.own ? ' <span class="badge">eigenes</span>' : ''}</div>
        <div class="rc-meta">${r.time ? `⏱ ${r.time} Min · ` : ''}${(r.ingredients || []).length} Zutaten</div>
        <div class="rc-tags">${(r.tags || []).map((t) => `<span>${esc(t)}</span>`).join('')}</div></li>`).join('')
      : '<li class="empty-state">Kein Rezept passt zu diesem Filter.</li>';
  }
  function showRecipe(id) {
    const r = allRecipes().find((x) => x.id === id); if (!r) return;
    curRecipe = r;
    $('#rdTitle').textContent = r.title;
    $('#rdMeta').textContent = [r.time ? `⏱ ${r.time} Minuten` : '', r.servings ? `${r.servings} Portionen` : (r.own ? '' : '2 Portionen'), (r.tags || []).join(' · ')].filter(Boolean).join(' · ');
    const onList = (name) => state.shopping.some((x) => !x.done && (Catalog.nameFits(x.name, name, '') || Catalog.nameFits(name, x.name, '')));
    $('#rdIngr').innerHTML = (r.ingredients || []).map((ing, i) => {
      const { name } = splitQty(ing);
      const p = priceInfo(name);
      const has = onList(name.replace(/,.*$/, ''));
      const core = name.replace(/,.*$/, '').replace(/\(.*?\)/g, '').trim();
      const inVorrat = (state.pantry || []).some((p) => (p.n || 1) > 0 && (Catalog.nameFits(core, p.name, '') || Catalog.nameFits(p.name, core, '')));
      return `<li><label class="check"><input type="checkbox" data-i="${i}" ${PANTRY.test(ing) || has || inVorrat ? '' : 'checked'}> <span>${esc(ing)}${has ? '<small class="sh-has">✓ steht schon auf der Einkaufsliste</small>' : inVorrat ? '<small class="sh-has">🧺 im Vorrat</small>' : PANTRY.test(ing) ? '<small class="sh-has">meist im Vorrat</small>' : ''}${p ? `<small class="sh-price">💶 ${esc(priceText(p))}</small>` : ''}</span></label></li>`;
    }).join('');
    $('#rdSteps').innerHTML = (r.steps || []).map((s) => `<li>${esc(s)}</li>`).join('');
    $('#rdNote').textContent = r.source ? `Quelle: ${r.source}` : '';
    $('#rdCheck').innerHTML = Kitchen.checkHtml(r);
    $('#rdEdit').hidden = !r.own; $('#rdDelete').hidden = !r.own;
    $('#recipeDialog').showModal();
  }
  function recipeToList() {
    const r = curRecipe; if (!r) return;
    const picked = $$('#rdIngr input:checked').map((c) => r.ingredients[+c.dataset.i].replace(/,.*$/, '').trim()); // „Tomaten, geviertelt“ → „Tomaten“
    if (!picked.length) { toast('Keine Zutat ausgewählt'); return; }
    const n = addItems(picked, r.title);
    $('#recipeDialog').close(); tab = 'list'; render(); toast(`🛒 ${picked.length} Zutaten auf der Liste${n < picked.length ? ' (teils zusammengefasst)' : ''}`);
  }

  /** Eingefügten/erkannten Rezepttext in Zutaten und Schritte aufteilen */
  const QTY_COL = /^(\d+([.,/]\d+)?\s*(g|kg|ml|l|el|tl|stk|st(ü|ue)ck|prisen?|zweige?|zehen?|bund|dose|dosen|becher|pck|packung|scheiben?|tassen?)?\.?|½|¼|¾|\d+\s*(prisen?|zweige?|bund|pck|tl|el))$/i;
  const NOT_INGR = /wie viele personen|^\W*[-–—]?\s*\d+\s*\+\s*$|^\d+\s*zutaten$|kochmodus|bestellen|bewertung|gekocht\?|^plan$/i;
  function parseRecipeText(text) {
    const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    let title = '', ingr = [], steps = [], mode = '';
    // Titel: erste Zeile, die wie eine Überschrift aussieht (keine Uhrzeit, kein Wochentag, überwiegend Buchstaben)
    const titleOk = (l) => l.length >= 6 && l.length <= 70 && !/\d{1,2}:\d{2}|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|zutaten/i.test(l) && (l.match(/[a-zäöüß]/gi) || []).length / l.length > 0.7 && /[a-zäöü]{3,}\s+[a-zäöü]{2,}/i.test(l);
    for (const l of lines) {
      if (/^\W{0,3}zutaten\b/i.test(l) && !/bestellen/i.test(l)) { mode = 'i'; continue; }
      if (/^\W{0,3}(zubereitung|so geht'?s|anleitung|schritte)\b/i.test(l)) { mode = 's'; continue; }
      if (mode === 'i' && /^\W{0,3}(außerdem|ausserdem|kochmodus|zutaten bestellen|nährwerte|tipp)\b/i.test(l)) { mode = 'x'; continue; }
      if (!title && !mode && titleOk(l)) { title = l; continue; }
      if (mode === 'i') {
        if (NOT_INGR.test(l)) continue;
        // Spalten (Menge | Zutat) – Störzeichen vorne/hinten weglassen
        const cols = l.split(/\s{3,}|\s*\|\s*/).map((c) => c.trim()).filter(Boolean);
        let nameIdx = -1; cols.forEach((c, k) => { if (/[a-zäöüß]{3,}/i.test(c) && !QTY_COL.test(c)) nameIdx = k; }); // letzte Text-Spalte = Zutat (Störzeichen davor fallen weg)
        if (nameIdx < 0) continue;
        const qty = cols.slice(0, nameIdx).reverse().find((c) => QTY_COL.test(c)) || '';
        const name = cols[nameIdx].replace(/^[-•*·]\s*/, '');
        ingr.push((qty ? qty + ' ' : '') + name);
      } else if (mode === 's') steps.push(l.replace(/^(\d+[.)]|[-•*·])\s*/, ''));
      else if (!mode && QTY_RE.test(l)) ingr.push(l.replace(/^[-•*·]\s*/, ''));
    }
    return { title, ingr, steps };
  }
  function openRecipeEdit(r) {
    editRecipeId = r ? r.id : null;
    const f = $('#recipeForm');
    f.title.value = r ? r.title : ''; f.tags.value = r ? (r.tags || []).join(', ') : ''; f.time.value = r && r.time ? r.time : '';
    f.ingr.value = r ? (r.ingredients || []).join('\n') : ''; f.steps.value = r ? (r.steps || []).join('\n') : ''; f.source.value = r ? r.source || '' : '';
    $('#ocrStatus2').hidden = true;
    $('#recipeEditDialog').showModal();
  }
  function saveRecipe(ev) {
    ev.preventDefault();
    const f = $('#recipeForm');
    // Alles in ein Feld eingefügt? → automatisch aufteilen
    if (f.ingr.value.trim() && !f.steps.value.trim() && /zubereitung|zutaten/i.test(f.ingr.value)) {
      const p = parseRecipeText(f.ingr.value); f.ingr.value = p.ingr.join('\n'); f.steps.value = p.steps.join('\n'); if (!f.title.value.trim()) f.title.value = p.title;
    }
    const data = {
      title: f.title.value.trim().slice(0, 100) || 'Rezept',
      tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 12),
      time: Number(f.time.value) || 0,
      ingredients: f.ingr.value.split('\n').map((l) => l.replace(/^[-•*·]\s*/, '').trim()).filter(Boolean).slice(0, 60),
      steps: f.steps.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40),
      source: f.source.value.trim().slice(0, 120),
    };
    if (!data.ingredients.length) { toast('Bitte mindestens eine Zutat eintragen'); return; }
    let id = editRecipeId;
    if (editRecipeId) Object.assign(state.recipes.find((x) => x.id === editRecipeId), data);
    else { id = uid(); state.recipes.push({ id, ...data, by: state.settings.me }); }
    save(); $('#recipeEditDialog').close(); tab = 'recipes'; render(); toast('📖 Rezept gespeichert');
    showRecipe(id); // gleich zeigen: was fehlt noch auf der Einkaufsliste?
  }

  // ---------- Kalender (.ics) ----------
  const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function icsDate(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
  function calendar({ title, start, minutes = 30, allDay = false, description = '' }) {
    const s = new Date(start);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Haushaltsbuch//DE', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      `UID:${uid()}@haushaltsbuch`, `DTSTAMP:${icsDate(new Date())}`];
    if (allDay) {
      const d = (x) => `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`;
      const e = new Date(s); e.setDate(e.getDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${d(s)}`, `DTEND;VALUE=DATE:${d(e)}`);
    } else lines.push(`DTSTART:${icsDate(s)}`, `DTEND:${icsDate(new Date(s.getTime() + minutes * 60000))}`);
    lines.push(`SUMMARY:${icsEsc(title)}`, `DESCRIPTION:${icsEsc(description)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, `TRIGGER:${allDay ? '-PT15H' : '-PT30M'}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'termin.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast('📅 Termin geöffnet – „Hinzufügen“ tippen');
  }
  let calPending = null;
  function askCalendar(opts) {
    calPending = opts;
    const f = $('#calForm');
    f.title.value = opts.title;
    const d = opts.start ? new Date(opts.start) : new Date(Date.now() + 864e5);
    if (!opts.start) d.setHours(10, 0, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    f.when.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    $('#calDialog').showModal();
  }
  function submitCal(ev) {
    ev.preventDefault();
    const f = $('#calForm');
    if (!f.when.value) return;
    calendar({ ...calPending, title: f.title.value.trim() || calPending.title, start: new Date(f.when.value), allDay: false });
    $('#calDialog').close();
  }

  // ---------- Darstellung ----------
  /** „Aldi“ ohne Himmelsrichtung in „ALDI SÜD“ aufgehen lassen (Läden, Logo, Einträge, Preise) – einmalig */
  function mergePlainAldi() {
    const list = Array.isArray(state.settings.shopStores) ? state.settings.shopStores : null;
    const plain = list && (list.find((x) => norm(x) === 'aldi') || (!state.settings.aldiNordWeg && list.find((x) => norm(x) === 'aldi nord')));
    if (!plain) { if ((state.shopping || []).some((x) => norm(x.store) === 'aldi nord') && !state.settings.aldiNordWeg) { state.shopping.forEach((x) => { if (norm(x.store) === 'aldi nord') x.store = 'ALDI SÜD'; }); state.settings.aldiNordWeg = true; save(); } return; }
    if (norm(plain) === 'aldi nord') state.settings.aldiNordWeg = true; // ihr kauft bei ALDI SÜD – Nord einmalig zusammenführen
    const target = list.find((x) => norm(x) === 'aldi sued') || 'ALDI SÜD';
    state.settings.shopStores = list.includes(target) ? list.filter((x) => x !== plain) : list.map((x) => (x === plain ? target : x));
    const logos = { ...(state.settings.storeLogos || {}) };
    if (logos[plain]) { if (!logos[target]) logos[target] = logos[plain]; delete logos[plain]; state.settings.storeLogos = logos; }
    (state.shopping || []).forEach((x) => { if (x.store === plain) x.store = target; });
    (state.products || []).forEach((pr) => { if (pr.stores && pr.stores[plain]) { const a = pr.stores[plain], b = pr.stores[target]; if (!b || (a.d || '') > (b.d || '')) pr.stores[target] = a; delete pr.stores[plain]; } });
    if (shopStore === plain) setShopStore(target);
    save();
  }

  function render() {
    if (!document.getElementById('view-shop')) return;
    mergePlainAldi();
    bind();
    if (!Array.isArray(state.shopping)) state.shopping = [];
    if (!Array.isArray(state.recipes)) state.recipes = [];
    priceIdx = null;
    $$('#shopTabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === tab)));
    $('#shopPane').hidden = tab !== 'list';
    $('#recipePane').hidden = tab !== 'recipes';
    $('#catPane').hidden = tab !== 'prods';
    $('#pantryPane').hidden = tab !== 'pantry';
    if (tab === 'list') renderList(); else if (tab === 'prods') Catalog.render(); else if (tab === 'pantry') Kitchen.render('pantry'); else { renderRecipes(); Kitchen.render('koch'); }
  }

  function bind() {
    if (bound) return; bound = true;
    $('#shEditPic').addEventListener('click', async () => {
      const x = shEditing; const im = x && Catalog.imgForItem(x); if (!im) return;
      const t = await Catalog.recrop(im); if (t && Catalog.photoForItem(x, t)) { $('#shEditPic').innerHTML = `<img src="${t}" alt="">`; save(); render(); }
    });
    $('#shEditPhoto').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; const x = shEditing; if (!f || !x) return;
      const t = await Catalog.cropFromFile(f);
      if (t && Catalog.photoForItem(x, t)) { $('#shEditPic').innerHTML = `<img src="${t}" alt="">`; save(); render(); toast('📷 Foto gespeichert'); }
    });
    $('#shopList').addEventListener('change', async (e) => {
      if (!e.target.matches('.sh-photo')) return;
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const x = state.shopping.find((s) => s.id === e.target.closest('[data-id]').dataset.id); if (!x) return;
      const t = await Catalog.cropFromFile(f);
      if (t && Catalog.photoForItem(x, t)) { save(); render(); toast('📷 Foto gespeichert – unter ⭐ Produkte antippen zum Hinzufügen'); }
    });
    $('#shopTabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { tab = b.dataset.v; render(); } });
    $('#shopForm').addEventListener('submit', submitInput);
    $('#shopList').addEventListener('click', onListClick);
    $('#shopStores').addEventListener('click', onStorePick);
    $('#prodScanBtn').onclick = () => { if (typeof Product !== 'undefined') Product.startLive(); };
    $('#catSeries').onclick = () => Product.startSeries();
    $('#catSingle').onclick = () => Product.startLive();
    $('#catNew').onclick = () => Catalog.openNew();
    $('#catNewPhoto').onclick = () => { Catalog.openNew(); $('#cePhoto').click(); };
    $('#shopFromProds').onclick = () => setTab('prods');
    $('#homeZettel').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; showView('shop'); setTab('list'); openImport(f); });
    $('#storeDlgList').addEventListener('change', (e) => { const i = e.target.closest('[data-logo]'); if (i && i.files[0]) setLogo(i.dataset.logo, i.files[0]); });
    $('#storeDlgList').addEventListener('click', (e) => {
      const nl = e.target.closest('[data-nologo]'), rm = e.target.closest('[data-rm]');
      if (nl) { const l = { ...(state.settings.storeLogos || {}) }; delete l[nl.dataset.nologo]; state.settings.storeLogos = l; save(); render(); openStoreDialog(); }
      if (rm && confirm(`„${rm.dataset.rm}“ aus der Ladenleiste entfernen?`)) { state.settings.shopStores = storeList().filter((x) => x !== rm.dataset.rm); if (shopStore === rm.dataset.rm) shopStore = ''; save(); render(); openStoreDialog(); }
    });
    $('#storeDlgAdd').onclick = () => {
      const n = (prompt('Name des Ladens (z. B. „Hit“, „Wochenmarkt“):') || '').trim().slice(0, 30); if (!n) return;
      const list = [...storeList()]; if (!list.some((x) => x.toLowerCase() === n.toLowerCase())) list.push(n);
      state.settings.shopStores = list; save(); render(); openStoreDialog();
    };
    $('#storeDlgClose').onclick = () => $('#storeDlg').close();
    $('#stPickList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-st]'); if (!b || !storePicking) return;
      storePicking.store = b.dataset.st; save(); $('#stPickDialog').close(); render();
      toast(b.dataset.st ? `🏪 ${storePicking.name} → ${b.dataset.st}` : `🛒 ${storePicking.name}: egal wo`); storePicking = null;
    });
    $('#stPickCancel').onclick = () => $('#stPickDialog').close();
    $('#shopMenuBtn').onclick = () => $('#shopMenuDialog').showModal();
    $('#shopMenuClose').onclick = () => $('#shopMenuDialog').close();
    $('#shopMenuDialog').addEventListener('click', (e) => { if (e.target.closest('.menu-list .btn')) setTimeout(() => $('#shopMenuDialog').close(), 60); });
    $('#shopCartScan').onclick = () => Product.startCart();
    $('#shopCartPhoto').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      toast('📸 Schaue, was im Wagen liegt …');
      try {
        const text = await Receipt.ocrFile(f, () => {}, { plain: true, psm: '11' });
        const found = [];
        for (const x of state.shopping.filter((s) => !s.done && !s.cart)) {
          const p = x.pid && (state.products || []).find((y) => y.id === x.pid);
          if (Catalog.nameFits(x.name, text, '') || (p && Catalog.nameFits(p.name, text, p.brand))) { x.cart = true; x.cartBy = state.settings.me; x.cartAt = new Date().toISOString(); found.push(x.name); }
        }
        if (found.length) { save(); render(); toast(`🛒 Im Wagen erkannt: ${found.join(', ')}`); }
        else toast('Auf dem Foto nichts sicher erkannt – Aufschriften müssen lesbar sein. Bitte abhaken oder einzeln scannen.');
      } catch (err) { toast('⚠️ Foto konnte nicht gelesen werden'); }
    });
    $('#shopShare').onclick = shareList;
    $('#shopPrint').onclick = printList;
    $('#shEditForm').addEventListener('submit', saveShEdit);
    $('#shEditCancel').onclick = () => { $('#shEditDialog').close(); shEditing = null; };
    $('#shEditDelete').onclick = () => { if (shEditing) { state.shopping = state.shopping.filter((s) => s.id !== shEditing.id); save(); } $('#shEditDialog').close(); shEditing = null; render(); };
    $('#shopVoice').onclick = voice;
    $('#shopPhoto').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openImport(f); });
    $('#shopImportForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const r = addFromText($('#shopImportText').value);
      $('#shopImportDialog').close(); toast(`🛒 ${r.n} Einträge hinzugefügt${r.stores.length ? ' (' + r.stores.join(', ') + ')' : ''}`);
    });
    // Einfügen von mehrzeiligem Text ins Eingabefeld: Zeilen (und Laden-Überschriften) erhalten
    $('#shopInput').addEventListener('paste', (e) => {
      const t = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      if (!/\n/.test(t)) return;
      e.preventDefault();
      const r = addFromText(t);
      toast(`🛒 ${r.n} Einträge hinzugefügt${r.stores.length ? ' (' + r.stores.join(', ') + ')' : ''}`);
    });
    $('#shopPasteBtn').onclick = async () => {
      let t = '';
      try { t = await navigator.clipboard.readText(); } catch (err) { /* nicht erlaubt */ }
      $('#shopImportText').value = t || ''; $('#ocrStatus').hidden = false;
      $('#ocrStatus').textContent = t ? 'Eingefügt – Überschriften wie „Aldi“ oder „Rossmann:“ ordnen die Zeilen darunter dem Laden zu. Bitte kurz prüfen.' : 'Ins Feld tippen und „Einsetzen“ wählen.';
      $('#shopImportDialog').showModal();
    };
    $('#shopImportCancel').onclick = () => $('#shopImportDialog').close();
    $('#shopCal').onclick = () => {
      const open = state.shopping.filter((x) => !x.done);
      askCalendar({ title: '🛒 Einkaufen', description: open.length ? 'Einkaufsliste:\n' + open.map((x) => `- ${x.qty ? x.qty + ' ' : ''}${x.name}`).join('\n') : '' });
    };
    // Rezepte
    $('#recipeSearch').addEventListener('input', renderRecipes);
    $('#recipeTags').addEventListener('click', (e) => { const b = e.target.closest('[data-tag]'); if (!b) return; const t = b.dataset.tag; if (tagFilter.has(t)) tagFilter.delete(t); else tagFilter.add(t); renderRecipes(); });
    $('#recipeList').addEventListener('click', (e) => { const c = e.target.closest('[data-rid]'); if (c) showRecipe(c.dataset.rid); });
    $('#recipeAdd').onclick = () => openRecipeEdit(null);
    $('#rdToList').onclick = recipeToList;
    $('#rdClose').onclick = () => $('#recipeDialog').close();
    $('#rdCal').onclick = () => { const r = curRecipe; $('#recipeDialog').close(); askCalendar({ title: `🍳 ${r.title}`, description: `Zutaten:\n${(r.ingredients || []).map((x) => '- ' + x).join('\n')}\n\nZubereitung:\n${(r.steps || []).map((s, i) => `${i + 1}. ${s}`).join('\n')}` }); };
    $('#rdEdit').onclick = () => { const r = state.recipes.find((x) => x.id === curRecipe.id); $('#recipeDialog').close(); openRecipeEdit(r); };
    $('#rdDelete').onclick = () => {
      if (!confirm(`Rezept „${curRecipe.title}“ löschen?`)) return;
      state.recipes = state.recipes.filter((x) => x.id !== curRecipe.id); save(); $('#recipeDialog').close(); render();
    };
    $('#recipeForm').addEventListener('submit', saveRecipe);
    $('#recipeEditCancel').onclick = () => $('#recipeEditDialog').close();
    $('#recipePhoto').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const tmp = document.createElement('textarea'); tmp.id = 'ocrTmp';
      const st = $('#ocrStatus2'); st.hidden = false; st.textContent = 'Lese Rezept …';
      try {
        const text = await Receipt.ocrFile(f, (p, t) => { st.textContent = t || `Lese Rezept … ${Math.round(p * 100)} %`; }, { plain: true, psm: '6' });
        const p = parseRecipeText(text);
        const rf = $('#recipeForm');
        if (!rf.title.value.trim()) rf.title.value = p.title;
        rf.ingr.value = (rf.ingr.value ? rf.ingr.value + '\n' : '') + p.ingr.join('\n');
        rf.steps.value = (rf.steps.value ? rf.steps.value + '\n' : '') + p.steps.join('\n');
        st.textContent = p.ingr.length ? `✓ ${p.ingr.length} Zutaten erkannt – kurz prüfen, dann „Speichern“. Danach kannst du sie auf die Einkaufsliste setzen.` : 'Zutaten nicht sicher erkannt – bitte im Feld nachbessern.';
      } catch (err) { st.textContent = '⚠️ ' + err.message; }
    });
    $('#calForm').addEventListener('submit', submitCal);
    $('#calCancel').onclick = () => $('#calDialog').close();
  }

  /** Preis-Text aus den eigenen Bons (für den Produkt-Scanner) */
  function priceFor(name) { const p = priceInfo(name); return p ? priceText(p) : ''; }

  function setTab(t) { tab = t; render(); }
  /** Gescannter Artikel → passenden Eintrag in den Wagen legen (oder neu hinzufügen) */
  function cartFromScan({ pid, name, brand, cats }) {
    const openItems = state.shopping.filter((x) => !x.done && !x.cart);
    const hit = openItems.find((x) => pid && x.pid === pid) || openItems.find((x) => Catalog.nameFits(x.name, name, brand, cats));
    const now = new Date().toISOString();
    if (hit) { hit.cart = true; hit.cartBy = state.settings.me; hit.cartAt = now; if (pid && !hit.pid) hit.pid = pid; save(); render(); return { name: hit.name, added: false }; }
    state.shopping.push({ id: uid(), name: String(name || 'Artikel').slice(0, 80), qty: '', note: '', store: shopStore || '', ...(pid ? { pid } : {}), done: false, cart: true, cartBy: state.settings.me, cartAt: now, by: state.settings.me, at: now });
    save(); render(); return { name, added: true };
  }
  return { badge: (n) => storeBadge(n), cartFromScan, setTab, priceFor, stores: storeList, render, calendar, askCalendar, addItems, _parseRecipeText: parseRecipeText, _splitInput: splitInput, _splitQty: splitQty, _allRecipes: allRecipes, _showRecipe: showRecipe, _addFromText: addFromText, _curRecipe: () => curRecipe };
})();
