// 빌드된 단일 HTML을 file:// 로 열어 핵심 기능과 "외부 요청 0"을 검증한다.
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const FILE = 'file://' + path.resolve(__dirname, '../dist/sample.html');
const OUT = path.resolve(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, msg) => { console.log((c ? '  PASS ' : '  FAIL ') + msg); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await ctx.addInitScript(() => { window.__ac = 0; const A = window.AudioContext; if (A) window.AudioContext = class extends A { constructor(...a) { super(...a); window.__ac++; } }; });
  const page = await ctx.newPage();
  const external = [], errors = [];
  page.on('request', r => { const u = r.url(); if (!/^(file|data|blob|about):/.test(u)) external.push(u); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const S = () => page.evaluate(() => ({ i: WTPT.state.i, step: WTPT.state.step, total: WTPT.state.total, n: WTPT.deck.slides.length, shorts: WTPT.state.shorts, muted: WTPT.state.muted }));

  await page.goto(FILE); await page.waitForSelector('.stage .slide');
  console.log('[기본]');
  let s = await S(); ok(s.n === 7 && s.i === 0, '7장 로드, 1페이지 표시');
  await page.screenshot({ path: OUT + '/01-title.png' });

  console.log('[순차 등장 / 이동]');
  await page.keyboard.press('ArrowRight'); s = await S(); ok(s.i === 1 && s.step === 0, '→ 로 2페이지');
  await page.keyboard.press('Enter'); s = await S(); ok(s.step === 1, 'Enter 로 항목 1개 등장');
  await page.click('.stage'); s = await S(); ok(s.step === 2, '클릭으로 항목 추가 등장');
  await page.keyboard.press('ArrowLeft'); s = await S(); ok(s.step === 1, '← 로 한 단계 되돌리기');
  await page.keyboard.press('End'); await page.waitForTimeout(100); s = await S(); ok(s.i === 6, 'End 로 마지막');
  await page.keyboard.press('Home');

  console.log('[수치/차트/레버/이미지]');
  await page.evaluate(() => WTPT.go(2)); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(1500);
  ok((await page.textContent('.stat .val span')).trim() === '72', '수치 카운트업 72');
  await page.screenshot({ path: OUT + '/02-stats.png' });
  await page.evaluate(() => WTPT.go(3)); await page.waitForTimeout(1800);
  const r0 = await page.textContent('.readout');
  const box = await page.locator('.lever .track').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height - 2, { steps: 5 }); await page.mouse.up();
  const r1 = await page.textContent('.readout');
  ok(r0 !== r1 && r1.includes('2020'), `레버로 연도 변경 (${r1.slice(0, 20)}…)`);
  await page.screenshot({ path: OUT + '/03-chart.png' });
  await page.evaluate(() => WTPT.go(4)); await page.waitForSelector('.imgbox img');
  ok(await page.evaluate(() => document.querySelector('.imgbox img').naturalWidth > 0), '이미지(data URI) 표시');

  console.log('[모션 + 무음 옵션]');
  await page.evaluate(() => { WTPT.state.muted = true; WTPT.go(5); }); await page.waitForTimeout(2200);
  ok((await page.evaluate(() => window.__ac)) === 0, '무음 ON: AudioContext 미생성');
  await page.waitForTimeout(3600); await page.screenshot({ path: OUT + '/04-motion.png' });
  await page.evaluate(() => { WTPT.state.muted = false; WTPT.go(0); WTPT.go(5); }); await page.waitForTimeout(2200);
  ok((await page.evaluate(() => window.__ac)) >= 1, '무음 OFF: 효과음 재생 경로 동작');

  console.log('[쇼츠 9:16 전환]');
  await page.keyboard.press('s'); await page.waitForTimeout(300); await page.evaluate(() => { const r = document.querySelector('.mctl input'); r.value = 600; r.dispatchEvent(new Event('input')); });
  const b = await page.locator('.stage').boundingBox();
  ok(Math.abs(b.width / b.height - 9 / 16) < 0.02, `9:16 비율 (${b.width.toFixed(0)}x${b.height.toFixed(0)})`);
  await page.screenshot({ path: OUT + '/05-shorts-motion.png' });
  await page.evaluate(() => WTPT.go(3)); await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '/06-shorts-chart.png' });
  await page.keyboard.press('s');

  console.log('[편집: 1~2페이지 사이 삽입 / 마지막 추가 / 텍스트 수정 / 내보내기]');
  await page.evaluate(() => WTPT.go(0)); await page.click('button:has-text("목차")');
  await page.click('#root .bar button:has-text("편집 모드")');
  await page.selectOption('.editbar select', 'bullets');
  await page.click('button:has-text("현재 뒤에 삽입")'); s = await S();
  ok(s.n === 8 && s.i === 1, '1~2페이지 사이에 삽입 (새 2페이지)');
  await page.selectOption('.editbar select', 'closing');
  await page.click('button:has-text("맨 끝에 추가")'); s = await S();
  ok(s.n === 9 && s.i === 8, '마지막 페이지 추가');
  await page.evaluate(() => WTPT.go(1));
  const h2 = page.locator('.stage h2[data-path]'); await h2.click();
  await page.keyboard.press('Control+A'); await page.keyboard.type('편집된 제목 ABC');
  ok(await page.evaluate(() => WTPT.deck.slides[1].title) === '편집된 제목 ABC', '인라인 텍스트 편집이 데이터에 반영');
  await page.keyboard.press('Escape');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("HTML 내보내기")')]);
  const exp = OUT + '/exported.html'; await dl.saveAs(exp);
  const html = fs.readFileSync(exp, 'utf8');
  ok(html.includes('편집된 제목 ABC') && !/https?:\/\/(?!www\.w3\.org)/.test(html), '내보낸 HTML에 편집 반영, 외부 URL 없음');
  const p2 = await ctx.newPage(); await p2.goto('file://' + exp); await p2.waitForSelector('.stage .slide');
  ok(await p2.evaluate(() => WTPT.deck.slides.length) === 9, '내보낸 HTML 재로드 시 9장 유지');
  await page.screenshot({ path: OUT + '/07-edit.png' });

  console.log('[되돌리기 / 드래그 정렬]');
  await page.click('button:has-text("되돌리기")'); // 텍스트 편집 취소
  ok(await page.evaluate(() => WTPT.deck.slides[1].title) !== '편집된 제목 ABC', '되돌리기: 텍스트 편집 취소');
  await page.click('button:has-text("다시")');
  ok(await page.evaluate(() => WTPT.deck.slides[1].title) === '편집된 제목 ABC', '다시하기: 편집 복원');
  for (let k = 0; k < 3; k++) await page.click('button:has-text("되돌리기")'); // 편집, 끝 추가, 삽입 순으로 취소
  ok((await S()).n === 7, '되돌리기 3회: 편집·추가·삽입 취소 → 7장');
  const t0 = await page.evaluate(() => WTPT.deck.slides[0].title);
  await page.dragAndDrop('.toc button[data-n="0"]', '.toc button[data-n="2"]');
  ok(await page.evaluate(() => WTPT.deck.slides[2].title) === t0, '목차 드래그로 슬라이드 순서 변경');
  await page.keyboard.press('Control+z');
  ok(await page.evaluate(() => WTPT.deck.slides[0].title) === t0, 'Ctrl+Z 로 순서 변경 취소');
  await ctx.close();

  console.log('[오프라인]');
  ok(external.length === 0, `외부 네트워크 요청 0건 ${external.length ? JSON.stringify(external) : ''}`);
  ok(errors.length === 0, `콘솔/페이지 오류 0건 ${errors.join(' | ')}`);
  await browser.close();
  console.log(fails ? `\n${fails}개 실패` : '\n모두 통과'); process.exit(fails ? 1 : 0);
})();
