// Alder Court: a fictional five-storey block drawn as a section with the front taken off.
// Draws the SVG, lights a flat and fixture, and runs the job down a drawn line to its trade.
/* global window */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const FLOORS = [4, 3, 2, 1, 0];
  const FLAT_IDS = FLOORS.flatMap(f => ['A', 'B'].map(s => (f === 0 ? 'G' : f) + s));
  const TRADES = ['plumbing', 'electrical', 'appliance', 'hvac', 'pest', 'other'];
  const TRADE_NAMES = { plumbing: 'Plumbing', electrical: 'Electrical', appliance: 'Appliance', hvac: 'Heating', pest: 'Pest', other: 'General' };

  // Which fixture a request is about: first match wins, then a fallback by trade.
  const FIXTURE_WORDS = [
    ['stove', /\b(gas|stove|oven|hob|cooker)\b/],
    ['fridge', /\b(fridge|freezer|refrigerator)\b/],
    ['dishwasher', /\b(dishwasher|washing machine|washer)\b/],
    ['basin', /\b(tap|taps|sink|basin|pipe|pipes|faucet)\b/],
    ['shower', /\b(shower|showers|hot water|bath)\b/],
    ['radiator', /\b(heat|heating|radiators?|boiler|furnace|thermostat)\b/],
    ['socket', /\b(socket|outlet|spark\w*|switch|electric\w*|power|fuse|breaker)\b/],
    ['cupboard', /\b(mice|mouse|rats?|droppings|cupboards?|ants|cockroach\w*|wasps?)\b/],
    ['door', /\b(door|lock|locks|key|keys)\b/],
  ];
  const FIXTURE_BY_TRADE = { plumbing: 'basin', electrical: 'socket', appliance: 'fridge', hvac: 'radiator', pest: 'cupboard', other: 'door' };
  function fixtureFor(text, trade) {
    const t = String(text).toLowerCase();
    for (const [name, re] of FIXTURE_WORDS) if (re.test(t)) return name;
    return FIXTURE_BY_TRADE[trade] || 'door';
  }

  // ---------- geometry ----------
  const G = { left: 60, right: 660, ground: 640, storey: 120, slab: 10, coreL: 320, coreR: 400 };
  const floorY = f => G.ground - G.storey * f;           // where things stand
  const ceilY = f => floorY(f) - G.storey + G.slab;      // underside of the slab above
  // flat A spans x 70..320 (outer wall to core); B is A mirrored about x = 360
  const mirror = x => 720 - x;

  function layout(kind) {
    if (kind === 'wide') {
      const rows = TRADES.map((t, i) => ({ trade: t, x: 770, y: 92 + i * 100, w: 210, h: 76 }));
      return { kind, w: 1000, h: 760, rows, sock: r => [r.x, r.y] };
    }
    const rows = TRADES.map((t, i) => ({ trade: t, x: 32 + (i % 3) * 224, y: i < 3 ? 806 : 912, w: 208, h: 82 }));
    return { kind, w: 720, h: 1010, rows, sock: r => [r.x + r.w / 2, r.y] };
  }

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, str, cls, extra) {
    const t = el('text', Object.assign({ x, y, class: cls }, extra || {}), parent);
    t.textContent = str;
    return t;
  }

  // fixtures in flat-A coordinates (x from the outer wall at 70), fy = floor line
  const FIXTURES = {
    shower(g, fy) {
      el('rect', { x: 74, y: fy - 22, width: 38, height: 22, rx: 6, class: 'fx-line' }, g);
      el('path', { d: `M84 ${fy - 22} V${fy - 86} H98 M94 ${fy - 86} v6`, class: 'fx-line' }, g);
      el('path', { d: `M88 ${fy - 78} h14 l-3 5 h-8 z`, class: 'fx-line' }, g);
      return [93, fy - 40];
    },
    basin(g, fy) {
      el('path', { d: `M118 ${fy - 46} h18 a9 9 0 0 1 -18 0 z`, class: 'fx-line' }, g);
      el('path', { d: `M127 ${fy - 37} V${fy}`, class: 'fx-line' }, g);
      el('path', { d: `M124 ${fy - 46} v-8 h8`, class: 'fx-line' }, g);
      el('rect', { x: 116, y: fy - 80, width: 22, height: 18, rx: 2, class: 'fx-line thin' }, g);
      return [127, fy - 46];
    },
    stove(g, fy) {
      el('rect', { x: 146, y: fy - 34, width: 28, height: 34, class: 'fx-line' }, g);
      el('rect', { x: 150, y: fy - 26, width: 20, height: 14, rx: 2, class: 'fx-line thin' }, g);
      el('path', { d: `M149 ${fy - 37} h8 M163 ${fy - 37} h8`, class: 'fx-line' }, g);
      return [160, fy - 30];
    },
    dishwasher(g, fy) {
      el('rect', { x: 176, y: fy - 34, width: 26, height: 34, class: 'fx-line' }, g);
      el('path', { d: `M176 ${fy - 27} h26 M184 ${fy - 31} h10`, class: 'fx-line thin' }, g);
      return [189, fy - 17];
    },
    cupboard(g, fy) {
      el('rect', { x: 146, y: fy - 92, width: 56, height: 26, class: 'fx-line' }, g);
      el('path', { d: `M174 ${fy - 92} v26 M170 ${fy - 82} v6 M178 ${fy - 82} v6`, class: 'fx-line thin' }, g);
      el('path', { d: `M144 ${fy - 34} H206`, class: 'fx-line' }, g); // worktop
      return [174, fy - 79];
    },
    fridge(g, fy) {
      el('rect', { x: 208, y: fy - 76, width: 26, height: 76, rx: 3, class: 'fx-line' }, g);
      el('path', { d: `M208 ${fy - 52} h26 M228 ${fy - 70} v10 M228 ${fy - 46} v12`, class: 'fx-line thin' }, g);
      return [221, fy - 40];
    },
    radiator(g, fy) {
      el('rect', { x: 246, y: fy - 28, width: 28, height: 18, rx: 2, class: 'fx-line' }, g);
      el('path', { d: `M253 ${fy - 28} v18 M260 ${fy - 28} v18 M267 ${fy - 28} v18`, class: 'fx-line thin' }, g);
      return [260, fy - 19];
    },
    socket(g, fy) {
      el('rect', { x: 250, y: fy - 60, width: 34, height: 20, rx: 2, class: 'fx-line' }, g); // TV
      el('path', { d: `M267 ${fy - 40} v5 M259 ${fy - 35} h16`, class: 'fx-line thin' }, g);
      el('rect', { x: 284, y: fy - 22, width: 8, height: 10, rx: 1, class: 'fx-line' }, g);
      el('path', { d: `M287 ${fy - 19} v4 M289 ${fy - 19} v4`, class: 'fx-line thin' }, g);
      return [288, fy - 17];
    },
    door(g, fy) {
      el('rect', { x: 298, y: fy - 50, width: 18, height: 50, class: 'fx-line' }, g);
      el('circle', { cx: 301, cy: fy - 25, r: 1.6, class: 'fx-fill' }, g);
      return [307, fy - 26];
    },
  };

  const B = {
    FLAT_IDS, TRADES, fixtureFor, svg: null, L: null, fixtures: {}, rows: {},

    render(svg, kind, flatInfo) {
      this.svg = svg;
      const L = this.L = layout(kind);
      svg.replaceChildren();
      svg.setAttribute('viewBox', `0 0 ${L.w} ${L.h}`);
      svg.dataset.layout = kind;
      const defs = el('defs', {}, svg);
      const hatch = el('pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
      el('path', { d: 'M0 0 V6', class: 'hatch-line' }, hatch);
      const earth = el('pattern', { id: 'earth', width: 14, height: 14, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-45)' }, defs);
      el('path', { d: 'M0 0 V14 M7 0 V5', class: 'hatch-line' }, earth);

      // ground, basement, walls, slabs
      const shell = el('g', { class: 'shell' }, svg);
      el('rect', { x: 8, y: G.ground + G.slab, width: L.w - 16, height: 80, fill: 'url(#earth)', class: 'earth' }, shell);
      el('rect', { x: G.left, y: G.ground + G.slab, width: G.right - G.left, height: 80, class: 'basement' }, shell);
      el('path', { d: `M8 ${G.ground} H${L.w - 8}`, class: 'ground-line' }, shell);
      text(shell, 84, G.ground + 38, 'PLANT ROOM', 'lbl-room');
      el('rect', { x: 210, y: G.ground + 26, width: 40, height: 50, rx: 4, class: 'fx-line' }, shell);
      el('path', { d: `M218 ${G.ground + 40} h24 M230 ${G.ground + 10} v16`, class: 'fx-line thin' }, shell);
      el('ellipse', { cx: 480, cy: G.ground + 52, rx: 40, ry: 22, class: 'fx-line' }, shell);
      el('path', { d: `M300 ${G.ground + 18} H600`, class: 'fx-line thin dash' }, shell);
      for (let f = 0; f <= 4; f++) {
        el('rect', { x: G.left, y: floorY(f), width: G.right - G.left, height: G.slab, fill: 'url(#hatch)', class: 'slab' }, shell);
      }
      el('rect', { x: G.left - 6, y: ceilY(4) - G.slab - 16, width: G.right - G.left + 12, height: G.slab + 16, fill: 'url(#hatch)', class: 'slab' }, shell);
      el('path', { d: `M${G.left - 6} ${ceilY(4) - G.slab - 16} v-10 M${G.right + 6} ${ceilY(4) - G.slab - 16} v-10`, class: 'wall-line' }, shell);
      el('rect', { x: 520, y: ceilY(4) - G.slab - 52, width: 54, height: 26, class: 'fx-line' }, shell); // roof tank
      el('path', { d: `M150 ${ceilY(4) - 26} v-34 m-12 8 h24 m-20 8 h16`, class: 'fx-line thin' }, shell); // aerial
      for (const [x0, w] of [[G.left, 10], [G.right - 10, 10], [G.coreL, 10], [G.coreR - 10, 10]]) {
        el('rect', { x: x0, y: ceilY(4) - G.slab, width: w, height: G.ground - ceilY(4) + G.slab, fill: 'url(#hatch)', class: 'wall' }, shell);
      }
      // stairs in the core
      const stairs = el('g', { class: 'stairs' }, shell);
      for (let f = 0; f <= 4; f++) {
        const y0 = floorY(f), y1 = ceilY(f) + 6, mid = (y0 + y1) / 2;
        el('path', { d: `M332 ${y0} L388 ${mid} M388 ${mid} L332 ${y1}`, class: 'stair-line' }, stairs);
      }
      text(shell, 360, ceilY(4) + 20, 'STAIR', 'lbl-room', { 'text-anchor': 'middle' });

      // the entrance door at ground level, in the core
      el('rect', { x: 346, y: G.ground - 56, width: 28, height: 56, class: 'fx-line' }, shell);

      // flats
      this.fixtures = {};
      const flats = el('g', { class: 'flats' }, svg);
      for (const id of FLAT_IDS) {
        const floor = id[0] === 'G' ? 0 : +id[0];
        const side = id[1];
        const fy = floorY(floor), cy = ceilY(floor);
        const info = (flatInfo && flatInfo[id]) || {};
        const g = el('g', {
          class: 'flat', id: 'flat-' + id, tabindex: 0, role: 'button', 'data-flat': id,
          'aria-label': 'Flat ' + id + (info.name ? ', ' + info.name + ': ' + info.summary : ''),
        }, flats);
        const x0 = side === 'A' ? 70 : 400;
        el('rect', { x: x0, y: cy, width: 250, height: fy - cy, class: 'flat-bg' }, g);
        const inner = el('g', side === 'B' ? { transform: 'matrix(-1 0 0 1 720 0)' } : {}, g);
        // partitions with door openings at floor level
        for (const px of [140, 240]) el('path', { d: `M${px} ${cy} V${fy - 40}`, class: 'partition' }, inner);
        this.fixtures[id] = {};
        for (const name of Object.keys(FIXTURES)) {
          const fg = el('g', { class: 'fixture', 'data-fx': name }, inner);
          let [fx, fyy] = FIXTURES[name](fg, fy);
          if (side === 'B') fx = mirror(fx);
          this.fixtures[id][name] = { g: fg, x: fx, y: fyy, floorY: fy, floor };
        }
        // labels (never mirrored)
        const lx = side === 'A' ? 312 : 408, anchor = side === 'A' ? 'end' : 'start';
        text(g, lx, cy + 30, id, 'lbl-flat', { 'text-anchor': anchor });
        if (info.first) text(g, lx, cy + 48, info.first, 'lbl-name', { 'text-anchor': anchor });
        const rx = side === 'A' ? [76, 146] : [mirror(140) + 6, mirror(240) + 6];
        text(g, rx[0], cy + 16, 'BATH', 'lbl-room');
        text(g, rx[1], cy + 16, 'KITCHEN', 'lbl-room');
        el('g', { class: 'pin' }, g);
      }

      // trade rail
      const rail = el('g', { class: 'rail' }, svg);
      if (kind === 'wide') {
        el('path', { d: `M690 ${G.ground} V40`, class: 'riser' }, rail);
        text(rail, 770, 40, 'TRADES ON CALL', 'lbl-rail');
      } else {
        text(rail, 32, 768, 'TRADES ON CALL · SAMPLE VENDORS', 'lbl-rail');
      }
      this.rows = {};
      for (const r of L.rows) {
        const g = el('g', { class: 'trade', 'data-trade': r.trade }, rail);
        el('rect', { x: r.x, y: r.y - (kind === 'wide' ? r.h / 2 : 0), width: r.w, height: r.h, rx: 4, class: 'trade-box' }, g);
        const ty = kind === 'wide' ? r.y - 6 : r.y + 36;
        text(g, r.x + 16, ty, TRADE_NAMES[r.trade], 'lbl-trade');
        const v = text(g, r.x + 16, ty + (kind === 'wide' ? 22 : 28), '', 'lbl-vendor');
        const [sx, sy] = L.sock(r);
        el('circle', { cx: sx, cy: sy, r: 5, class: 'socket' }, g);
        el('circle', { cx: r.x + r.w - 20, cy: kind === 'wide' ? r.y - 12 : r.y + 26, r: 6, class: 'lamp' }, g);
        this.rows[r.trade] = { g, vendor: v, row: r };
      }
      if (kind === 'wide') {
        const tb = el('g', { class: 'titleblock' }, svg);
        el('rect', { x: 700, y: 664, width: 280, height: 76, class: 'tb-box' }, tb);
        el('path', { d: 'M700 690 H980 M700 715 H980', class: 'tb-line' }, tb);
        text(tb, 712, 682, 'ALDER COURT · SECTION A–A', 'lbl-tb');
        text(tb, 712, 707, 'FICTIONAL BUILDING · SAMPLE DATA', 'lbl-tb');
        text(tb, 712, 732, 'MAINTENANCE DESK · YUKI WORKS', 'lbl-tb');
      }
      this.routeLayer = el('g', { class: 'routes' }, svg);
      this.fxLayer = el('g', { class: 'fx-layer' }, svg);
    },

    path(flatId, fixture, trade) {
      const f = this.fixtures[flatId][fixture];
      const r = this.rows[trade].row;
      const [tx, ty] = this.L.sock(r);
      const y0 = f.floorY - 6;
      const pts = [[f.x, f.y], [f.x, y0], [690, y0]];
      if (this.L.kind === 'wide') {
        const d = ty - y0, s = Math.sign(d) || 1;
        if (Math.abs(d) <= 45) pts.push([690 + Math.abs(d), ty]);
        else pts.push([690, ty - s * 45], [735, ty]);
        pts.push([tx, ty]);
      } else {
        const lane = r.y < 900 ? 786 : 892;
        pts.push([690, lane], [tx, lane], [tx, ty]);
      }
      return 'M' + pts.map(p => p.join(' ')).join(' L');
    },

    clearActive() {
      this.svg.querySelectorAll('.flat.is-active').forEach(n => n.classList.remove('is-active'));
      this.svg.querySelectorAll('.fixture.is-hot').forEach(n => n.classList.remove('is-hot'));
      this.svg.querySelectorAll('.trade.is-on').forEach(n => n.classList.remove('is-on', 'u-emergency', 'u-urgent', 'u-routine'));
      this.routeLayer.replaceChildren();
      this.fxLayer.replaceChildren();
    },

    select(flatId) {
      this.svg.querySelectorAll('.flat.is-selected').forEach(n => n.classList.remove('is-selected'));
      const g = this.svg.querySelector('#flat-' + flatId);
      if (g) g.classList.add('is-selected');
    },

    light(flatId, fixture, urgency) {
      this.clearActive();
      const g = this.svg.querySelector('#flat-' + flatId);
      g.classList.add('is-active');
      g.dataset.u = urgency || '';
      const f = this.fixtures[flatId][fixture];
      f.g.classList.add('is-hot');
      el('circle', { cx: f.x, cy: f.y, r: 16, class: 'ping' }, this.fxLayer);
      el('circle', { cx: f.x, cy: f.y, r: 16, class: 'ping ping--late' }, this.fxLayer);
    },

    drip(flatId) {
      const f = this.fixtures[flatId].basin;
      if (!f || f.floor === 0) return;
      for (let i = 0; i < 3; i++) {
        el('path', { d: `M${f.x - 8 + i * 8} ${f.floorY + 12} q3 6 0 9 q-3 -3 0 -9z`, class: 'drop', style: `animation-delay:${i * 260}ms` }, this.fxLayer);
      }
    },

    stamp(flatId, label, urgency) {
      const g = this.svg.querySelector('#flat-' + flatId);
      const side = flatId[1];
      const bg = g.querySelector('.flat-bg');
      const x = +bg.getAttribute('x') + (side === 'A' ? 138 : 112), y = +bg.getAttribute('y') + 26;
      const s = el('g', { class: 'mini-stamp u-' + urgency, transform: `translate(${x} ${y}) rotate(-6)` }, this.fxLayer);
      el('rect', { x: -58, y: -14, width: 116, height: 26, rx: 3, class: 'ms-box' }, s);
      text(s, 0, 5, label.toUpperCase(), 'ms-text', { 'text-anchor': 'middle' });
    },

    // draws the line and moves the job along it; resolves when it arrives
    dispatch(flatId, fixture, trade, urgency, ms) {
      const d = this.path(flatId, fixture, trade);
      const line = el('path', { d, class: 'route u-' + urgency }, this.routeLayer);
      const dot = el('circle', { r: 8, class: 'job u-' + urgency }, this.routeLayer);
      const len = line.getTotalLength();
      line.style.strokeDasharray = len;
      line.style.strokeDashoffset = len;
      const row = this.rows[trade];
      return new Promise(resolve => {
        const finish = () => {
          line.style.strokeDashoffset = 0;
          const end = line.getPointAtLength(len);
          dot.setAttribute('cx', end.x); dot.setAttribute('cy', end.y);
          if (line.isConnected) row.g.classList.add('is-on', 'u-' + urgency); // a newer run may have cleared this one
          resolve();
        };
        if (!ms) return finish();
        const t0 = performance.now();
        const step = now => {
          const k = Math.min(1, (now - t0) / ms);
          const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          line.style.strokeDashoffset = len * (1 - e);
          const p = line.getPointAtLength(len * e);
          dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
          if (k < 1) requestAnimationFrame(step); else finish();
        };
        requestAnimationFrame(step);
      });
    },

    // the phone rail is narrow and already says sample vendors, so it drops the prefix
    setVendor(trade, name) { this.rows[trade].vendor.textContent = this.L.kind === 'phone' ? name.replace(/^Sample /, '') : name; },

    // a finished job leaves a coloured dot beside the flat number
    pin(flatId, urgency) {
      const g = this.svg.querySelector('#flat-' + flatId);
      const pin = g.querySelector('.pin');
      pin.replaceChildren();
      // sits just outside the flat number, whatever size the layout draws it at
      const b = g.querySelector('.lbl-flat').getBBox();
      const x = flatId[1] === 'A' ? b.x - 9 : b.x + b.width + 9;
      pin.setAttribute('class', 'pin u-' + urgency);
      el('circle', { cx: x, cy: b.y + b.height / 2, r: 6, class: 'pin-dot' }, pin);
    },

    restore(state) {
      // re-apply pins and vendors after a re-render (layout change)
      for (const [flat, u] of Object.entries(state.pins)) this.pin(flat, u);
      for (const [trade, name] of Object.entries(state.vendors)) this.setVendor(trade, name);
    },
  };
  window.Building = B;
})();
