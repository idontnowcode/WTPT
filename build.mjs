#!/usr/bin/env node
// 사용법: node build.mjs decks/<이름> [--strict]
//  - decks/<이름>/deck.json + 같은 폴더의 fonts/·assets/ 를 읽어 dist/<이름>.html 단일 파일을 만든다.
//  - 폰트(woff2/woff/ttf/otf)와 이미지는 base64 로 HTML에 포함된다. 외부 URL은 허용하지 않는다.
//  - --strict: 폰트 라이선스가 모두 확인(verified)되지 않았거나 상업/배포/임베딩 불가면 빌드 실패.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const deckDir = args.find(a => !a.startsWith('--'));
if (!deckDir) { console.error('사용법: node build.mjs decks/<이름> [--strict]'); process.exit(1); }
const dir = path.resolve(deckDir);
const name = path.basename(dir);
const errors = [], warns = [];

const deck = JSON.parse(fs.readFileSync(path.join(dir, 'deck.json'), 'utf8'));
const SLIDE_TYPES = ['title', 'bullets', 'stats', 'chart', 'image', 'motion', 'lever', 'metrics', 'closing'];
const MOTION_KINDS = ['text', 'counter', 'bar', 'shape'];

/* ---------- 검증 ---------- */
if (!Array.isArray(deck.slides) || !deck.slides.length) errors.push('slides 배열이 비어 있습니다');
(deck.slides || []).forEach((s, i) => {
  const at = `slides[${i}]`;
  if (!SLIDE_TYPES.includes(s.type)) errors.push(`${at}.type "${s.type}" — ${SLIDE_TYPES.join('/')} 중 하나`);
  if (s.type === 'chart') {
    const c = s.chart;
    if (!c || !Array.isArray(c.labels) || !Array.isArray(c.series)) errors.push(`${at}.chart 에 labels/series 필요`);
    else c.series.forEach((sr, k) => { if (!Array.isArray(sr.values) || sr.values.length !== c.labels.length) errors.push(`${at}.chart.series[${k}].values 길이가 labels 와 다름`); });
  }
  if (s.type === 'lever' && (!Array.isArray(s.options) || s.options.length < 2)) errors.push(`${at}.options 는 2개 이상 필요`);
  if (s.type === 'metrics') {
    if (!Array.isArray(s.years) || !Array.isArray(s.metrics)) errors.push(`${at} 에 years/metrics 필요`);
    else s.metrics.forEach((m, k) => { if (!Array.isArray(m.values) || m.values.length !== s.years.length) errors.push(`${at}.metrics[${k}].values 길이가 years 와 다름`); });
  }
  if (s.details !== undefined) {
    if (!Array.isArray(s.details)) errors.push(`${at}.details 는 배열`);
    else s.details.forEach((d, k) => { if (!d || !d.label || !d.title) errors.push(`${at}.details[${k}] 에 label/title 필요`); });
  }
  if (s.type === 'motion') {
    if (!s.motion || !Array.isArray(s.motion.scenes)) errors.push(`${at}.motion.scenes 필요`);
    else s.motion.scenes.forEach((sc, k) => { if (!MOTION_KINDS.includes(sc.kind)) errors.push(`${at}.motion.scenes[${k}].kind "${sc.kind}" — ${MOTION_KINDS.join('/')}`); });
  }
});

