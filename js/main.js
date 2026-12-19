import { BUILTIN, TIMEFRAMES, customSymbol, autoRow } from './symbols.js?v=1797693537';
import { load, save } from './store.js?v=1797693537';
import { Market } from './engine.js?v=1797693537';
import { makeFeed } from './feeds.js?v=1797693537';
import { Chart } from './chart.js?v=1797693537';
import { Ladder } from './dom.js?v=1797693537';
import { HeatLayer } from './heat.js?v=1797693537';
import { RECORDED, newCode, pullSettings, pushSettings, alertsGet, alertsSave, alertsAction } from './server.js?v=1797693537';
import { applyTheme, DEFAULT_COLORS } from './theme.js?v=1797693537';
import { BUILTIN_STUDIES, STUDY_MAP, registerCustom, unregisterCustom, CUSTOM_TEMPLATE, sessionStart } from './studies.js?v=1797693537';

const $ = id => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 9);
const phoneQ = matchMedia('(max-width:760px)'), darkQ = matchMedia('(prefers-color-scheme: dark)');
const DEFAULT_SET = { theme: 'dark', colors: { dark: {}, light: {} }, setTab: 'style', style: 'auto', histSpot: 3, histFut: 1, heatPct: 1.5, heatSec: 1, imbRatio: 3, domRows: 1, lowPower: false, rightBars: 8, legend: true, per: {}, customSyms: [] };
const mk = (id, p = {}) => ({ uid: uid(), id, on: true, p: { ...STUDY_MAP[id].def, ...p } });
const DEFAULT_LAYOUTS = () => ({
  desk: [mk('heatmap'), mk('vprofile'), mk('hvn'), mk('optwalls'), mk('vwap'), mk('bubbles'), mk('trend'), mk('volume'), mk('delta'), mk('cvd'), mk('domination')],
  phone: [mk('vprofile', { width: 30 }), mk('hvn'), mk('optwalls'), mk('bubbles')],
});
const TF_MAIN = [6e4, 3e5, 9e5, 36e5, 144e5];
const STYLES = [['auto', 'Auto'], ['candles', 'Candles'], ['cluster', 'Cluster'], ['footprint', 'Footprint'], ['none', 'Heat']];
const tfName = ms => (TIMEFRAMES.find(t => t[1] === ms) || ['?'])[0];

class App {
  constructor() {
    this.set = { ...DEFAULT_SET, ...load('settings', {}) };
    this.layouts = load('layouts', null) || DEFAULT_LAYOUTS();
    this.customs = load('customs', []); for (const c of this.customs) registerCustom(c);
    this.clean();
    const hash = new URLSearchParams(location.hash.slice(1)).get('sync');
    this.code = (hash && hash.length >= 24 ? hash : null) || load('sync', null) || newCode(); save('sync', this.code);
    if (hash) history.replaceState(null, '', location.pathname + location.search);
    this.syncedAt = load('syncedAt', 0); this.syncState = '';
    this.tf = load('tf', 6e4); this.symId = new URLSearchParams(location.search).get('sym') || load('sym', 'BTC-SPOT');
    this.qtyDp = 2;
    this.vals = { last: $('tLast'), buy: $('tBuy'), trend: $('tTrend') };
    this.chart = new Chart($('chart'), this); this.ladder = new Ladder($('dom'), this);
    this.look();
    darkQ.addEventListener('change', () => { if (this.set.theme === 'system') this.look(); });
    // the header floats over the chart; keep the price area below it
    const fit = () => { const t = $('top').getBoundingClientRect(), mn = document.querySelector('main').getBoundingClientRect(), inset = Math.max(0, Math.round(t.bottom - mn.top + 6)); if (inset !== this.chart.topInset) { this.chart.topInset = inset; document.documentElement.style.setProperty('--inset', inset + 'px'); this.chart.invalidate(); } };
    new ResizeObserver(fit).observe($('top')); addEventListener('resize', fit); fit();
    this.ui(); this.switchSymbol(this.symId);
    phoneQ.addEventListener('change', () => { this.chart.cache.clear(); this.renderTop(); this.chart.invalidate(); });
    setInterval(() => this.everySecond(), 1000);
    let lastHeat = 0;
    setInterval(() => {
      const m = this.market; if (!m || Date.now() - lastHeat < this.set.heatSec * 1000 - 50) return; lastHeat = Date.now();
      this.ensureHeat(); m.sampleHeat(this.set.heatPct / 100, this.phone ? 1800 : 7200); this.chart.invalidate();
    }, 250);
    setInterval(() => { if (!$('dom').hidden) this.ladder.draw(); }, 200);
    setInterval(() => this.header(), 250);
    setInterval(() => this.trendTick(), 2000);
    setInterval(() => { if (!document.hidden) this.pull(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) return; this.pull(); if (this.market && !this.market.connected) this.switchSymbol(this.symId); });
    document.fonts && document.fonts.ready.then(() => this.chart.invalidate());
    this.pull(true);
  }
  get phone() { return phoneQ.matches; }
  get mode() { return this.phone ? 'phone' : 'desk'; }
  get studies() { return this.layouts[this.mode]; }
  set studies(v) { this.layouts[this.mode] = v; }
  get lowPower() { return this.set.lowPower; }
  clean() {
    for (const k of ['desk', 'phone']) this.layouts[k] = (this.layouts[k] || DEFAULT_LAYOUTS()[k]).filter(s => STUDY_MAP[s.id]).map(s => {
      const p = { ...STUDY_MAP[s.id].def, ...s.p };
      if (s.id === 'vprofile' && !(s.p && s.p.ver >= 2)) { p.mode = 'session'; p.ver = 2; } // old default was "visible range"
      return { ...s, p };
    });
    // one-time additions of new indicators to existing layouts (removing one afterwards keeps it removed)
    const mig = this.set.mig || [];
    if (!mig.includes('optwalls')) {
      for (const k of ['desk', 'phone']) if (!this.layouts[k].some(s => s.id === 'optwalls')) { const i = this.layouts[k].findIndex(s => s.id === 'bubbles'); this.layouts[k].splice(i < 0 ? this.layouts[k].length : i, 0, mk('optwalls')); }
      this.set.mig = [...mig, 'optwalls'];
    }
  }
  symbols() { return [...BUILTIN.filter(s => s.id !== 'DEMO' || /demo/.test(location.search) || this.symId === 'DEMO'), ...this.set.customSyms]; }
  per(id) { return this.set.per[id] || (this.set.per[id] = {}); }
  payload() { return { v: 1, set: this.set, layouts: this.layouts, customs: this.customs }; }
  saveAll() {
    save('settings', this.set); save('layouts', this.layouts); save('customs', this.customs);
    clearTimeout(this.pushT); this.pushT = setTimeout(() => this.push(), 1200);
  }

