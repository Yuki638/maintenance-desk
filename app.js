// Demo page: the building is the interface. Runs the same triage.js the n8n workflow uses,
// one visible step at a time: light the flat, stamp the ticket, run the line to the trade, flip the board.
/* global Building, mdProcess, mdParseVendors */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const phone = window.matchMedia('(max-width: 719px)');
  let speed = 1;
  const pause = ms => new Promise(r => setTimeout(r, reduce.matches ? 0 : ms * speed));

  const VENDOR_SHORT = { V01: 'PLUMBING (DAY)', V02: 'PLUMBING 24/7', V03: 'ELECTRICAL 24/7', V04: 'HEAT+COOL 24/7', V05: 'APPLIANCE REPAIR', V06: 'PEST CONTROL', V07: 'HANDYMAN' };
  const WIDTH = { time: 5, job: 7, flat: 2, pri: 9, vendor: 16, status: 10 };
  const FLAP_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const MAX_ROWS = 8;
  const FLIP = [{ transform: 'perspective(120px) rotateX(-75deg)', filter: 'brightness(.55)' }, { transform: 'none', filter: 'none' }];

  let RULES, VENDORS, INBOX;
  const BY_FLAT = {}, flatInfo = {};
  const state = { pins: {}, vendors: {} };       // survives a redraw of the building
  let selectedFlat = '3A', current = null, gen = 0, customCount = 0, morning = false;

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    Object.assign(n, props || {});
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }
  const signed = n => (n >= 0 ? '+' : '') + n;
  const plain = k => k.replace(/\*$/, '…');
  const flatOf = unit => { const m = /Flat\s+(\w+)/i.exec(unit || ''); return m ? m[1].toUpperCase() : null; };
  const hhmm = iso => { const d = iso ? new Date(iso) : new Date(); return isNaN(d) ? '--:--' : d.toISOString().slice(11, 16); };
  const clock = () => new Date().toTimeString().slice(0, 8);
  const status = text => { $('status').textContent = text; };

  // ---------- load ----------
  async function init() {
    try {
      const ok = r => { if (!r.ok) throw new Error(r.status + ' ' + r.url); return r; };
      const [rules, vendors, inbox] = await Promise.all([
        fetch('rules.json').then(ok).then(r => r.json()),
        fetch('data/vendors.csv').then(ok).then(r => r.text()),
        fetch('data/inbox.json').then(ok).then(r => r.json()),
      ]);
      RULES = rules; VENDORS = mdParseVendors(vendors); INBOX = inbox;
    } catch (err) {
      $('hint').textContent = 'Could not load the sample data. Open this page from a web server, not as a local file.';
      $('run').disabled = $('morning').disabled = true;
      return;
    }
    for (const r of INBOX) {
      const id = flatOf(r.unit);
      if (!id) continue;
      BY_FLAT[id] = r;
      const first = r.tenant_name.split(/\s+/)[0];
      flatInfo[id] = { name: r.tenant_name, first, summary: r.text.replace(/^Subject:\s*/i, '') };
    }
    drawBuilding();
    phone.addEventListener('change', drawBuilding);
    renderRules();
    setupTabs();
    emptyBoard();

    const svg = $('building');
    svg.addEventListener('click', e => { const g = e.target.closest('.flat'); if (g) pick(g.dataset.flat); });
    svg.addEventListener('keydown', e => {
      const g = e.target.closest('.flat');
      if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(g.dataset.flat); }
    });
    $('composer').addEventListener('submit', e => { e.preventDefault(); stopMorning(); run({ scroll: true }); });
    $('morning').addEventListener('click', () => (morning ? stopMorning() : playMorning()));

    // ?sample=1001 opens with that request running; otherwise the first flat plays once on arrival
    const wanted = INBOX.find(r => r.id === new URLSearchParams(location.search).get('sample'));
    selectFlat(wanted ? flatOf(wanted.unit) : selectedFlat);
    await pause(wanted ? 200 : 700);
    if (gen === 0) run();
  }

  function drawBuilding() {
    Building.render($('building'), phone.matches ? 'phone' : 'wide', flatInfo);
    Building.restore(state);
    Building.select(selectedFlat);
  }

  function pick(id) {
    stopMorning();
    selectFlat(id);
    run();
  }

  function selectFlat(id) {
    const r = BY_FLAT[id];
    if (!r) return;
    selectedFlat = id;
    Building.select(id);
    $('from-flat').textContent = 'Flat ' + id;
    $('from-who').textContent = r.tenant_name + ' · ' + r.channel;
    $('request-text').value = r.text;
  }

  function renderRules() {
    $('th-emergency').textContent = RULES.thresholds.emergency;
    $('th-urgent').textContent = RULES.thresholds.urgent;
    $('rules-rows').replaceChildren(...RULES.signals.map(s => el('tr', {},
      el('td', { textContent: s.label }),
      el('td', { textContent: signed(s.points) }),
      el('td', { textContent: s.keywords.map(plain).join(', ') }))));
  }

  // ---------- one job, five visible steps ----------
  function buildRequest() {
    const text = $('request-text').value.trim();
    const base = BY_FLAT[selectedFlat];
    if (text === base.text.trim()) return base;
    customCount += 1;
    return { ...base, id: 'C' + String(customCount).padStart(3, '0'), channel: 'web form', received_at: new Date().toISOString(), text };
  }

  async function run(opts) {
    const text = $('request-text').value.trim();
    if (!text) {
      $('hint').textContent = 'Write a request first, or tap a flat in the drawing.';
      $('request-text').focus();
      return;
    }
    const my = ++gen;
    const live = () => my === gen;
    const req = buildRequest();
    const flat = flatOf(req.unit) || selectedFlat;
    const p = mdProcess(req, RULES, VENDORS);
    const t = p.triage;
    const fixture = Building.fixtureFor(req.text, t.trade);
    const label = RULES.urgency[t.urgency].label;
    current = p;
    if (opts && opts.scroll && phone.matches) {
      $('building').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' });
    }

    // 1. intake: the flat lights up, a ticket is cut, the board gets a row
    status('Flat ' + flat + ': request received.');
    Building.light(flat, fixture, '');
    if (t.signals.some(s => s.id === 'flooding')) Building.drip(flat);
    showTicket(req, p);
    const row = addRow(req, flat, p);
    tape(p.log.ticket + ' · Flat ' + flat, 'head');
    tape('Received by ' + req.channel + ' from ' + req.tenant_name);
    await pause(750); if (!live()) return;

    // 2. triage: points tick onto the ticket, then the stamp comes down
    if (!t.signals.length) addLine('0', 'No urgency signals', '');
    for (const s of t.signals) {
      addLine(signed(s.points), s.label, '“' + s.hits.map(plain).join('”, “') + '”', s.points < 0);
      await pause(240); if (!live()) return;
    }
    $('t-score').textContent = t.score;
    $('t-trade').textContent = RULES.trades[t.trade].label.replace(' (HVAC)', '');
    await pause(260); if (!live()) return;
    stamp(label, t.urgency);
    Building.stamp(flat, label, t.urgency);
    $('flat-' + flat).dataset.u = t.urgency;
    flapRow(row, { pri: label, status: 'TRIAGED' });
    const th = RULES.thresholds;
    const band = t.urgency === 'emergency' ? '≥ ' + th.emergency : t.urgency === 'urgent' ? '≥ ' + th.urgent : '< ' + th.urgent;
    tape('Score ' + t.score + ' ' + band + ' → ' + label.toUpperCase(), t.urgency === 'emergency' ? 'warn' : '');
    tape('Trade → ' + RULES.trades[t.trade].label);
    if (t.advice.length) {
      $('t-safety').replaceChildren(el('strong', { textContent: 'Safety first' }), t.advice.join(' '));
      $('t-safety').hidden = false;
      tape('Safety advice goes first in the tenant note', 'warn');
    }
    await pause(700); if (!live()) return;

    // 3. route: the job runs down the drawn line to its trade
    const vendorName = p.vendor ? p.vendor.name : 'Manager assigns';
    await Building.dispatch(flat, fixture, t.trade, t.urgency, reduce.matches ? 0 : 1300 * speed);
    if (!live()) return;
    Building.setVendor(t.trade, vendorName);
    state.vendors[t.trade] = vendorName;
    $('t-vendor').textContent = vendorName;
    flapRow(row, { vendor: p.vendor ? (VENDOR_SHORT[p.vendor.id] || p.vendor.name) : 'MANAGER', status: 'DISPATCHED' });
    tape('Routed to ' + vendorName + ' (' + p.route_why + ')');
    await pause(520); if (!live()) return;

    // 4. notify: three notes drafted, none sent
    renderMessages(p.messages);
    flapRow(row, { status: 'NOTIFIED' });
    for (const who of ['tenant', 'vendor', 'manager']) {
      const m = p.messages[who];
      if (m) tape('Note to the ' + who + ' drafted → ' + m.to);
    }
    tape('Demo: drafted only, nothing is sent');
    await pause(460); if (!live()) return;

    // 5. log: a pin on the flat, the row settles
    Building.pin(flat, t.urgency);
    state.pins[flat] = t.urgency;
    flapRow(row, { status: 'LOGGED' });
    row.classList.add('is-done');
    tape('Row appended to the request sheet: ' + p.log.ticket + ' | ' + t.urgency + ' | ' + t.trade);
    row.querySelector('.visually-hidden').textContent = rowText(req, flat, label, vendorName, 'logged');
    status('Done. Flat ' + flat + ': ' + label + ', ' + RULES.trades[t.trade].label + ', sent to ' + vendorName + '.');
  }

  // ---------- the ticket ----------
  function showTicket(req, p) {
    const tk = $('ticket');
    $('t-no').textContent = p.log.ticket;
    $('t-meta').textContent = req.channel + ' · ' + hhmm(req.received_at) + ' · ' + req.tenant_name;
    const words = [];
    for (const s of p.triage.signals) words.push(...s.hits);
    words.push(...p.triage.trade_hits);
    $('t-quote').replaceChildren(...highlight(req.text.replace(/\u2019/g, "'"), words));
    $('t-lines').replaceChildren();
    for (const id of ['t-score', 't-trade', 't-vendor']) $(id).textContent = '…';
    $('t-safety').hidden = true;
    const st = $('t-stamp');
    st.className = 'stamp';
    st.textContent = '';
    tk.hidden = false;
    tk.classList.remove('is-new', 'is-thud');
    void tk.offsetWidth;
    tk.classList.add('is-new');
  }

  function addLine(pts, label, words, neg) {
    $('t-lines').append(el('li', {},
      el('span', { className: 'pts' + (neg ? ' neg' : ''), textContent: pts }),
      el('span', {}, label + ' ', el('span', { className: 'w', textContent: words }))));
  }

  function stamp(label, urgency) {
    const st = $('t-stamp'), tk = $('ticket');
    st.textContent = label;
    st.className = 'stamp';
    tk.classList.remove('is-new', 'is-thud');
    void st.offsetWidth;
    st.className = 'stamp is-in u-' + urgency;
    tk.classList.add('is-thud');
  }

  function highlight(text, keywords) {
    const ranges = [];
    for (const k of keywords) {
      const word = k.replace(/\*$/, '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '\\s+');
      const re = new RegExp('\\b' + word + (k.endsWith('*') ? '\\w*' : '\\b'), 'gi');
      let m;
      while ((m = re.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push(r.slice());
    }
    const out = [];
    let pos = 0;
    for (const [a, b] of merged) {
      if (a > pos) out.push(text.slice(pos, a));
      out.push(el('mark', { textContent: text.slice(a, b) }));
      pos = b;
    }
    out.push(text.slice(pos));
    return out;
  }

  // ---------- the split-flap board ----------
  function field(name) {
    const f = el('span', { className: 'field f-' + name });
    f.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < WIDTH[name]; i++) f.append(el('span', { className: 'c', textContent: ' ' }));
    return f;
  }

  function emptyBoard() {
    const li = el('li', { className: 'board__row board__empty' }, el('span', { className: 'visually-hidden', textContent: 'No jobs yet.' }));
    li.append(...Object.keys(WIDTH).map(field));
    $('board-rows').replaceChildren(li);
    flap(li.querySelector('.f-flat'), '--');
    flap(li.querySelector('.f-pri'), 'NO JOBS');
    flap(li.querySelector('.f-status'), 'WAITING');
  }

  function rowText(req, flat, pri, vendor, st) {
    return hhmm(req.received_at) + ', MD-' + req.id + ', Flat ' + flat + ', ' + pri + ', ' + vendor + ', ' + st + '.';
  }

  function addRow(req, flat, p) {
    const box = $('board-rows');
    box.querySelector('.board__empty')?.remove();
    box.querySelectorAll('.is-new').forEach(r => r.classList.remove('is-new'));
    const li = el('li', { className: 'board__row is-new u-' + p.triage.urgency },
      el('span', { className: 'visually-hidden', textContent: rowText(req, flat, 'priority pending', 'vendor pending', 'received') }));
    li.append(...Object.keys(WIDTH).map(field));
    box.prepend(li);
    while (box.children.length > MAX_ROWS) box.lastElementChild.remove();
    flapRow(li, { time: hhmm(req.received_at), job: p.log.ticket, flat, status: 'RECEIVED' });
    return li;
  }

  function flapRow(li, values) {
    for (const [name, text] of Object.entries(values)) flap(li.querySelector('.f-' + name), text);
  }

  // each changed cell runs through a few random letters before it lands, left to right
  function flap(f, text) {
    const target = String(text).toUpperCase().padEnd(f.children.length).slice(0, f.children.length);
    [...f.children].forEach((c, i) => {
      const ch = target[i];
      if (c.dataset.ch === ch) return;
      c.dataset.ch = ch;
      const token = (c._t || 0) + 1;
      c._t = token;
      if (reduce.matches) { c.textContent = ch; return; }
      let spins = 2 + ((i * 7 + ch.charCodeAt(0)) % 4);
      const tick = () => {
        if (c._t !== token) return;
        c.textContent = spins > 0 ? FLAP_CHARS[Math.floor(Math.random() * FLAP_CHARS.length)] : ch;
        c.animate(FLIP, 70);
        if (spins-- > 0) setTimeout(tick, 55);
      };
      setTimeout(tick, i * 22);
    });
  }

  // ---------- desk log ----------
  function tape(text, cls) {
    const box = $('runlog');
    box.querySelector('.tape__empty')?.remove();
    box.append(el('li', { className: cls || '' }, el('time', { textContent: clock() }), el('span', { textContent: text })));
    while (box.children.length > 120) box.firstElementChild.remove();
    box.scrollTop = box.scrollHeight;
  }

  // ---------- letters ----------
  function renderMessages(messages) {
    $('tab-vendor').disabled = !messages.vendor;
    const sel = document.querySelector('#tabs [aria-selected="true"]');
    selectTab(sel && !sel.disabled ? sel : $('tab-tenant'), false);
  }

  function showMessage(who) {
    const m = current && current.messages[who];
    if (!m) return;
    $('msg-to').textContent = m.to;
    $('msg-subject').textContent = m.subject;
    $('msg-body').textContent = m.body;
  }

  function setupTabs() {
    const tabs = [...$('tabs').querySelectorAll('[role="tab"]')];
    tabs.forEach(tab => {
      tab.addEventListener('click', () => selectTab(tab, true));
      tab.addEventListener('keydown', e => {
        const live = tabs.filter(t => !t.disabled);
        let i = live.indexOf(tab);
        if (e.key === 'ArrowRight') i = (i + 1) % live.length;
        else if (e.key === 'ArrowLeft') i = (i - 1 + live.length) % live.length;
        else if (e.key === 'Home') i = 0;
        else if (e.key === 'End') i = live.length - 1;
        else return;
        e.preventDefault();
        selectTab(live[i], true);
      });
    });
  }

  function selectTab(tab, focus) {
    for (const t of $('tabs').querySelectorAll('[role="tab"]')) {
      const on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    }
    $('msg-panel').setAttribute('aria-labelledby', tab.id);
    showMessage(tab.dataset.who);
    if (focus) tab.focus();
  }

  // ---------- the morning: all ten requests in the order they came in ----------
  async function playMorning() {
    morning = true;
    speed = 0.6;
    const btn = $('morning');
    btn.setAttribute('aria-pressed', 'true');
    btn.textContent = 'Stop the morning';
    const queue = INBOX.slice().sort((a, b) => a.received_at.localeCompare(b.received_at));
    for (const r of queue) {
      if (!morning) break;
      selectFlat(flatOf(r.unit));
      const mine = gen + 1;
      await run();
      if (!morning || gen !== mine) break;
      await pause(900);
    }
    stopMorning();
  }

  function stopMorning() {
    if (!morning) return;
    morning = false;
    speed = 1;
    const btn = $('morning');
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = 'Play the morning';
  }

  init();
})();
