/* NƏRDAX müştəri tətbiqi (Android WebView / brauzer). Qaydalar və AI: engine.bundle.js (serverlə eyni kod). */
(() => {
  'use strict';
  const { E, AI } = window.Nerdax;
  const CFG = Object.assign({ server: 'ws://localhost:8080', firebase: null }, window.NERDAX || {});
  const LANGS = { az: 'Azərbaycan', en: 'English', ru: 'Русский', tr: 'Türkçe' };
  const COUNTRIES = ['AZ', 'TR', 'RU', 'GE', 'KZ', 'UZ', 'UA', 'BY', 'IR', 'DE', 'FR', 'GB', 'US', 'NL', 'SE', 'AE', 'SA', 'IT', 'ES', 'PL', 'CA', 'KG', 'TM', 'TJ', 'AM', 'MD'];
  const PRESETS = ['hello', 'good_luck', 'nice_move', 'well_played', 'thanks', 'hurry', 'oops', 'rematch'];
  const EMOJIS = ['😀', '😂', '😎', '😮', '😡', '👍', '👏', '🤝'];

  // ───────── Yaddaş, dil, mövzu ─────────
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('nerdax.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('nerdax.' + k, JSON.stringify(v)); } catch { /* */ } },
  };
  const S = { lang: LS.get('lang', 'az'), theme: LS.get('theme', 'auto'), sound: LS.get('sound', true), level: LS.get('level', 'medium'), profile: null, net: null, ctl: null, voice: null, friends: { friends: [], incoming: [], outgoing: [] }, friendResults: null };
  const t = (k, vars) => {
    let s = (I18N[S.lang] && I18N[S.lang][k]) || I18N.en[k] || k;
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace('{' + a + '}', b);
    return s;
  };
  function applyTheme() {
    if (S.theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = S.theme;
    document.documentElement.lang = S.lang;
  }
  const flag = (cc) => (cc && /^[A-Za-z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '🏳️');
  const countryName = (cc) => { try { return new Intl.DisplayNames([S.lang], { type: 'region' }).of(cc) || cc; } catch { return cc; } };

  // ───────── DOM köməkçiləri (mətn həmişə textContent ilə: XSS yoxdur) ─────────
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) { if (c == null || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
    return el;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    for (const c of kids.flat()) if (c) el.append(c);
    return el;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let toastTimer;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }
  function openSheet(title, content, opts = {}) {
    const root = document.getElementById('modal-root');
    const sheet = h('div', { class: 'sheet' + (opts.center ? ' center' : '') }, title ? h('h2', {}, title) : null, content);
    const ov = h('div', { class: 'overlay' + (opts.center ? ' center' : '') }, sheet);
    const api = { el: sheet, close() { ov.remove(); if (opts.onClose) opts.onClose(); } };
    if (opts.dismiss !== false) ov.addEventListener('click', (e) => { if (e.target === ov) api.close(); });
    root.append(ov);
    return api;
  }
  async function copyText(s) {
    try { await navigator.clipboard.writeText(s); toast(t('copied')); } catch { toast(s); }
  }

  // ───────── Səs effektləri ─────────
  let ac;
  function beep(f, d, type = 'sine', vol = 0.07, when = 0) {
    if (!S.sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + when;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + d);
    } catch { /* */ }
  }
  const sfx = {
    move: () => beep(520, 0.07, 'triangle'),
    dice: () => { for (let i = 0; i < 5; i++) beep(160 + Math.random() * 220, 0.05, 'square', 0.035, i * 0.07); },
    win: () => [523, 659, 784].forEach((f, i) => beep(f, 0.25, 'sine', 0.08, i * 0.15)),
    lose: () => [392, 330, 262].forEach((f, i) => beep(f, 0.25, 'sine', 0.08, i * 0.15)),
    msg: () => beep(880, 0.08),
  };

  // ═════════════════ TAXTA (SVG, 3D görünüş CSS ilə) ═════════════════
  // Oyunçu öz koordinatını görür: 0 = öz başı (sol-aşağı), 0..11 sol sütun aşağıdan yuxarı,
  // 12..23 sağ sütun yuxarıdan aşağı, ev = 18..23 (sağ-aşağı). Rəqibin q koordinatı mənim (q+12)%24 nöqtəmdir.
  const TOP = 40, SLOT = 50, R = 19;
  const slotOf = (v) => (v < 12 ? { left: true, r: v } : { left: false, r: 23 - v });
  const cyOf = (r) => TOP + 600 - SLOT * r - SLOT / 2;
  function checkerPos(v, i, n) {
    const { left, r } = slotOf(v);
    const step = n > 1 ? Math.min(40, 100 / (n - 1)) : 0;
    return { x: left ? 34 + i * step : 326 - i * step, y: cyOf(r) };
  }
  function triPoints(v) {
    const { left, r } = slotOf(v), y = cyOf(r);
    return left ? `12,${y - 24} 12,${y + 24} 150,${y}` : `348,${y - 24} 348,${y + 24} 210,${y}`;
  }
  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

  // Hal dəyişikliyindən tək bir gedişi tapır (animasiya üçün)
  function diffMove(prev, next) {
    for (const p of ['w', 'b']) {
      let from = -1, to = -1, bad = false;
      for (let i = 0; i < 24; i++) {
        const d = next.pos[p][i] - prev.pos[p][i];
        if (d === -1) { if (from >= 0) bad = true; from = i; } else if (d === 1) { if (to >= 0) bad = true; to = i; } else if (d !== 0) bad = true;
      }
      const offD = next.off[p] - prev.off[p];
      if (bad) continue;
      if (from >= 0 && to >= 0 && offD === 0) return { p, from, to };
      if (from >= 0 && to < 0 && offD === 1) return { p, from, to: 24 };
    }
    return null;
  }

  class BoardView {
    constructor(container, handlers) {
      this.h = handlers; this.me = 'w'; this.state = null; this.legal = []; this.sel = null; this.q = Promise.resolve(); this.gen = 0;
      this.root = h('div', { class: 'board3d' });
      this.svg = sv('svg', { viewBox: '0 0 360 700', preserveAspectRatio: 'xMidYMid meet' });
      this.dice = h('div', { class: 'dice' });
      this.root.append(this.svg, this.dice);
      container.append(this.root);
      this.svg.addEventListener('click', (e) => {
        const el = e.target.closest('[data-v],[data-off]');
        if (!el) return;
        if (el.dataset.off !== undefined) this.tapTarget(24); else this.tapPoint(+el.dataset.v);
      });
    }
    mineAt(st, v) { return st.pos[this.me][v]; }
    oppAt(st, v) { return st.pos[E.other(this.me)][(v + 12) % 24]; }

    draw(st) {
      const svg = this.svg, me = this.me, op = E.other(me);
      svg.textContent = '';
      const stop = (o, c) => sv('stop', { offset: o, style: `stop-color:${c}` });
      svg.append(sv('defs', {},
        sv('linearGradient', { id: 'gw', x1: 0, y1: 0, x2: 1, y2: 1 }, stop('0%', 'var(--wood1)'), stop('100%', 'var(--wood3)')),
        sv('radialGradient', { id: 'cw', cx: '35%', cy: '30%', r: '75%' }, stop('0%', '#fffdf6'), stop('70%', '#e3d6bb'), stop('100%', '#b8a781')),
        sv('radialGradient', { id: 'cb', cx: '35%', cy: '30%', r: '75%' }, stop('0%', '#8a6a52'), stop('60%', '#3c2618'), stop('100%', '#1b0f08')),
      ));
      svg.append(sv('rect', { x: 2, y: 34, width: 356, height: 612, rx: 16, fill: 'url(#gw)' }));
      svg.append(sv('rect', { x: 8, y: TOP, width: 344, height: 600, rx: 8, style: 'fill:var(--felt)' }));
      svg.append(sv('rect', { x: 150, y: TOP, width: 60, height: 600, style: 'fill:var(--wood2)' }));
      for (let v = 0; v < 24; v++) svg.append(sv('polygon', { points: triPoints(v), style: `fill:var(--tri-${(v + slotOf(v).left) % 2 ? 'a' : 'b'})`, opacity: 0.92 }));

      const colorId = (p) => (p === 'w' ? 'url(#cw)' : 'url(#cb)');
      const stroke = (p) => (p === 'w' ? '#8d7d58' : '#000');
      const stack = (v, n, p) => {
        for (let i = 0; i < n; i++) {
          const { x, y } = checkerPos(v, i, n);
          svg.append(sv('circle', { cx: x + 1.5, cy: y + 3, r: R, fill: 'rgba(0,0,0,.35)', 'pointer-events': 'none' }));
          svg.append(sv('circle', { cx: x, cy: y, r: R, fill: colorId(p), stroke: stroke(p), 'stroke-width': 1.2, 'pointer-events': 'none' }));
          svg.append(sv('circle', { cx: x, cy: y, r: R - 6, fill: 'none', stroke: p === 'w' ? 'rgba(120,100,60,.35)' : 'rgba(255,255,255,.12)', 'pointer-events': 'none' }));
        }
        if (n >= 5) {
          const { x, y } = checkerPos(v, n - 1, n);
          const tx = sv('text', { x, y: y + 5, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 800, fill: p === 'w' ? '#3c2a14' : '#f4e9d8', 'pointer-events': 'none' });
          tx.textContent = String(n); svg.append(tx);
        }
      };
      for (let v = 0; v < 24; v++) { stack(v, this.mineAt(st, v), me); stack(v, this.oppAt(st, v), op); }

      // Çıxarılmış daşlar
      const trays = (p, y, hgt, act) => {
        const z = sv('rect', { x: 90, y, width: 180, height: hgt, rx: 10, class: 'off-zone' + (act ? ' active' : '') });
        if (act) z.setAttribute('data-off', '1');
        svg.append(z);
        for (let i = 0; i < st.off[p]; i++) svg.append(sv('rect', { x: 98 + i * 11, y: y + hgt / 2 - 11, width: 8, height: 22, rx: 3, fill: colorId(p), stroke: stroke(p), 'pointer-events': 'none' }));
      };
      const myLegal = this.canAct() ? this.legal : [];
      const offTargets = this.sel !== null && myLegal.some((m) => m.from === this.sel && m.to === 24);
      trays(op, 2, 30, false);
      trays(me, 650, 44, offTargets);
      if (offTargets) svg.querySelector('.off-zone.active').setAttribute('data-off', '1');

      // İşıqlandırma
      if (this.sel === null) {
        for (const v of new Set(myLegal.map((m) => m.from))) {
          const n = this.mineAt(st, v), { x, y } = checkerPos(v, n - 1, n);
          svg.append(sv('circle', { cx: x, cy: y, r: R + 3, class: 'movable', 'pointer-events': 'none' }));
        }
      } else {
        const n = this.mineAt(st, this.sel), { x, y } = checkerPos(this.sel, n - 1, n);
        svg.append(sv('circle', { cx: x, cy: y, r: R + 3, class: 'sel-ring', 'pointer-events': 'none' }));
        for (const m of myLegal.filter((q) => q.from === this.sel && q.to < 24)) {
          const k = this.mineAt(st, m.to), pos = checkerPos(m.to, k, k + 1);
          svg.append(sv('circle', { cx: pos.x, cy: pos.y, r: R, class: 'target', 'pointer-events': 'none' }));
        }
      }
      // Toxunma sahələri (ən üstdə)
      for (let v = 0; v < 24; v++) svg.append(sv('polygon', { points: triPoints(v), class: 'hit', 'data-v': v }));
    }

    canAct() { return !!(this.state && this.state.phase === 'move' && this.state.turn === this.me && this.h.canAct()); }

    tapPoint(v) {
      if (!this.canAct()) return;
      if (this.sel !== null && this.tapTarget(v, true)) return;
      if (this.sel === v) this.sel = null;
      else if (this.legal.some((m) => m.from === v)) this.sel = v;
      else this.sel = null;
      this.draw(this.state);
    }
    tapTarget(to, fromPoint) {
      if (!this.canAct() || this.sel === null) return false;
      const mv = this.legal.filter((m) => m.from === this.sel && m.to === to).sort((a, b) => a.die - b.die)[0];
      if (!mv) return false;
      this.sel = null; this.legal = [];
      this.draw(this.state);
      this.h.onMove({ from: mv.from, die: mv.die });
      return true;
    }

    update(next, legal, me) {
      const g = ++this.gen;
      this.q = this.q.then(() => this._update(next, legal, me, g)).catch((e) => console.error(e));
    }
    async _update(next, legal, me, g) {
      this.me = me; this.sel = null; this.legal = [];
      const prev = this.state;
      if (prev) {
        const mv = diffMove(prev, next);
        if (mv && g) await this._animate(prev, mv);
        const rolled = prev.phase === 'roll' && (next.phase === 'move' || next.passed) && (next.dice.length || next.passedDice);
        if (rolled) { this.drawDice(next, true); await sleep(600); }
      }
      this.state = next; this.legal = legal || [];
      this.draw(next); this.drawDice(next, false);
    }

    async _animate(prev, mv) {
      const me = this.me;
      const tmp = JSON.parse(JSON.stringify(prev));
      tmp.pos[mv.p][mv.from]--;
      const toV = (p, c) => (p === me ? c : (c + 12) % 24);
      const fromV = toV(mv.p, mv.from);
      const cnt = (st, p, v) => (p === me ? st.pos[me][v] : st.pos[p][(v + 12) % 24]);
      const n0 = cnt(prev, mv.p, fromV);
      const a = checkerPos(fromV, n0 - 1, n0);
      let b;
      if (mv.to === 24) b = { x: 180, y: mv.p === me ? 672 : 17 };
      else { const tv = toV(mv.p, mv.to), k = cnt(tmp, mv.p, tv); b = checkerPos(tv, k, k + 1); }
      this.draw(tmp);
      const ghost = sv('circle', { cx: a.x, cy: a.y, r: R, fill: mv.p === 'w' ? 'url(#cw)' : 'url(#cb)', stroke: mv.p === 'w' ? '#8d7d58' : '#000', 'pointer-events': 'none' });
      ghost.style.transformBox = 'fill-box'; ghost.style.transformOrigin = 'center';
      this.svg.append(ghost);
      sfx.move();
      const dx = b.x - a.x, dy = b.y - a.y;
      try {
        await ghost.animate([
          { transform: 'translate(0px,0px) scale(1)' },
          { transform: `translate(${dx / 2}px,${dy / 2}px) scale(1.25)`, offset: 0.5 },
          { transform: `translate(${dx}px,${dy}px) scale(1)` },
        ], { duration: 300, easing: 'ease-in-out', fill: 'forwards' }).finished;
      } catch { /* */ }
      ghost.remove();
    }

    drawDice(st, animate) {
      const vals = st.passed && st.passedDice ? st.passedDice : st.dice;
      this.dice.textContent = '';
      if (!vals || !vals.length) return;
      const roller = st.passed ? E.other(st.turn) : st.turn;
      const dbl = vals[0] === vals[1];
      const els = vals.map((v, i) => {
        const used = st.passed || (dbl ? st.remaining.length === 0 : !st.remaining.includes(v));
        const die = h('div', { class: 'die' + (roller === 'b' ? ' dark' : '') + (used ? ' used' : '') + (animate ? ' rolling' : '') },
          ...Array.from({ length: 9 }, () => h('i')));
        if (dbl && i === 0 && !st.passed && st.remaining.length > 0) die.append(h('span', { class: 'times' }, '×' + st.remaining.length));
        const face = (n) => die.querySelectorAll('i').forEach((p, k) => p.classList.toggle('on', PIPS[n].includes(k)));
        face(v);
        if (animate) {
          let k = 0;
          const iv = setInterval(() => { face(1 + Math.floor(Math.random() * 6)); if (++k > 6) { clearInterval(iv); face(v); } }, 80);
        }
        return die;
      });
      this.dice.append(...els);
      if (animate) sfx.dice();
    }
  }

  // ═════════════════ KONTROLLERLƏR ═════════════════
  class LocalController {
    constructor(level) {
      this.mode = 'ai'; this.level = level; this.me = Math.random() < 0.5 ? 'w' : 'b';
      this.state = E.newGame(); this.legal = []; this.over = false; this.plan = null; this.timer = null;
      this.opp = { name: '🤖 ' + t(level), country: null, rating: null };
    }
    start() { this.emit(); this.schedule(); }
    emit() { this.legal = this.state.phase === 'move' ? E.legalMoves(this.state) : []; if (this.ui) this.ui.update(); }
    canAct() { return !this.over; }
    roll() {
      if (this.over || this.state.phase !== 'roll' || this.state.turn !== this.me) return;
      this.state = E.roll(this.state); this.emit(); this.after();
    }
    move(m) {
      if (this.over) return;
      try { this.state = E.play(this.state, m); } catch { return; }
      this.emit(); this.after();
    }
    after() {
      if (this.state.phase === 'over') { this.over = true; this.ui.showResult({ win: this.state.winner === this.me, points: this.state.points }); return; }
      this.schedule();
    }
    schedule() {
      clearTimeout(this.timer);
      if (this.over || this.state.turn === this.me) return;
      this.timer = setTimeout(() => this.aiStep(), this.state.phase === 'roll' ? 800 : 650);
    }
    aiStep() {
      const s = this.state;
      if (this.over || s.turn === this.me) return;
      if (s.phase === 'roll') { this.plan = null; this.state = E.roll(s); this.emit(); this.after(); return; }
      if (!this.plan || !this.plan.length) this.plan = AI.chooseTurn(s, this.level);
      const m = this.plan.shift();
      this.state = E.play(s, m); this.emit(); this.after();
    }
    resign() { this.over = true; clearTimeout(this.timer); }
    destroy() { this.over = true; clearTimeout(this.timer); }
  }

  class OnlineController {
    constructor() { this.mode = 'online'; this.me = 'w'; this.state = null; this.legal = []; this.opp = null; this.over = false; this.roomId = null; this.banner = null; }
    canAct() { return !this.over && !!S.net && S.net.ready; }
    roll() { S.net.send({ type: 'roll' }); }
    move(m) { S.net.send({ type: 'move', from: m.from, die: m.die }); }
    resign() { S.net.send({ type: 'resign' }); }
    destroy() { this.over = true; }
  }

  // ═════════════════ OYUN EKRANI ═════════════════
  const Game = {
    open(ctl) {
      if (S.ctl && S.ctl !== ctl && S.ctl.destroy) S.ctl.destroy();
      S.ctl = ctl; ctl.ui = this;
      this.statusOverride = null;
      document.getElementById('home').classList.add('hidden');
      const g = document.getElementById('game');
      g.classList.remove('hidden'); g.textContent = '';
      this.oppBar = h('div', { class: 'pbar' });
      this.meBar = h('div', { class: 'pbar' });
      this.statusEl = h('div', { class: 'status' });
      this.rollBtn = h('button', { class: 'roll-btn hidden', onclick: () => ctl.roll() }, t('roll'));
      const wrap = h('div', { class: 'board-wrap' });
      this.board = new BoardView(wrap, { canAct: () => ctl.canAct(), onMove: (m) => ctl.move(m) });
      const menuBtn = h('button', { class: 'icon-btn', onclick: () => this.menu() }, '☰');
      const chatBtn = ctl.mode === 'online' ? h('button', { class: 'icon-btn', onclick: () => this.chatSheet() }, '💬') : null;
      const voiceBtn = ctl.mode === 'online' ? h('button', { class: 'icon-btn' + (S.voice && S.voice.active ? ' on' : ''), id: 'voice-btn', 'aria-label': t('voice'), onclick: onVoiceButton }, '🎙️') : null;
      this.topRow = h('div', { style: 'display:flex;align-items:center;gap:6px' }, this.oppBar, voiceBtn, chatBtn, menuBtn);
      this.oppBar.style.flex = '1';
      g.append(this.topRow, wrap, this.statusEl, h('div', { class: 'bottom' }, this.meBar, this.rollBtn));
      this.bannerEl = null;
      if (ctl.start) ctl.start(); else this.update();
    },
    pinfo(p, info, offN, isMe) {
      const sub = [info && info.country ? flag(info.country) : null, info && info.rating != null ? `⭐ ${info.rating}` : null, `${t('off')}: ${offN}/15`].filter(Boolean).join('  ·  ');
      return [h('div', { class: 'avatar' }, p === 'w' ? '⚪' : '⚫'), h('div', { class: 'pinfo' }, h('div', { class: 'pname' }, isMe ? (S.profile ? S.profile.name : t('you')) : (info && info.name) || t('opponent')), h('div', { class: 'psub' }, sub))];
    },
    update() {
      const ctl = S.ctl; if (!ctl || !ctl.state) return;
      const st = ctl.state, me = ctl.me, op = E.other(me);
      this.board.update(JSON.parse(JSON.stringify(st)), ctl.legal, me);
      const mineInfo = S.profile ? { country: S.profile.country, rating: S.profile.rating } : null;
      this.oppBar.replaceChildren(...this.pinfo(op, ctl.opp, st.off[op], false));
      this.meBar.replaceChildren(...this.pinfo(me, mineInfo, st.off[me], true));
      const myTurn = st.phase !== 'over' && st.turn === me;
      this.meBar.classList.toggle('turn-glow', myTurn);
      this.oppBar.classList.toggle('turn-glow', st.phase !== 'over' && !myTurn);
      this.rollBtn.classList.toggle('hidden', !(st.phase === 'roll' && myTurn && !ctl.over));
      let text = st.phase === 'over' ? '' : myTurn ? t('your_turn') : t('opp_turn');
      if (st.passed) { text = t('no_moves'); }
      this.statusEl.textContent = text;
    },
    setBanner(msg) {
      if (this.bannerEl) { this.bannerEl.remove(); this.bannerEl = null; }
      if (msg) { this.bannerEl = h('div', { class: 'banner' }, msg); document.getElementById('game').append(this.bannerEl); }
    },
    bubble(text, mine) {
      const b = h('div', { class: 'bubble' + (mine ? ' me' : '') }, text);
      document.getElementById('game').append(b);
      setTimeout(() => b.remove(), 3500);
    },
    menu() {
      const sh = openSheet(null, h('div', { class: 'stack' },
        h('button', { class: 'btn danger', onclick: () => { sh.close(); this.confirmResign(); } }, h('span', { class: 'ic' }, '🏳️'), t('resign')),
        h('button', { class: 'btn', onclick: () => sh.close() }, t('close'))));
    },
    confirmResign() {
      const sh = openSheet(t('resign_confirm'), h('div', { class: 'row' },
        h('button', { class: 'btn small danger seg', onclick: () => { sh.close(); this.doResign(); } }, t('yes')),
        h('button', { class: 'btn small seg', onclick: () => sh.close() }, t('no'))), { center: true });
    },
    doResign() {
      const ctl = S.ctl;
      if (ctl.mode === 'online') ctl.resign();
      else { ctl.resign(); goHome(); }
    },
    chatSheet() {
      const send = (m) => { if (S.net.send(Object.assign({ type: 'chat' }, m))) { this.bubble(m.kind === 'preset' ? t('msg_' + m.id) : m.kind === 'emoji' ? m.id : m.text, true); sh.close(); } };
      const input = h('input', { maxlength: 200, placeholder: t('type_msg') });
      const go = () => { const v = input.value.trim(); if (v) send({ kind: 'text', text: v }); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      const sh = openSheet(t('chat'), h('div', {},
        h('div', { class: 'chat-grid' }, PRESETS.map((id) => h('button', { class: 'btn small', onclick: () => send({ kind: 'preset', id }) }, t('msg_' + id)))),
        h('div', { class: 'emoji-row' }, EMOJIS.map((e) => h('button', { onclick: () => send({ kind: 'emoji', id: e }) }, e))),
        h('div', { class: 'send-row' }, input, h('button', { class: 'btn small primary', onclick: go }, t('send')))));
    },
    showResult(r) {
      this.statusEl.textContent = '';
      this.rollBtn.classList.add('hidden');
      (r.win ? sfx.win : sfx.lose)();
      const lines = [h('div', { class: 'big' }, r.win ? '🏆 ' + t('you_win') : t('you_lose'))];
      if (r.points === 2) lines.push(h('div', { class: 'muted' }, t('mars')));
      if (r.reason === 'resign') lines.push(h('div', { class: 'muted' }, r.win ? t('reason_resign') : t('reason_resign_me')));
      if (r.reason === 'disconnect') lines.push(h('div', { class: 'muted' }, t('reason_disconnect')));
      if (r.rating) lines.push(h('div', { class: 'muted' }, `${t('rating')}: ${r.rating[0]} → ${r.rating[1]} (${r.rating[1] - r.rating[0] >= 0 ? '+' : ''}${r.rating[1] - r.rating[0]})`));
      const again = S.ctl && S.ctl.mode === 'ai'
        ? h('button', { class: 'btn primary', onclick: () => { sh.close(); startAI(S.ctl.level); } }, h('span', { class: 'ic' }, '🔁'), t('play_again')) : null;
      const sh = openSheet(null, h('div', { class: 'stack' }, ...lines, again, h('button', { class: 'btn', onclick: () => { sh.close(); goHome(); } }, h('span', { class: 'ic' }, '🏠'), t('home'))), { center: true, dismiss: false });
    },
  };

  function goHome() {
    if (S.ctl && S.ctl.destroy) S.ctl.destroy();
    S.ctl = null;
    document.getElementById('game').classList.add('hidden');
    document.getElementById('home').classList.remove('hidden');
    renderHome();
  }
  function startAI(level) { LS.set('level', level); S.level = level; Game.open(new LocalController(level)); }

  // ═════════════════ ANA SƏHİFƏ ═════════════════
  function renderHome() {
    const el = document.getElementById('home');
    const online = !!(S.net && S.net.ready);
    el.replaceChildren(
      h('div', { class: 'home-top' },
        h('div', { class: 'chip dot' + (online ? ' on' : '') }, S.profile ? `${flag(S.profile.country)} ${S.profile.name} · ⭐ ${S.profile.rating}` : t('tagline')),
        h('div', { class: 'right' },
          S.voice && S.voice.active ? h('button', { class: 'icon-btn on', 'aria-label': t('voice'), onclick: voiceSheet }, '🎙️') : null,
          h('button', { class: 'icon-btn', 'aria-label': t('settings'), onclick: showSettings }, '⚙️'))),
      h('div', { class: 'logo' }, h('h1', {}, 'NƏRDAX'), h('p', {}, t('tagline'))),
      h('div', { class: 'menu' },
        h('button', { class: 'btn primary', onclick: playOnline }, h('span', { class: 'ic' }, '🌍'), t('play_online')),
        h('button', { class: 'btn', onclick: showFriends }, h('span', { class: 'ic' }, '👥'), t('friends'),
          S.friends.incoming.length ? h('span', { class: 'badge' }, S.friends.incoming.length) : null),
        h('button', { class: 'btn', onclick: showFriend }, h('span', { class: 'ic' }, '🤝'), t('play_friend')),
        h('button', { class: 'btn', onclick: showVoiceRoom }, h('span', { class: 'ic' }, '🎙️'), t('voice_room')),
        h('button', { class: 'btn', onclick: showAI }, h('span', { class: 'ic' }, '🤖'), t('play_ai'))));
  }

  function showAI() {
    let level = S.level;
    const segs = ['easy', 'medium', 'hard'].map((l) => h('button', { class: 'seg' + (l === level ? ' on' : ''), onclick: () => { level = l; segs.forEach((s, i) => s.classList.toggle('on', ['easy', 'medium', 'hard'][i] === l)); } }, t(l)));
    const sh = openSheet(t('play_ai'), h('div', {}, h('label', { class: 'f' }, t('difficulty')), h('div', { class: 'row' }, segs),
      h('button', { class: 'btn primary', style: 'width:100%;justify-content:center', onclick: () => { sh.close(); startAI(level); } }, t('play_ai'))));
  }

  function showSettings() {
    const body = h('div', {});
    const build = () => {
      body.replaceChildren(
        h('label', { class: 'f' }, t('language')),
        h('div', { class: 'row' }, Object.entries(LANGS).map(([k, n]) => h('button', { class: 'seg' + (S.lang === k ? ' on' : ''), onclick: () => { S.lang = k; LS.set('lang', k); applyTheme(); renderHome(); sh.close(); showSettings(); } }, n))),
        h('label', { class: 'f' }, t('theme')),
        h('div', { class: 'row' }, ['auto', 'light', 'dark'].map((k) => h('button', { class: 'seg' + (S.theme === k ? ' on' : ''), onclick: () => { S.theme = k; LS.set('theme', k); applyTheme(); build(); } }, t('theme_' + k)))),
        h('label', { class: 'f' }, t('sound')),
        h('div', { class: 'row' }, [true, false].map((v) => h('button', { class: 'seg' + (S.sound === v ? ' on' : ''), onclick: () => { S.sound = v; LS.set('sound', v); build(); } }, v ? '🔊' : '🔇'))),
        profileSection());
    };
    const profileSection = () => {
      if (!S.profile) {
        return h('button', { class: 'btn', style: 'width:100%', onclick: async () => { sh.close(); if (await ensureOnline()) showSettings(); } }, h('span', { class: 'ic' }, '👤'), CFG.firebase ? t('login_google') : t('dev_name'));
      }
      const name = h('input', { value: S.profile.name, maxlength: 20 });
      const sel = h('select', {}, COUNTRIES.map((c) => h('option', { value: c, selected: c === S.profile.country }, `${flag(c)} ${countryName(c)}`)));
      return h('div', {},
        h('label', { class: 'f' }, t('name')), name,
        h('label', { class: 'f' }, t('country')), sel,
        h('button', { class: 'btn small primary', style: 'margin-top:12px', onclick: () => S.net.send({ type: 'set_profile', name: name.value, country: sel.value }) }, t('save')),
        h('label', { class: 'f' }, t('my_id')),
        h('div', { class: 'send-row' }, h('input', { value: S.profile.uid, readonly: true }), h('button', { class: 'btn small', onclick: () => copyText(S.profile.uid) }, t('copy'))));
    };
    const sh = openSheet(t('settings'), body);
    build();
  }

  // ═════════════════ ONLAYN ═════════════════
  async function getToken() {
    if (CFG.firebase && window.firebase) {
      if (!firebase.apps.length) firebase.initializeApp(CFG.firebase);
      const auth = firebase.auth();
      if (!auth.currentUser) await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
      return auth.currentUser.getIdToken();
    }
    let d = LS.get('dev', null);
    if (!d) { d = { uid: 'dev' + Math.random().toString(36).slice(2, 9), name: await askName() }; LS.set('dev', d); }
    return `dev:${d.uid}:${d.name}`;
  }
  function askName() {
    return new Promise((resolve) => {
      const input = h('input', { maxlength: 20, placeholder: t('dev_name') });
      const done = () => { const v = input.value.trim(); if (v.length >= 3) { sh.close(); resolve(v); } else toast(t('err_bad_name')); };
      const sh = openSheet(t('dev_name'), h('div', { class: 'stack' }, input, h('button', { class: 'btn primary', onclick: done }, t('save'))), { dismiss: false });
    });
  }
  function busy(text, onCancel) {
    const sh = openSheet(null, h('div', {}, h('div', { class: 'spin' }), h('div', { class: 'muted' }, text),
      onCancel ? h('button', { class: 'btn', style: 'width:100%;margin-top:14px;justify-content:center', onclick: () => { sh.close(); onCancel(); } }, t('cancel')) : null), { center: true, dismiss: false });
    return sh;
  }
  async function ensureOnline() {
    if (S.net && S.net.ready) return true;
    const sh = busy(t('connecting'));
    try {
      if (!S.net) { S.net = new NetClient({ url: CFG.server, getToken }); bindNet(S.net); S.voice = new VoiceClient(S.net); bindVoice(S.voice); }
      const wait = S.net.ws || S.net.retryTimer ? new Promise((res) => { const off = S.net.on('welcome', () => { off(); res(); }); }) : S.net.connect();
      await Promise.race([wait, sleep(12000).then(() => { throw new Error('timeout'); })]);
      sh.close(); return true;
    } catch {
      sh.close(); toast(t('error'));
      if (S.net) S.net.close();
      if (S.voice) S.voice._teardown();
      S.net = null; S.voice = null; return false;
    }
  }

  let searchSheet = null, waitSheet = null;
  async function playOnline() {
    if (!(await ensureOnline())) return;
    S.net.send({ type: 'find_match' });
    searchSheet = busy(t('searching'), () => S.net.send({ type: 'cancel_match' }));
  }

  function showFriend() {
    const code = h('input', { placeholder: t('enter_code'), maxlength: 6, style: 'text-transform:uppercase;text-align:center;letter-spacing:4px' });
    const sh = openSheet(t('play_friend'), h('div', { class: 'stack' },
      h('button', { class: 'btn primary', onclick: async () => { sh.close(); if (await ensureOnline()) S.net.send({ type: 'create_room' }); } }, h('span', { class: 'ic' }, '➕'), t('create_room')),
      h('label', { class: 'f' }, t('join_room')), h('div', { class: 'send-row' }, code,
        h('button', { class: 'btn small', onclick: async () => { const c = code.value.trim(); if (!c) return; sh.close(); if (await ensureOnline()) S.net.send({ type: 'join_room', code: c }); } }, t('join_room'))),));
  }

  function showWaitingRoom(msg) {
    if (waitSheet) waitSheet.close();
    const share = async () => {
      const text = `NƏRDAX ${t('room_code')}: ${msg.code}  ${msg.link}`;
      if (navigator.share) { try { await navigator.share({ text }); return; } catch { /* */ } }
      copyText(text);
    };
    waitSheet = openSheet(t('waiting_friend'), h('div', { class: 'stack' },
      h('div', { class: 'code' }, msg.code), h('div', { class: 'spin' }),
      h('div', { class: 'row' }, h('button', { class: 'btn small seg', onclick: share }, t('share')), h('button', { class: 'btn small seg', onclick: () => copyText(msg.code) }, t('copy'))),
      h('button', { class: 'btn', style: 'justify-content:center', onclick: () => { S.net.send({ type: 'leave_room' }); waitSheet.close(); waitSheet = null; } }, t('cancel'))), { dismiss: false });
  }

  function showInvite(msg) {
    const sh = openSheet(null, h('div', { class: 'stack' },
      h('div', { class: 'big' }, t('invite_from', { name: `${flag(msg.from.country)} ${msg.from.name}` })),
      h('button', { class: 'btn primary', style: 'justify-content:center', onclick: () => { sh.close(); if (!S.ctl) S.net.send({ type: 'join_room', code: msg.code }); } }, t('accept')),
      h('button', { class: 'btn', style: 'justify-content:center', onclick: () => { sh.close(); S.net.send({ type: 'decline_invite', code: msg.code }); } }, t('decline'))), { center: true, dismiss: false });
    sfx.msg();
  }

  function closeLobbySheets() {
    if (searchSheet) { searchSheet.close(); searchSheet = null; }
    if (waitSheet) { waitSheet.close(); waitSheet = null; }
  }

  function bindNet(net) {
    net.on('welcome', (m) => { S.profile = m.profile; net.send({ type: 'friends_list' }); if (!S.ctl) renderHome(); });
    net.on('profile', (m) => { S.profile = m.profile; toast(t('saved')); if (!S.ctl) renderHome(); });
    net.on('status', (m) => {
      if (S.ctl && S.ctl.mode === 'online') Game.setBanner(m.connected ? null : t('conn_lost'));
      else if (!S.ctl) renderHome();
    });
    net.on('auth_failed', () => { toast(t('error')); });
    net.on('kicked', () => { toast(t('kicked')); if (S.voice) S.voice._teardown(); S.net = null; S.voice = null; S.profile = null; S.friends = { friends: [], incoming: [], outgoing: [] }; if (S.ctl) goHome(); else renderHome(); });
    net.on('error', (m) => { toast(t('err_' + m.code) === 'err_' + m.code ? t('error') : t('err_' + m.code)); if (m.code === 'illegal_move' && S.ctl) Game.update(); });
    net.on('room_created', showWaitingRoom);
    net.on('invite', showInvite);
    net.on('invite_sent', (m) => { toast(t('invite_sent')); showWaitingRoom({ code: m.code, link: `nerdax://join/${m.code}` }); });
    net.on('invite_declined', (m) => { const f = S.friends.friends.find((x) => x.uid === m.byUid); toast(t('invite_declined', { name: f ? f.name : '' })); if (waitSheet) { waitSheet.close(); waitSheet = null; } });
    net.on('voice_invite', showVoiceInvite);
    net.on('voice_invite_sent', () => toast(t('invite_sent')));
    net.on('friends', (m) => { S.friends = { friends: m.friends, incoming: m.incoming, outgoing: m.outgoing }; friendsChanged(); });
    net.on('friend_request', (m) => {
      if (!S.friends.incoming.some((x) => x.uid === m.from.uid)) S.friends.incoming.push(m.from);
      toast(t('friend_request_from', { name: m.from.name })); sfx.msg(); friendsChanged();
    });
    net.on('friend_request_sent', (m) => {
      const r = (S.friendResults || []).find((x) => x.uid === m.toUid);
      if (r) { r.relation = 'pending_out'; if (!S.friends.outgoing.some((x) => x.uid === r.uid)) S.friends.outgoing.push({ uid: r.uid, name: r.name, country: r.country, rating: r.rating }); }
      toast(t('request_sent')); friendsChanged();
    });
    net.on('friend_added', (m) => {
      const f = m.friend;
      S.friends.incoming = S.friends.incoming.filter((x) => x.uid !== f.uid);
      S.friends.outgoing = S.friends.outgoing.filter((x) => x.uid !== f.uid);
      S.friends.friends = S.friends.friends.filter((x) => x.uid !== f.uid).concat([f]);
      (S.friendResults || []).forEach((r) => { if (r.uid === f.uid) r.relation = 'friend'; });
      toast(t('friend_added', { name: f.name })); friendsChanged();
    });
    net.on('friend_removed', (m) => {
      S.friends.friends = S.friends.friends.filter((x) => x.uid !== m.uid);
      (S.friendResults || []).forEach((r) => { if (r.uid === m.uid) r.relation = 'none'; });
      friendsChanged();
    });
    net.on('friend_request_removed', (m) => {
      S.friends.incoming = S.friends.incoming.filter((x) => x.uid !== m.uid);
      S.friends.outgoing = S.friends.outgoing.filter((x) => x.uid !== m.uid);
      (S.friendResults || []).forEach((r) => { if (r.uid === m.uid && r.relation !== 'friend') r.relation = 'none'; });
      friendsChanged();
    });
    net.on('friend_status', (m) => { const f = S.friends.friends.find((x) => x.uid === m.uid); if (f) { f.status = m.status; friendsChanged(); } });
    net.on('user_search_result', (m) => { S.friendResults = m.results; friendsChanged(); });
    net.on('match_found', (m) => {
      closeLobbySheets();
      if (S.ctl && S.ctl.mode === 'online' && S.ctl.roomId === m.roomId) { S.ctl.me = m.you; S.ctl.opp = m.opponent; Game.setBanner(null); return; }
      const c = new OnlineController(); c.roomId = m.roomId; c.me = m.you; c.opp = m.opponent;
      Game.open(c);
    });
    net.on('state', (m) => {
      const c = S.ctl; if (!c || c.mode !== 'online' || c.roomId !== m.roomId) return;
      c.state = m.state; c.legal = m.legal; c.me = m.you; Game.update();
    });
    net.on('opponent_disconnected', () => Game.setBanner(t('opp_disc')));
    net.on('opponent_reconnected', () => { Game.setBanner(null); toast(t('opp_back')); });
    net.on('chat', (m) => { sfx.msg(); Game.bubble(m.kind === 'preset' ? t('msg_' + m.id) : m.kind === 'emoji' ? m.id : m.text, false); });
    net.on('game_over', (m) => {
      const c = S.ctl; if (!c || c.mode !== 'online') return;
      c.over = true; Game.setBanner(null);
      const mine = S.profile ? S.profile.uid : null;
      const r = m.ratings && mine ? m.ratings[mine] : null;
      if (r && S.profile) S.profile.rating = r[1];
      Game.showResult({ win: m.winnerUid === mine, points: m.points, reason: m.reason, rating: r });
    });
  }

  // ═════════════════ DOSTLAR ═════════════════
  let friendsUI = null;
  function friendsChanged() {
    if (!S.ctl) renderHome();
    if (friendsUI) friendsUI.build();
  }
  const STATUS_ICON = { online: '🟢', ingame: '🎮', offline: '⚪' };

  async function showFriends() {
    if (!(await ensureOnline())) return;
    if (friendsUI) return;
    S.net.send({ type: 'friends_list' });
    S.friendResults = null;
    let searched = false;
    const input = h('input', { placeholder: t('search_user'), maxlength: 20, id: 'friend-search', enterkeyhint: 'search' });
    const doSearch = () => {
      const q = input.value.trim();
      if (q.length < 2) return toast(t('err_bad_name'));
      searched = true; S.friendResults = null;
      S.net.send({ type: 'user_search', q });
      build();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
    const dyn = h('div', {});
    const ib = (label, aria, onclick, extra = {}) => h('button', Object.assign({ class: 'ib ' + (extra.cls || ''), 'aria-label': aria, onclick, disabled: !!extra.disabled }, extra.attrs || {}), label);
    const frow = (p, sub, ...acts) => h('div', { class: 'frow', 'data-uid': p.uid },
      h('span', { class: 'fflag' }, flag(p.country)),
      h('div', { class: 'finfo' }, h('div', { class: 'fname' }, p.name), h('div', { class: 'fsub' }, sub)),
      h('div', { class: 'facts' }, ...acts));
    const send = (m) => S.net.send(m);

    const build = () => {
      const F = S.friends, secs = [];
      if (searched) {
        secs.push(h('div', { class: 'fh' }, t('search_results')));
        if (S.friendResults === null) secs.push(h('div', { class: 'spin' }));
        else if (!S.friendResults.length) secs.push(h('div', { class: 'muted' }, t('no_results')));
        else for (const r of S.friendResults) {
          const sub = `⭐ ${r.rating}`;
          const act = r.relation === 'friend' ? h('span', { class: 'fsub' }, t('is_friend'))
            : r.relation === 'pending_out' ? h('span', { class: 'fsub' }, t('sent'))
              : r.relation === 'pending_in' ? ib(t('accept'), t('accept'), () => send({ type: 'friend_accept', uid: r.uid }), { cls: 'go' })
                : ib(t('add_friend'), t('add_friend'), () => send({ type: 'friend_request', toUid: r.uid }), { cls: 'accent', attrs: { 'data-act': 'add' } });
          secs.push(frow(r, sub, act));
        }
      }
      if (F.incoming.length) {
        secs.push(h('div', { class: 'fh' }, t('friend_requests')));
        for (const r of F.incoming) secs.push(frow(r, `⭐ ${r.rating}`,
          ib('✓', t('accept'), () => send({ type: 'friend_accept', uid: r.uid }), { cls: 'go', attrs: { 'data-act': 'accept' } }),
          ib('✕', t('decline'), () => send({ type: 'friend_decline', uid: r.uid }))));
      }
      secs.push(h('div', { class: 'fh' }, t('my_friends')));
      if (!F.friends.length) secs.push(h('div', { class: 'muted' }, t('no_friends')));
      const order = { online: 0, ingame: 1, offline: 2 };
      for (const f of [...F.friends].sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2) || a.name.localeCompare(b.name))) {
        const st = f.status || 'offline';
        secs.push(frow(f, `${STATUS_ICON[st]} ${t('st_' + st)} · ⭐ ${f.rating}`,
          ib('🎮', t('invite_play'), () => { closeFriends(); send({ type: 'invite', toUid: f.uid }); }, { disabled: st !== 'online' || !!S.ctl, attrs: { 'data-act': 'play' } }),
          ib('🎙️', t('call'), () => { closeFriends(); callFriend(f); }, { disabled: st === 'offline', attrs: { 'data-act': 'call' } }),
          ib('✕', t('remove_friend_confirm'), () => confirmRemove(f))));
      }
      if (F.outgoing.length) {
        secs.push(h('div', { class: 'fh' }, t('pending')));
        for (const r of F.outgoing) secs.push(frow(r, `⭐ ${r.rating}`, ib('✕', t('cancel'), () => send({ type: 'friend_cancel', uid: r.uid }))));
      }
      dyn.replaceChildren(...secs);
    };
    const api = openSheet(t('friends'), h('div', {}, h('div', { class: 'send-row' }, input,
      h('button', { class: 'btn small primary', id: 'friend-search-btn', 'aria-label': t('search_user'), onclick: doSearch }, '🔍')), dyn), { onClose: () => { friendsUI = null; } });
    friendsUI = { api, build };
    build();
  }
  function closeFriends() { const u = friendsUI; friendsUI = null; if (u) u.api.close(); }

  function confirmRemove(f) {
    const sh = openSheet(f.name, h('div', {}, h('div', { class: 'muted' }, t('remove_friend_confirm')), h('div', { class: 'row' },
      h('button', { class: 'btn small danger seg', onclick: () => { sh.close(); S.net.send({ type: 'friend_remove', uid: f.uid }); } }, t('yes')),
      h('button', { class: 'btn small seg', onclick: () => sh.close() }, t('no')))), { center: true });
  }

  // Dostu səsli zəngə çağır: özəl səsli otaq yaradılır, dost dəvət alır və qəbul edəndə qoşulur.
  async function callFriend(f) {
    if (!(await ensureOnline()) || !S.voice) return;
    const v = S.voice;
    if (v.active) {
      if (v.ch.kind !== 'private') return toast(t('err_already_in_voice'));
      S.net.send({ type: 'voice_invite', toUid: f.uid });
      return voiceSheet();
    }
    const off = v.on('joined', () => { off(); S.net.send({ type: 'voice_invite', toUid: f.uid }); });
    if (!(await startVoice({ create: true }))) off();
  }

  function showVoiceInvite(msg) {
    if (S.voice && (S.voice.active || S.voice.joining)) return;
    const sh = openSheet(null, h('div', { class: 'stack' },
      h('div', { class: 'big' }, t('voice_invite_from', { name: `${flag(msg.from.country)} ${msg.from.name}` })),
      h('button', { class: 'btn primary', id: 'voice-accept', style: 'justify-content:center', onclick: () => { sh.close(); startVoice({ code: msg.code }); } }, t('accept')),
      h('button', { class: 'btn', style: 'justify-content:center', onclick: () => sh.close() }, t('decline'))), { center: true, dismiss: false });
    sfx.msg();
  }

  // ═════════════════ SƏSLİ DANIŞIQ ═════════════════
  let voiceUI = null; // {api, build}
  function refreshVoiceUI() {
    const b = document.getElementById('voice-btn');
    if (b) b.classList.toggle('on', !!(S.voice && S.voice.active));
    if (voiceUI) voiceUI.build();
    if (!S.ctl) renderHome();
  }
  function closeVoiceSheet() { const u = voiceUI; voiceUI = null; if (u) u.api.close(); }
  function bindVoice(v) {
    v.on('change', refreshVoiceUI);
    v.on('speaking', ({ uid, on }) => {
      if (uid === 'me') { if (Game.meBar) Game.meBar.classList.toggle('speaking', on); }
      else if (S.ctl && S.ctl.opp && S.ctl.opp.uid === uid && Game.oppBar) Game.oppBar.classList.toggle('speaking', on);
      if (voiceUI) voiceUI.build();
    });
    v.on('error', (e) => toast(e.code === 'mic_denied' ? t('voice_denied') : (t('err_' + e.code) === 'err_' + e.code ? t('error') : t('err_' + e.code))));
    v.on('ended', () => { toast(t('voice_ended')); closeVoiceSheet(); });
    v.on('left', closeVoiceSheet);
  }
  function askMicConsent() {
    return new Promise((res) => {
      const sh = openSheet(t('voice_consent_title'), h('div', { class: 'stack' },
        h('div', { class: 'muted', style: 'text-align:left' }, t('voice_consent_body')),
        h('button', { class: 'btn primary', style: 'justify-content:center', onclick: () => { sh.close(); res(true); } }, t('allow')),
        h('button', { class: 'btn', style: 'justify-content:center', onclick: () => { sh.close(); res(false); } }, t('cancel'))), { dismiss: false });
    });
  }
  async function startVoice(opts) {
    if (!(await ensureOnline()) || !S.voice) return false;
    if (S.voice.active) { voiceSheet(); return true; }
    if (!LS.get('voiceConsent', false)) { if (!(await askMicConsent())) return false; LS.set('voiceConsent', true); }
    const off = S.voice.on('joined', () => { off(); voiceSheet(); });
    const ok = await S.voice.join(opts);
    if (!ok) off();
    return ok;
  }
  function onVoiceButton() { if (S.voice && S.voice.active) voiceSheet(); else startVoice({}); }
  function showVoiceRoom() {
    if (S.voice && S.voice.active) return voiceSheet();
    const code = h('input', { placeholder: t('enter_code'), maxlength: 6, style: 'text-transform:uppercase;text-align:center;letter-spacing:4px' });
    const sh = openSheet(t('voice_room'), h('div', { class: 'stack' },
      h('button', { class: 'btn primary', onclick: () => { sh.close(); startVoice({ create: true }); } }, h('span', { class: 'ic' }, '➕'), t('voice_create')),
      h('label', { class: 'f' }, t('join_room')),
      h('div', { class: 'send-row' }, code, h('button', { class: 'btn small', onclick: () => { const c = code.value.trim(); if (!c) return; sh.close(); startVoice({ code: c }); } }, t('join_room')))));
  }
  function voiceSheet() {
    const v = S.voice;
    if (!v || !v.active || voiceUI) return;
    const body = h('div', {});
    const build = () => {
      if (!v.ch) return;
      const row = (name, muted, speaking, state) => h('div', { class: 'vrow' + (speaking ? ' speaking' : '') },
        h('span', { class: 'vdot' }), h('span', { class: 'vname' }, name),
        state && state !== 'connected' ? h('span', { class: 'vstate' }, '…') : null, muted ? h('span', {}, '🔇') : null);
      const me = v.levels.get('me');
      const rows = [row(S.profile ? S.profile.name : t('you'), !v.micOn, !!(me && me.on), 'connected'), ...v.members().map((m) => row(m.name || m.uid, m.muted, m.speaking, m.state))];
      const share = async () => {
        const text = `NƏRDAX ${t('voice_code')}: ${v.ch.code}`;
        if (navigator.share) { try { await navigator.share({ text }); return; } catch { /* */ } }
        copyText(text);
      };
      body.replaceChildren(...[
        v.ch.code ? h('div', {}, h('div', { class: 'code' }, v.ch.code),
          h('div', { class: 'row' }, h('button', { class: 'btn small seg', onclick: share }, t('share')), h('button', { class: 'btn small seg', onclick: () => copyText(v.ch.code) }, t('copy')))) : null,
        h('div', { class: 'vlist' }, rows),
        h('div', { class: 'row' },
          h('button', { class: 'seg' + (v.micOn ? ' on' : ''), id: 'mic-toggle', onclick: () => v.setMic(!v.micOn) }, v.micOn ? '🎙️ ' + t('mic_on') : '🔇 ' + t('mic_off')),
          h('button', { class: 'seg' + (v.deafened ? '' : ' on'), id: 'deafen-toggle', onclick: () => v.setDeafen(!v.deafened) }, v.deafened ? '🔈 ' + t('deafen_off') : '🔊 ' + t('deafen_on'))),
        h('button', { class: 'btn danger', id: 'leave-voice', style: 'width:100%;justify-content:center', onclick: () => v.leave() }, t('leave_voice')),
      ].filter(Boolean));
    };
    const api = openSheet(t('voice'), body, { onClose: () => { voiceUI = null; } });
    voiceUI = { api, build };
    build();
  }

  // ───────── Başlanğıc ─────────
  applyTheme();
  renderHome();
  window.__nerdax = { S, Game, t, get voice() { return S.voice; } }; // test və sazlama üçün
})();
