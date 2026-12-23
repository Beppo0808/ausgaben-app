/*
 * Unsere Produkte: alles, was ihr schon gekauft oder gescannt habt – mit Foto, Laden und Preis.
 * Antippen setzt es auf die Einkaufsliste (mit dem passenden Laden).
 * Ein gescannter Bon hakt passende Einträge auf der Liste automatisch ab – auch bei anderer Marke oder anderem Laden.
 */
const Catalog = (() => {
  let labelNut = null;
  let bound = false, q = '', editing = null, picking = null, grp = '', sub = '', net = null, netQ = '';
  const norm = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const list = () => (Array.isArray(state.products) ? state.products : (state.products = []));
  const today = () => new Date().toISOString().slice(0, 10);
  const imgOk = (s) => typeof s === 'string' && (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) || /^https:\/\/images\.openfoodfacts\.org\/[\w\-./]+$/.test(s));
  const emojiOf = (name) => Array.from(GROUP_LABEL[itemGroup(name)] || '📦')[0];
  const dshort = (d) => (d ? d.split('-').reverse().join('.') : '');

  /** Kleines Vorschaubild (für die Kachel) aus Bild oder Kamera */
  function thumb(src, w0, h0) {
    const s = Math.min(1, 160 / Math.max(w0, h0)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.66);
  }
  function thumbFromFile(file) {
    return new Promise((res) => {
      const u = URL.createObjectURL(file), i = new Image();
      i.onload = () => { try { res(thumb(i, i.naturalWidth, i.naturalHeight)); } catch (e) { res(''); } URL.revokeObjectURL(u); };
      i.onerror = () => { URL.revokeObjectURL(u); res(''); };
      i.src = u;
    });
  }

  /** Foto zuschneiden: Bild im Quadrat verschieben (Finger) und vergrößern (Regler) → kleines Vorschaubild */
  /** Produkt im Foto finden: Bereich, der sich deutlich vom Hintergrund (Bildrand) abhebt → Vorschlag für den Ausschnitt */
  function findProduct(img) {
    try {
      const W = img.naturalWidth, H = img.naturalHeight, sc = 48 / Math.max(W, H); // grob verkleinert: feine Maserung/Adern verschwimmen
      const w = Math.max(8, Math.round(W * sc)), h = Math.max(8, Math.round(H * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
      const d = x.getImageData(0, 0, w, h).data, px = (i, j) => { const k = (j * w + i) * 4; return [d[k], d[k + 1], d[k + 2]]; };
      // Hintergrundfarbe = Mittel der Randpixel
      const edge = []; for (let i = 0; i < w; i++) { edge.push(px(i, 0), px(i, h - 1)); } for (let j = 0; j < h; j++) { edge.push(px(0, j), px(w - 1, j)); }
      const bg = [0, 1, 2].map((q) => { const v = edge.map((p) => p[q]).sort((m, n) => m - n); return v[v.length >> 1]; }); // Median: Störungen am Rand zählen kaum
      const diff = (p) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
      const sat = (p) => { const mx = Math.max(...p), mn = Math.min(...p); return mx ? (mx - mn) / mx : 0; };
      // zuerst farbige Bereiche (Verpackungen sind meist farbig, Tisch/Herd/Wand meist grau), sonst alles, was sich vom Rand abhebt
      for (const mode of ['farbe', 'kontrast']) {
        const on = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = px(i, j); on[j * w + i] = mode === 'farbe' ? diff(q) > 60 && sat(q) > 0.3 : diff(q) > 90; }
        let bx = [0, w - 1], by = [0, h - 1], ok = true;
        const count = () => { const rows = new Array(h).fill(0), cols = new Array(w).fill(0);
          for (let j = by[0]; j <= by[1]; j++) for (let i = bx[0]; i <= bx[1]; i++) if (on[j * w + i]) { rows[j]++; cols[i]++; } return { rows, cols }; };
        const run = (arr, n) => { let best = [-1, -1], st = -1, gap = 0; for (let i = 0; i <= arr.length; i++) { const hit = i < arr.length && arr[i] > n * 0.25;
          if (hit) { if (st < 0) st = i; gap = 0; } else if (st >= 0 && (++gap > 1 || i === arr.length)) { const e = i - gap; if (e - st > best[1] - best[0]) best = [st, e]; st = -1; gap = 0; } } return best; };
        for (let it = 0; it < 3 && ok; it++) {
          const nx = run(count().cols, by[1] - by[0] + 1); if (nx[0] < 0) { ok = false; break; } bx = nx;
          const ny = run(count().rows, bx[1] - bx[0] + 1); if (ny[0] < 0) { ok = false; break; } by = ny;
        }
        if (!ok) continue;
        if (mode === 'farbe') { // helle/weiße Teile der Packung (z. B. unten am Milchkarton) über den Kontrast ergänzen
          const rows = new Array(h).fill(0); for (let j = 0; j < h; j++) for (let i = bx[0]; i <= bx[1]; i++) { const q = px(i, j); if (diff(q) > 90 && q[0] + q[1] + q[2] > 480) rows[j]++; } // nur helle Packungsteile
          const need = (bx[1] - bx[0] + 1) * 0.6; let a2 = by[0], b2 = by[1];
          while (a2 > 0 && rows[a2 - 1] > need) a2--; while (b2 < h - 1 && rows[b2 + 1] > need) b2++;
          by = [a2, b2];
        }
        const [x0, x1] = bx, [y0, y1] = by, area = ((x1 - x0 + 1) * (y1 - y0 + 1)) / (w * h);
        if (area < 0.08 || area > 0.92) continue; // nichts Klares gefunden oder füllt eh das Bild
        const pad = 0.04 * Math.max(w, h);
        return { x: Math.max(0, x0 - pad) / sc, y: Math.max(0, y0 - pad) / sc, w: Math.min(w, x1 - x0 + 1 + 2 * pad) / sc, h: Math.min(h, y1 - y0 + 1 + 2 * pad) / sc };
      }
      return null;
    } catch (e) { return null; }
  }

  /** Foto zuschneiden: drehen (90° und fein), vergrößern, verschieben; mit automatischem Vorschlag */
  function cropFromFile(file) {
    return new Promise((res) => {
      const u = URL.createObjectURL(file), img = new Image();
      img.onerror = () => { URL.revokeObjectURL(u); res(''); };
      img.onload = () => {
        const cv = $('#cropCv'), cx = cv.getContext('2d'), S = cv.width;
        const W = img.naturalWidth, H = img.naturalHeight;
        let quarter = 0, tilt = 0, z = 1, px = 0, py = 0, drag = null, done = false; // px/py = Bildmitte relativ zur Rahmenmitte
        const baseK = () => (quarter % 2 ? Math.min(S / H, S / W) : Math.min(S / W, S / H)) ; // ganzes Bild passt hinein
        const draw = () => {
          const k = baseK() * z;
          const lim = S / 2 + Math.max(W, H) * k / 2; px = Math.max(-lim, Math.min(lim, px)); py = Math.max(-lim, Math.min(lim, py));
          cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = '#fffaf3'; cx.fillRect(0, 0, S, S);
          cx.translate(S / 2 + px, S / 2 + py); cx.rotate((quarter * 90 + tilt) * Math.PI / 180);
          cx.drawImage(img, -W * k / 2, -H * k / 2, W * k, H * k);
          cx.setTransform(1, 0, 0, 1, 0, 0);
        };
        const whole = () => { quarter = 0; tilt = 0; z = 1; px = 0; py = 0; $('#cropZoom').value = '1'; $('#cropTilt').value = '0'; $('#cropMode').textContent = 'Ganzes Foto'; draw(); };
        const suggest = () => {
          const r = findProduct(img); if (!r) return false;
          quarter = 0; tilt = 0; const k0 = baseK();
          z = Math.max(1, Math.min(8, (S * 0.96) / (Math.max(r.w, r.h) * k0)));
          const k = k0 * z; px = (W / 2 - (r.x + r.w / 2)) * k; py = (H / 2 - (r.y + r.h / 2)) * k;
          $('#cropZoom').value = String(z); $('#cropTilt').value = '0'; $('#cropMode').textContent = '✨ Vorschlag – passt es so? Sonst anpassen.'; draw(); return true;
        };
        if (!suggest()) whole();
        const scale = () => cv.width / cv.getBoundingClientRect().width;
        cv.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, px, py }; cv.setPointerCapture(e.pointerId); };
        cv.onpointermove = (e) => { if (!drag) return; const f = scale(); px = drag.px + (e.clientX - drag.x) * f; py = drag.py + (e.clientY - drag.y) * f; draw(); };
        cv.onpointerup = cv.onpointercancel = () => { drag = null; };
        $('#cropZoom').oninput = (e) => { const nz = +e.target.value; px = px * nz / z; py = py * nz / z; z = nz; draw(); };
        $('#cropTilt').oninput = (e) => { tilt = +e.target.value; draw(); };
        $('#cropLeft').onclick = () => { quarter = (quarter + 3) % 4; draw(); };
        $('#cropRight').onclick = () => { quarter = (quarter + 1) % 4; draw(); };
        $('#cropWhole').onclick = whole;
        $('#cropSuggest').onclick = () => { if (!suggest()) toast('Kein Produkt sicher erkannt – bitte von Hand zuschneiden'); };
        const finish = (ok) => {
          if (done) return; done = true; URL.revokeObjectURL(u);
          let out = '';
          if (ok) { const t = document.createElement('canvas'); t.width = t.height = 160; t.getContext('2d').drawImage(cv, 0, 0, 160, 160); out = t.toDataURL('image/jpeg', 0.7); }
          $('#cropDialog').close(); res(out);
        };
        $('#cropOk').onclick = () => finish(true);
        $('#cropCancel').onclick = () => finish(false);
        $('#cropDialog').onclose = () => finish(false);
        $('#cropDialog').showModal();
      };
      img.src = u;
    });
  }

  /** Produktseite (Link) über den eigenen Server lesen → { name, brand, ean, img (zugeschnitten) } */
  async function fromLink(url) {
    url = String(url || '').trim();
    if (!/^https:\/\//i.test(url)) { toast('Bitte einen Link einfügen, der mit https:// beginnt'); return null; }
    toast('🔗 Lese die Seite …');
    let d;
    try { const r = await fetch('/api/linkinfo?url=' + encodeURIComponent(url)); d = await r.json(); if (!r.ok) throw new Error(d.error || 'Fehler'); }
    catch (e) { toast('⚠️ ' + (e.message || 'Seite konnte nicht gelesen werden')); return null; }
    let img = '';
    if (d.image && /^data:image\/(jpeg|png|webp);base64,/.test(d.image)) {
      const blob = await (await fetch(d.image)).blob();
      img = await cropFromFile(blob);
    } else toast('Kein Bild auf der Seite gefunden – Name wurde übernommen');
    return { name: d.name || '', brand: d.brand || '', ean: d.ean || '', img };
  }

  // ---------- Etikett-Fotos auslesen: Nährwerte (je 100 g) und Zutaten – die Fotos selbst werden nicht gespeichert ----------
  const NUT_RX = [
    ['energy-kcal', /(energie|brennwert)/i], ['saturated-fat', /ges(ä|ae)ttigt|fetts(ä|ae)uren/i], ['fat', /^\W*fett\b/i],
    ['sugars', /zucker/i], ['carbohydrates', /kohlenhydrat/i], ['fiber', /ballast/i], ['proteins', /eiwei(ß|ss)|protein/i], ['salt', /\bsalz\b/i],
  ];
  function parseLabel(text) {
    const nut = {}; let ingr = '';
    const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    for (const l of lines) {
      const k = NUT_RX.find(([key, re]) => re.test(l) && !(key === 'fat' && /ges(ä|ae)ttigt|fetts/i.test(l)));
      if (!k || nut[k[0]] !== undefined) continue;
      let v;
      if (k[0] === 'energy-kcal') { const m = l.match(/(\d+[.,]?\d*)\s*kcal/i); if (m) v = +m[1].replace(',', '.'); else { const kj = l.match(/(\d+[.,]?\d*)\s*kj/i); if (kj) v = Math.round(+kj[1].replace(',', '.') / 4.184); } }
      else {
        const m = l.replace(/^[^\d<]*/, '').match(/<?\s*(\d+[.,]?\d*)\s*(mg|g)?/i);
        if (m) {
          let num = m[1]; const unit = (m[2] || '').toLowerCase();
          // Texterkennung liest das „g“ oft als „9“: „12 g“ → „129g“, „9,5 g“ → „9,59“
          if (!unit && /[.,]\d9$/.test(num)) num = num.slice(0, -1);
          if (unit === 'g' && /\d9$/.test(num) && parseFloat(num.replace(',', '.')) > 100) num = num.slice(0, -1);
          v = +num.replace(',', '.') / (unit === 'mg' ? 1000 : 1);
        }
      }
      if (Number.isFinite(v) && v >= 0 && v < (k[0] === 'energy-kcal' ? 1000 : 101)) nut[k[0]] = Math.round(v * 100) / 100;
    }
    const all = lines.join(' ');
    const m = all.match(/zutaten\s*[:：]?\s*(.+?)(?=(kann spuren|enth(ä|ae)lt|allergen|n(ä|ae)hrwert|durchschnittliche|mindestens haltbar|zu verbrauchen|kühl|gekühlt|lagern|hergestellt)|$)/i);
    if (m) ingr = m[1].replace(/\s+/g, ' ').trim().replace(/[.,;\s]+$/, '').slice(0, 900);
    return { nut, ingr };
  }
  /** Mehrere Fotos (Nährwerttabelle, Zutatenliste) lesen und zusammenführen */
  const eanValid = (c) => { const d = c.split('').map(Number); const s = d.slice(0, 12).reduce((a, x, i) => a + x * (i % 2 ? 3 : 1), 0); return (10 - (s % 10)) % 10 === d[12]; };
  async function readLabels(files, onStatus = () => {}) {
    const nut = {}; let ingr = '', ean = '', qty = '';
    for (let i = 0; i < files.length; i++) {
      onStatus(`📄 Lese Foto ${i + 1} von ${files.length} …`);
      // Verpackungsfotos: freie Texterkennung; Nährwerttabellen: zeilenweise
      let text = await Receipt.ocrFile(files[i], () => {}, { plain: true, psm: '3' });
      if (/n(ä|ae)hrwert|brennwert|energie|kohlenhydrat/i.test(text)) text += '\n' + await Receipt.ocrFile(files[i], () => {}, { plain: true, psm: '6' });
      const r = parseLabel(text);
      for (const [k, v] of Object.entries(r.nut)) if (nut[k] === undefined) nut[k] = v;
      if (r.ingr.length > ingr.length) ingr = r.ingr;
      if (!ean) { const m = (text.match(/\b\d{13}\b/g) || []).find(eanValid); if (m) ean = m; } // Strichcode-Nummer steht oft klein daneben
      if (!qty) { const q = text.match(/\b(\d{2,4}(?:[.,]\d)?)\s?(g|kg|ml|l)\b(?!\s*\/)/i); if (q && +q[1].replace(',', '.') >= (/k|^l$/i.test(q[2]) ? 0.1 : 50)) qty = `${q[1]} ${q[2]}`; }
    }
    onStatus('');
    return { nut, ingr, ean, qty };
  }
  const NUT_LABEL = { 'energy-kcal': ['Energie', 'kcal'], fat: ['Fett', 'g'], 'saturated-fat': ['ges. Fettsäuren', 'g'], carbohydrates: ['Kohlenhydrate', 'g'], sugars: ['Zucker', 'g'], fiber: ['Ballaststoffe', 'g'], proteins: ['Eiweiß', 'g'], salt: ['Salz', 'g'] };
  const nutText = (nut) => Object.entries(NUT_LABEL).filter(([k]) => nut && nut[k] !== undefined).map(([k, [l, u]]) => `${l} ${String(nut[k]).replace('.', ',')} ${u}`).join(' · ');

  /** Vorhandenes Bild erneut zuschneiden */
  async function recrop(src) {
    if (!imgOk(src)) return '';
    try { const blob = await (await fetch(src)).blob(); return await cropFromFile(blob); } catch (e) { toast('Bild konnte nicht geöffnet werden'); return ''; }
  }

  /** Ladenname wie in der Ladenleiste schreiben („EDEKA“ → „Edeka“) */
  const niceStore = (st) => { const n = norm(st); if (!n) return ''; const same = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return false; if (x === y) return true; const [x0, ...xr] = x.split(' '), [y0, ...yr] = y.split(' '); return x0 === y0 && (!xr.length || !yr.length); }; return Shop.stores().find((s) => norm(s) === n) || Shop.stores().find((s) => same(s, st)) || st; };

  // ---------- Einträge aus Bons (ohne Speichern – werden jedes Mal aus den Bons berechnet) ----------
  function fromBons() {
    const m = new Map();
    state.expenses.filter((e) => !e.private || isMine(e)).forEach((e) => (e.items || []).forEach((it) => {
      if (!it.name || !(it.price > 0) || it.price > 500) return;
      const k = norm(it.name); if (k.length < 3 || /^(pfand|leergut|rabatt|summe)/.test(k)) return;
      const st = niceStore(storeOf(e.merchant) || e.merchant || '');
      const each = it.qty && it.unit ? it.unit : it.price;
      const x = m.get(k) || { key: k, name: it.name, stores: {}, n: 0, last: '' };
      x.n++; if ((e.date || '') >= x.last) { x.last = e.date || ''; x.name = it.name; }
      if (st && (!x.stores[st] || (e.date || '') >= x.stores[st].d)) x.stores[st] = { p: each, d: e.date || '' };
      m.set(k, x);
    }));
    return m;
  }

  /** Alle Kacheln: gespeicherte Produkte (mit Bon-Preisen ergänzt) + übrige Bon-Artikel */
  function entries() {
    const bons = fromBons(), out = [];
    for (const p of list()) {
      const stores = { ...(p.stores || {}) };
      for (const a of p.aliases || []) {
        const b = bons.get(a); if (!b) continue;
        for (const [st, v] of Object.entries(b.stores)) if (!stores[st] || v.d >= (stores[st].d || '')) stores[st] = v;
        bons.delete(a);
      }
      out.push({ id: p.id, name: p.name, brand: p.brand || '', qty: p.qty || '', img: imgOk(p.img) ? p.img : '', ean: p.ean || '', cats: p.cats || [], nut: p.nut || null, ingr: p.ingr || '', stores, saved: true, at: p.at || '' });
    }
    const rest = [...bons.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last))
      .map((b) => ({ key: b.key, name: b.name, stores: b.stores, saved: false, at: b.last }));
    return out.concat(rest);
  }
  const best = (stores) => Object.entries(stores || {}).map(([st, v]) => ({ st, ...v })).sort((a, b) => a.p - b.p);

  // ---------- Ansicht ----------
  // Untergruppen je Gruppe (unabhängig vom Laden)
  const SUBS = {
    milch: [['Milch', /milch(?!schok|reis)/i], ['Joghurt & Skyr', /jog|skyr/i], ['Quark', /quark/i], ['Sahne & Crème fraîche', /sahne|schmand|cr(è|e)me/i], ['Ayran, Kefir & Buttermilch', /ayran|kefir|buttermilch|lassi/i], ['Pudding & Desserts', /pudding|dessert|grie(ß|ss)/i]],
    kaese: [['Hartkäse', /gouda|emmentaler|parmesan|bergk|cheddar|edamer|tilsiter|maasdamer/i], ['Weichkäse', /brie|camembert/i], ['Frischkäse, Feta & Mozzarella', /frischk|mozzarella|feta|hirten|burrata/i]],
    wurst: [['Salami', /salami/i], ['Schinken', /schinken/i], ['Würstchen', /w(ü|ue)rstchen|wiener|bockw/i]],
    fleisch: [['Geflügel', /h(ä|ae)hnchen|haehn|huhn|pute|gefl(ü|ue)gel|chicken|leber|herz/i], ['Rind', /rind|beef|steak/i], ['Schwein', /schwein|kotelett|schnitzel/i], ['Hackfleisch', /hack/i]],
    obst: [['Obst', /apfel|(ä|ae)pfel|banane|birne|traube|orange|mandarine|clementine|zitrone|beere|kiwi|mango|melone|ananas|pfirsich/i]],
    getraenke: [['Wasser', /wasser|sprudel/i], ['Saft & Limo', /saft|limo|cola|fanta|schorle|sprite|eistee/i], ['Kaffee & Tee', /kaffee|\btee\b|espresso/i], ['Bier & Wein', /bier|wein|sekt/i]],
    suess: [['Schokolade', /schoko/i], ['Chips & Knabbern', /chips|cracker|n(ü|ue)sse|erdnuss|flips|salzst/i], ['Kekse & Gebäck', /keks|waffel|geb(ä|ae)ck/i], ['Gummi & Bonbons', /gummi|bonbon|lakritz/i]],
    vorrat: [['Nudeln & Reis', /nudel|spaghetti|penne|fusilli|\breis\b/i], ['Öl, Essig & Gewürze', /(ö|oe)l\b|essig|gew(ü|ue)rz|pfeffer|\bsalz\b|paprika/i], ['Mehl & Zucker', /mehl|zucker/i], ['Konserven', /dose|konserve|tomaten|bohnen|mais/i]],
    brot: [['Brot', /brot(?!chen)/i], ['Brötchen', /br(ö|oe)tchen|semmel/i], ['Kuchen & Gebäck', /kuchen|croissant|berliner/i]],
  };
  const REST = { obst: 'Gemüse & Kräuter' };
  const grpOf = (x) => { const g = itemGroup(x.name); return g !== 'sonst' || !(x.cats && x.cats.length) ? g : itemGroup(x.cats.join(' ')); };
  const subOf = (x, g) => { const t = `${x.name} ${(x.cats || []).join(' ')}`; const s = (SUBS[g] || []).find(([, re]) => re.test(t)); return s ? s[0] : (REST[g] || 'Weitere'); };

  function render() {
    bind();
    const all = entries();
    all.forEach((x) => { x.g = grpOf(x); x.sg = subOf(x, x.g); });
    const nq = norm(q);
    // Gruppen-Knöpfe (nur vorhandene) und Untergruppen der gewählten Gruppe
    const cnt = (arr, f) => arr.reduce((m, x) => m.set(f(x), (m.get(f(x)) || 0) + 1), new Map());
    const gc = cnt(all, (x) => x.g);
    if (grp && !gc.has(grp)) { grp = ''; sub = ''; }
    $('#catGroups').innerHTML = `<button type="button" class="chip" data-g="" aria-pressed="${!grp}">Alle ${all.length}</button>`
      + GROUP_ORDER.concat('sonst').filter((g) => gc.has(g)).map((g) => `<button type="button" class="chip" data-g="${g}" aria-pressed="${grp === g}">${esc(GROUP_LABEL[g])} <small>${gc.get(g)}</small></button>`).join('');
    const inG = grp ? all.filter((x) => x.g === grp) : all;
    const sc = cnt(inG, (x) => x.sg);
    if (sub && !sc.has(sub)) sub = '';
    $('#catSubs').hidden = !grp || sc.size < 2;
    $('#catSubs').innerHTML = `<button type="button" class="chip sm" data-s="" aria-pressed="${!sub}">Alle</button>` + [...sc.keys()].map((s) => `<button type="button" class="chip sm" data-s="${esc(s)}" aria-pressed="${sub === s}">${esc(s)} <small>${sc.get(s)}</small></button>`).join('');
    const shown = inG.filter((x) => (!sub || x.sg === sub) && (!nq || norm(`${x.brand || ''} ${x.name}`).includes(nq))).slice(0, 240);
    $('#catCount').textContent = `${all.length} Produkte`;
    // Internet-Suche anbieten
    $('#catNetBtn').hidden = nq.length < 3;
    $('#catNetBtn').textContent = `🌐 „${q.trim()}“ im Internet suchen`;
    if (netQ !== nq) { net = null; netQ = ''; $('#catNet').innerHTML = ''; }
    $('#catGrid').innerHTML = shown.length ? shown.map((x, i) => {
      const b = best(x.stores);
      return `<div class="cat-tile" data-i="${i}">
        <button type="button" class="cat-pic" data-act="add" aria-label="${esc(x.name)} auf die Einkaufsliste">${x.img ? `<img src="${esc(x.img)}" alt="" loading="lazy">` : `<span>${emojiOf(x.name)}</span>`}</button>
        <button type="button" class="cat-info" data-act="edit" aria-label="Details">ⓘ</button>
        <div class="cat-name">${x.brand ? `<small>${esc(x.brand)}</small>` : ''}${esc(x.name)}${x.qty ? ` <small>${esc(x.qty)}</small>` : ''}</div>
        <div class="cat-price">${b.length ? `${Shop.badge(niceStore(b[0].st))} ${fmt(b[0].p)}${b.length > 1 ? ` <small>+${b.length - 1}</small>` : ''}` : '<small>noch kein Preis</small>'}</div>
      </div>`;
    }).join('') : '<div class="empty-state">Noch keine Produkte.<br>Sie entstehen automatisch aus euren Bons und aus gescannten Produkten.</div>';
    current = shown;
  }
  let current = [];

  /** Produkte in der freien Datenbank suchen (nur der Suchbegriff wird übertragen) */
  async function searchNet() {
    const term = q.trim(); if (term.length < 3) return;
    netQ = norm(term); $('#catNet').innerHTML = '<p class="hint">🌐 Suche im Internet …</p>';
    try {
      const url = 'https://world.openfoodfacts.org/cgi/search.pl?search_simple=1&action=process&json=1&page_size=24'
        + '&fields=code,product_name,product_name_de,brands,quantity,image_front_small_url&search_terms=' + encodeURIComponent(term);
      let j = null;
      for (let t = 0; t < 3 && !j; t++) { // die freie Datenbank ist manchmal kurz überlastet → bis zu 3 Versuche
        try { const r = await fetch(url); if (r.ok) j = await r.json(); } catch (e) { /* nächster Versuch */ }
        if (!j) await new Promise((ok) => setTimeout(ok, 1500));
      }
      if (!j) throw new Error('keine Antwort');
      net = (j.products || []).filter((p) => /^\d{8,14}$/.test(p.code || '') && (p.product_name_de || p.product_name));
      if (netQ !== norm(q.trim())) return;
      $('#catNet').innerHTML = net.length ? `<h3 class="small-h">🌐 Aus dem Internet – antippen zum Ansehen und Speichern</h3><div class="cat-grid">${net.map((p, i) => {
        const im = /^https:\/\/images\.openfoodfacts\.org\/[\w\-./]+$/.test(p.image_front_small_url || '') ? p.image_front_small_url : '';
        return `<div class="cat-tile"><button type="button" class="cat-pic" data-net="${i}">${im ? `<img src="${esc(im)}" alt="" loading="lazy">` : '<span>📦</span>'}</button>
          <div class="cat-name"><small>${esc(String(p.brands || '').split(',')[0])}</small>${esc(p.product_name_de || p.product_name)}${p.quantity ? ` <small>${esc(p.quantity)}</small>` : ''}</div></div>`; }).join('')}</div>`
        : '<p class="hint">Im Internet nichts gefunden.</p>';
    } catch (e) { console.warn('Netzsuche', e); $('#catNet').innerHTML = '<p class="hint">⚠️ Die freie Datenbank antwortet gerade nicht – bitte gleich noch einmal tippen.</p>'; }
  }

  function onGrid(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const x = current[+b.closest('[data-i]').dataset.i]; if (!x) return;
    if (b.dataset.act === 'add') addToList(x); else openEdit(x);
  }

  let pickQty = 1, pickStore = '';
  function addToList(x) {
    const b = best(x.stores);
    const last = b.slice().sort((u, v) => String(v.d || '').localeCompare(String(u.d || '')))[0];
    picking = x; pickQty = 1; pickStore = last ? niceStore(last.st) : '';
    $('#catPickTitle').textContent = x.name;
    $('#catPickImg').innerHTML = x.img ? `<img src="${esc(x.img)}" alt="">` : `<span>${emojiOf(x.name)}</span>`;
    $('#catPickQty').textContent = '1';
    $('#catPickList').innerHTML = b.map((v) => `<button type="button" class="btn cat-pick" data-st="${esc(niceStore(v.st))}">${esc(niceStore(v.st))} <b>${fmt(v.p)}</b><small>${v === last ? 'zuletzt gekauft · ' : ''}${v === b[0] && b.length > 1 ? 'am günstigsten · ' : ''}${esc(dshort(v.d))}</small></button>`).join('')
      + '<button type="button" class="btn btn-ghost cat-pick" data-st="">Egal wo</button>';
    markPick();
    $('#catPickDialog').showModal();
  }
  const markPick = () => $$('#catPickList [data-st]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.st === pickStore)));
  function confirmPick() {
    const x = picking; if (!x) return;
    Shop.addItems([`${pickQty > 1 ? pickQty + ' ' : ''}${x.name}`], '', { store: pickStore, pid: x.id || '', bk: x.key || '' });
    $('#catPickDialog').close(); picking = null;
    toast(`🛒 ${pickQty > 1 ? pickQty + ' × ' : ''}${x.name}${pickStore ? ' · ' + pickStore : ''}`);
  }

  // ---------- Details / Foto / Name ----------
  function openEdit(x) {
    editing = x;
    $('#ceName').value = x.name; $('#ceBrand').value = x.brand || ''; $('#ceQty').value = x.qty || '';
    $('#cePic').innerHTML = x.img ? `<img src="${esc(x.img)}" alt="">` : `<span>${emojiOf(x.name)}</span>`;
    $('#cePic').dataset.img = x.img || '';
    $('#cePrices').innerHTML = best(x.stores).map((v) => `<li><b>${esc(v.st)}</b><span>${fmt(v.p)}</span><small>${esc(dshort(v.d))}</small></li>`).join('') || '<li><small>noch kein Preis</small></li>';
    $('#ceNut').hidden = !x.ean && !(x.nut && Object.keys(x.nut).length); $('#ceDel').hidden = !x.saved;
    x.newEan = ''; eanText(x);
    labelNut = x.nut || null; $('#ceIngr').value = x.ingr || '';
    $('#ceNutText').textContent = labelNut && Object.keys(labelNut).length ? nutText(labelNut) + ' (je 100 g)' : 'noch keine eigenen Angaben';
    $('#ceInfo').open = !!(x.ingr || (labelNut && Object.keys(labelNut).length));
    $('#catEditDialog').showModal();
  }
  const eanText = (x) => { const e = x.newEan || x.ean || x.linkEan || ''; $('#ceEanText').textContent = e ? `▮▮ Strichcode ${e} ✓` : 'Bild antippen = zuschneiden'; $('#ceScan').textContent = e ? '▮▮ Strichcode neu scannen' : '▮▮ Strichcode scannen'; };
  /** Strichcode zum Produkt im Bearbeiten-Fenster scannen: Name/Marke/Menge/Bild von Open Food Facts, falls leer */
  function scanForEdit() {
    const x = editing; if (!x) return;
    Product.startPick(async (ean) => {
      if (editing !== x) return;
      const other = list().find((y) => y.ean === ean && y.id !== x.id);
      if (other) { toast(`Dieser Strichcode gehört schon zu „${other.name}“`); return; }
      x.newEan = ean; eanText(x); $('#ceNut').hidden = false;
      try {
        const j = await (await fetch(`https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=product_name,product_name_de,brands,quantity,image_front_small_url,categories_tags`)).json();
        const pr = j && j.product;
        if (pr) {
          if (!$('#ceName').value.trim()) $('#ceName').value = (pr.product_name_de || pr.product_name || '').slice(0, 80);
          if (!$('#ceBrand').value.trim()) $('#ceBrand').value = String(pr.brands || '').split(',')[0].trim().slice(0, 40);
          if (!$('#ceQty').value.trim()) $('#ceQty').value = String(pr.quantity || '').slice(0, 20);
          if (!$('#cePic').dataset.img && imgOk(pr.image_front_small_url || '')) { $('#cePic').dataset.img = pr.image_front_small_url; $('#cePic').innerHTML = `<img src="${esc(pr.image_front_small_url)}" alt="">`; }
          if (Array.isArray(pr.categories_tags)) x.newCats = pr.categories_tags.slice(-4);
          toast('▮▮ Strichcode erkannt – Angaben ergänzt');
        } else toast('▮▮ Strichcode gespeichert (Produkt im Internet nicht bekannt)');
      } catch (e) { toast('▮▮ Strichcode gespeichert'); }
    });
  }
  /** Neues Produkt ohne Strichcode (z. B. Obst, Fleisch von der Theke) */
  function openNew() { openEdit({ saved: false, key: '', name: '', brand: '', qty: '', img: '', stores: {} }); $('#ceName').focus(); }
  function saveEdit() {
    const x = editing; if (!x) return;
    const name = $('#ceName').value.trim().slice(0, 80); if (!name) { toast('Bitte einen Namen eintragen'); return; }
    const img = $('#cePic').dataset.img || '';
    let p = x.saved ? list().find((y) => y.id === x.id) : null;
    if (!p) { p = { id: uid(), aliases: x.key ? [x.key] : [], stores: {}, at: new Date().toISOString() }; list().push(p); }
    Object.assign(p, { name, brand: $('#ceBrand').value.trim().slice(0, 40), qty: $('#ceQty').value.trim().slice(0, 20), img: imgOk(img) ? img : '' });
    if (x.linkEan && !p.ean && !list().some((y) => y.ean === x.linkEan)) p.ean = x.linkEan;
    if (x.newEan && !list().some((y) => y.ean === x.newEan && y !== p)) { p.ean = x.newEan; if (x.newCats && !(p.cats && p.cats.length)) p.cats = x.newCats; pricesFromBons(p, bonExps()); } // Strichcode dazu → frühere Bons prüfen
    if (labelNut && Object.keys(labelNut).length) p.nut = labelNut;
    p.ingr = $('#ceIngr').value.trim().slice(0, 900);
    save(); $('#catEditDialog').close(); render(); toast('Gespeichert ✓');
  }

  // ---------- Verbindungen zu Scanner und Bon ----------
  /** Gescanntes Produkt merken (oder vorhandenes ergänzen) – gibt die Produkt-Id zurück */
  function upsertScan({ ean, name, brand, qty, img, cats }) {
    if (!ean && !name) return '';
    let p = (ean && list().find((y) => y.ean === ean)) || list().find((y) => !y.ean && norm(y.name) === norm(name));
    const isNew = !p;
    if (!p) { p = { id: uid(), ean: ean || '', name: (name || ean).slice(0, 80), brand: (brand || '').slice(0, 40), qty: (qty || '').slice(0, 20), aliases: [], stores: {}, at: new Date().toISOString() }; list().push(p); }
    if (!p.img && imgOk(img)) p.img = img;
    if (ean && !p.ean) p.ean = ean;
    if (Array.isArray(cats) && cats.length && !(p.cats && p.cats.length)) p.cats = cats.map((c) => String(c).slice(0, 50)).slice(-4);
    if (isNew) pricesFromBons(p, bonExps()); // schon gekauft? → Preis und Laden aus früheren Bons
    save();
    return p.id;
  }
  /** Günstigster bekannter Preis als Text */
  function bestPrice(id) { const x = entries().find((y) => y.id === id); const b = x ? best(x.stores) : []; return b.length ? `${fmt(b[0].p)} bei ${b[0].st}` : ''; }
  function pickById(id) { const x = entries().find((y) => y.id === id); if (x) addToList(x); }
  function setPrice(meta, store, price) {
    const id = upsertScan(meta); const p = list().find((y) => y.id === id); if (!p) return;
    p.stores = { ...(p.stores || {}), [store]: { p: price, d: today() } };
    save();
  }
  const packFor = (ean) => { const p = list().find((y) => ean && y.ean === ean); return p && +p.pack > 0 ? +p.pack : 0; };
  function setPack(meta, q) { const id = upsertScan(meta); const p = list().find((y) => y.id === id); if (p) { p.pack = q; save(); } }
  const findFor = (x) => (x.pid && list().find((y) => y.id === x.pid)) || list().find((y) => norm(y.name) === norm(x.name)) || null;
  /** Bild zu einem Eintrag der Einkaufsliste (über verknüpftes oder gleichnamiges Produkt) */
  const imgForItem = (x) => { const p = findFor(x); return p && imgOk(p.img) ? p.img : ''; };
  /** Foto aus der Einkaufsliste speichern → Produkt anlegen/ergänzen, Eintrag verknüpfen */
  function photoForItem(x, img) {
    if (!imgOk(img)) return '';
    let p = findFor(x);
    if (!p) { p = { id: uid(), name: x.name.slice(0, 80), aliases: x.bk ? [x.bk] : [], stores: {}, at: new Date().toISOString() }; list().push(p); }
    p.img = img; x.pid = p.id; save();
    return p.id;
  }
  function setLabel(id, r) { const p = list().find((y) => y.id === id); if (!p) return; p.nut = { ...(p.nut || {}), ...(r.nut || {}) }; if (r.ingr) p.ingr = r.ingr.slice(0, 900); save(); }
  function setImgIfEmpty(id, img) { const p = list().find((y) => y.id === id); if (p && !p.img && imgOk(img)) { p.img = img; save(); if (!$('#catPane').hidden) render(); } }
  const byEan = (ean) => list().find((y) => ean && y.ean === ean) || null;
  const imgFor = (ean) => { const p = byEan(ean); return p && imgOk(p.img) && p.img.startsWith('data:') ? p.img : ''; };
  function setImg(meta, img) {
    const id = upsertScan(meta); const p = list().find((y) => y.id === id); if (!p || !imgOk(img)) return id;
    p.img = img; if (meta.name && (!p.name || p.name === p.ean)) p.name = meta.name.slice(0, 80);
    save(); return id;
  }
  const pricesFor = (ean) => { const p = list().find((y) => ean && y.ean === ean); return p ? entries().find((x) => x.id === p.id).stores : {}; };

  // Wortvergleich, der Kassenbon-Kürzel versteht: „BUTT.“ = Butter, „H-Vollmilch“ = Milch, aber nicht „Milchschokolade“ = Milch
  const wordHit = (w, bw) => bw === w || (bw.length >= 4 && w.startsWith(bw)) || (bw.startsWith(w) && bw.length <= w.length + 2) || (w.length >= 4 && bw.endsWith(w))
    || (bw.length >= 4 && w.lastIndexOf(bw) > 0 && w.length - w.lastIndexOf(bw) <= bw.length + 3); // „Weidebutter“ ↔ „BUTT.“
  const sigWords = (name, brand) => {
    const skip = new Set(norm(brand).split(' '));
    return norm(name).split(' ').filter((w) => w.length >= 3 && !/^\d/.test(w) && !skip.has(w) && !/^(ltr|liter|gramm|stk|stueck|pack|bio|ja|gut|guenstig|und|mit)$/.test(w));
  };

  /** Passt ein Listeneintrag („Butter“) zu einem Produkt („Kerrygold Irische Butter“)? */
  // gleiche Sache, andere Wörter („Kaffee“ = „Caffè Crema“)
  const SYN = { kaffee: ['caffe', 'coffee', 'espresso', 'kaffe', 'crema', 'roestkaffee'], tee: ['tea', 'tees'], milch: ['milk', 'vollmilch', 'h milch'], nudeln: ['pasta', 'spaghetti', 'penne', 'fusilli', 'tagliatelle', 'farfalle'],
    joghurt: ['yogurt', 'yoghurt', 'jogurt'], saft: ['juice', 'nektar'], eier: ['eggs', 'ei'], kaese: ['cheese', 'gouda', 'emmentaler'], brot: ['toast', 'brot'], wasser: ['water', 'mineralwasser', 'sprudel'], schokolade: ['chocolate', 'schoko'] };
  function nameFits(itemName, prodName, brand, cats) {
    const ws = sigWords(itemName); if (!ws.length) return false;
    const pw = norm(`${brand || ''} ${prodName || ''} ${(cats || []).join(' ')}`).split(' ');
    const syn = SYN[ws[ws.length - 1]]; if (syn && pw.some((x) => syn.some((sy) => wordHit(sy, x)))) return true;
    const hw = ws[ws.length - 1];
    return pw.some((x) => wordHit(hw, x)) && (ws.length < 2 || ws.filter((w) => pw.some((x) => wordHit(w, x))).length >= 2);
  }

  /** Nach dem Bon-Scan: passende offene Einträge abhaken, Produkt-Preise ergänzen. Liefert die Zahl der abgehakten Einträge. */
  /** Passt ein Bon-Artikel zu diesem Produkt? (Strichcode, gemerkter Bon-Name, oder Marke + Produktwort) */
  function itemFits(p, it) {
    if (it.ean && p.ean && it.ean === p.ean) return true;
    const k = norm(it.name); if ((p.aliases || []).includes(k)) return true;
    const bw = k.split(' '), hit = (w) => bw.some((x) => wordHit(w, x));
    const ws = sigWords(p.name, p.brand); if (!ws.length) return false;
    const brand = norm(p.brand).split(' ').filter((w) => w.length >= 3);
    const nHits = ws.filter(hit).length;
    if (brand.length) return brand.some(hit) && nHits >= 1;            // „HAYRAN AYRAN“ ↔ Hayran · Ayran
    return ws.length >= 2 ? nHits >= Math.min(ws.length, 2) : false;   // ohne Marke: mind. 2 Wörter
  }
  /** Preise und Laden aus Bons beim Produkt eintragen (neuester Bon je Laden) */
  function pricesFromBons(p, exps) {
    let changed = false;
    for (const e of exps) {
      const st = niceStore(storeOf(e.merchant || '') || e.merchant || ''); if (!st) continue;
      for (const it of e.items || []) {
        if (!(it.price > 0) || !itemFits(p, it)) continue;
        const each = it.qty && it.unit ? it.unit : it.price, cur = (p.stores || {})[st];
        if (!cur || (e.date || '') >= (cur.d || '')) { p.stores = { ...(p.stores || {}), [st]: { p: each, d: e.date || today() } }; changed = true; }
        const k = norm(it.name); if (!(p.aliases || []).includes(k)) { p.aliases = [...(p.aliases || []), k].slice(-12); changed = true; }
      }
    }
    return changed;
  }
  const bonExps = () => state.expenses.filter((e) => e.items && e.items.length && (!e.private || isMine(e)));

  function fromBon(exp) {
    if (exp && Array.isArray(exp.items) && list().some((p) => pricesFromBons(p, [exp]))) save(); // Preis + Laden automatisch zum Produkt
    if (!exp || !Array.isArray(exp.items) || !exp.items.length || !Array.isArray(state.shopping)) return 0;
    const st = niceStore(storeOf(exp.merchant) || exp.merchant || '');
    const bonItems = exp.items.filter((it) => it.name).map((it) => ({ it, k: norm(it.name), ws: norm(it.name).split(' '), used: false }));
    let n = 0;
    for (const x of state.shopping.filter((s) => !s.done)) {
      const prod = x.pid ? list().find((y) => y.id === x.pid) : null;
      // Allgemeiner Eintrag („Butter“): Hauptwort genügt – jede Marke, jeder Laden. Bestimmtes Produkt mit mehreren Wörtern: mind. 2 Wörter müssen passen
      const ws = sigWords(x.name, prod && prod.brand), hw = ws[ws.length - 1] || '';
      const need = prod && ws.length >= 2 ? 2 : 1;
      const fits = (b) => { const hits = ws.filter((w) => b.ws.some((bw) => wordHit(w, bw))).length; return hw && b.ws.some((bw) => wordHit(hw, bw)) ? hits >= need : need === 2 && hits >= 2; };
      const hit = bonItems.find((b) => !b.used && ((prod && (prod.aliases || []).includes(b.k)) || (x.bk && x.bk === b.k))) || bonItems.find((b) => !b.used && fits(b));
      if (!hit) continue;
      hit.used = true; n++;
      x.done = true; x.cart = false; x.doneBy = state.settings.me; x.doneAt = new Date().toISOString(); x.note = `laut Bon${st ? ' · ' + st : ''}`;
      if (prod) { // Bon-Name merken: nächstes Mal sicher erkannt, Preis landet beim Produkt
        if (!(prod.aliases || []).includes(hit.k)) prod.aliases = [...(prod.aliases || []), hit.k].slice(-12);
      }
    }
    // Lag im Wagen, steht aber nicht auf dem Bon (gleiche Person, passender Laden, gleicher Tag) → wohl nicht gekauft: zurück auf die Liste
    let back = 0;
    const bonDay = exp.date || today();
    for (const x of state.shopping.filter((s) => !s.done && s.cart)) {
      if (x.cartBy && exp.person && x.cartBy !== exp.person) continue;
      if (x.store && st && niceStore(x.store) !== st) continue;
      if (x.cartAt && Math.abs(new Date(x.cartAt.slice(0, 10)) - new Date(bonDay)) > 864e5) continue;
      x.cart = false; x.note = 'nicht auf dem Bon'; back++;
    }
    if (back) setTimeout(() => toast(`↩️ ${back} Artikel aus dem Wagen standen nicht auf dem Bon – wieder auf der Liste`), 2500);
    if (n || back) save();
    return n;
  }

  function bind() {
    if (bound) return; bound = true;
    $('#catGrid').addEventListener('click', onGrid);
    $('#catGroups').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { grp = b.dataset.g; sub = ''; render(); } });
    $('#catSubs').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) { sub = b.dataset.s; render(); } });
    $('#catNetBtn').onclick = searchNet;
    $('#catNet').addEventListener('click', (e) => { const b = e.target.closest('[data-net]'); if (b && net && net[+b.dataset.net]) Product.showEan(net[+b.dataset.net].code); });
    $('#catSearch').addEventListener('input', (e) => { q = e.target.value; render(); });
    $('#catPickList').addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (!b) return; pickStore = b.dataset.st; markPick(); });
    $('#catPickMinus').onclick = () => { pickQty = Math.max(1, pickQty - 1); $('#catPickQty').textContent = pickQty; };
    $('#catPickPlus').onclick = () => { pickQty = Math.min(99, pickQty + 1); $('#catPickQty').textContent = pickQty; };
    $('#catPickOk').onclick = confirmPick;
    $('#catPickCancel').onclick = () => $('#catPickDialog').close();
    $('#ceScan').onclick = scanForEdit;
    $('#cePhoto').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const t = await cropFromFile(f); if (t) { $('#cePic').dataset.img = t; $('#cePic').innerHTML = `<img src="${t}" alt="">`; } });
    $('#ceSave').onclick = saveEdit;
    $('#cePic').addEventListener('click', async () => { const t = await recrop($('#cePic').dataset.img); if (t) { $('#cePic').dataset.img = t; $('#cePic').innerHTML = `<img src="${t}" alt="">`; } });
    $('#ceLabel').addEventListener('change', async (e) => {
      const files = [...e.target.files].slice(0, 6); e.target.value = ''; if (!files.length) return;
      const r = await readLabels(files, (t) => { $('#ceNutText').textContent = t || $('#ceNutText').textContent; });
      labelNut = { ...(labelNut || {}), ...r.nut };
      if (r.qty && !$('#ceQty').value.trim()) $('#ceQty').value = r.qty;
      if (r.ean && editing && !editing.ean) { // Strichcode gefunden → Name/Marke aus der freien Datenbank ergänzen
        editing.linkEan = r.ean;
        try { const j = await (await fetch(`https://world.openfoodfacts.org/api/v2/product/${r.ean}.json?fields=product_name,product_name_de,brands`)).json();
          const pr = j && j.status === 1 ? j.product : null;
          if (pr && !$('#ceName').value.trim()) $('#ceName').value = (pr.product_name_de || pr.product_name || '').slice(0, 80);
          if (pr && !$('#ceBrand').value.trim()) $('#ceBrand').value = String(pr.brands || '').split(',')[0].trim().slice(0, 40);
        } catch (err) { /* offline */ }
        $('#ceNut').hidden = false;
      }
      if (r.ingr && !$('#ceIngr').value.trim()) $('#ceIngr').value = r.ingr;
      $('#ceNutText').textContent = Object.keys(labelNut).length ? nutText(labelNut) + ' (je 100 g) – bitte kurz prüfen' : 'Keine Nährwerte erkannt – Foto der Tabelle gerade und nah aufnehmen';
      $('#ceInfo').open = true;
      const found = [r.ean ? 'Strichcode ' + r.ean : '', r.qty ? 'Menge ' + r.qty : '', Object.keys(r.nut).length ? 'Nährwerte' : '', r.ingr ? 'Zutaten' : ''].filter(Boolean);
      toast(found.length ? `📄 Gefunden: ${found.join(', ')} – die Fotos werden nicht gespeichert` : 'Nichts erkannt');
      if (!Object.keys(labelNut).length) $('#ceNutText').textContent = r.ean ? 'Keine Nährwerttabelle auf den Fotos – Daten kommen über den Strichcode' : 'Keine Nährwerte erkannt – Foto der Tabelle gerade und nah aufnehmen';
    });
    $('#ceLinkBtn').onclick = async () => {
      const d = await fromLink($('#ceLink').value); if (!d) return;
      if (d.img) { $('#cePic').dataset.img = d.img; $('#cePic').innerHTML = `<img src="${d.img}" alt="">`; }
      if (!$('#ceName').value.trim() && d.name) $('#ceName').value = d.name.slice(0, 80);
      if (!$('#ceBrand').value.trim() && d.brand) $('#ceBrand').value = d.brand;
      if (editing && d.ean && !editing.ean) editing.linkEan = d.ean;
      $('#ceLink').value = '';
    };
    $('#ceCancel').onclick = () => $('#catEditDialog').close();
    $('#ceAdd').onclick = () => { if (editing) { $('#catEditDialog').close(); addToList(editing); } };
    $('#ceNut').onclick = () => { if (!editing) return; $('#catEditDialog').close(); if (editing.ean) Product.showEan(editing.ean); else Product.showOwn(editing); };
    $('#ceDel').onclick = () => {
      if (!editing || !editing.saved || !confirm('Dieses Produkt aus „Unsere Produkte“ entfernen?')) return;
      state.products = list().filter((y) => y.id !== editing.id); save(); $('#catEditDialog').close(); render();
    };
  }

  return { _findProduct: findProduct, recrop, setLabel, readLabels, nutText, nameFits, setImgIfEmpty, fromLink, cropFromFile, bestPrice, pickById, openNew, imgForItem, photoForItem, render, fromBon, upsertScan, setPrice, pricesFor, packFor, setPack, byEan, imgFor, setImg, thumb, thumbFromFile };
})();
