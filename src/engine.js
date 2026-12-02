/* WTPT 슬라이드 엔진 — 외부 요청 없음, 데이터(JSON) → 화면 렌더링.
 * 슬라이드 본문(인터랙션)과 모션그래픽이 같은 deck 데이터/렌더 파이프라인을 공유한다. */
(() => {
'use strict';

/* ---------- 유틸 ---------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
};
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const SAFE_COLOR = /^#[0-9a-f]{3,8}$/i;
const TOKENS = { fg: 'var(--fg)', accent: 'var(--accent)', accent2: 'var(--accent2)', muted: 'var(--muted)' };
const col = (c, d = 'fg') => TOKENS[c] || (SAFE_COLOR.test(c || '') ? c : TOKENS[d]);
const SERIES_COL = ['var(--accent)', 'var(--accent2)', 'var(--muted)'];

/* ---------- 데이터 ---------- */
const deck = JSON.parse(document.getElementById('deck-data').textContent);
const PRISTINE = '<!doctype html>\n' + document.documentElement.outerHTML; // 내보내기용 원본(렌더 전)
deck.meta = Object.assign({ title: 'Untitled', aspect: '16:9', allowShorts: true, muted: false, sound: true, durationMin: 10, lang: 'ko', startAt: 2, hoverFill: true, startFullscreen: true }, deck.meta);
deck.theme = Object.assign({ wordBreak: 'keep-all' }, deck.theme);
deck.slides = deck.slides || [];

const st = {
  i: Math.max(0, (parseInt(location.hash.slice(1), 10) || 1) - 1), step: 0, total: 0,
  edit: false, muted: !!deck.meta.muted, shorts: deck.meta.aspect === '9:16',
  auto: false, dirty: false, toc: false, cleanup: null, autoTimer: 0, sheet: null,
};
if (st.i >= deck.slides.length) st.i = 0;
const getPath = p => p.split('.').reduce((o, k) => (o == null ? o : o[k]), deck);
function setPath(p, val) {
  const k = p.split('.'); let o = deck;
  for (let n = 0; n < k.length - 1; n++) o = o[k[n]];
  const last = k[k.length - 1];
  if (typeof o[last] === 'number') { const f = parseFloat(String(val).replace(/,/g, '')); if (!isNaN(f)) o[last] = f; }
  else o[last] = val;
}
const T = (path, tag, cls) => h(tag, { class: cls, 'data-path': path }, String(getPath(path) ?? ''));
function makeEditable(rootEl) {
  if (!st.edit) return;
  for (const e of rootEl.querySelectorAll('[data-path]')) { e.setAttribute('contenteditable', 'plaintext-only'); if (e.contentEditable !== 'plaintext-only') e.contentEditable = 'true'; e.spellcheck = false; }
}
const step = el => { el.classList.add('step'); return el; };
const shell = (cls, ...kids) => h('section', { class: 'slide ' + cls }, ...kids);
const fmtNum = v => Number(v).toLocaleString('ko-KR');

/* ---------- 사운드(합성, 파일 없음). 무음 옵션이 켜지면 AudioContext 자체를 만들지 않는다 ---------- */
let ac = null;
function cue(kind) {
  if (st.muted || deck.meta.sound === false) return;
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    const t = ac.currentTime;
    const P = { hit: [140, 60, 0.25], tick: [1200, 900, 0.06], whoosh: [300, 1400, 0.35], rise: [220, 880, 0.5] }[kind] || [440, 440, 0.1];
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = kind === 'hit' ? 'sine' : 'triangle';
    o.frequency.setValueAtTime(P[0], t); o.frequency.exponentialRampToValueAtTime(P[1], t + P[2]);
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + P[2]);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + P[2] + 0.03);
  } catch (_) { /* 오디오 불가 환경은 조용히 무시 */ }
}

