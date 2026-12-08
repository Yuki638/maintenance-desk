// Maintenance Desk core: triage -> route -> compose. Same rules and results as desk.py
// (test_desk.py checks they agree). Used by the demo page and pasted into the n8n Code node.
/* eslint-disable no-unused-vars */
function mdNormalize(text) {
  return String(text).replace(/’/g, "'").toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

function mdHit(keyword, text) {
  const stem = keyword.endsWith('*');
  const word = keyword.replace(/\*$/, '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp('\\b' + word + (stem ? '' : '\\b')).test(text);
}

function mdTriage(text, rules) {
  const t = mdNormalize(text);
  const scores = {}, hits = {};
  for (const [trade, spec] of Object.entries(rules.trades)) {
    hits[trade] = Object.keys(spec.keywords).filter(k => mdHit(k, t));
    scores[trade] = hits[trade].reduce((n, k) => n + spec.keywords[k], 0);
  }
  let best = Object.keys(scores)[0];
  for (const k of Object.keys(scores)) if (scores[k] > scores[best]) best = k; // first wins a tie
  const signals = [];
  for (const s of rules.signals) {
    const found = s.keywords.filter(k => mdHit(k, t));
    if (found.length) signals.push({ id: s.id, label: s.label, points: s.points, hits: found, advice: s.advice || null });
  }
  const score = signals.reduce((n, s) => n + s.points, 0);
  const th = rules.thresholds;
  return {
    trade: scores[best] > 0 ? best : 'other',
    trade_scores: scores,
    trade_hits: scores[best] > 0 ? hits[best] : [],
    urgency: score >= th.emergency ? 'emergency' : score >= th.urgent ? 'urgent' : 'routine',
    score,
    signals,
    advice: signals.filter(s => s.advice).map(s => s.advice),
  };
}

// vendors: [{id, name, trades: [..], email, phone, after_hours: bool, priority: number}]
function mdRoute(tri, vendors) {
  let pool = vendors.filter(v => v.trades.includes(tri.trade));
  let why = 'covers ' + tri.trade;
  if (!pool.length) {
    pool = vendors.filter(v => v.trades.includes('other'));
    why = 'no ' + tri.trade + ' vendor on file, sent to general handyman';
  }
  if (!pool.length) return [null, 'no vendor on file, manager must assign'];
  let vendor;
  if (tri.urgency === 'emergency') {
    vendor = pool.slice().sort((a, b) => (a.after_hours === b.after_hours ? 0 : a.after_hours ? -1 : 1) || a.priority - b.priority)[0];
    why += vendor.after_hours ? ', 24/7 cover' : ', no 24/7 vendor on file';
  } else {
    vendor = pool.slice().sort((a, b) => a.priority - b.priority)[0];
  }
  return [vendor, why + ', priority ' + vendor.priority];
}

function mdParseVendors(csvText) {
  // shortcut: plain CSV without quoted commas, fine for the vendor sheet; use a CSV library if names need commas.
  const [head, ...lines] = csvText.trim().split(/\r?\n/);
  const cols = head.split(',');
  return lines.filter(Boolean).map(line => {
    const cells = line.split(',');
    const row = Object.fromEntries(cols.map((c, i) => [c, (cells[i] || '').trim()]));
    return mdVendorFromRow(row);
  });
}

function mdVendorFromRow(row) {
  return {
    ...row,
    trades: String(row.trades).split(';').map(s => s.trim()).filter(Boolean),
    after_hours: String(row.after_hours).trim().toLowerCase() === 'yes',
    priority: parseInt(row.priority, 10),
  };
}

function mdFill(template, ctx) {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in ctx ? String(ctx[k]) : m));
}

function mdSigned(n) { return (n >= 0 ? '+' : '') + n; }

function mdCompose(req, tri, vendor, routeWhy, rules) {
  const u = rules.urgency[tri.urgency];
  const advice = tri.advice.map(a => '- ' + a + '\n').join('');
  const ctx = {
    ...req,
    ticket: 'MD-' + req.id,
    tenant_first: req.tenant_name.trim().split(/\s+/)[0],
    subject_prefix: tri.urgency === 'emergency' ? '[EMERGENCY] ' : '',
    urgency_label: u.label,
    target: u.target,
    trade_label: rules.trades[tri.trade].label,
    trade_why: tri.trade_hits.length ? 'matched ' + tri.trade_hits.join(', ') : 'no trade keywords matched',
    vendor_name: vendor ? vendor.name : 'our maintenance team',
    route_why: routeWhy,
    score: tri.score,
    reasons: tri.signals.map(s => s.label + ' ' + mdSigned(s.points)).join('; ') || 'no urgency signals',
    safety: advice ? 'IMPORTANT - your safety first:\n' + advice + '\n' : '',
    manager_safety: advice ? 'Safety advice sent to tenant:\n' + advice : '',
    desk_name: rules.desk_name,
  };
  const tpl = rules.templates;
  const msg = (who, to) => ({ to, subject: mdFill(tpl[who + '_subject'], ctx), body: mdFill(tpl[who + '_body'], ctx) });
  return {
    tenant: msg('tenant', req.tenant_email),
    vendor: vendor ? msg('vendor', vendor.email) : null,
    manager: msg('manager', rules.manager_email),
  };
}

function mdProcess(req, rules, vendors) {
  req = { channel: 'web form', received_at: '', ...req };
  const tri = mdTriage(req.text, rules);
  const [vendor, why] = mdRoute(tri, vendors);
  const messages = mdCompose(req, tri, vendor, why, rules);
  const log = {
    ticket: 'MD-' + req.id, received_at: req.received_at, channel: req.channel,
    tenant_name: req.tenant_name, tenant_email: req.tenant_email, unit: req.unit,
    trade: tri.trade, urgency: tri.urgency, score: tri.score,
    reasons: tri.signals.map(s => s.label).join('; '),
    vendor: vendor ? vendor.name : 'UNASSIGNED', vendor_email: vendor ? vendor.email : '',
    status: 'notified',
  };
  return { triage: tri, vendor, route_why: why, messages, log };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mdNormalize, mdHit, mdTriage, mdRoute, mdParseVendors, mdVendorFromRow, mdCompose, mdProcess };
}