  // ------------------------------------------------------------ settings sync (FlowDesk server)
  async push() {
    try { this.syncedAt = await pushSettings(this.code, this.payload()); save('syncedAt', this.syncedAt); this.syncState = 'Saved to your server'; }
    catch { this.syncState = 'Could not reach your server — saved on this device only'; }
    if ($('dSet').open) this.syncNote();
  }
  async pull(first) {
    try {
      const r = await pullSettings(this.code);
      if (!r) { if (first) this.push(); return; }
      if (r.at > this.syncedAt + 500 && r.data && r.data.v === 1) {
        this.syncedAt = r.at; save('syncedAt', r.at);
        this.apply(r.data);
      }
      this.syncState = 'In sync';
    } catch { this.syncState = 'Could not reach your server — using this device\'s settings'; }
    if ($('dSet').open) this.syncNote();
  }
  apply(d) {
    const oldRow = this.per(this.symId).row;
    this.set = { ...DEFAULT_SET, ...d.set }; this.layouts = d.layouts || DEFAULT_LAYOUTS();
    for (const c of this.customs) unregisterCustom(c.id); this.customs = d.customs || []; for (const c of this.customs) registerCustom(c);
    this.clean(); save('settings', this.set); save('layouts', this.layouts); save('customs', this.customs);
    const m = this.market, nr = this.per(this.symId).row; if (m && nr && nr !== oldRow) m.setRow(nr);
    if (m) m.set = this.per(this.symId);
    this.chart.cache.clear(); this.look(); this.renderTop(); this.chart.invalidate();
    if ($('dInd').open) this.renderInd();
  }

  // ------------------------------------------------------------ markets
  switchSymbol(id) {
    const sym = this.symbols().find(s => s.id === id) || BUILTIN[0];
    if (this.feed) this.feed.stop();
    this.symId = sym.id; save('sym', sym.id);
    const per = this.per(sym.id);
    const m = new Market(sym, this.tf, per); if (per.row) m.row = per.row;
    m.onChange = () => this.chart.invalidate();
    this.market = m; this.trendNow = null; Object.assign(this.chart, { end: null, follow: true, yAuto: true, heatKey: '' }); this.chart.cache.clear();
    this.ensureHeat();
    const fut = sym.venue === 'binance-futures', phone = this.phone;
    // always load back to the start of the previous session, so the session profile and last session's levels are complete
    const cme = !!sym.standIn, prevStart = sessionStart(sessionStart(Date.now(), cme) - 1, cme), sess = Date.now() - prevStart + 6e5;
    const span = tf => Math.min(phone ? 3 * 864e5 : 30 * 864e5, Math.max(sess, phone ? 6 * 36e5 : 12 * 36e5, tf * (phone ? 400 : 1000)));
    this.feed = makeFeed(m, { backfillH: fut ? this.set.histFut : this.set.histSpot, span });
    this.feed.start();
    this.renderTop(); this.header(); this.chart.invalidate();
  }
  ensureHeat() {
    const m = this.market; if (!m || m.heatLayer) return;
    if (!this.studies.some(s => s.id === 'heatmap' && s.on)) return;
    m.heatLayer = new HeatLayer(m.row, this.phone ? 1800 : 7200, this.set.heatSec * 1000);
    if (m.heat.length) m.heatLayer.band(m.mid(), m.heat);
  }
  async setTf(tf) {
    this.tf = tf; save('tf', tf); const m = this.market; m.setTf(tf); Object.assign(this.chart, { end: null, follow: true, yAuto: true });
    this.renderTop();
    try { await this.feed.setTf(); } catch (e) { m.setStatus(e.message); }
  }
  everySecond() {
    const m = this.market; if (!m) return; m.tick();
    if (!m.sym.row && !this.per(m.sym.id).row && Number.isFinite(m.last)) { const r = autoRow(m.last); this.per(m.sym.id).row = r; m.setRow(r); this.saveAll(); }
  }
  trendTick() {
    const m = this.market; if (!m || m.bars.length < 30) { this.trendNow = null; return; }
    try { const B = m.bars.slice(-800), r = STUDY_MAP.trend.calc(B, STUDY_MAP.trend.def, { tf: m.tf }); this.trendNow = { score: r.score[B.length - 1], adx: r.adx[B.length - 1] }; } catch { this.trendNow = null; }
  }