/* ---------- 슬라이드 렌더러: (slide, index) → { el, enter?, leave? } ---------- */
const RENDER = {
  title(s, i) {
    return { el: shell('t-title',
      s.kicker != null && T(`slides.${i}.kicker`, 'div', 'kicker'),
      T(`slides.${i}.title`, 'h1'),
      s.subtitle != null && T(`slides.${i}.subtitle`, 'p', 'sub'),
      s.startButton && h('button', { class: 'start', onclick: ev => { ev.stopPropagation(); if (!st.edit) startShow(); } }, String(s.startButton))) };
  },

  bullets(s, i) {
    const items = s.items || [];
    const ul = h('ul', { class: 'list' }, items.map((_, n) => step(h('li', {},
      T(`slides.${i}.items.${n}`, 'span'),
      st.edit && h('button', { class: 'xbtn', title: '항목 삭제', onclick: ev => { ev.stopPropagation(); snap(); items.splice(n, 1); touch(); render(); } }, '×')))));
    return { el: shell('t-bullets',
      s.kicker != null && T(`slides.${i}.kicker`, 'div', 'kicker'),
      T(`slides.${i}.title`, 'h2'), ul,
      st.edit && h('button', { class: 'addbtn', onclick: ev => { ev.stopPropagation(); snap(); items.push('새 항목'); touch(); render(); } }, '+ 항목 추가')) };
  },

  stats(s, i) {
    const wrap = h('div', { class: 'stats' }, (s.items || []).map((it, n) => {
      const pct = clamp(it.percent ?? (it.suffix === '%' ? it.value : 0), 0, 100);
      const num = h('span', { 'data-path': `slides.${i}.items.${n}.value` }, st.edit ? fmtNum(it.value) : '0');
      const el = step(h('div', { class: 'stat', style: `--off:${100 - pct}` },
        (() => { const r = svgEl('svg', { viewBox: '0 0 36 36', class: 'ring' });
          r.append(svgEl('circle', { class: 'bg', cx: 18, cy: 18, r: 15.9155 }), svgEl('circle', { class: 'fg', cx: 18, cy: 18, r: 15.9155, pathLength: 100 })); return r; })(),
        h('div', {},
          h('div', { class: 'val' }, num, it.suffix != null && T(`slides.${i}.items.${n}.suffix`, 'span', 'suf')),
          T(`slides.${i}.items.${n}.label`, 'div', 'lab'))));
      const fg = el.querySelector('.fg'); let last = 0;
      el._play = () => { el.classList.add('nt'); el.classList.remove('fill'); void el.offsetWidth; el.classList.remove('nt'); void el.offsetWidth; el.classList.add('fill'); countUp(num, it.value); last = performance.now(); };
      el.addEventListener('mouseenter', () => { if (deck.meta.hoverFill !== false && !st.edit && el.classList.contains('on') && performance.now() - last > 1800) el._play(); });
      void fg;
      return el;
    }));
    return { el: shell('t-stats', s.kicker != null && T(`slides.${i}.kicker`, 'div', 'kicker'), T(`slides.${i}.title`, 'h2'), wrap) };
  },

  chart(s, i) {
    const c = s.chart || { labels: [], series: [] };
    const n = c.labels.length, ser = c.series;
    const W = st.shorts ? 90 : 160, H = st.shorts ? 100 : 80, L = 14, R = 4, Tp = 6, B = 12;
    const raw = Math.max(1, ...ser.flatMap(x => x.values));
    const mag = Math.pow(10, Math.floor(Math.log10(raw))); const max = Math.ceil(raw / mag * 2) / 2 * mag || 1;
    const x = k => L + (W - L - R) * (k + 0.5) / n, y = v => Tp + (H - Tp - B) * (1 - v / max);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'csvg', preserveAspectRatio: 'xMinYMid meet' });
    for (let g = 0; g <= 4; g++) {
      const v = max * g / 4;
      svg.append(svgEl('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      const t = svgEl('text', { x: L - 1.5, y: y(v) + 1, 'text-anchor': 'end' }); t.textContent = fmtNum(+v.toFixed(2)); svg.append(t);
    }
    c.labels.forEach((lb, k) => { const t = svgEl('text', { x: x(k), y: H - 4, 'text-anchor': 'middle' }); t.textContent = lb; svg.append(t); });
    const bars = [];
    if (c.kind === 'line') {
      ser.forEach((sr, k) => {
        const d = sr.values.map((v, j) => `${j ? 'L' : 'M'}${x(j).toFixed(2)} ${y(v).toFixed(2)}`).join(' ');
        svg.append(svgEl('path', { class: 'ln', d, pathLength: 1, stroke: SERIES_COL[k % 3] }));
        sr.values.forEach((v, j) => { const p = svgEl('circle', { class: 'pt', cx: x(j), cy: y(v), r: 1.1, fill: SERIES_COL[k % 3] }); p.dataset.i = j; bars.push(p); svg.append(p); });
      });
    } else {
      const gw = (W - L - R) / n, bw = gw * 0.72 / ser.length;
      ser.forEach((sr, k) => sr.values.forEach((v, j) => {
        const r = svgEl('rect', { class: 'bar-r', x: x(j) - gw * 0.36 + k * bw, y: y(v), width: bw * 0.92, height: y(0) - y(v), rx: 0.8, fill: SERIES_COL[k % 3] });
        r.style.transitionDelay = (j * 0.06) + 's'; r.dataset.i = j; bars.push(r); svg.append(r);
      }));
    }
    const guide = svgEl('line', { class: 'guide', y1: Tp, y2: H - B }); svg.append(guide);
    const readout = h('div', { class: 'readout' });
    let idx = n - 1;
    const upd = () => {
      guide.setAttribute('x1', x(idx)); guide.setAttribute('x2', x(idx));
      bars.forEach(b => b.classList.toggle('hi', +b.dataset.i === idx));
      readout.replaceChildren(h('span', { class: 'ro-i' }, c.labels[idx] ?? ''),
        ...ser.map((sr, k) => h('span', {}, h('span', { class: 'ro-i' }, sr.name + ' '), h('b', { style: `color:${SERIES_COL[k % 3]}` }, fmtNum(sr.values[idx]) + (c.unit || '')))));
    };
    let lever = null;
    if (c.lever !== false && n > 1) {
      const knob = h('div', { class: 'knob' }), track = h('div', { class: 'track' }, knob);
      const place = () => { knob.style.top = ((1 - idx / (n - 1)) * 100) + '%'; };
      const fromEv = ev => { const r = track.getBoundingClientRect(); idx = Math.round((1 - clamp((ev.clientY - r.top) / r.height)) * (n - 1)); place(); upd(); };
      lever = h('div', { class: 'lever' }, h('span', {}, c.labels[n - 1]), track, h('span', {}, c.labels[0]));
      lever.addEventListener('pointerdown', ev => { ev.stopPropagation(); lever.setPointerCapture(ev.pointerId); fromEv(ev); lever.onpointermove = fromEv; });
      lever.addEventListener('pointerup', () => { lever.onpointermove = null; });
      lever.addEventListener('click', ev => ev.stopPropagation());
      place();
    }
    upd();
    const root = h('div', { class: 'chart chartcol' }, readout, svg,
      h('div', { class: 'legend' }, ser.map((sr, k) => h('span', {}, h('i', { style: `background:${SERIES_COL[k % 3]}` }), sr.name))),
      s.caption != null && T(`slides.${i}.caption`, 'div', 'caption'));
    const cbox = step(h('div', { class: 'chartbox' }, lever, root));
    let last = 0;
    const fill = () => { root.classList.add('nt'); root.classList.remove('on'); void root.offsetWidth; root.classList.remove('nt'); void root.offsetWidth; root.classList.add('on'); last = performance.now(); };
    cbox._play = fill;
    root.addEventListener('mouseenter', () => { if (deck.meta.hoverFill !== false && !st.edit && cbox.classList.contains('on') && performance.now() - last > 2000) fill(); });
    return { el: shell('t-chart', T(`slides.${i}.title`, 'h2'), cbox) };
  },

  image(s, i) {
    const box = h('div', { class: 'imgbox' }, s.src ? h('img', { src: s.src, alt: s.alt || '' }) : h('div', { class: 'ph' }, '이미지 없음'));
    if (st.edit) {
      const f = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
      f.addEventListener('change', () => { const file = f.files[0]; if (!file) return; const fr = new FileReader(); fr.onload = () => { snap(); s.src = fr.result; touch(); render(); }; fr.readAsDataURL(file); });
      box.append(f, h('button', { class: 'imgbtn', onclick: ev => { ev.stopPropagation(); f.click(); } }, '이미지 선택'));
    }
    return { el: shell('t-image', s.title != null && T(`slides.${i}.title`, 'h2'), step(box), s.caption != null && step(T(`slides.${i}.caption`, 'div', 'caption'))) };
  },

  lever(s, i) {
    const opts = s.options || [], N = opts.length;
    let idx = clamp(s.index || 0, 0, Math.max(0, N - 1));
    const pct = n => (N > 1 ? n / (N - 1) * 100 : 50);
    const knob = h('div', { class: 'knob' }), track = h('div', { class: 'track' }, knob);
    const stops = opts.map((o, n) => h('button', { class: 'stop', style: `top:${pct(n)}%`, onclick: ev => { ev.stopPropagation(); if (st.edit && ev.target.closest('[data-path]')) return; set(n); } }, T(`slides.${i}.options.${n}.label`, 'span')));
    const lv = h('div', { class: 'lvlever' }, track, ...stops);
    const panel = h('div', { class: 'lp' });
    function set(n) {
      idx = n; knob.style.top = pct(n) + '%'; stops.forEach((b, k) => b.classList.toggle('cur', k === n));
      const o = opts[n] || {};
      panel.replaceChildren(
        o.src && h('img', { src: o.src, alt: o.alt || '' }),
        h('div', { class: 'lp-t' }, T(`slides.${i}.options.${n}.title`, 'h3'),
          o.body != null && T(`slides.${i}.options.${n}.body`, 'p', 'lp-b'),
          Array.isArray(o.items) && h('ul', { class: 'sheet-list' }, o.items.map((_, k) => h('li', {}, T(`slides.${i}.options.${n}.items.${k}`, 'span'))))));
      panel.classList.remove('swap'); void panel.offsetWidth; panel.classList.add('swap'); makeEditable(panel);
    }
    const fromEv = ev => { const r = track.getBoundingClientRect(); set(Math.round(clamp((ev.clientY - r.top) / r.height) * Math.max(0, N - 1))); };
    track.addEventListener('pointerdown', ev => { ev.stopPropagation(); track.setPointerCapture(ev.pointerId); fromEv(ev); track.onpointermove = fromEv; });
    track.addEventListener('pointerup', () => { track.onpointermove = null; });
    track.addEventListener('click', ev => ev.stopPropagation());
    set(idx);
    return { el: shell('t-lever', T(`slides.${i}.title`, 'h2'), step(h('div', { class: 'lvbox' }, lv, panel))) };
  },

  metrics(s, i) {
    const years = s.years || [], ms = s.metrics || [];
    let idx = clamp(s.index ?? years.length - 1, 0, Math.max(0, years.length - 1)), on = false;
    const chips = h('div', { class: 'ychips' }, years.map((y, n) => h('button', { class: 'ychip', onclick: ev => { ev.stopPropagation(); if (st.edit && ev.target.closest('[data-path]')) return; idx = n; upd(); } }, T(`slides.${i}.years.${n}`, 'span'))));
    const rows = ms.map((m, k) => {
      const mx = Math.max(1, ...m.values), fill = h('div', { class: 'mfill2', style: `background:${SERIES_COL[k % 3]}` }), val = h('b', {}, '');
      return { m, mx, fill, val, el: h('div', { class: 'mrow' }, h('div', { class: 'mrow-h' }, T(`slides.${i}.metrics.${k}.name`, 'span', 'mname'), val), h('div', { class: 'mtrack2' }, fill)) };
    });
    function upd() {
      [...chips.children].forEach((c, n) => c.classList.toggle('cur', n === idx));
      rows.forEach(r => { const v = r.m.values[idx]; r.fill.style.width = on ? (v / r.mx * 100) + '%' : '0%'; r.val.textContent = fmtNum(v) + (r.m.unit || ''); });
    }
    const box = step(h('div', { class: 'mbox' }, chips, rows.map(r => r.el), s.caption != null && T(`slides.${i}.caption`, 'div', 'caption')));
    box._play = () => { on = false; upd(); void box.offsetWidth; requestAnimationFrame(() => { on = true; upd(); }); };
    upd();
    return { el: shell('t-metrics', T(`slides.${i}.title`, 'h2'), box) };
  },

  closing(s, i) {
    return { el: shell('t-closing', T(`slides.${i}.title`, 'h1'), s.subtitle != null && T(`slides.${i}.subtitle`, 'p', 'sub')) };
  },

  motion(s) { return motionView(s.motion || { scenes: [] }); },
};