/* ---------- 에셋 임베드 ---------- */
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' };
const FONT = { woff2: ['font/woff2', 'woff2'], woff: ['font/woff', 'woff'], ttf: ['font/ttf', 'truetype'], otf: ['font/otf', 'opentype'] };
const b64 = f => fs.readFileSync(f).toString('base64');
function embed(obj, at) {
  if (!obj.src || obj.src.startsWith('data:')) return;
  if (/^[a-z]+:\/\//i.test(obj.src)) { errors.push(`${at}.src 외부 URL 금지: ${obj.src}`); return; }
  const f = path.resolve(dir, obj.src);
  if (!f.startsWith(dir + path.sep)) { errors.push(`${at}.src 는 덱 폴더 안이어야 합니다`); return; }
  if (!fs.existsSync(f)) { errors.push(`${at}.src 파일 없음: ${obj.src}`); return; }
  const ext = path.extname(f).slice(1).toLowerCase();
  if (!MIME[ext]) { errors.push(`${at}.src 지원하지 않는 형식: ${ext}`); return; }
  obj.src = `data:${MIME[ext]};base64,${b64(f)}`;
}
(deck.slides || []).forEach((s, i) => {
  if (s.type === 'image') embed(s, `slides[${i}]`);
  if (s.type === 'lever') (s.options || []).forEach((o, k) => embed(o, `slides[${i}].options[${k}]`));
});

/* ---------- 폰트 + 라이선스 리포트 ---------- */
let fontCss = '';
const report = ['# 폰트 라이선스 리포트', '', `덱: ${name}`, '', '| 폰트 | 파일 | 상업 이용 | 임베딩 | HTML 재배포 | 확인됨 | 출처 |', '|---|---|---|---|---|---|---|'];
const yn = v => (v === true ? 'O' : v === false ? 'X' : '?');
(deck.fonts || []).forEach((f, i) => {
  const lic = f.license || {};
  const ok = lic.commercial === true && lic.embed === true && lic.redistribute === true && lic.verified === true;
  if (!ok) warns.push(`폰트 "${f.family}" 라이선스 미확인/불가 (상업:${yn(lic.commercial)} 임베딩:${yn(lic.embed)} 재배포:${yn(lic.redistribute)} 확인:${yn(lic.verified)}) — ${lic.name || '라이선스 이름 없음'}`);
  report.push(`| ${f.family} | ${f.file || '-'} | ${yn(lic.commercial)} | ${yn(lic.embed)} | ${yn(lic.redistribute)} | ${yn(lic.verified)} | ${lic.source || '-'} |`);
  if (!/^[\w\- ]+$/.test(f.family || '')) { errors.push(`fonts[${i}].family 는 영문/숫자/공백/-/_ 만 가능`); return; }
  const fp = path.resolve(dir, f.file || '');
  const ext = path.extname(fp).slice(1).toLowerCase();
  if (!f.file || !fs.existsSync(fp)) { warns.push(`폰트 파일 없음 → 시스템 폰트로 대체: ${f.file}`); return; }
  if (!FONT[ext]) { errors.push(`fonts[${i}] 지원하지 않는 형식: ${ext}`); return; }
  fontCss += `@font-face{font-family:"${f.family}";font-weight:${/^[\d ]+$/.test(String(f.weight)) ? f.weight : 400};font-style:${f.style === 'italic' ? 'italic' : 'normal'};font-display:block;src:url(data:${FONT[ext][0]};base64,${b64(fp)}) format("${FONT[ext][1]}")}\n`;
});
report.push('', '`?`/`X` 가 있으면 눈누 상세 페이지에서 라이선스 원문을 확인한 뒤 deck.json 의 fonts[].license 를 갱신하세요.', '눈누 폰트가 모두 OFL은 아니므로, 사내 배포·상업 사용 가능 여부는 폰트별로 확인해야 합니다.');

if (errors.length) { console.error('✗ 빌드 실패\n' + errors.map(e => '  - ' + e).join('\n')); process.exit(1); }
if (strict && warns.some(w => w.startsWith('폰트'))) { console.error('✗ --strict: 폰트 라이선스 확인 필요\n' + warns.map(e => '  - ' + e).join('\n')); process.exit(1); }

/* ---------- 조립 ---------- */
const read = f => fs.readFileSync(path.join(here, 'src', f), 'utf8');
const js = read('engine.js');
if (/<\/script/i.test(js)) { console.error('엔진 JS 에 </script 문자열이 있습니다'); process.exit(1); }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const json = JSON.stringify(deck).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const map = {
  '__LANG__': esc((deck.meta && deck.meta.lang) || 'ko'),
  '__TITLE__': esc((deck.meta && deck.meta.title) || name),
  '/*__FONTCSS__*/': fontCss,
  '/*__CSS__*/': read('engine.css'),
  '/*__JS__*/': js,
  '__DECK__': json,
};
// 한 번에 치환해 삽입된 내용이 다시 치환되는 일을 막는다
const html = read('template.html').replace(/__LANG__|__TITLE__|\/\*__FONTCSS__\*\/|\/\*__CSS__\*\/|\/\*__JS__\*\/|__DECK__/g, m => map[m]);

/* ---------- 오프라인 검증: 외부 URL/스크립트/스타일 참조 금지 ---------- */
const bad = [];
// 요청이 실제로 발생하는 경로(태그/CSS/스크립트)만 검사한다. 덱 데이터(JSON) 속 URL 문자열은 요청을 만들지 않으므로 경고만 한다.
const code = html.split(json).join('');
for (const m of code.matchAll(/https?:\/\/[^\s"'<>)\\]+/g)) if (!m[0].startsWith('http://www.w3.org/')) bad.push(m[0]);
if (/<script[^>]+\bsrc=|<link\b|@import|<iframe|<img[^>]+src="https?:/i.test(code)) bad.push('외부 참조 태그(script src/link/@import/iframe)');
if (bad.length) { console.error('✗ 외부 요청 가능성 발견 (오프라인 조건 위반)\n' + [...new Set(bad)].map(b => '  - ' + b).join('\n')); process.exit(1); }
const dataUrls = [...new Set([...json.matchAll(/https?:\/\/[^\s"'\\]+/g)].map(m => m[0]))];
if (dataUrls.length) warns.push('덱 데이터에 URL 문자열이 있습니다(요청은 발생하지 않음, 링크로도 동작하지 않음): ' + dataUrls.join(', '));

fs.mkdirSync(path.join(here, 'dist'), { recursive: true });
const out = path.join(here, 'dist', name + '.html');
fs.writeFileSync(out, html);
fs.writeFileSync(path.join(here, 'dist', name + '.fonts-report.md'), report.join('\n') + '\n');
warns.forEach(w => console.warn('! ' + w));
console.log(`✓ ${path.relative(process.cwd(), out)}  (${(html.length / 1024).toFixed(0)} KB, 슬라이드 ${deck.slides.length}장, 외부 요청 0)`);