  // ------------------------------------------------------------ theme (dark / light) and the user's colours
  look() {
    const mode = this.set.theme === 'system' ? (darkQ.matches ? 'dark' : 'light') : this.set.theme === 'light' ? 'light' : 'dark';
    const cs = (this.set.colors || {})[mode] || {};
    const T = applyTheme(mode, cs);
    const r = document.documentElement; r.dataset.theme = mode;
    r.style.setProperty('--up', T.up); r.style.setProperty('--down', T.dn); r.style.setProperty('--chart-bg', T.bg);
    document.querySelector('meta[name=theme-color]').content = T.bg;
    this.chart.invalidate(); if (!$('dom').hidden) this.ladder.draw();
  }
  val(el, text, cls = '') { if (el.textContent !== text) el.textContent = text; const c = 'tv ' + cls; if (el.className !== c) el.className = c; }

  // ------------------------------------------------------------ header
  header() {
    const m = this.market; if (!m) return;
    const st = $('status'), txt = m.histNote && /Loading/.test(m.histNote) ? m.histNote : m.status;
    st.className = m.connected ? 'ok' : /Cannot|said|error|unreach/i.test(m.status) ? 'bad' : ''; st.querySelector('b').textContent = txt; st.title = txt;
    const L = m.bars[m.bars.length - 1];
    if (L) this.val(this.vals.last, L.c.toLocaleString('en-US', { minimumFractionDigits: m.sym.dp, maximumFractionDigits: m.sym.dp }), L.c >= L.o ? 'up' : 'down');
    else this.val(this.vals.last, '–');
    const d = m.domination(60), pct = Math.round(d.pct * 100);
    this.val(this.vals.buy, d.b + d.s > 0 ? `${pct}%` : '–', d.b + d.s === 0 ? '' : pct >= 55 ? 'up' : pct <= 45 ? 'down' : '');
    const tn = this.trendNow;
    if (tn && Number.isFinite(tn.score)) { const s = Math.round(tn.score), w = s > 25 ? 'Up' : s < -25 ? 'Down' : 'Flat'; this.val(this.vals.trend, `${w} ${s >= 0 ? '+' : '−'}${Math.abs(s)}`, s > 25 ? 'up' : s < -25 ? 'down' : 'flat'); }
    else this.val(this.vals.trend, '–');
    const ban = $('banner'), s = m.sym; let msg = '';
    if (s.standIn) msg = `<b>Stand-in</b>${s.venue === 'hyperliquid' ? 'Hyperliquid' : 'Binance'} order flow, not CME ${s.standIn}. Price follows ${s.standIn}; volume and big trades come from a smaller crowd.`;
    const note = m.srvNote || (m.histNote && !/Loading/.test(m.histNote) ? m.histNote : '');
    if (note) msg += (msg ? '  ·  ' : '') + note;
    ban.hidden = !msg; if (ban.innerHTML !== msg) ban.innerHTML = msg;
  }
  renderTop() {
    const s = this.symbols().find(x => x.id === this.symId) || BUILTIN[0];
    $('mktName').textContent = s.short.replace('*', ''); $('mktVenue').textContent = s.venue === 'hyperliquid' ? 'Hyperliquid' : s.venue === 'binance-spot' ? 'Binance Spot' : s.venue === 'binance-futures' ? 'Binance Futures' : 'Simulated';
    const mk = $('mkt'); mk.querySelector('.tag')?.remove(); if (s.standIn) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'Stand-in'; mk.insertBefore(t, mk.lastElementChild); }
    const tfs = $('tfs'); tfs.innerHTML = '';
    const list = TF_MAIN.includes(this.tf) ? TF_MAIN : [...TF_MAIN, this.tf].sort((a, b) => a - b);
    for (const ms of list) { const b = document.createElement('button'); b.textContent = tfName(ms); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', ms === this.tf); b.onclick = () => this.setTf(ms); tfs.appendChild(b); }
    const more = document.createElement('button'); more.className = 'more'; more.setAttribute('aria-label', 'More timeframes'); more.innerHTML = '<svg class="ic sm"><use href="#i-chev"/></svg>';
    more.onclick = e => this.menu(e.currentTarget, TIMEFRAMES.filter(t => !TF_MAIN.includes(t[1])).map(([n, ms]) => ({ name: n, current: ms === this.tf, go: () => this.setTf(ms) })));
    tfs.appendChild(more);
    const sty = $('styles'); sty.innerHTML = '';
    for (const [v, n] of STYLES) { const b = document.createElement('button'); b.textContent = n; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', this.set.style === v); b.onclick = () => { this.set.style = v; this.saveAll(); this.renderTop(); this.chart.invalidate(); }; sty.appendChild(b); }
  }
  menu(anchor, items) {
    const box = $('mktMenu'); box.innerHTML = '';
    for (const it of items) {
      if (it.head) { const h = document.createElement('h4'); h.textContent = it.head; box.appendChild(h); continue; }
      if (it.hr) { box.appendChild(document.createElement('hr')); continue; }
      const b = document.createElement('button'); b.setAttribute('role', 'menuitem'); if (it.current) b.setAttribute('aria-current', 'true');
      const n = document.createElement('span'); n.className = 'nm'; n.textContent = it.name; b.appendChild(n);
      if (it.venue) { const v = document.createElement('span'); v.className = 'vn'; v.textContent = it.venue; b.appendChild(v); }
      if (it.tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = it.tag; b.appendChild(t); }
      b.onclick = () => { close(); it.go(); }; box.appendChild(b);
    }
    const r = anchor.getBoundingClientRect(); box.style.left = Math.max(8, Math.min(r.left, innerWidth - 320)) + 'px'; box.style.top = (r.bottom + 6) + 'px';
    box.hidden = false; anchor.setAttribute('aria-expanded', 'true');
    const close = () => { box.hidden = true; anchor.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', out, true); removeEventListener('keydown', esc); };
    const out = e => { if (!box.contains(e.target) && !anchor.contains(e.target)) close(); };
    const esc = e => { if (e.key === 'Escape') close(); };
    setTimeout(() => { addEventListener('pointerdown', out, true); addEventListener('keydown', esc); }, 0);
    (box.querySelector('[aria-current]') || box.querySelector('button'))?.focus();
  }
  marketMenu() {
    const venue = s => s.venue === 'hyperliquid' ? 'Hyperliquid' : s.venue === 'binance-spot' ? 'Binance Spot' : s.venue === 'binance-futures' ? 'Binance Futures' : 'Simulated';
    const row = s => ({ name: s.short.replace('*', ''), venue: venue(s), tag: s.standIn ? `Not CME ${s.standIn}` : '', current: s.id === this.symId, go: () => this.switchSymbol(s.id) });
    const all = this.symbols(), items = [{ head: 'Crypto' }, ...all.filter(s => !s.standIn && !s.custom && s.venue !== 'demo').map(row), { head: 'Gold · Nasdaq · S&P (stand-ins)' }, ...all.filter(s => s.standIn).map(row)];
    const mine = all.filter(s => s.custom || s.venue === 'demo'); if (mine.length) items.push({ head: 'Your markets' }, ...mine.map(row));
    items.push({ hr: true }, { name: 'Add a market…', go: () => this.openSettings(true) });
    this.menu($('mkt'), items);
  }

  // ------------------------------------------------------------ controls
  ui() {
    $('mkt').onclick = () => this.marketMenu();
    $('bDom').onclick = () => { const d = $('dom'); d.hidden = !d.hidden; $('bDom').classList.toggle('on', !d.hidden); this.chart.invalidate(); };
    $('bInd').onclick = () => { this.renderInd(); $('dInd').showModal(); $('dInd').focus(); };
    $('bSet').onclick = () => this.openSettings(false);
    for (const d of document.querySelectorAll('dialog')) {
      d.querySelector('[data-close]').onclick = () => d.close();
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }
    $('indSearch').oninput = () => this.renderInd();
    $('bNew').onclick = () => this.editCustom(null);
    $('cSave').onclick = () => this.saveCustom();
    $('cDel').onclick = () => this.deleteCustom();
    addEventListener('keydown', e => {
      if (e.target.closest('input,textarea,select,dialog')) return;
      const i = TIMEFRAMES.findIndex(t => t[1] === this.tf);
      if (e.key === '+' && i < TIMEFRAMES.length - 1) this.setTf(TIMEFRAMES[i + 1][1]);
      if (e.key === '-' && i > 0) this.setTf(TIMEFRAMES[i - 1][1]);
    });
    this.renderTop();
  }
  renderInd() {
    $('indMode').textContent = this.phone ? 'Phone layout' : 'Desk layout';
    const q = $('indSearch').value.trim().toLowerCase(), act = $('active'), lib = $('library'), mine = $('mine');
    act.innerHTML = ''; lib.innerHTML = ''; mine.innerHTML = '';
    for (const s of this.studies) {
      const d = STUDY_MAP[s.id]; if (!d) continue;
      const box = document.createElement('div'); box.className = 'act' + (s.on ? '' : ' off');
      box.innerHTML = `<div class="t"><b></b><span><button data-a="eye">${s.on ? 'Hide' : 'Show'}</button>${d.custom ? '<button data-a="edit">Edit</button>' : ''}<button data-a="rm" aria-label="Remove">Remove</button></span></div><div class="prm" hidden></div>`;
      const b = box.querySelector('b'); b.textContent = s.name || d.name; if (d.pane === 'sub') { const sm = document.createElement('small'); sm.textContent = 'panel'; b.appendChild(sm); }
      const prm = box.querySelector('.prm');
      for (const [k, sc] of Object.entries(d.schema || {})) this.param(prm, sc, s.p, k);
      if (d.pane === 'sub') this.param(prm, { label: 'Panel height', min: 40, max: 400, step: 10 }, s, 'h', d.h || 70);
      if (!prm.children.length) prm.remove();
      box.onclick = e => {
        const a = e.target.dataset.a;
        if (!a) { if (e.target.closest('.t') && prm.isConnected) prm.hidden = !prm.hidden; return; }
        if (a === 'eye') s.on = !s.on; if (a === 'rm') this.studies.splice(this.studies.indexOf(s), 1);
        if (a === 'edit') { this.editCustom(this.customs.find(c => 'custom:' + c.id === s.id)); return; }
        this.ensureHeat(); this.saveAll(); this.chart.invalidate(); this.renderInd();
      };
      act.appendChild(box);
    }
    if (!this.studies.length) act.innerHTML = '<p class="lib">Nothing on this chart yet. Add something below.</p>';
    let grp = '';
    for (const d of BUILTIN_STUDIES) {
      if (q && !d.name.toLowerCase().includes(q) && !d.group.toLowerCase().includes(q)) continue;
      if (d.group !== grp) { grp = d.group; const h = document.createElement('div'); h.className = 'lib-g'; h.textContent = grp; lib.appendChild(h); }
      lib.appendChild(this.libRow(d.name, d.pane === 'sub' ? 'panel' : '', () => this.addStudy(d.id)));
    }
    for (const c of this.customs) mine.appendChild(this.libRow(c.name, '', () => this.addStudy('custom:' + c.id), () => this.editCustom(c)));
    if (!this.customs.length) mine.innerHTML = '<p class="lib">Write your own, or paste one Claude writes for you.</p>';
  }
  libRow(name, hint, add, edit) {
    const r = document.createElement('div'); r.className = 'lib'; const l = document.createElement('span'); l.textContent = name;
    if (hint) { const p = document.createElement('span'); p.className = 'p'; p.textContent = hint; l.appendChild(p); }
    const right = document.createElement('span'); r.append(l, right);
    if (edit) { const e = document.createElement('button'); e.className = 'ghost'; e.textContent = 'Edit'; e.onclick = edit; right.appendChild(e); }
    const b = document.createElement('button'); b.textContent = 'Add'; b.onclick = add; right.appendChild(b);
    return r;
  }
  addStudy(id) { this.studies.push(mk(id)); this.ensureHeat(); this.saveAll(); this.chart.invalidate(); this.renderInd(); }
  param(parent, sc, obj, k, fallback) {
    const lab = document.createElement('label'); lab.textContent = sc.label || k; parent.appendChild(lab);
    const v = obj[k] ?? fallback; let el;
    if (sc.opts) { el = document.createElement('select'); for (const o of sc.opts) el.add(new Option(o, o)); el.value = v; }
    else if (sc.type === 'color') { el = document.createElement('input'); el.type = 'color'; el.value = v; }
    else if (typeof v === 'boolean') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = v; }
    else { el = document.createElement('input'); el.type = 'number'; el.inputMode = 'decimal'; el.value = v; if (sc.min != null) el.min = sc.min; if (sc.max != null) el.max = sc.max; el.step = sc.step || 1; }
    el.setAttribute('aria-label', sc.label || k);
    el.onchange = () => {
      let x = el.type === 'checkbox' ? el.checked : el.type === 'number' ? +el.value : el.value;
      if (el.type === 'number') { if (!Number.isFinite(x)) return; if (sc.min != null) x = Math.max(sc.min, x); if (sc.max != null) x = Math.min(sc.max, x); el.value = x; }
      obj[k] = x; this.saveAll(); this.chart.invalidate();
    };
    parent.appendChild(el); return el;
  }

  // ------------------------------------------------------------ own indicators
  editCustom(c) {
    this.editing = c; $('cName').value = c ? c.name : 'My indicator'; $('cPane').value = c ? c.pane : 'main';
    $('cCode').value = c ? c.code : CUSTOM_TEMPLATE; $('cErr').textContent = ''; $('cDel').hidden = !c; $('dCode').showModal();
  }
  saveCustom() {
    const c = this.editing || { id: uid() };
    const next = { id: c.id, name: $('cName').value.trim() || 'My indicator', pane: $('cPane').value, code: $('cCode').value };
    const def = registerCustom(next);
    try { const r = def.calc(this.market.bars); if (!r.plots.length) throw new Error('it returned no lines'); }
    catch (e) { $('cErr').textContent = 'This indicator has a problem: ' + e.message; if (this.editing) registerCustom(this.editing); else unregisterCustom(next.id); return; }
    const i = this.customs.findIndex(x => x.id === next.id); if (i >= 0) this.customs[i] = next; else this.customs.push(next);
    const st = this.studies.find(s => s.id === def.id); if (st) st.name = next.name; else this.studies.push({ uid: uid(), id: def.id, on: true, p: {}, name: next.name });
    this.chart.cache.clear(); this.saveAll(); $('dCode').close(); if ($('dInd').open) this.renderInd(); this.chart.invalidate();
  }
  deleteCustom() {
    const c = this.editing; if (!c || !confirm(`Delete "${c.name}"? It is removed from both layouts.`)) return;
    this.customs = this.customs.filter(x => x.id !== c.id);
    for (const k of ['desk', 'phone']) this.layouts[k] = this.layouts[k].filter(s => s.id !== 'custom:' + c.id);
    unregisterCustom(c.id); this.saveAll(); $('dCode').close(); this.renderInd(); this.chart.invalidate();
  }

  // ------------------------------------------------------------ settings (one sheet, five sections)
  // ------------------------------------------------------------ Telegram alerts (run on the server, also when the app is closed)
  async renderAlerts(b, group) {
    const note = (el, text, bad) => { el.textContent = text; el.className = bad ? 'note-bad' : 'note-ok'; };
    const st = group('Telegram'); const box = st.parentNode;
    const status = document.createElement('p'); status.textContent = 'Checking…'; box.appendChild(status);
    let info = {};
    try { info = await alertsGet(this.code); } catch (e) { note(status, 'Could not reach your server: ' + e.message, true); }
    if (this.set.setTab !== 'alerts' || !$('dSet').open) return;
    const cfg = Object.assign({ hvn: { on: false, markets: ['BTC-SPOT'], pct: 0.15 } }, info.cfg || {});
    cfg.hvn = Object.assign({ on: false, markets: ['BTC-SPOT'], pct: 0.15 }, cfg.hvn || {});
    cfg.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const saveCfg = async () => { try { await alertsSave(this.code, cfg); saved.textContent = 'Saved'; saved.className = 'note-ok'; } catch (e) { saved.textContent = 'Not saved: ' + e.message; saved.className = 'note-bad'; } };
    if (info.connected) note(status, `Connected to Telegram (${info.chat_name || 'your chat'}).` + (info.last_error ? ` Last send failed: ${info.last_error}` : ''), !!info.last_error);
    else if (info.has_token) note(status, 'Bot token saved. Now open your bot in Telegram, press Start, then press Connect.', false);
    else note(status, 'Not connected yet. Follow the 3 steps below once.', false);

    // step 1: token
    const steps = document.createElement('ol'); steps.className = 'steps';
    steps.innerHTML = '<li>In Telegram, open <b>@BotFather</b>, send <b>/newbot</b>, pick any name. It gives you a token like <b>123456:ABC…</b>. You can also reuse a bot you already have.</li><li>Paste the token here and press Save token.</li><li>Open your new bot in Telegram and press <b>Start</b>. Then press <b>Connect</b> below.</li>';
    box.appendChild(steps);
    const r1 = document.createElement('div'); r1.className = 'row';
    const tok = document.createElement('input'); tok.type = 'password'; tok.autocomplete = 'off'; tok.placeholder = info.has_token ? 'Token saved. Paste a new one to replace it' : 'Bot token'; tok.setAttribute('aria-label', 'Telegram bot token');
    const sv = document.createElement('button'); sv.textContent = 'Save token';
    r1.append(tok, sv); box.appendChild(r1);
    const r2 = document.createElement('div'); r2.className = 'row';
    const con = document.createElement('button'); con.className = 'primary'; con.textContent = 'Connect';
    const test = document.createElement('button'); test.textContent = 'Send test message';
    r2.append(con, test); box.appendChild(r2);
    const msg = document.createElement('p'); box.appendChild(msg);
    sv.onclick = async () => {
      const t = tok.value.trim(); if (!t) { tok.focus(); return; }
      sv.disabled = true; try { await alertsSave(this.code, cfg, t); tok.value = ''; note(msg, 'Token saved. Now press Start in your bot, then Connect.'); } catch (e) { note(msg, e.message, true); } sv.disabled = false;
    };
    con.onclick = async () => { con.disabled = true; note(msg, 'Connecting…'); try { const j = await alertsAction(this.code, 'connect'); note(msg, `Connected to ${j.chat_name}. A confirmation message was sent there.`); note(status, `Connected to Telegram (${j.chat_name}).`); } catch (e) { note(msg, e.message, true); } con.disabled = false; };
    test.onclick = async () => { test.disabled = true; try { await alertsAction(this.code, 'test'); note(msg, 'Test message sent. Check Telegram.'); } catch (e) { note(msg, e.message, true); } test.disabled = false; };

    // alert type 1: approaching an HVN level
    const g = group('Price getting close to an HVN level');
    const onL = document.createElement('label'); onL.textContent = 'Send these alerts'; const on = document.createElement('input'); on.type = 'checkbox'; on.checked = !!cfg.hvn.on; on.setAttribute('aria-label', 'Send HVN alerts');
    on.onchange = () => { cfg.hvn.on = on.checked; saveCfg(); }; g.append(onL, on);
    const pl = document.createElement('label'); pl.textContent = 'Warn me when price is this close (% of price)'; const pi = document.createElement('input'); pi.type = 'number'; pi.min = 0.02; pi.max = 2; pi.step = 0.01; pi.value = cfg.hvn.pct;
    const ex = document.createElement('p');
    const exText = () => { const v = +pi.value || 0.15, px = this.market.last; ex.textContent = Number.isFinite(px) ? `At ${v}%, you get the alert about ${(px * v / 100).toLocaleString('en-US', { maximumFractionDigits: px > 1000 ? 0 : 2 })} away from the level on ${this.market.sym.short} (price ${px.toLocaleString('en-US', { maximumFractionDigits: 2 })}), before price reaches it.` : ''; };
    pi.onchange = () => { const v = Math.min(2, Math.max(0.02, +pi.value || 0.15)); pi.value = v; cfg.hvn.pct = v; exText(); saveCfg(); }; pi.oninput = exText;
    g.append(pl, pi);
    for (const [id, n] of [['BTC-SPOT', 'BTC spot'], ['BTC-PERP', 'BTC futures'], ['GOLD', 'Gold'], ['NQ', 'Nasdaq'], ['ES', 'S&P 500']]) {
      const l = document.createElement('label'); l.textContent = n; const c = document.createElement('input'); c.type = 'checkbox'; c.checked = cfg.hvn.markets.includes(id); c.setAttribute('aria-label', 'Alerts for ' + n);
      c.onchange = () => { cfg.hvn.markets = c.checked ? [...new Set([...cfg.hvn.markets, id])] : cfg.hvn.markets.filter(x => x !== id); saveCfg(); }; g.append(l, c);
    }
    const gb = g.parentNode; exText(); gb.appendChild(ex);
    const how = document.createElement('p'); how.textContent = 'Your server checks every minute, even when FlowDesk is closed on all your devices. It uses the same HVN levels as your chart (untouched levels only, with your HVN indicator settings). Each level alerts once, and only again after price has moved clearly away from it.'; gb.appendChild(how);
    const saved = document.createElement('p'); gb.appendChild(saved);
    if (!info.cfg || !info.cfg.tz) saveCfg(); else saved.textContent = '';
  }
  syncNote() { const n = document.getElementById('syncNote'); if (n) { n.textContent = this.syncState || 'Checking…'; n.className = /Could not/.test(this.syncState) ? 'note-bad' : 'note-ok'; } }
  openSettings(addFocus) {
    if (addFocus) this.set.setTab = 'exchange';
    this.renderSettings();
    if (!$('dSet').open) { $('dSet').showModal(); $('dSet').focus(); }
    if (addFocus) document.getElementById('addCode')?.focus();
  }
  renderSettings() {
    const TABS = [['style', 'Style'], ['market', 'This market'], ['data', 'Data'], ['exchange', 'Exchange'], ['alerts', 'Alerts'], ['sync', 'Sync']];
    const tab = TABS.some(t => t[0] === this.set.setTab) ? this.set.setTab : 'style';
    const tabs = $('setTabs'); tabs.innerHTML = '';
    for (const [k, n] of TABS) {
      const b = document.createElement('button'); b.textContent = n; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', k === tab);
      b.onclick = () => { this.set.setTab = k; save('settings', this.set); this.renderSettings(); };
      tabs.appendChild(b);
    }
    const b = $('setBody'); b.innerHTML = ''; b.scrollTop = 0;
    const group = (title, note) => {
      const box = document.createElement('section'); box.className = 'grp';
      if (title) { const h = document.createElement('h3'); h.textContent = title; box.appendChild(h); }
      const g = document.createElement('div'); g.className = 'prm'; box.appendChild(g);
      if (note) { const x = document.createElement('p'); x.textContent = note; box.appendChild(x); }
      b.appendChild(box); return g;
    };
    const redraw = () => { this.chart.cache.clear(); this.chart.invalidate(); };
    const m = this.market, per = this.per(m.sym.id);

    if (tab === 'style') {
      let g = group('Appearance');
      const lab = document.createElement('label'); lab.textContent = 'Theme'; g.appendChild(lab);
      const seg = document.createElement('div'); seg.className = 'seg mini'; seg.setAttribute('role', 'radiogroup');
      for (const [v, n] of [['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']]) {
        const x = document.createElement('button'); x.textContent = n; x.setAttribute('role', 'radio'); x.setAttribute('aria-checked', this.set.theme === v);
        x.onclick = () => { this.set.theme = v; this.look(); this.saveAll(); this.renderSettings(); }; seg.appendChild(x);
      }
      g.appendChild(seg);
      const mode = document.documentElement.dataset.theme || 'dark';
      this.set.colors = this.set.colors || {}; const cs = this.set.colors[mode] || (this.set.colors[mode] = {});
      const def = DEFAULT_COLORS[mode];
      for (const [k, n] of [['up', 'Buy colour (up bars, buy bubbles)'], ['dn', 'Sell colour (down bars, sell bubbles)'], ['bg', 'Chart background']]) {
        const l = document.createElement('label'); l.textContent = n; g.appendChild(l);
        const el = document.createElement('input'); el.type = 'color'; el.value = cs[k] || def[k]; el.setAttribute('aria-label', n);
        el.oninput = () => { cs[k] = el.value; this.look(); };
        el.onchange = () => { cs[k] = el.value; this.look(); this.saveAll(); };
        g.appendChild(el);
      }
      const rc = document.createElement('button'); rc.className = 'ghost'; rc.textContent = 'Reset colours';
      rc.onclick = () => { this.set.colors[mode] = {}; this.look(); this.saveAll(); this.renderSettings(); };
      g.append(document.createElement('span'), rc);
      const note = document.createElement('p'); note.textContent = `Colours are kept separately for the ${mode} theme. Bars, bubbles, the volume profile, delta and the ladder all use the same buy and sell colours.`; g.parentNode.appendChild(note);

      g = group('Chart');
      const sl = document.createElement('label'); sl.textContent = 'Chart type'; g.appendChild(sl);
      const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Chart type');
      for (const [v, n] of STYLES) sel.add(new Option(n === 'Heat' ? 'Heatmap only' : n, v));
      sel.value = this.set.style || 'auto'; sel.onchange = () => { this.set.style = sel.value; this.saveAll(); this.renderTop(); this.chart.invalidate(); }; g.appendChild(sel);
      const rb = this.param(g, { label: 'Empty space on the right (bars)', min: 0, max: 300 }, this.set, 'rightBars');
      rb.addEventListener('change', () => { this.chart.reset(); });
      this.param(g, { label: 'Footprint imbalance ratio', min: 1.5, max: 10, step: 0.5 }, this.set, 'imbRatio');
      this.param(g, { label: 'Ladder rows merged', min: 1, max: 50 }, this.set, 'domRows');
      this.param(g, { label: 'Indicator names on chart' }, this.set, 'legend');
      this.param(g, { label: 'Battery saver (fewer live redraws)' }, this.set, 'lowPower');
      const tip = document.createElement('p'); tip.textContent = 'Tip: drag the chart to the left to leave more room on the right. The chart keeps that room while new bars come in. Double-click (or double-tap) the chart to reset.'; g.parentNode.appendChild(tip);

      g = group('Layout');
      const rs = document.createElement('button'); rs.className = 'ghost'; rs.textContent = `Reset ${this.phone ? 'phone' : 'desk'} layout`;
      rs.onclick = () => { if (!confirm(`Put the ${this.phone ? 'phone' : 'desk'} indicators back to the default set?`)) return; this.layouts[this.mode] = DEFAULT_LAYOUTS()[this.mode]; this.ensureHeat(); this.saveAll(); redraw(); $('dSet').close(); };
      g.append(document.createElement('span'), rs);
    }

    if (tab === 'market') {
      const srvRow = RECORDED.has(m.sym.id) ? m.sym.row : 0;
      const g = group(m.sym.label || m.sym.short, srvRow ? `Row size is the price step for footprint, profile, heatmap and the ladder. Recorded history uses ${srvRow}, so the row size snaps to a multiple of it.` : 'Row size is the price step for footprint, profile, heatmap and the ladder.');
      const rowEl = this.param(g, { label: 'Row size (price)', min: srvRow || 0.0001, step: srvRow || 'any' }, { row: m.row }, 'row');
      rowEl.onchange = () => { let v = +rowEl.value; if (!(v > 0)) return; if (srvRow) v = Math.max(1, Math.round(v / srvRow)) * srvRow; rowEl.value = v; per.row = v; m.setRow(v); redraw(); this.saveAll(); };
      const bigEl = this.param(g, { label: 'Big trade size (US$)', min: 1000, step: 1000 }, { big: per.big || m.sym.big }, 'big');
      bigEl.onchange = () => { const v = +bigEl.value; if (v > 0) { per.big = v; m.set = per; this.saveAll(); this.feed.setTf(); this.chart.invalidate(); } };
      if (m.sym.standIn) { const x = document.createElement('p'); x.textContent = `This is a stand-in, not CME ${m.sym.standIn}. Its price follows ${m.sym.standIn}, but volume and big trades come from a smaller crowd.`; g.parentNode.appendChild(x); }
    }

    if (tab === 'data') {
      const g = group('History and heatmap', 'BTC, gold, Nasdaq and S&P load their order flow history from your server. History hours apply to markets you add yourself (Binance only). Heatmap and history changes apply when you switch market or reopen the app.');
      this.param(g, { label: 'History hours, spot', min: 0, max: 24, step: 0.5 }, this.set, 'histSpot');
      this.param(g, { label: 'History hours, futures', min: 0, max: 12, step: 0.5 }, this.set, 'histFut');
      this.param(g, { label: 'Heatmap range (± % of price)', min: 0.2, max: 3, step: 0.1 }, this.set, 'heatPct');
      this.param(g, { label: 'Heatmap snapshot (seconds)', min: 0.5, max: 10, step: 0.5 }, this.set, 'heatSec');
    }

    if (tab === 'exchange') {
      let g = group('Where the data comes from');
      for (const [n, v] of [['BTC', 'Binance spot and futures'], ['Gold', 'Binance XAUUSDT futures (stand-in)'], ['Nasdaq, S&P', 'Hyperliquid XYZ100 / SP500 (stand-ins)'], ['Options walls', 'Deribit (about 8 hours late)']]) { const a = document.createElement('label'); a.textContent = n; const c = document.createElement('span'); c.className = 'val'; c.textContent = v; g.append(a, c); }
      g = group('Add a market', 'Any Binance spot or futures symbol (ETHUSDT, SOLUSDT…) or Hyperliquid coin (ETH, xyz:GOLD, xyz:TSLA). Added markets have no recorded history.');
      const vl = document.createElement('label'); vl.textContent = 'Exchange'; g.appendChild(vl);
      const ven = document.createElement('select'); ven.setAttribute('aria-label', 'Exchange'); for (const [v, n] of [['binance-spot', 'Binance Spot'], ['binance-futures', 'Binance Futures'], ['hyperliquid', 'Hyperliquid']]) ven.add(new Option(n, v)); g.appendChild(ven);
      const cl = document.createElement('label'); cl.textContent = 'Symbol'; g.appendChild(cl);
      const codeIn = document.createElement('input'); codeIn.id = 'addCode'; codeIn.placeholder = 'e.g. ETHUSDT'; codeIn.setAttribute('aria-label', 'Symbol'); g.appendChild(codeIn);
      const add = document.createElement('button'); add.textContent = 'Add market'; add.className = 'primary full'; g.parentNode.appendChild(add);
      add.onclick = () => { if (!codeIn.value.trim()) { codeIn.focus(); return; } const s = customSymbol(ven.value, codeIn.value); if (!this.set.customSyms.some(x => x.id === s.id)) this.set.customSyms.push(s); this.saveAll(); $('dSet').close(); this.switchSymbol(s.id); };
      if (this.set.customSyms.length) {
        g = group('Your added markets');
        for (const s of this.set.customSyms) { const l = document.createElement('label'); l.textContent = s.label; const x = document.createElement('button'); x.className = 'ghost'; x.textContent = 'Remove'; x.onclick = () => { this.set.customSyms = this.set.customSyms.filter(y => y.id !== s.id); this.saveAll(); if (this.symId === s.id) this.switchSymbol(BUILTIN[0].id); this.renderSettings(); }; g.append(l, x); }
      }
    }

    if (tab === 'alerts') this.renderAlerts(b, group);

    if (tab === 'sync') {
      const g = group('Sync between devices', 'Your indicators and settings are saved to your own server. To use the same setup on another device, open this link there once, or paste the code on that device.');
      const box = g.parentNode; g.remove();
      const code = document.createElement('div'); code.className = 'code'; code.textContent = this.code; box.appendChild(code);
      const row = document.createElement('div'); row.className = 'row';
      const copy = document.createElement('button'); copy.textContent = 'Copy link for another device';
      copy.onclick = async () => { const link = `${location.origin}${location.pathname}#sync=${this.code}`; try { await navigator.clipboard.writeText(link); copy.textContent = 'Link copied'; } catch { prompt('Copy this link:', link); } };
      row.appendChild(copy); box.appendChild(row);
      const row2 = document.createElement('div'); row2.className = 'row';
      const inp = document.createElement('input'); inp.placeholder = 'Paste a code from your other device'; inp.setAttribute('aria-label', 'Sync code');
      const use = document.createElement('button'); use.textContent = 'Use code';
      use.onclick = async () => { const v = inp.value.trim().replace(/^.*#sync=/, ''); if (v.length < 24) { inp.focus(); this.syncState = 'That code is too short. It should be 36 characters.'; this.syncNote(); return; } this.code = v; save('sync', v); this.syncedAt = 0; await this.pull(); code.textContent = v; inp.value = ''; };
      row2.append(inp, use); box.appendChild(row2);
      const note = document.createElement('p'); note.id = 'syncNote'; box.appendChild(note); this.syncNote();
    }
  }
}

window.app = new App();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