function countUp(el, to) {
  if (st.edit || matchMedia('(prefers-reduced-motion:reduce)').matches) { el.textContent = fmtNum(to); return; }
  const t0 = performance.now(), D = 1100;
  const f = now => { const p = clamp((now - t0) / D); el.textContent = fmtNum(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}

/* ---------- 모션그래픽 플레이어 (장면 데이터 → 타임라인 재생) ---------- */
function motionView(m) {
  const scenes = m.scenes || [];
  const energy = clamp(Math.round(m.energy || 2), 1, 3);
  const enterT = [0.9, 0.6, 0.38][energy - 1];
  const total = m.duration || Math.max(1, ...scenes.map(sc => (sc.at || 0) + (sc.dur ?? 1.5)));
  const ease = p => { p = clamp(p); if (energy === 3) { const c1 = 1.9; return 1 + (c1 + 1) * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); } return energy === 2 ? 1 - Math.pow(1 - p, 3) : p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; };
  const root = h('div', { class: 'motion' });
  const layers = scenes.map(sc => {
    const e = h('div', { class: 'ms', style: `left:${sc.x ?? 50}%;top:${sc.y ?? 50}%` });
    const size = sc.size || 6;
    let upd = () => {};
    if (sc.kind === 'text') e.append(h('div', { class: 'mtxt', style: `font-size:calc(var(--u)*var(--t)*${+size});color:${col(sc.color)};font-weight:${+sc.weight || 700};font-family:var(--font-head)` }, sc.text || ''));
    else if (sc.kind === 'counter') {
      const n = h('div', { class: 'mtxt', style: `font-size:calc(var(--u)*var(--t)*${+size});color:${col(sc.color, 'accent')};font-weight:800;font-family:var(--font-head)` }); e.append(n);
      upd = p => { n.textContent = (sc.prefix || '') + fmtNum(Math.round((sc.from || 0) + ((sc.to ?? 100) - (sc.from || 0)) * p)) + (sc.suffix || ''); };
    } else if (sc.kind === 'bar') {
      const f = h('div', { class: 'mfill', style: `background:${col(sc.color, 'accent')}` });
      e.append(h('div', { class: 'mlab' }, sc.label || ''), h('div', { class: 'mtrack' }, f));
      upd = p => { f.style.width = (clamp(sc.value ?? 100, 0, 100) * p) + '%'; };
    } else if (sc.kind === 'shape') {
      const z = +size;
      e.append(h('div', { style: `width:calc(var(--u)*${z});height:calc(var(--u)*${z});background:${col(sc.color, 'accent')};border-radius:${sc.shape === 'rect' ? '12%' : '50%'}` }));
    }
    root.append(e); return { sc, e, upd };
  });
  const cues = (m.cues || []).slice().sort((a, b) => a.at - b.at);
  const btn = h('button', {}, '⏸'), range = h('input', { type: 'range', min: 0, max: total * 100, value: 0 }), lab = h('span', {}, '');
  const ctl = h('div', { class: 'mctl' }, btn, range, lab);
  ['click', 'pointerdown'].forEach(ev => ctl.addEventListener(ev, e => e.stopPropagation()));
  root.append(ctl);

  let t = 0, playing = false, raf = 0, last = 0, ci = 0;
  const draw = () => {
    for (const { sc, e, upd } of layers) {
      const local = t - (sc.at || 0);
      const pin = ease(local / (sc.enterDur || enterT)), a = clamp(local / (sc.enterDur || enterT) * 1.6);
      const out = sc.dur != null ? clamp((sc.dur - local) / 0.3) : 1;
      e.style.opacity = local < 0 ? 0 : a * out;
      const q = 1 - pin, dx = sc.enter === 'slide' ? -q * 8 : 0, dy = (!sc.enter || sc.enter === 'rise') ? q * 4 : 0, sk = sc.enter === 'zoom' ? 0.6 + 0.4 * pin : 1;
      e.style.transform = `translate(-50%,-50%) translate(calc(var(--u)*${dx.toFixed(3)}),calc(var(--u)*${dy.toFixed(3)})) scale(${sk.toFixed(3)})`;
      upd(clamp(ease(local / (sc.countDur || 1.6))));
    }
    range.value = t * 100; lab.textContent = t.toFixed(1) + ' / ' + total.toFixed(1) + 's';
  };
  const loop = now => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now; const prev = t; t += dt;
    while (ci < cues.length && cues[ci].at <= t && cues[ci].at >= prev - 1e-6) { cue(cues[ci].kind); ci++; }
    if (t >= total) { if (m.loop) { t = 0; ci = 0; } else { t = total; playing = false; btn.textContent = '↻'; } }
    draw(); if (playing) raf = requestAnimationFrame(loop);
  };
  const play = () => { if (t >= total) { t = 0; ci = 0; } playing = true; btn.textContent = '⏸'; last = performance.now(); raf = requestAnimationFrame(loop); };
  const pause = () => { playing = false; cancelAnimationFrame(raf); btn.textContent = '▶'; };
  btn.addEventListener('click', () => (playing ? pause() : play()));
  range.addEventListener('input', () => { t = range.value / 100; ci = cues.findIndex(c => c.at > t); if (ci < 0) ci = cues.length; draw(); });
  draw();
  return { el: shell('t-motion', root), enter() { if (st.edit) { t = total; draw(); btn.textContent = '↻'; return; } if (m.fullscreen && !document.fullscreenElement) { try { document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {} } if (m.autoplay === false) { draw(); btn.textContent = '▶'; } else play(); }, leave() { cancelAnimationFrame(raf); playing = false; }, motionTotal: total };
}

/* ---------- 새 슬라이드 템플릿 ---------- */
const NEW = {
  title: () => ({ type: 'title', kicker: 'KICKER', title: '새 제목', subtitle: '부제' }),
  bullets: () => ({ type: 'bullets', title: '새 슬라이드', items: ['핵심 1', '핵심 2', '핵심 3'] }),
  stats: () => ({ type: 'stats', title: '핵심 수치', items: [{ value: 50, suffix: '%', label: '지표 이름' }] }),
  chart: () => ({ type: 'chart', title: '새 차트', chart: { kind: 'bar', unit: '', lever: true, labels: ['A', 'B', 'C'], series: [{ name: '계열 1', values: [10, 20, 30] }] } }),
  image: () => ({ type: 'image', title: '이미지', src: '', caption: '' }),
  motion: () => ({ type: 'motion', motion: { duration: 5, energy: 2, loop: false, cues: [{ at: 0.2, kind: 'whoosh' }, { at: 1.4, kind: 'hit' }],
    scenes: [{ kind: 'text', text: '모션 제목', at: 0.2, size: 8, y: 40, enter: 'rise' }, { kind: 'counter', from: 0, to: 100, suffix: '%', at: 1.2, size: 10, y: 62, color: 'accent', enter: 'zoom' }] } }),
  lever: () => ({ type: 'lever', title: '사양 선택', options: [{ label: 'A', title: 'A 사양', body: '설명' }, { label: 'B', title: 'B 사양', body: '설명' }, { label: 'C', title: 'C 사양', body: '설명' }] }),
  metrics: () => ({ type: 'metrics', title: '연도별 지표', years: ['2023', '2024', '2025'], metrics: [{ name: '매출', unit: '억', values: [10, 20, 30] }, { name: '이익', unit: '억', values: [2, 5, 9] }] }),
  closing: () => ({ type: 'closing', title: '감사합니다', subtitle: '' }),
};
const TYPE_LABEL = { title: '표지', bullets: '목록', stats: '수치', chart: '차트', image: '이미지', motion: '모션', lever: '레버', metrics: '연도 지표', closing: '마무리' };

/* ---------- 사이드 페이지(하단 시트): 배경은 어둡게, 블러 없음 ---------- */
function addDetails(el, s, i) {
  if (!Array.isArray(s.details) || (!s.details.length && !st.edit)) return;
  const chips = step(h('div', { class: 'chips' }, s.details.map((d, n) => h('span', { class: 'chipwrap' },
    h('button', { class: 'chip', onclick: ev => { ev.stopPropagation(); if (st.edit && ev.target.closest('[data-path]')) return; openSheet(i, n); } }, T(`slides.${i}.details.${n}.label`, 'span')),
    st.edit && h('button', { class: 'xbtn', title: '열기', onclick: ev => { ev.stopPropagation(); openSheet(i, n); } }, '▲'),
    st.edit && h('button', { class: 'xbtn', title: '삭제', onclick: ev => { ev.stopPropagation(); snap(); s.details.splice(n, 1); touch(); render('keep'); } }, '×'))),
    st.edit && h('button', { class: 'addbtn', onclick: ev => { ev.stopPropagation(); snap(); s.details.push({ label: '새 상세', title: '제목', body: '내용' }); touch(); render('keep'); } }, '+ 상세')));
  el.append(chips);
}
function closeSheet() {
  const e = stage.querySelector('.dim'); st.sheet = null;
  if (e) { e.classList.remove('open'); setTimeout(() => e.remove(), 320); }
}
function openSheet(i, n) {
  closeSheet(); const d = deck.slides[i].details[n]; if (!d) return; st.sheet = n;
  const sheet = h('div', { class: 'sheet', onclick: ev => ev.stopPropagation() },
    h('button', { class: 'sheet-x', onclick: ev => { ev.stopPropagation(); closeSheet(); } }, '닫기 ✕'),
    T(`slides.${i}.details.${n}.title`, 'h3'),
    d.body != null && T(`slides.${i}.details.${n}.body`, 'p', 'sheet-body'),
    Array.isArray(d.items) && h('ul', { class: 'sheet-list' }, d.items.map((_, k) => h('li', {}, T(`slides.${i}.details.${n}.items.${k}`, 'span')))));
  const dim = h('div', { class: 'dim', onclick: closeSheet }, sheet);
  stage.append(dim); makeEditable(dim); void dim.offsetWidth; dim.classList.add('open');
}

/* ---------- 골격 ---------- */
const app = $('#app');
const stage = h('div', { class: 'stage' });
const stagewrap = h('div', { class: 'stagewrap' }, stage);
const tocEl = h('nav', { class: 'toc' });
const bar = h('div', { class: 'bar' });
app.append(h('div', { class: 'app', id: 'root' }, h('div', { class: 'shell' }, tocEl, h('div', { class: 'main' }, stagewrap, bar))));
const root = $('#root');
const prog = h('div', { class: 'prog' });

const btns = {};
const B = (id, label, fn, title) => (btns[id] = h('button', { title: title || '', onclick: fn }, label));
const pos = h('span', { class: 'pos' }, '');
const typeSel = h('select', { title: '새 슬라이드 유형' }, Object.keys(NEW).map(k => h('option', { value: k }, TYPE_LABEL[k])));
bar.append(
  h('div', { class: 'grp' }, B('prev', '◀', () => prev(), '이전 (←)'), pos, B('next', '▶', () => next(), '다음 (→ / Enter / 클릭)')),
  h('div', { class: 'grp' }, B('start', '▶ 발표 시작', startShow, `${deck.meta.startAt || 2}페이지부터 자동 발표`), B('auto', '자동 발표', toggleAuto, 'A'), B('tdn', '가−', () => scaleText(-0.1), '글자 작게'), B('tup', '가＋', () => scaleText(0.1), '글자 크게'), B('mute', '무음', toggleMute, 'M'), B('shorts', '쇼츠 9:16', toggleShorts, 'S'), B('toc', '목차', toggleToc, 'T'), B('fs', '전체화면', toggleFs, 'F')),
  h('div', { class: 'sp' }),
  h('div', { class: 'grp' }, h('span', { class: 'badge', id: 'dirty' }, ''), B('edit', '편집 모드', toggleEdit, 'E')),
  h('div', { class: 'grp editbar' },
    typeSel,
    B('ins', '현재 뒤에 삽입', () => insertAt(st.i + 1), '현재 슬라이드 바로 뒤에 새 슬라이드 (예: 1~2페이지 사이)'),
    B('app', '맨 끝에 추가', () => insertAt(deck.slides.length), '마지막 페이지로 추가'),
    B('undo', '되돌리기', undo, 'Ctrl+Z'), B('redo', '다시', redo, 'Ctrl+Shift+Z'),
    B('dup', '복제', duplicate), B('del', '삭제', del), B('ml', '← 이동', () => move(-1)), B('mr', '이동 →', () => move(1)),
    B('json', '슬라이드 JSON', openJson, '차트·모션 등 구조 데이터 편집'),
    h('div', { class: 'sp' }),
    B('save', '데이터 저장(JSON)', () => download('deck.json', JSON.stringify(serializable(), null, 2), 'application/json')),
    B('export', 'HTML 내보내기', exportHtml, '현재 내용이 반영된 단일 HTML 파일')));
btns.shorts.hidden = deck.meta.allowShorts === false;

/* ---------- 렌더 ---------- */
function applyTheme() {
  const th = deck.theme, rs = document.documentElement.style;
  for (const k of ['bg', 'fg', 'accent', 'accent2', 'muted', 'panel']) if (SAFE_COLOR.test(th[k] || '')) rs.setProperty('--' + k, th[k]);
  const fam = f => (typeof f === 'string' && /^[\w\- ]+$/.test(f)) ? `"${f}",var(--font-body)` : null;
  const fb = typeof th.fontBody === 'string' && /^[\w\- ]+$/.test(th.fontBody) ? `"${th.fontBody}",system-ui,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR",sans-serif` : null;
  if (fb) rs.setProperty('--font-body', fb);
  const fh = fam(th.fontHead); if (fh) rs.setProperty('--font-head', fh);
  rs.setProperty('--wb', th.wordBreak === 'normal' ? 'normal' : 'keep-all');
  document.title = deck.meta.title;
}
function fit() {
  const aw = stagewrap.clientWidth, ah = stagewrap.clientHeight, r = st.shorts ? 9 / 16 : 16 / 9;
  const w = Math.max(10, Math.min(aw, ah * r)), hh = w / r;
  stage.style.width = w + 'px'; stage.style.height = hh + 'px';
  stage.style.setProperty('--t', String(+deck.theme.scale || 1));
  stage.style.setProperty('--u', (w / (st.shorts ? 56.25 : 100)) + 'px');
}
function render(keepStep) {
  if (st.cleanup) { st.cleanup(); st.cleanup = null; }
  clearTimeout(st.autoTimer);
  const s = deck.slides[st.i];
  if (!s) { stage.replaceChildren(h('div', { class: 'slide' }, h('h2', {}, '슬라이드가 없습니다'))); return; }
  st.sheet = null;
  const out = (RENDER[s.type] || RENDER.bullets)(s, st.i);
  if (s.type !== 'motion') addDetails(out.el, s, st.i);
  stage.replaceChildren(out.el, prog);
  stage.className = 'stage' + (st.shorts ? ' shorts' : '');
  st.total = out.el.querySelectorAll('.step').length;
  st.step = keepStep === 'end' ? st.total : keepStep === 'keep' ? Math.min(st.step, st.total) : 0;
  makeEditable(stage);
  st.cleanup = out.leave || null;
  applySteps(true);
  if (out.enter) requestAnimationFrame(() => out.enter());
  chrome(); armAuto(out.motionTotal);
}
function applySteps(initial) {
  [...stage.querySelectorAll('.step')].forEach((e, n) => {
    const on = st.edit || n < st.step;
    e.classList.toggle('on', on);
    if (on && e._play && !e._played) { e._played = true; requestAnimationFrame(() => e._play()); }
  });
  void initial;
  const n = deck.slides.length;
  prog.style.width = ((st.i + (st.total ? st.step / st.total : 1)) / n * 100) + '%';
  pos.textContent = `${st.i + 1} / ${n}`;
}
function chrome() {
  root.classList.toggle('edit', st.edit); root.classList.toggle('toc-on', st.toc);
  btns.edit.classList.toggle('on', st.edit); btns.edit.textContent = st.edit ? '편집 끝내기' : '편집 모드';
  btns.mute.classList.toggle('on', st.muted); btns.mute.textContent = st.muted ? '무음 ON' : '무음';
  btns.shorts.classList.toggle('on', st.shorts); btns.auto.classList.toggle('on', st.auto); btns.toc.classList.toggle('on', st.toc);
  btns.prev.disabled = st.i === 0 && st.step === 0; btns.next.disabled = st.i >= deck.slides.length - 1 && st.step >= st.total;
  $('#dirty').textContent = st.dirty ? '● 저장 안 됨' : '';
  tocEl.replaceChildren(...deck.slides.map((s, n) => h('button', { class: n === st.i ? 'cur' : '', draggable: st.edit ? 'true' : null, 'data-n': n, onclick: () => go(n),
    ondragstart: ev => { ev.dataTransfer.setData('text/plain', String(n)); }, ondragover: ev => { if (st.edit) ev.preventDefault(); },
    ondrop: ev => { ev.preventDefault(); const from = +ev.dataTransfer.getData('text/plain'); if (!isNaN(from) && from !== n) reorder(from, n); } }, `${n + 1}. ${s.title || s.kicker || TYPE_LABEL[s.type] || s.type}`)));
  history.replaceState(null, '', '#' + (st.i + 1));
  fit();
}

/* ---------- 이동 ---------- */
function go(i, mode) { st.i = clamp(i, 0, deck.slides.length - 1); render(mode); }
function next() { if (st.step < st.total) { st.step++; applySteps(); chrome(); } else if (st.i < deck.slides.length - 1) go(st.i + 1); }
function prev() { if (st.step > 0) { st.step--; applySteps(); chrome(); } else if (st.i > 0) go(st.i - 1, 'end'); }

/* ---------- 토글 ---------- */
function toggleMute() { st.muted = !st.muted; deck.meta.muted = st.muted; if (st.muted && ac && ac.state === 'running') ac.suspend().catch(() => {}); chrome(); }
function toggleShorts() { if (deck.meta.allowShorts === false) return; st.shorts = !st.shorts; deck.meta.aspect = st.shorts ? '9:16' : '16:9'; render('keep'); }
function toggleToc() { st.toc = !st.toc; chrome(); }
function toggleFs() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
function toggleEdit() { st.edit = !st.edit; if (st.edit) { st.auto = false; } render('keep'); }
function startShow() {
  st.edit = false; st.auto = true; closeSheet();
  if (deck.meta.startFullscreen !== false && !document.fullscreenElement) { try { document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {} }
  go(clamp((deck.meta.startAt || 2) - 1, 0, deck.slides.length - 1));
}
function scaleText(d) { deck.theme.scale = clamp(Math.round(((deck.theme.scale || 1) + d) * 100) / 100, 0.6, 1.8); touch(); fit(); toast(`글자 크기 ${Math.round(deck.theme.scale * 100)}%`); }
function toggleAuto() { st.auto = !st.auto; if (st.auto && st.edit) st.edit = false; render('keep'); }
function armAuto(motionTotal) {
  clearTimeout(st.autoTimer);
  if (!st.auto) return;
  const s = deck.slides[st.i];
  const per = s.duration || (motionTotal ? motionTotal + 1 : deck.meta.durationMin * 60 / Math.max(1, deck.slides.length));
  const tick = (motionTotal ? per : per / (st.total + 1)) * 1000;
  st.autoTimer = setTimeout(() => {
    if (st.i >= deck.slides.length - 1 && st.step >= st.total) { st.auto = false; chrome(); return; }
    if (motionTotal) go(st.i + 1); else { next(); if (st.i === deck.slides.length - 1 && st.step >= st.total) { st.auto = false; chrome(); } else armAuto(); }
  }, tick);
}

/* ---------- 되돌리기 ---------- */
var hist = { undo: [], redo: [] };
function snap() { hist.undo.push(JSON.stringify(deck.slides)); if (hist.undo.length > 100) hist.undo.shift(); hist.redo.length = 0; syncUndo(); }
function restore(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(deck.slides)); deck.slides = JSON.parse(from.pop());
  st.i = clamp(st.i, 0, deck.slides.length - 1); touch(); render('keep'); syncUndo();
}
function undo() { restore(hist.undo, hist.redo); }
function redo() { restore(hist.redo, hist.undo); }
function syncUndo() { if (btns.undo) { btns.undo.disabled = !hist.undo.length; btns.redo.disabled = !hist.redo.length; } }

/* ---------- 편집(구조) ---------- */
function touch() { st.dirty = true; $('#dirty').textContent = '● 저장 안 됨'; }
function insertAt(pos0) { snap(); deck.slides.splice(pos0, 0, NEW[typeSel.value]()); touch(); go(pos0); toast(`${pos0 + 1}번째에 ${TYPE_LABEL[typeSel.value]} 슬라이드 삽입`); }
function reorder(from, to) { snap(); const [m] = deck.slides.splice(from, 1); deck.slides.splice(to, 0, m); touch(); go(to, 'keep'); }
function duplicate() { snap(); deck.slides.splice(st.i + 1, 0, JSON.parse(JSON.stringify(deck.slides[st.i]))); touch(); go(st.i + 1); }
function del() { if (deck.slides.length < 2) return toast('마지막 한 장은 삭제할 수 없습니다'); if (!confirm('이 슬라이드를 삭제할까요?')) return; snap(); deck.slides.splice(st.i, 1); touch(); go(Math.min(st.i, deck.slides.length - 1)); }
function move(d) { const j = st.i + d; if (j < 0 || j >= deck.slides.length) return; snap(); [deck.slides[st.i], deck.slides[j]] = [deck.slides[j], deck.slides[st.i]]; touch(); go(j, 'keep'); }
function openJson() {
  const ta = h('textarea', { spellcheck: 'false' }); ta.value = JSON.stringify(deck.slides[st.i], null, 2);
  const err = h('span', { class: 'err' }, '');
  const close = () => ov.remove();
  const ov = h('div', { class: 'panel' }, h('div', {}, h('b', {}, `슬라이드 ${st.i + 1} 데이터 (JSON)`), ta,
    h('div', { class: 'row' }, err, h('button', { onclick: close }, '취소'),
      h('button', { onclick: () => { try { const o = JSON.parse(ta.value); if (!o || typeof o !== 'object' || !RENDER[o.type]) throw new Error('type 은 ' + Object.keys(RENDER).join(' / ') + ' 중 하나'); snap(); deck.slides[st.i] = o; touch(); close(); render('keep'); } catch (e) { err.textContent = String(e.message); } } }, '적용'))));
  ov.addEventListener('keydown', e => e.stopPropagation()); document.body.append(ov); ta.focus();
}

/* ---------- 저장 / 내보내기 ---------- */
const serializable = () => { deck.meta.aspect = st.shorts ? '9:16' : '16:9'; deck.meta.muted = st.muted; return deck; };
const safeJson = o => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportHtml() {
  const html = PRISTINE.replace(/(<script id="deck-data"[^>]*>)[\s\S]*?(<\/script>)/, (_, a, b) => a + safeJson(serializable()) + b);
  const base = (deck.meta.title || 'deck').replace(/[^\w가-힣\-]+/g, '_');
  download(base + '.html', html, 'text/html'); st.dirty = false; chrome(); toast('HTML을 내려받았습니다');
}
function toast(msg) { const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2200); }

