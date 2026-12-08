// Demo page: runs the same triage.js the n8n workflow uses, one visible step at a time.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pause = ms => new Promise(r => setTimeout(r, reduceMotion.matches ? 0 : ms));
  const STEPS = ['intake', 'triage', 'route', 'notify', 'log'];
  const LABELS = { intake: 'Intake', triage: 'Triage', route: 'Route', notify: 'Notify', log: 'Log' };

  let RULES, VENDORS, INBOX, selected = null, customCount = 0, current = null;

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    Object.assign(n, props || {});
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }
  const signed = n => (n >= 0 ? '+' : '') + n;
  const plainKeyword = k => k.replace(/\*$/, '…');

  function summary(text) {
    const s = text.replace(/^Subject:\s*/i, '').split(/(?<=[.!?])\s/)[0];
    return s.length > 72 ? s.slice(0, 70).trimEnd() + '…' : s;
  }

  // ---------- load ----------
  async function init() {
    try {
      const [rules, vendors, inbox] = await Promise.all([
        fetch('rules.json').then(ok).then(r => r.json()),
        fetch('data/vendors.csv').then(ok).then(r => r.text()),
        fetch('data/inbox.json').then(ok).then(r => r.json()),
      ]);
      RULES = rules; VENDORS = mdParseVendors(vendors); INBOX = inbox;
    } catch (err) {
      $('samples').replaceChildren(el('p', { className: 'muted', textContent: 'Could not load the sample data. Open this page from a web server, not as a local file.' }));
      $('run').disabled = true;
      return;
    }
    renderSamples();
    renderRules();
    $('intake-form').addEventListener('submit', e => { e.preventDefault(); run(); });
    setupTabs();
    // ?sample=1001 preselects a sample and runs it (deep link)
    const wanted = new URLSearchParams(location.search).get('sample');
    const start = INBOX.find(r => r.id === wanted) || INBOX[0];
    $('sample-' + start.id).checked = true;
    choose(start);
    if (start.id === wanted) run();
  }
  function ok(res) { if (!res.ok) throw new Error(res.status + ' ' + res.url); return res; }

  function renderSamples() {
    const box = $('samples');
    box.replaceChildren(...INBOX.map(r => {
      const input = el('input', { type: 'radio', name: 'sample', value: r.id, id: 'sample-' + r.id });
      input.addEventListener('change', () => choose(r));
      return el('label', { className: 'sample', htmlFor: input.id }, input,
        el('span', {}, summary(r.text), el('small', { textContent: r.channel + ' · ' + r.unit })));
    }));
  }

  function choose(r) {
    selected = r;
    $('request-text').value = r.text;
  }

  function renderRules() {
    $('th-emergency').textContent = RULES.thresholds.emergency;
    $('th-urgent').textContent = RULES.thresholds.urgent;
    $('rules-rows').replaceChildren(...RULES.signals.map(s => el('tr', {},
      el('td', { textContent: s.label }),
      el('td', { textContent: signed(s.points) }),
      el('td', { textContent: s.keywords.map(plainKeyword).join(', ') }))));
  }

  // ---------- run ----------
  function buildRequest() {
    const text = $('request-text').value.trim();
    if (selected && text === selected.text.trim()) return selected;
    customCount += 1;
    const base = selected || { tenant_name: 'Demo Tenant', tenant_email: 'you@example.com', unit: 'Demo flat', channel: 'web form' };
    return { ...base, id: 'C' + String(customCount).padStart(3, '0'), channel: 'web form', received_at: new Date().toISOString(), text };
  }

  async function run() {
    const text = $('request-text').value.trim();
    if (!text) {
      $('custom-hint').textContent = 'Write a request first (or pick a sample).';
      $('request-text').focus();
      return;
    }
    const btn = $('run');
    btn.disabled = true;
    btn.textContent = 'Running…';
    const req = buildRequest();
    const p = mdProcess(req, RULES, VENDORS);
    current = p;

    for (const s of STEPS) setState(s, '', 'waiting');
    for (const id of ['card-intake', 'card-triage', 'card-route', 'card-notify']) $(id).hidden = true;
    $('runlog').replaceChildren();
    if (window.matchMedia('(max-width: 960px)').matches) {
      $('pipeline').scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
    }

    await step('intake', async () => {
      renderIntake(req, p);
      await line('Request received via ' + req.channel + ' from ' + req.tenant_name + ', ' + req.unit);
      await line('Ticket ' + p.log.ticket + ' opened');
    });

    await step('triage', async () => {
      renderTriage(p.triage, req.text);
      const t = p.triage;
      if (!t.signals.length) await line('No urgency signals found');
      for (const s of t.signals) await line(signed(s.points).padStart(3) + '  ' + s.label + '  ("' + s.hits.map(plainKeyword).join('", "') + '")');
      const th = RULES.thresholds;
      const band = t.urgency === 'emergency' ? '≥ ' + th.emergency : t.urgency === 'urgent' ? '≥ ' + th.urgent : '< ' + th.urgent;
      await line('Score ' + t.score + ' ' + band + ' → ' + t.urgency.toUpperCase(), t.urgency === 'emergency');
      const ranked = Object.entries(t.trade_scores).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      await line(ranked.length
        ? 'Trade scores: ' + ranked.map(([k, n]) => k + ' ' + n).join(', ') + ' → ' + RULES.trades[t.trade].label
        : 'No trade keywords matched → ' + RULES.trades.other.label);
      if (t.advice.length) await line('Safety advice will go first in the tenant message', true);
    });

    await step('route', async () => {
      renderRoute(p);
      const covering = VENDORS.filter(v => v.trades.includes(p.triage.trade)).length;
      await line('Vendor sheet: ' + VENDORS.length + ' vendors, ' + covering + ' cover ' + p.triage.trade);
      await line('→ ' + (p.vendor ? p.vendor.name : 'UNASSIGNED') + ' (' + p.route_why + ')');
    });

    await step('notify', async () => {
      renderMessages(p.messages);
      for (const who of ['tenant', 'vendor', 'manager']) {
        const m = p.messages[who];
        if (m) await line(who[0].toUpperCase() + who.slice(1) + ' email drafted → ' + m.to);
      }
      await line('Demo mode: drafted only, nothing is sent');
    });

    await step('log', async () => {
      addLogRow(p.log);
      await line('Row appended to request sheet: ' + p.log.ticket + ' | ' + p.log.urgency + ' | ' + p.log.trade + ' | ' + p.log.vendor);
    });

    status('Done. ' + RULES.urgency[p.triage.urgency].label + ', ' + RULES.trades[p.triage.trade].label + ', routed to ' + (p.vendor ? p.vendor.name : 'the manager') + '.');
    btn.disabled = false;
    btn.textContent = 'Run the desk';
  }

  async function step(name, fn) {
    const i = STEPS.indexOf(name) + 1;
    setState(name, 'active', 'running');
    status('Step ' + i + ' of 5: ' + LABELS[name]);
    await pause(420);
    await fn();
    await pause(260);
    setState(name, 'done', 'done');
  }

  function setState(name, cls, text) {
    const li = $('pipeline').querySelector('[data-step="' + name + '"]');
    li.className = cls;
    li.querySelector('.state').textContent = text;
  }

  function status(text) { $('status').textContent = text; }

  async function line(text, warn) {
    const now = new Date();
    const stamp = now.toTimeString().slice(0, 8);
    const li = el('li', {}, el('time', { dateTime: now.toISOString(), textContent: stamp }), el('span', { textContent: text, className: warn ? 'warn' : '' }));
    const box = $('runlog');
    box.append(li);
    box.scrollTop = box.scrollHeight;
    await pause(140);
  }

  // ---------- render ----------
  function renderIntake(req, p) {
    $('intake-meta').textContent = p.log.ticket + ' · ' + req.channel + ' · ' + req.tenant_name + ' · ' + req.unit;
    const words = [];
    for (const s of p.triage.signals) words.push(...s.hits);
    for (const spec of Object.values(RULES.trades)) words.push(...Object.keys(spec.keywords));
    $('intake-text').replaceChildren(...highlight(req.text.replace(/\u2019/g, "'"), words));
    $('card-intake').hidden = false;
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

  function renderTriage(t, text) {
    const badge = $('urgency-badge');
    badge.textContent = RULES.urgency[t.urgency].label;
    badge.className = 'badge badge--' + t.urgency;
    $('trade-label').textContent = RULES.trades[t.trade].label;

    const th = RULES.thresholds;
    const max = Math.max(12, t.score + 2);
    const pct = n => (Math.max(0, Math.min(n, max)) / max * 100) + '%';
    const meter = $('meter');
    const fill = el('div', { className: 'meter__fill is-' + t.urgency });
    fill.style.width = '0%';
    const score = el('span', { className: 'meter__score', textContent: 'score ' + t.score });
    score.style.left = pct(t.score);
    const tick = (n, label) => { const d = el('div', { className: 'meter__tick' }, el('span', { textContent: label + ' ' + n })); d.style.left = pct(n); return d; };
    meter.replaceChildren(fill, tick(th.urgent, 'urgent'), tick(th.emergency, 'emergency'), score);
    meter.setAttribute('aria-label', 'Urgency score ' + t.score + '. Urgent from ' + th.urgent + ', emergency from ' + th.emergency + '.');
    requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = pct(t.score); }));

    $('signals').replaceChildren(...(t.signals.length ? t.signals.map(s => el('li', {},
      el('span', { className: 'pts' + (s.points < 0 ? ' neg' : ''), textContent: signed(s.points) }),
      el('span', {}, s.label + ' ', el('span', { className: 'words', textContent: '“' + s.hits.map(plainKeyword).join('”, “') + '”' })))) :
      [el('li', {}, el('span', { className: 'pts', textContent: '0' }), el('span', { textContent: 'No urgency signals, so routine' }))]));

    const ranked = Object.entries(RULES.trades).map(([k, spec]) => {
      const hits = Object.keys(spec.keywords).filter(w => mdHit(w, mdNormalize(text)));
      return [k, t.trade_scores[k], hits];
    }).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const top = ranked.length ? ranked[0][1] : 1;
    $('trade-scores').replaceChildren(...(ranked.length ? ranked.map(([k, n, hits]) => {
      const bar = el('span', { className: 'bar' }, el('i'));
      bar.firstChild.style.width = (n / top * 100) + '%';
      return el('li', { className: k === t.trade ? 'win' : '' },
        el('span', { textContent: RULES.trades[k].label.replace(' (HVAC)', '') + ' ' + n }),
        el('span', {}, bar, el('span', { className: 'words', textContent: hits.map(plainKeyword).join(', ') })));
    }) : [el('li', {}, el('span', { textContent: 'General' }), el('span', { className: 'words', textContent: 'no trade keywords matched' }))]));
    $('card-triage').hidden = false;
  }

  function renderRoute(p) {
    $('vendor-name').textContent = p.vendor ? p.vendor.name : 'No vendor: the manager assigns it';
    $('vendor-why').textContent = 'Why: ' + p.route_why;
    $('vendor-contact').textContent = p.vendor ? p.vendor.email + ' · ' + p.vendor.phone + (p.vendor.after_hours ? ' · 24/7' : ' · business hours') : '';
    $('card-route').hidden = false;
  }

  function renderMessages(messages) {
    const vendorTab = $('tab-vendor');
    vendorTab.disabled = !messages.vendor;
    $('card-notify').hidden = false;
    selectTab($('tab-tenant'), false);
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

  function addLogRow(row) {
    for (const old of $('log-rows').querySelectorAll('.is-new')) old.classList.remove('is-new');
    const tr = el('tr', { className: 'is-new' },
      el('td', { textContent: row.ticket }),
      el('td', { textContent: row.channel }),
      el('td', { textContent: row.unit }),
      el('td', {}, el('span', { className: 'pill pill--' + row.urgency, textContent: row.urgency })),
      el('td', { textContent: row.trade }),
      el('td', { textContent: row.vendor }),
      el('td', { textContent: 'logged (demo)' }));
    $('log-rows').prepend(tr);
    $('card-log').hidden = false;
  }

  init();
})();
