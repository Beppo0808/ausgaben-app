/*
 * Küche: Vorrat (Kühlschrank, Tiefkühler, Vorratsschrank), Essensplan, „Was koche ich?“,
 * Rezept-Prüfung je Person (Diagnosen, Allergien, Vorlieben, Abneigungen) und die Brücke zu Gemini
 * (Text zum Kopieren hin, fertigen Plan wieder einfügen) – ohne laufende Kosten.
 */
const Kitchen = (() => {
  const norm = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const PLACES = { kuehl: '🧊 Kühlschrank', tk: '❄️ Tiefkühler', vorrat: '🥫 Vorratsschrank' };
  const SLOTS = { f: '☕ Frühstück', m: '🍲 Mittag', a: '🌙 Abend' };
  const STAPLE = /\b(salz|pfeffer|wasser|zucker|oel|essig|mehl|gewuerz|paprikapulver|oregano|zimt|curry|bruehe|senf|ketchup|backpulver)\b/;
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => iso(new Date());
  const dshort = (d) => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' : '');
  const daysSince = (d) => (d ? Math.floor((Date.now() - new Date(d + 'T12:00').getTime()) / 864e5) : 0);
  const pantry = () => (Array.isArray(state.pantry) ? state.pantry : (state.pantry = []));
  const plan = () => (Array.isArray(state.plan) ? state.plan : (state.plan = []));
  const persons = () => state.settings.persons || [];
  const health = (who) => ({ nut: [], diag: [], allergy: [], custom: [], like: [], dislike: [], ...((state.settings.health || {})[who] || {}) });
  const coreName = (ing) => { const { name } = Shop._splitQty(ing); return name.replace(/,.*$/, '').replace(/\(.*?\)/g, '').trim(); };
  const fits = (a, b) => Catalog.nameFits(a, b, '') || Catalog.nameFits(b, a, '');
  const inPantry = (name) => pantry().some((p) => (p.n || 1) > 0 && fits(name, p.name));
  const isStaple = (name) => STAPLE.test(norm(name));

  // ---------- Vorrat ----------
  function guessPlace(name) {
    const g = itemGroup(name);
    if (g === 'tk' || /\btk\b|tiefk/i.test(name)) return 'tk';
    return ['milch', 'butter', 'kaese', 'eier', 'wurst', 'fleisch', 'fisch'].includes(g) ? 'kuehl' : 'vorrat';
  }
  function addPantry(name, { place, date, n = 1, pid } = {}) {
    name = String(name || '').trim().slice(0, 80); if (!name) return;
    place = place || guessPlace(name);
    const same = pantry().find((p) => p.place === place && norm(p.name) === norm(name));
    if (same) { same.n = (same.n || 1) + n; if (date && date > (same.date || '')) same.date = date; return; }
    pantry().push({ id: uid(), name, n, place, date: date || today(), ...(pid ? { pid } : {}), at: new Date().toISOString() });
  }
  /** Gekauftes vom Bon in den Vorrat (einmal je Bon) */
  function fromBon(exp) {
    if (!exp || !Array.isArray(exp.items) || exp.pantryDone) return 0;
    let n = 0;
    for (const it of exp.items) {
      if (!it.name || !(it.price > 0) || /pfand|leergut|rabatt|coupon|tuete|tragetasche/i.test(norm(it.name))) continue;
      if (['haushalt', 'pflege', 'tier'].includes(itemGroup(it.name))) continue; // nur Essen
      addPantry(it.name, { date: exp.date, n: Number.isInteger(+it.qty) && +it.qty > 0 && +it.qty < 20 ? +it.qty : 1 }); n++;
    }
    exp.pantryDone = true;
    if (n) save();
    return n;
  }
  function soon(p) {
    const age = daysSince(p.date);
    if (p.mhd) return daysSince(p.mhd) >= -2;
    if (p.place === 'kuehl') return age >= (['fleisch', 'fisch'].includes(itemGroup(p.name)) ? 2 : 6);
    if (p.place === 'tk') return age >= 120;
    return false;
  }
  function renderPantry() {
    const box = $('#pantryPane'); if (!box) return;
    const items = pantry().filter((p) => (p.n || 1) > 0);
    const soonList = items.filter(soon);
    box.innerHTML = `<div class="card">
        <div class="card-head"><h2>🧺 Vorrat</h2><span class="muted">${items.length} Sachen</span></div>
        <form class="shop-add" id="pantryForm" autocomplete="off">
          <input type="text" id="pantryInput" placeholder="z. B. Hackfleisch 500 g" aria-label="In den Vorrat">
          <select id="pantryPlace" aria-label="Ort">${Object.entries(PLACES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}<option value="">automatisch</option></select>
          <button type="submit" class="btn btn-primary" aria-label="Hinzufügen">＋</button>
        </form>
        <p class="hint">Füllt sich von selbst aus euren Bons (nur Lebensmittel). Antippen = ändern, − = verbraucht.</p>
        ${soonList.length ? `<p class="pantry-soon">⏳ Bald verbrauchen: ${soonList.map((p) => esc(p.name)).join(', ')}</p>` : ''}
      </div>
      ${Object.entries(PLACES).map(([k, l]) => { const arr = items.filter((p) => p.place === k).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        return arr.length ? `<div class="sh-group">${l} (${arr.length})</div><ul class="sh-list">${arr.map((p) => `<li class="sh-item pantry-item${soon(p) ? ' soon' : ''}" data-pid="${esc(p.id)}">
          <span class="sh-main" data-pact="edit"><span class="sh-name">${esc(p.name)}${(p.n || 1) > 1 ? ` <span class="sh-qty">${p.n}×</span>` : ''}</span>
          <span class="sh-sub">${p.mhd ? 'MHD ' + dshort(p.mhd) : p.date ? `seit ${dshort(p.date)}${daysSince(p.date) > 0 ? ' · ' + daysSince(p.date) + ' Tage' : ''}` : ''}${soon(p) ? ' · ⏳ bald verbrauchen' : ''}</span></span>
          <button type="button" class="btn btn-sm" data-pact="minus" aria-label="Eins verbraucht">−</button>
          <button type="button" class="btn btn-sm" data-pact="plus" aria-label="Eins mehr">＋</button></li>`).join('')}</ul>` : ''; }).join('')}
      ${items.length ? '' : '<div class="empty-state">Der Vorrat ist noch leer.<br>Nach dem nächsten Bon füllt er sich von selbst – oder oben eintragen.</div>'}`;
  }
  let editing = null;
  function openPantryEdit(p) {
    editing = p;
    $('#peName').value = p.name; $('#peN').value = String(p.n || 1); $('#pePlace').value = p.place; $('#peDate').value = p.date || ''; $('#peMhd').value = p.mhd || '';
    $('#pantryEditDialog').showModal();
  }

  // ---------- Rezept-Prüfung je Person ----------
  const ALLERGY_WORDS = {
    'en:gluten': /weizen|dinkel|roggen|gerste|hafer|nudel|maccaroni|spaghetti|mehl|brot|broetchen|semmel|toast|paniermehl|couscous|bulgur/, 'en:milk': /milch|sahne|kaese|butter|joghurt|quark|schmand|creme fraiche|skyr|frischkaese|mozzarella|feta/,
    'en:eggs': /\bei\b|\beier\b|eigelb|eiweiss/, 'en:nuts': /nuss|nuesse|mandel|cashew|pistazie|walnuss|haselnuss/, 'en:peanuts': /erdnuss/, 'en:soybeans': /soja|tofu|edamame/,
    'en:fish': /fisch|lachs|thunfisch|seelachs|kabeljau|forelle|hering|sardelle/, 'en:crustaceans': /garnele|shrimp|krabbe|scampi|hummer/, 'en:celery': /sellerie/, 'en:mustard': /senf/,
    'en:sesame-seeds': /sesam|tahin/, 'en:sulphur-dioxide-and-sulphites': /\bwein\b|essig/, 'en:lupin': /lupine/, 'en:molluscs': /muschel|tintenfisch|calamari/, 'x:propolis': /propolis|honig|gelee royale/,
  };
  const ALLERGY_NAME = { 'en:gluten': 'Gluten', 'en:milk': 'Milch', 'en:eggs': 'Ei', 'en:nuts': 'Nüsse', 'en:peanuts': 'Erdnuss', 'en:soybeans': 'Soja', 'en:fish': 'Fisch', 'en:crustaceans': 'Krebstiere', 'en:celery': 'Sellerie', 'en:mustard': 'Senf', 'en:sesame-seeds': 'Sesam', 'en:sulphur-dioxide-and-sulphites': 'Sulfite', 'en:lupin': 'Lupine', 'en:molluscs': 'Weichtiere', 'x:propolis': 'Propolis/Honig' };
  const RED_MEAT = /\brind|schwein|\bhack|kasseler|bratwurst|speck|salami|schinken|wurst|lamm|kotelett|gulasch|leberkaese/;
  const DIAG_RULES = {
    divert: [[RED_MEAT, 'yellow', 'rotes Fleisch – kleinere Portion, mehr Gemüse'], [/chili|sriracha|scharf|cayenne|jalapeno|harissa|tabasco/, 'yellow', 'scharf – Schärfe separat'], [/bohne|linse|kichererbse|erbsen/, 'yellow', 'Hülsenfrüchte – erst kleine Portion'], [/haehnchen|huhn|pute|gefluegel|fisch|lachs|seelachs/, 'green', 'Geflügel/Fisch – gut geeignet']],
    insulin: [[/zucker|honig|sirup|marmelade|limonade|cola|weissbrot|toast/, 'yellow', 'Zucker/schnelle Kohlenhydrate'], [/vollkorn|linse|bohne|gemuese|brokkoli|spinat/, 'green', 'ballaststoffreich – gut']],
    bp: [[/speck|schinken|salami|feta|parmesan|sojasauce|bruehe|kasseler|oliven/, 'yellow', 'salzreich – sparsam salzen']],
    chol: [[/sahne|butter|speck|schmalz|frittiert|pommes|mayo/, 'yellow', 'viel gesättigtes Fett']],
    weight: [[/sahne|frittiert|pommes|mayo|zucker|schokolade/, 'yellow', 'kalorienreich']],
    kidney: [[/speck|schinken|salami|bruehe|sojasauce|kasseler/, 'yellow', 'salzreich']],
    protein: [[/haehnchen|pute|fisch|lachs|quark|skyr|ei\b|eier|linse|tofu|huettenkaese/, 'green', 'eiweißreich – gut']],
    lactose: [[/milch|sahne|quark|joghurt|schmand|frischkaese/, 'yellow', 'enthält Milch/Laktose']],
    gluten: [[ALLERGY_WORDS['en:gluten'], 'red', 'enthält Gluten']],
  };
  function checkRecipe(r) {
    const text = norm(`${r.title || ''} ${(r.ingredients || []).join(' ')}`);
    const out = [];
    for (const who of persons()) {
      const h = health(who); const notes = [];
      for (const a of h.allergy) if (ALLERGY_WORDS[a] && ALLERGY_WORDS[a].test(text)) notes.push(['red', `⚠️ ${ALLERGY_NAME[a] || a}`]);
      for (const w of h.custom) if (w && text.includes(norm(w))) notes.push(['red', `⚠️ ${w}`]);
      for (const w of h.dislike) if (w && text.includes(norm(w))) notes.push(['yellow', `mag kein(e) ${w}`]);
      for (const w of h.like) if (w && text.includes(norm(w))) notes.push(['green', `mag ${w}`]);
      for (const d of h.diag) for (const [re, c, t] of DIAG_RULES[d] || []) if (re.test(text)) notes.push([c, t]);
      if (notes.length) out.push({ who, notes });
    }
    return out;
  }
  const worst = (chk) => (chk.some((x) => x.notes.some((n) => n[0] === 'red')) ? 'red' : chk.some((x) => x.notes.some((n) => n[0] === 'yellow')) ? 'yellow' : chk.length ? 'green' : '');
  function checkHtml(r) {
    const chk = checkRecipe(r); if (!chk.length) return '';
    return `<div class="rd-check">${chk.map((x) => `<div><b>${esc(x.who)}:</b> ${x.notes.map(([c, t]) => `<span class="ck ${c}">${esc(t)}</span>`).join(' ')}</div>`).join('')}<p class="hint">Orientierung – ersetzt keine ärztliche Beratung.</p></div>`;
  }

  // ---------- Essensplan ----------
  const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return iso(x); };
  const days = (n = 7, from = today()) => Array.from({ length: n }, (_, i) => addDays(from, i));
  let planFrom = '';
  /** Erster Tag nach dem letzten geplanten Tag (für den nächsten Plan) */
  const nextFree = () => { const last = plan().map((e) => e.date).filter((d) => d >= today()).sort().pop(); return last ? addDays(last, 1) : today(); };
  const WDAYS = [/^so(nntag)?\b/i, /^mo(ntag)?\b/i, /^di(enstag)?\b/i, /^mi(ttwoch)?\b/i, /^do(nnerstag)?\b/i, /^fr(eitag)?\b/i, /^sa(mstag)?\b/i];
  const dlong = (d) => new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  function askChoice(title, text, buttons) {
    return new Promise((res) => {
      const d = document.createElement('dialog');
      d.innerHTML = `<div><h2>${esc(title)}</h2><p style="white-space:pre-line">${esc(text)}</p><div class="cat-picks">${buttons.map(([v, l, c]) => `<button type="button" class="btn ${c || ''}" data-v="${v}">${esc(l)}</button>`).join('')}</div></div>`;
      let val = '';
      d.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { val = b.dataset.v; d.close(); } });
      d.addEventListener('close', () => { d.remove(); res(val); });
      document.body.appendChild(d); d.showModal();
    });
  }
  const entry = (date, slot) => plan().find((e) => e.date === date && e.slot === slot);
  const recipeById = (id) => Shop._allRecipes().find((x) => x.id === id);
  function renderPlan() {
    const box = $('#planBox'); if (!box) return;
    const wd = (d) => new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const from = planFrom || today();
    box.innerHTML = `<div class="card"><div class="card-head"><h2>📅 Essensplan</h2></div>
        <div class="plan-nav"><button type="button" class="btn btn-sm" data-pnav="-7" aria-label="Woche zurück">◀</button>
          <label class="plan-jump">${esc(dshort(from))} – ${esc(dshort(addDays(from, 6)))}<input type="date" id="planJump" value="${from}" aria-label="Datum wählen"></label>
          <button type="button" class="btn btn-sm" data-pnav="7" aria-label="Woche vor">▶</button>${from !== today() ? '<button type="button" class="btn btn-sm btn-ghost" data-pnav="0">Heute</button>' : ''}</div>
        <div class="btn-row"><button type="button" class="btn btn-primary" id="planToList">🛒 Fehlende Zutaten auf die Liste</button></div>
        <div class="btn-row"><button type="button" class="btn btn-sm" id="gemOut">📋 Für Gemini kopieren</button><button type="button" class="btn btn-sm" id="gemIn">📥 Plan aus Gemini einfügen</button></div>
        <div class="btn-row"><button type="button" class="btn btn-ghost btn-sm" id="kPrefs">🩺 Gesundheit & Vorlieben</button></div>
        ${pendingRid ? `<p class="pantry-soon">📅 Jetzt das Feld antippen, wo „${esc((recipeById(pendingRid) || {}).title || '')}“ hin soll.</p>` : ''}
        <p class="hint">Feld antippen = Rezept wählen oder frei eintragen. Fehlende Zutaten = Rezepte im Plan minus Vorrat minus Einkaufsliste.</p></div>
      ${days(7, from).map((d) => `<div class="plan-day"><div class="plan-date">${esc(wd(d))}${d === today() ? ' · heute' : ''}</div>${Object.entries(SLOTS).map(([s, l]) => {
        const e = entry(d, s); const r = e && e.rid ? recipeById(e.rid) : null; const w = r ? worst(checkRecipe(r)) : e && e.text ? worst(checkRecipe({ title: e.text })) : '';
        return `<button type="button" class="plan-cell${e ? ' set' : ''}" data-d="${d}" data-s="${s}"><small>${l}</small><span>${e ? esc(r ? r.title : e.text) : '—'}</span>${w ? `<i class="dot ${w}"></i>` : ''}${e && e.note ? `<em>${esc(e.note)}</em>` : ''}</button>`; }).join('')}</div>`).join('')}`;
  }
  let picking = null, pendingRid = '';
  function openPlanPick(d, s) {
    if (pendingRid) { setEntry(d, s, { rid: pendingRid, text: '' }); pendingRid = ''; renderPlan(); toast('📅 eingeplant'); return; }
    picking = { d, s }; const e = entry(d, s);
    $('#ppTitle').textContent = `${new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })} · ${SLOTS[s]}`;
    $('#ppText').value = e && !e.rid ? e.text : ''; $('#ppSearch').value = ''; drawPick();
    $('#planPickDialog').showModal();
  }
  function drawPick() {
    const q = norm($('#ppSearch').value);
    const list = Shop._allRecipes().filter((r) => !q || norm(`${r.title} ${(r.ingredients || []).join(' ')}`).includes(q)).slice(0, 40);
    $('#ppList').innerHTML = list.map((r) => { const w = worst(checkRecipe(r)); return `<button type="button" class="btn st-pick" data-rid="${esc(r.id)}">${w ? `<i class="dot ${w}"></i>` : ''}${esc(r.title)}</button>`; }).join('') || '<p class="hint">Kein Rezept gefunden – oben frei eintragen.</p>';
  }
  function setEntry(d, s, data) {
    state.plan = plan().filter((e) => !(e.date === d && e.slot === s));
    if (data) state.plan.push({ id: uid(), date: d, slot: s, ...data });
    // alte Tage aufräumen (älter als 14 Tage)
    const cut = iso(new Date(Date.now() - 14 * 864e5)); state.plan = state.plan.filter((e) => e.date >= cut);
    save();
  }
  /** Zutaten der eingeplanten Rezepte, die weder im Vorrat noch auf der Liste sind */
  function missingFromPlan() {
    const need = [];
    for (const e of plan()) {
      if (e.date < today() || !e.rid) continue;
      const r = recipeById(e.rid); if (!r) continue;
      for (const ing of r.ingredients || []) {
        const n = coreName(ing); if (!n || isStaple(n) || inPantry(n)) continue;
        if (state.shopping.some((x) => !x.done && fits(x.name, n))) continue;
        if (need.some((x) => fits(coreName(x), n))) continue;
        need.push(ing.replace(/,.*$/, '').trim());
      }
    }
    return need;
  }

  // ---------- Was koche ich? ----------
  function renderCook() {
    const box = $('#cookBox'); if (!box) return;
    const scored = Shop._allRecipes().map((r) => {
      const ings = (r.ingredients || []).map(coreName).filter((n) => n && !isStaple(n));
      const have = ings.filter(inPantry), miss = ings.filter((n) => !inPantry(n));
      const soonHit = ings.some((n) => pantry().some((p) => soon(p) && fits(n, p.name)));
      return { r, have, miss, score: ings.length ? have.length / ings.length + (soonHit ? 0.3 : 0) : 0, w: worst(checkRecipe(r)) };
    }).filter((x) => x.have.length).sort((a, b) => b.score - a.score).slice(0, 12);
    box.innerHTML = `<div class="card"><div class="card-head"><h2>💡 Was koche ich?</h2></div>
        <p class="hint">Rezepte nach dem, was im Vorrat ist – was bald weg muss, zuerst. Farbpunkt = Hinweise für euch (Diagnosen, Allergien, Abneigungen).</p></div>
      ${scored.length ? `<ul class="recipe-list">${scored.map((x) => `<li><button type="button" class="recipe-row" data-cook="${esc(x.r.id)}">
          <b>${x.w ? `<i class="dot ${x.w}"></i>` : ''}${esc(x.r.title)}</b>
          <small>✓ da: ${esc(x.have.join(', '))}${x.miss.length ? ` · fehlt: ${esc(x.miss.join(', '))}` : ' · alles da'}</small></button></li>`).join('')}</ul>`
        : '<div class="empty-state">Noch nichts Passendes – der Vorrat ist leer oder kein Rezept passt.<br>Nach dem nächsten Bon wird es mehr.</div>'}`;
  }

  // ---------- Gemini-Brücke ----------
  function geminiText(nDays, from = nextFree()) {
    const ds = days(nDays, from);
    const ppl = persons().map((who) => {
      const h = health(who); const parts = [];
      if (h.diag.length) parts.push('Diagnosen/Ernährung: ' + h.diag.map((d) => ({ insulin: 'Insulinresistenz/Diabetes', divert: 'Divertikulose', bp: 'Bluthochdruck', chol: 'erhöhte Blutfette', weight: 'möchte abnehmen', kidney: 'nierenschonend', protein: 'eiweißreich essen', lactose: 'Laktoseintoleranz', gluten: 'Zöliakie/Gluten' }[d] || d)).join(', '));
      const al = h.allergy.map((a) => ALLERGY_NAME[a] || a).concat(h.custom);
      if (al.length) parts.push('Allergien/meiden: ' + al.join(', '));
      if (h.like.length) parts.push('mag gern: ' + h.like.join(', '));
      if (h.dislike.length) parts.push('mag nicht: ' + h.dislike.join(', '));
      return `- ${who}${parts.length ? ': ' + parts.join('; ') : ''}`;
    }).join('\n');
    const pan = Object.entries(PLACES).map(([k, l]) => { const arr = pantry().filter((p) => p.place === k && (p.n || 1) > 0);
      return arr.length ? `${l.replace(/^\S+\s/, '')}: ${arr.map((p) => `${p.name}${(p.n || 1) > 1 ? ' (' + p.n + '×)' : ''}${p.mhd ? ' MHD ' + dshort(p.mhd) : p.date ? ' seit ' + dshort(p.date) : ''}`).join(', ')}` : ''; }).filter(Boolean).join('\n');
    const list = state.shopping.filter((x) => !x.done).map((x) => x.name).join(', ');
    const stores = (Shop.stores() || []).slice(0, 6).join(', ');
    return `Bitte erstelle einen Essensplan für ${nDays} Tage vom ${dshort(ds[0])} bis ${dshort(ds[ds.length - 1])} für ${persons().join(' und ')}.

Regeln:
- Zuerst verbrauchen, was im Vorrat ist – was am längsten da ist oder bald abläuft, zuerst.
- Einmal kochen für alle; wenn nötig je Person eine kurze Anpassung (z. B. kleinere Fleischportion, Schärfe separat).
- Einkaufen nur bei: ${stores || 'ALDI SÜD, Lidl'}. Möglichst günstig.

Personen und Hinweise:
${ppl || '- (keine Angaben)'}

Vorrat:
${pan || '(leer)'}

Steht schon auf der Einkaufsliste: ${list || '(nichts)'}

WICHTIG – Antwortformat, damit meine App es einlesen kann:
1) Eine Tabelle mit genau diesen Spalten: | Datum | Frühstück | Mittag | Abend | Anpassung |  (Datum als TT.MM.)
2) Danach die Einkaufsliste: je Laden eine Überschrift „### Ladenname“ und darunter Zeilen „- [ ] Menge Artikel“. Nur was wirklich fehlt.`;
  }
  const clean = (s) => String(s || '').replace(/\\([*_#[\]()!|.-])/g, '$1').replace(/\*\*|__/g, '').replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|$|[.,;:])/g, '$1$2').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  /** Gemini-Antwort einlesen: Tabelle → Plan, „### Laden“ + „- [ ] …“ → Einkaufsliste */
  function importGemini(raw, start = nextFree()) {
    const lines = String(raw || '').replace(/\r/g, '').split('\n');
    let cols = null; const rows = []; const year = new Date().getFullYear(); let cursor = start;
    // Tabelle (auch wenn Gemini sie in eine Zeile gepackt hat: „| … | | … |“)
    const tableRows = lines.flatMap((l) => (/\|.*\|/.test(l) ? l.split(/\|\s*\|(?=\s*\*{0,2}\s*[A-Za-zÄÖÜ0-9])/).map((x) => (x.trim().startsWith('|') ? x : '|' + x)) : []));
    for (const l of tableRows) {
      const cells = l.split('|').slice(1, -1).map((c) => clean(c));
      if (cells.length < 3) continue;
      if (!cols && cells.some((c) => /früh|frueh/i.test(c))) {
        cols = { f: cells.findIndex((c) => /früh|frueh/i.test(c)), m: cells.findIndex((c) => /mittag|warm/i.test(c)), a: cells.findIndex((c) => /abend/i.test(c)), n: cells.findIndex((c) => /anpass|hinweis|für /i.test(c)) };
        continue;
      }
      if (!cols || cells.every((c) => /^:?-+:?$/.test(c))) continue;
      const dm = cells[0].match(/(\d{1,2})\.\s?(\d{1,2})\.?(\d{2,4})?/);
      let d;
      if (dm) {
        const y = dm[3] ? (+dm[3] < 100 ? 2000 + +dm[3] : +dm[3]) : year;
        d = `${y}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
        if (!dm[3] && daysSince(d) > 200) d = `${y + 1}${d.slice(4)}`; // Jahreswechsel
      } else {
        const wi = WDAYS.findIndex((re) => re.test(cells[0].trim())), tn = cells[0].match(/^tag\s*(\d{1,2})/i);
        if (tn) d = addDays(start, +tn[1] - 1);
        else if (wi > -1) { d = cursor; while (new Date(d + 'T12:00').getDay() !== wi) d = addDays(d, 1); } // „Freitag“ → nächster Freitag ab Planbeginn
        else continue;
      }
      cursor = addDays(d, 1);
      const note = cols.n > -1 ? cells[cols.n] : '';
      for (const s of ['f', 'm', 'a']) if (cols[s] > -1 && cells[cols[s]] && !/^[-–—]$/.test(cells[cols[s]])) rows.push({ d, s, text: cells[cols[s]].slice(0, 160), note: s === 'm' ? note.slice(0, 160) : '' });
    }
    // Einkaufsliste: Überschriften = Laden, „- [ ]“ = Artikel; ab „Bleibt im Laden“ / „---“ nach Artikeln: Schluss
    const out = []; let started = false, stop = false;
    const flat = lines.flatMap((l) => l.split(/(?=\s#{2,3}\s)|(?=\s-\s\[\s?\]\s)/));
    for (const l0 of flat) {
      if (stop) break;
      const l = l0.trim();
      if (/bleibt im laden|nicht kaufen|grobe kosten/i.test(l)) { if (started) stop = true; continue; }
      const h = l.match(/^#{2,4}\s*(.+)$/);
      if (h) { const t = clean(h[1]); if (t.length < 40 && !/plan|tabelle|tipp|kniff|einkaufsliste|rezept/i.test(t)) { out.push(t.replace(/\(.*?\)/g, '').replace(/[:：]\s*$/, '').trim() + ':'); started = true; } continue; }
      const it = l.match(/^[-*•]\s*\[\s?[xX ]?\s?\]\s*(.+)$/);
      if (it) {
        let t = clean(it[1]).replace(/\s*\((?:[^()]*)\)\s*/g, ' ').replace(/\s[–-]\s.*$/, '').replace(/[:–-]\s*$/, '').trim();
        const opt = /^(nur )?bei bedarf:?\s*/i.test(t);
        t = t.replace(/^(nur )?bei bedarf:?\s*|^kurz checken:?\s*/i, '').trim(); if (!t) continue;
        if (opt) t += ' (bei Bedarf)'; out.push(t.slice(0, 80)); started = true;
      }
    }
    return { rows, list: out.filter((x) => !x.endsWith(':')).length ? out.join('\n') : '' };
  }

  // ---------- Darstellung „Kochen“ ----------
  let kTab = 'plan';
  function renderKoch() {
    if (!$('#kochTabs')) return;
    $$('#kochTabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === kTab)));
    $('#planBox').hidden = kTab !== 'plan'; $('#cookBox').hidden = kTab !== 'was'; $('#rezBox').hidden = kTab !== 'rez';
    if (kTab === 'plan') renderPlan(); else if (kTab === 'was') renderCook();
  }

  let bound = false;
  function bind() {
    if (bound) return; bound = true;
    document.addEventListener('submit', (e) => {
      if (e.target.id !== 'pantryForm') return; e.preventDefault();
      const v = $('#pantryInput').value.trim(); if (!v) return;
      addPantry(v, { place: $('#pantryPlace').value || undefined }); save(); renderPantry(); toast('🧺 im Vorrat');
    });
    document.addEventListener('click', (e) => {
      const pb = e.target.closest('[data-pact]');
      if (pb) {
        const p = pantry().find((x) => x.id === pb.closest('[data-pid]').dataset.pid); if (!p) return;
        if (pb.dataset.pact === 'edit') { openPantryEdit(p); return; }
        p.n = Math.max(0, (p.n || 1) + (pb.dataset.pact === 'plus' ? 1 : -1));
        if (!p.n) state.pantry = pantry().filter((x) => x !== p);
        save(); renderPantry(); return;
      }
      const kt = e.target.closest('#kochTabs [data-k]'); if (kt) { kTab = kt.dataset.k; renderKoch(); return; }
      const cell = e.target.closest('.plan-cell'); if (cell) { openPlanPick(cell.dataset.d, cell.dataset.s); return; }
      const ck = e.target.closest('[data-cook]'); if (ck) { Shop._showRecipe(ck.dataset.cook); return; }
      const rp = e.target.closest('#ppList [data-rid]');
      if (rp && picking) { setEntry(picking.d, picking.s, { rid: rp.dataset.rid, text: '' }); $('#planPickDialog').close(); renderPlan(); return; }
      if (e.target.id === 'planToList') {
        const need = missingFromPlan();
        if (!need.length) { toast('✓ Für den Plan fehlt nichts (oder keine Rezepte eingeplant)'); return; }
        const n = Shop.addItems(need, 'für den Essensplan'); toast(`🛒 ${n} Zutaten für den Plan auf der Liste`); return;
      }
      if (e.target.id === 'kPrefs') { Product.openPrefs(); return; }
      if (e.target.id === 'rdPlan') { const r = Shop._curRecipe(); if (!r) return; pendingRid = r.id; $('#recipeDialog').close(); kTab = 'plan'; Shop.setTab('recipes'); return; }
      if (e.target.id === 'gemOut') { $('#gemDays').value = '7'; $('#gemFrom').value = nextFree(); $('#gemText').value = geminiText(7, nextFree()); $('#gemOutDialog').showModal(); return; }
      if (e.target.id === 'gemIn') { $('#gemPaste').value = ''; $('#gemStart').value = nextFree(); $('#gemInDialog').showModal(); return; }
      const pn = e.target.closest('[data-pnav]'); if (pn) { planFrom = pn.dataset.pnav === '0' ? '' : addDays(planFrom || today(), +pn.dataset.pnav); if (planFrom === today()) planFrom = ''; renderPlan(); return; }
    });
    const regen = () => { $('#gemText').value = geminiText(+$('#gemDays').value || 7, /^\d{4}-\d{2}-\d{2}$/.test($('#gemFrom').value) ? $('#gemFrom').value : nextFree()); };
    $('#gemDays').addEventListener('change', regen); $('#gemFrom').addEventListener('change', regen);
    document.addEventListener('change', (e) => { if (e.target.id === 'planJump' && /^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { planFrom = e.target.value === today() ? '' : e.target.value; renderPlan(); } });
    $('#gemCopy').onclick = async () => {
      try { await navigator.clipboard.writeText($('#gemText').value); toast('📋 Kopiert – jetzt in Gemini einfügen'); }
      catch (err) { $('#gemText').select(); toast('Bitte markierten Text kopieren'); }
    };
    $('#gemOutClose').onclick = () => $('#gemOutDialog').close();
    $('#gemPasteBtn').onclick = async () => { try { $('#gemPaste').value = await navigator.clipboard.readText(); } catch (err) { toast('Ins Feld tippen und „Einsetzen“ wählen'); } };
    $('#gemInCancel').onclick = () => $('#gemInDialog').close();
    $('#gemInOk').onclick = async () => {
      const start = /^\d{4}-\d{2}-\d{2}$/.test($('#gemStart').value) ? $('#gemStart').value : nextFree();
      const r = importGemini($('#gemPaste').value, start);
      if (!r.rows.length && !r.list) { toast('Nichts erkannt – bitte die ganze Antwort von Gemini einfügen'); return; }
      // schon belegte Felder mit anderem Inhalt → fragen
      const label = (e) => (e.rid ? (recipeById(e.rid) || {}).title || 'Rezept' : e.text);
      const clash = r.rows.filter((x) => { const e = entry(x.d, x.s); return e && norm(label(e)) !== norm(x.text); });
      let mode = 'all';
      if (clash.length) {
        const sl = { f: 'Frühstück', m: 'Mittag', a: 'Abend' };
        const lines = clash.slice(0, 6).map((x) => `${dlong(x.d)} ${sl[x.s]}: „${label(entry(x.d, x.s))}“ → „${x.text}“`).join('\n') + (clash.length > 6 ? `\n… und ${clash.length - 6} weitere` : '');
        const first = r.rows.map((x) => x.d).sort()[0], last = r.rows.map((x) => x.d).sort().pop();
        mode = await askChoice('Schon etwas geplant', `Der neue Plan gilt ${first === last ? 'für den ' + dshort(first) : 'vom ' + dshort(first) + ' bis ' + dshort(last)} Dort steht schon:\n${lines}`, [
          ['later', `Neuen Plan ab ${dlong(nextFree())} eintragen`, 'btn-primary'], ['empty', 'Nur leere Felder füllen'], ['all', 'Ersetzen'], ['', 'Abbrechen', 'btn-ghost']]);
        if (!mode) return;
        if (mode === 'later') { const days0 = [...new Set(r.rows.map((x) => x.d))].sort(), nf = nextFree(); r.rows.forEach((x) => { x.d = addDays(nf, days0.indexOf(x.d)); }); }
      }
      let planN = 0;
      for (const x of r.rows) { if (mode === 'empty' && entry(x.d, x.s)) continue; setEntry(x.d, x.s, { text: x.text, note: x.note }); planN++; }
      const listN = r.list ? (Shop._addFromText(r.list).n || 0) : 0;
      $('#gemInDialog').close(); kTab = 'plan';
      const firstD = r.rows.map((x) => x.d).sort()[0]; planFrom = firstD && firstD > today() ? firstD : ''; renderKoch();
      toast(`📅 ${planN} Mahlzeiten übernommen${listN ? ` · 🛒 ${listN} Artikel auf der Liste` : ''}`);
    };
    $('#ppSearch').addEventListener('input', drawPick);
    $('#ppSave').onclick = () => { if (!picking) return; const t = $('#ppText').value.trim(); setEntry(picking.d, picking.s, t ? { text: t.slice(0, 160) } : null); $('#planPickDialog').close(); renderPlan(); };
    $('#ppClear').onclick = () => { if (!picking) return; setEntry(picking.d, picking.s, null); $('#planPickDialog').close(); renderPlan(); };
    $('#ppCancel').onclick = () => $('#planPickDialog').close();
    $('#peSave').onclick = () => {
      const p = editing; if (!p) return;
      p.name = $('#peName').value.trim().slice(0, 80) || p.name; p.n = Math.max(0, parseInt($('#peN').value, 10) || 0); p.place = $('#pePlace').value;
      p.date = /^\d{4}-\d{2}-\d{2}$/.test($('#peDate').value) ? $('#peDate').value : p.date; p.mhd = /^\d{4}-\d{2}-\d{2}$/.test($('#peMhd').value) ? $('#peMhd').value : '';
      if (!p.n) state.pantry = pantry().filter((x) => x !== p);
      save(); $('#pantryEditDialog').close(); renderPantry();
    };
    $('#peDel').onclick = () => { if (!editing) return; state.pantry = pantry().filter((x) => x !== editing); save(); $('#pantryEditDialog').close(); renderPantry(); };
    $('#peCancel').onclick = () => $('#pantryEditDialog').close();
  }
  function render(t) { bind(); if (t === 'pantry') renderPantry(); else renderKoch(); }
  function setKoch(t) { kTab = t; }

  return { render, setKoch, fromBon, addPantry, checkRecipe, checkHtml, geminiText, importGemini, missingFromPlan, _soon: soon };
})();