/* ---------- 입력 ---------- */
stage.addEventListener('input', e => { const el = e.target.closest('[data-path]'); if (el) { if (!el._snapped) { el._snapped = true; hist.undo.push(preEdit); hist.redo.length = 0; syncUndo(); } setPath(el.dataset.path, el.textContent); touch(); } });
let preEdit = '';
stage.addEventListener('focusin', e => { if (e.target.closest('[data-path]')) preEdit = JSON.stringify(deck.slides); });
stage.addEventListener('focusout', e => { const el = e.target.closest('[data-path]'); if (el) el._snapped = false; });
stage.addEventListener('click', e => { if (stage._swiped || st.edit || e.target.closest('button,.lever,input,.mctl,.imgbtn,.dim,.lvlever,.ychips')) return; next(); });
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('[contenteditable],textarea,input,select')) {
    if (e.key === 'Escape') e.target.blur();
    else if (e.key === 'Enter' && e.target.matches('[data-path]')) { e.preventDefault(); e.target.blur(); }
    return;
  }
  if (st.sheet != null) { if (e.key === 'Escape') closeSheet(); return; }
  if ((e.ctrlKey || e.metaKey) && st.edit && !e.altKey) { const z = e.key.toLowerCase(); if (z === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (z === 'y') { e.preventDefault(); redo(); } return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); next(); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); prev(); }
  else if (k === 'Home') go(0); else if (k === 'End') go(deck.slides.length - 1);
  else if (k === 'f' || k === 'F') toggleFs(); else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 's' || k === 'S') toggleShorts(); else if (k === 'e' || k === 'E') toggleEdit();
  else if (k === 'a' || k === 'A') toggleAuto(); else if (k === 't' || k === 'T') toggleToc();
});
let sx = null;
stage.addEventListener('pointerdown', e => { sx = e.pointerType === 'touch' && !st.edit && !e.target.closest('.lever,input,.mctl') ? e.clientX : null; });
stage.addEventListener('pointerup', e => { if (sx == null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 60) { stage._swiped = true; dx < 0 ? next() : prev(); setTimeout(() => { stage._swiped = false; }, 50); } });
addEventListener('resize', fit);
addEventListener('beforeunload', e => { if (st.dirty) { e.preventDefault(); e.returnValue = ''; } });
let idleT = 0;
addEventListener('mousemove', () => { root.classList.remove('idle'); clearTimeout(idleT); if (document.fullscreenElement) idleT = setTimeout(() => root.classList.add('idle'), 2500); });
document.addEventListener('fullscreenchange', () => { fit(); });

window.WTPT = { deck, state: st, go, next, prev, undo, redo, startShow };
applyTheme();
render();
syncUndo();
})();
