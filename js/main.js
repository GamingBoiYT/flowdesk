import { BUILTIN, TIMEFRAMES, customSymbol, autoRow } from './symbols.js';
import { load, save } from './store.js';
import { Market } from './engine.js';
import { makeFeed } from './feeds.js';
import { Chart } from './chart.js';
import { Ladder } from './dom.js';
import { BUILTIN_STUDIES, STUDY_MAP, registerCustom, unregisterCustom, CUSTOM_TEMPLATE, trendLabel } from './studies.js';

const $ = id => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 9);
const small = matchMedia('(max-width:700px)').matches;
const DEFAULT_SET = { style: 'auto', histSpot: 3, histFut: 1, heatPct: 1.5, heatSec: 1, imbRatio: 3, domRows: 1, lowPower: small, rightBars: 8, legend: !small, per: {}, customSyms: [] };
const mk = (id, extra = {}) => ({ uid: uid(), id, on: true, p: { ...STUDY_MAP[id].def }, ...extra });
const DEFAULT_STUDIES = () => [mk('heatmap'), mk('vprofile'), mk('hvn'), mk('vwap'), mk('bubbles'), mk('trend'), mk('volume'), mk('delta'), mk('cvd'), mk('domination')];

class App {
  constructor() {
    this.set = { ...DEFAULT_SET, ...load('settings', {}) };
    this.customs = load('customs', []); for (const c of this.customs) registerCustom(c);
    const saved = load('studies', null);
    this.studies = (saved || DEFAULT_STUDIES()).filter(s => STUDY_MAP[s.id]).map(s => ({ ...s, p: { ...STUDY_MAP[s.id].def, ...s.p } }));
    this.tf = load('tf', 6e4); this.symId = new URLSearchParams(location.search).get('sym') || load('sym', 'BTC-SPOT');
    this.qtyDp = 2;
    this.chart = new Chart($('chart'), this); this.ladder = new Ladder($('dom'), this);
    this.ui(); this.switchSymbol(this.symId);
    setInterval(() => this.everySecond(), 1000);
    let lastHeat = 0;
    setInterval(() => { if (this.market && Date.now() - lastHeat >= this.set.heatSec * 1000 - 50) { lastHeat = Date.now(); this.market.sampleHeat(this.set.heatPct / 100, 7200); this.chart.invalidate(); } }, 250);
    setInterval(() => { if (!$('dom').hidden) this.ladder.draw(); }, this.set.lowPower ? 400 : 200);
    setInterval(() => this.header(), 400);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.market && !this.market.connected) this.switchSymbol(this.symId); });
  }
  get lowPower() { return this.set.lowPower; }
  symbols() { return [...BUILTIN.filter(s => s.id !== 'DEMO' || /demo/.test(location.search) || this.symId === 'DEMO'), ...this.set.customSyms]; }
  per(id) { return this.set.per[id] || (this.set.per[id] = {}); }
  saveAll() { save('settings', this.set); save('studies', this.studies.map(({ uid, id, on, p, h, name }) => ({ uid, id, on, p, h, name }))); save('customs', this.customs); }

  switchSymbol(id) {
    const sym = this.symbols().find(s => s.id === id) || BUILTIN[0];
    if (this.feed) this.feed.stop();
    this.symId = sym.id; save('sym', sym.id);
    const per = this.per(sym.id);
    const m = new Market(sym, this.tf, per); if (per.row) m.row = per.row;
    m.onChange = () => this.chart.invalidate();
    this.market = m; this.trendNow = null; this.chart.end = null; this.chart.follow = true; this.chart.yAuto = true; this.chart.cache.clear(); this.chart.heatKey = '';
    const fut = sym.venue === 'binance-futures';
    this.feed = makeFeed(m, { backfillH: fut ? this.set.histFut : this.set.histSpot });
    this.feed.start();
    $('sym').value = sym.id; this.header(); this.chart.invalidate();
  }
  async setTf(tf) {
    this.tf = tf; save('tf', tf); const m = this.market; m.setTf(tf); this.chart.end = null; this.chart.follow = true; this.chart.yAuto = true;
    try { await this.feed.setTf(); } catch (e) { m.setStatus(e.message); }
  }
  everySecond() {
    const m = this.market; if (!m) return; m.tick();
    if (!m.sym.row && !this.per(m.sym.id).row && Number.isFinite(m.last)) { const r = autoRow(m.last); this.per(m.sym.id).row = r; m.setRow(r); this.saveAll(); }
  }

  // ------------------------------------------------------------ header
  header() {
    const m = this.market; if (!m) return;
    const st = $('status'), txt = m.histNote && m.status === 'Live' && /Loading/.test(m.histNote) ? m.histNote : m.status;
    st.className = m.connected ? 'ok' : /Cannot|said|error/i.test(m.status) ? 'bad' : ''; st.querySelector('b').textContent = txt; st.title = txt;
    const L = m.bars[m.bars.length - 1]; $('price').textContent = L ? L.c.toLocaleString('en-US', { minimumFractionDigits: m.sym.dp, maximumFractionDigits: m.sym.dp }) : '–';
    const d = m.domination(60), pct = Math.round(d.pct * 100);
    $('gB').style.width = pct + '%'; $('gT').textContent = d.b + d.s > 0 ? (small ? `B ${pct}% · S ${100 - pct}%` : `Buyers ${pct}% · Sellers ${100 - pct}%`) : 'no trades yet';
    const tn = this.trendNow, tb = $('trendB');
    if (tn && this.studies.some(s => s.id === 'trend' && s.on)) { tb.hidden = false; tb.textContent = trendLabel(tn.score, tn.adx); tb.style.background = tn.score > 25 ? '#164a35' : tn.score < -25 ? '#5a1f22' : '#232934'; } else tb.hidden = true;
    const ban = $('banner'), s = m.sym; let msg = '', info = false;
    if (s.standIn) msg = `Stand-in market: this is ${s.venue === 'hyperliquid' ? 'Hyperliquid' : 'Binance'}'s own order flow, not CME ${s.standIn}. Price follows ${s.standIn}, but volume, big trades and HVN levels come from a much smaller crowd.`;
    if (m.histNote && /Loading/.test(m.histNote)) { msg = (msg ? msg + '  ·  ' : '') + m.histNote; }
    else if (m.histNote && s.venue === 'hyperliquid') msg = (msg ? msg + '  ·  ' : '') + m.histNote;
    if (!msg && s.venue === 'demo') { msg = 'Simulated data for testing.'; info = true; }
    ban.hidden = !msg; ban.textContent = msg; ban.className = info ? 'info' : '';
  }

  // ------------------------------------------------------------ controls
  ui() {
    const sel = $('sym');
    const fill = () => { sel.innerHTML = ''; for (const s of this.symbols()) sel.add(new Option(s.label, s.id)); sel.add(new Option('+ Add a market…', '__add')); sel.value = this.symId; };
    fill(); this.fillSymbols = fill;
    sel.onchange = () => { if (sel.value === '__add') { sel.value = this.symId; this.openSettings(true); } else this.switchSymbol(sel.value); };
    for (const [n, ms] of TIMEFRAMES) $('tf').add(new Option(n, ms)); $('tf').value = this.tf;
    $('tf').onchange = () => this.setTf(+$('tf').value);
    $('style').value = this.set.style; $('style').onchange = () => { this.set.style = $('style').value; this.saveAll(); this.chart.invalidate(); };
    $('bDom').onclick = () => { const d = $('dom'); d.hidden = !d.hidden; $('bDom').classList.toggle('on', !d.hidden); this.chart.invalidate(); };
    $('bInd').onclick = () => { this.renderInd(); $('dInd').showModal(); };
    $('bSet').onclick = () => this.openSettings(false);
    $('indSearch').oninput = () => this.renderInd();
    $('bNew').onclick = () => this.editCustom(null);
    $('cSave').onclick = () => this.saveCustom();
    $('cDel').onclick = () => this.deleteCustom();
    addEventListener('keydown', e => { if (e.target.closest('input,textarea,select')) return; const i = TIMEFRAMES.findIndex(t => t[1] === this.tf); if (e.key === '+' && i < TIMEFRAMES.length - 1) { $('tf').value = TIMEFRAMES[i + 1][1]; this.setTf(TIMEFRAMES[i + 1][1]); } if (e.key === '-' && i > 0) { $('tf').value = TIMEFRAMES[i - 1][1]; this.setTf(TIMEFRAMES[i - 1][1]); } });
  }
  renderInd() {
    const q = $('indSearch').value.trim().toLowerCase(), act = $('active'), lib = $('library'), mine = $('mine');
    act.innerHTML = ''; lib.innerHTML = ''; mine.innerHTML = '';
    for (const s of this.studies) {
      const d = STUDY_MAP[s.id]; if (!d) continue;
      const box = document.createElement('div'); box.className = 'act';
      box.innerHTML = `<div class="t"><b></b><span><button data-a="eye">${s.on ? 'Hide' : 'Show'}</button>${d.custom ? '<button data-a="edit">Edit</button>' : ''}<button data-a="rm">✕</button></span></div><div class="prm"></div>`;
      box.querySelector('b').textContent = (s.name || d.name) + (d.pane === 'sub' ? '  (panel)' : '');
      const prm = box.querySelector('.prm');
      for (const [k, sc] of Object.entries(d.schema || {})) this.param(prm, sc, s.p, k);
      if (d.pane === 'sub') this.param(prm, { label: 'Panel height', min: 40, max: 400, step: 10 }, s, 'h', d.h || 70);
      box.onclick = e => {
        const a = e.target.dataset.a; if (!a) return;
        if (a === 'eye') s.on = !s.on; if (a === 'rm') this.studies.splice(this.studies.indexOf(s), 1);
        if (a === 'edit') { this.editCustom(this.customs.find(c => 'custom:' + c.id === s.id)); return; }
        this.saveAll(); this.chart.invalidate(); this.renderInd();
      };
      act.appendChild(box);
    }
    if (!this.studies.length) act.innerHTML = '<p style="color:#8b93a1">Nothing yet — add from the list.</p>';
    let grp = '';
    for (const d of BUILTIN_STUDIES) {
      if (q && !d.name.toLowerCase().includes(q) && !d.group.toLowerCase().includes(q)) continue;
      if (d.group !== grp) { grp = d.group; const h = document.createElement('div'); h.className = 'lib-g'; h.textContent = grp; lib.appendChild(h); }
      lib.appendChild(this.libRow(d.name + (d.pane === 'sub' ? ' (panel)' : ''), () => this.addStudy(d.id)));
    }
    for (const c of this.customs) mine.appendChild(this.libRow(c.name, () => this.addStudy('custom:' + c.id), () => this.editCustom(c)));
    if (!this.customs.length) mine.innerHTML = '<p style="color:#8b93a1;font-size:12px">Write your own, or paste one Claude writes for you.</p>';
  }
  libRow(name, add, edit) {
    const r = document.createElement('div'); r.className = 'lib'; r.innerHTML = '<span></span><span></span>'; r.firstChild.textContent = name;
    const b = document.createElement('button'); b.textContent = 'Add'; b.onclick = add; r.lastChild.appendChild(b);
    if (edit) { const e = document.createElement('button'); e.textContent = 'Edit'; e.onclick = edit; r.lastChild.prepend(e); }
    return r;
  }
  addStudy(id) { this.studies.push(mk(id)); this.saveAll(); this.chart.invalidate(); this.renderInd(); }
  param(parent, sc, obj, k, fallback) {
    const lab = document.createElement('label'); lab.textContent = sc.label || k; parent.appendChild(lab);
    const v = obj[k] ?? fallback; let el;
    if (sc.opts) { el = document.createElement('select'); for (const o of sc.opts) el.add(new Option(o, o)); el.value = v; }
    else if (sc.type === 'color') { el = document.createElement('input'); el.type = 'color'; el.value = v; }
    else if (typeof v === 'boolean') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = v; }
    else { el = document.createElement('input'); el.type = 'number'; el.value = v; if (sc.min != null) el.min = sc.min; if (sc.max != null) el.max = sc.max; el.step = sc.step || 1; }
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
    try { const r = def.calc(this.market.bars); if (!r.plots.length) throw new Error('returned no lines'); }
    catch (e) { $('cErr').textContent = 'Problem: ' + e.message; if (this.editing) registerCustom(this.editing); else unregisterCustom(next.id); return; }
    const i = this.customs.findIndex(x => x.id === next.id); if (i >= 0) this.customs[i] = next; else this.customs.push(next);
    const st = this.studies.find(s => s.id === def.id); if (st) st.name = next.name; else this.studies.push({ uid: uid(), id: def.id, on: true, p: {}, name: next.name });
    this.chart.cache.clear(); this.saveAll(); $('dCode').close(); this.renderInd(); this.chart.invalidate();
  }
  deleteCustom() {
    const c = this.editing; if (!c || !confirm(`Delete "${c.name}"?`)) return;
    this.customs = this.customs.filter(x => x.id !== c.id); this.studies = this.studies.filter(s => s.id !== 'custom:' + c.id);
    unregisterCustom(c.id); this.saveAll(); $('dCode').close(); this.renderInd(); this.chart.invalidate();
  }

  // ------------------------------------------------------------ settings
  openSettings(addFocus) {
    const b = $('setBody'), m = this.market, per = this.per(m.sym.id); b.innerHTML = '';
    const sec = (t, p) => { const h = document.createElement('h4'); h.textContent = t; b.appendChild(h); if (p) { const x = document.createElement('p'); x.textContent = p; b.appendChild(x); } const g = document.createElement('div'); g.className = 'prm'; b.appendChild(g); return g; };
    let g = sec(`This market: ${m.sym.label}`, 'Row size sets the price step for footprint, profile, heatmap and DOM. Big trade size sets the smallest bubble.');
    const rowEl = this.param(g, { label: 'Row size (price)', min: 0.0001, step: 'any' }, { row: m.row }, 'row');
    rowEl.onchange = () => { const v = +rowEl.value; if (v > 0) { per.row = v; m.setRow(v); this.chart.cache.clear(); this.saveAll(); this.chart.invalidate(); } };
    const bigEl = this.param(g, { label: 'Big trade size (US$)', min: 1000, step: 1000 }, { big: per.big || m.sym.big }, 'big');
    bigEl.onchange = () => { const v = +bigEl.value; if (v > 0) { const old = m.keepUsd; per.big = v; if (m.keepUsd < old) m.recomputeBig(); this.saveAll(); this.chart.invalidate(); } };
    g = sec('Data', 'History downloads past trades so the footprint and delta are filled in when you open a market. More hours = slower start. Binance only.');
    this.param(g, { label: 'History hours — spot', min: 0, max: 24, step: 0.5 }, this.set, 'histSpot');
    this.param(g, { label: 'History hours — futures', min: 0, max: 12, step: 0.5 }, this.set, 'histFut');
    this.param(g, { label: 'Heatmap range (± % of price)', min: 0.2, max: 10, step: 0.1 }, this.set, 'heatPct');
    this.param(g, { label: 'Heatmap snapshot every (seconds)', min: 0.25, max: 10, step: 0.25 }, this.set, 'heatSec');
    g = sec('Display');
    this.param(g, { label: 'Footprint imbalance ratio', min: 1.5, max: 10, step: 0.5 }, this.set, 'imbRatio');
    this.param(g, { label: 'DOM rows merged', min: 1, max: 50 }, this.set, 'domRows');
    this.param(g, { label: 'Empty bars on the right', min: 0, max: 200 }, this.set, 'rightBars');
    this.param(g, { label: 'Battery saver (fewer redraws)' }, this.set, 'lowPower');
    this.param(g, { label: 'Indicator names on chart' }, this.set, 'legend');
    g = sec('Add a market', 'Any Binance spot or futures symbol (e.g. ETHUSDT, SOLUSDT) or Hyperliquid coin (e.g. ETH, xyz:GOLD, xyz:TSLA).');
    const ven = document.createElement('select'); for (const [v, n] of [['binance-spot', 'Binance Spot'], ['binance-futures', 'Binance Futures'], ['hyperliquid', 'Hyperliquid']]) ven.add(new Option(n, v));
    const code = document.createElement('input'); code.placeholder = 'Symbol, e.g. ETHUSDT';
    g.appendChild(ven); g.appendChild(code);
    const add = document.createElement('button'); add.textContent = 'Add market'; add.className = 'primary wide'; b.appendChild(add);
    add.onclick = () => { if (!code.value.trim()) return; const s = customSymbol(ven.value, code.value); if (!this.set.customSyms.some(x => x.id === s.id)) this.set.customSyms.push(s); this.saveAll(); this.fillSymbols(); $('dSet').close(); this.switchSymbol(s.id); };
    if (this.set.customSyms.length) {
      g = sec('Your added markets');
      for (const s of this.set.customSyms) { const l = document.createElement('label'); l.textContent = s.label; const x = document.createElement('button'); x.textContent = 'Remove'; x.onclick = () => { this.set.customSyms = this.set.customSyms.filter(y => y.id !== s.id); this.saveAll(); this.fillSymbols(); if (this.symId === s.id) this.switchSymbol(BUILTIN[0].id); this.openSettings(false); }; g.appendChild(l); g.appendChild(x); }
    }
    g = sec('Reset');
    const rs = document.createElement('button'); rs.textContent = 'Reset indicators to default'; rs.onclick = () => { this.studies = DEFAULT_STUDIES(); this.saveAll(); this.chart.invalidate(); $('dSet').close(); };
    g.appendChild(document.createElement('span')); g.appendChild(rs);
    const note = document.createElement('p'); note.textContent = 'Changes to history hours and heatmap apply when you switch market or reload.'; b.appendChild(note);
    $('dSet').showModal(); if (addFocus) code.focus();
  }
}

window.app = new App();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
