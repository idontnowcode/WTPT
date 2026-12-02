# WTPT — 데이터(JSON) 기반 오프라인 슬라이드 + 모션그래픽 시스템

슬라이드 내용은 `decks/<이름>/deck.json` 한 곳에서 정의하고, 엔진(`src/`)이 화면으로 렌더링합니다.
본문 인터랙션과 모션그래픽이 **같은 데이터·같은 엔진**을 쓰므로 페이지 삽입/추가, 쇼츠 전환, 무음 옵션이 한 번에 적용됩니다.
결과물은 **외부 요청이 없는 단일 HTML**(`dist/<이름>.html`)입니다. 의존성은 없고 Node 18+ 만 필요합니다.

```bash
node build.mjs decks/sample            # → dist/sample.html (더블클릭으로 열기)
node build.mjs decks/sample --strict   # 폰트 라이선스 미확인 시 빌드 실패
npm test                               # 빌드 + 브라우저 E2E(외부 요청 0 검증 포함)
```

새 덱: `decks/sample` 을 복사해 `deck.json` 만 고치면 됩니다. 이미지는 `assets/`, 폰트는 `fonts/` 에 둡니다.

## 조작
| 키 | 동작 | 키 | 동작 |
|---|---|---|---|
| → / Enter / 클릭 | 다음(항목 순차 등장 → 다음 장) | S | 쇼츠 9:16 전환 |
| ← | 이전 | M | 무음 |
| Home / End | 처음 / 끝 | A | 자동 발표 |
| E | 편집 모드 | T | 목차(블러 없는 단색 사이드바) |
| 상단 바 `가−/가＋` | 글자 크기 ±10% | | |
| F | 전체화면 | | |

편집 모드: 글자를 클릭해 바로 수정, 항목 추가/삭제, **현재 뒤에 삽입**(예: 1~2페이지 사이) / **맨 끝에 추가** / 복제 / 삭제 / 이동,
이미지 선택, 슬라이드 JSON 직접 편집(차트·모션 구조), **데이터 저장(JSON)**, **HTML 내보내기**(편집 내용이 반영된 단일 HTML).

## deck.json 스키마
```jsonc
{
  "meta":  { "title": "", "lang": "ko", "aspect": "16:9",   // "9:16" 이면 쇼츠로 시작
             "allowShorts": true, "muted": false, "sound": true, "durationMin": 5,
             "startAt": 2, "startFullscreen": true, "hoverFill": true },   // 발표 시작 페이지(1부터), 호버 채우기
  "theme": { "bg": "#0f172a", "fg": "#f8fafc", "accent": "#38bdf8", "accent2": "#f472b6",
             "muted": "#94a3b8", "panel": "#1e293b", "scale": 1.0,   // scale: 글자 크기 배율(0.6~1.8)
             "fontBody": "패밀리명", "fontHead": "패밀리명",
             "wordBreak": "keep-all" },                     // 단어 단위 줄바꿈
  "fonts": [ { "family": "패밀리명", "file": "fonts/x.woff2", "weight": 400,
               "license": { "name": "OFL-1.1", "commercial": true, "embed": true, "redistribute": true,
                            "verified": true, "source": "눈누 상세 페이지 주소" } } ],
  "slides": [ /* 아래 유형 */ ]
}
```
| type | 필드 |
|---|---|
| `title` | `kicker`, `title`, `subtitle` |
| `bullets` | `title`, `items[]` (항목마다 순차 등장) |
| `stats` | `title`, `items[{value, suffix, label, percent?}]` (링 채우기 + 카운트업) |
| `chart` | `title`, `caption`, `chart{kind:"bar"\|"line", unit, lever, labels[], series[{name, values[]}]}` — `lever` 가 켜지면 세로 레버로 연도 연동 |
| `image` | `title`, `src`(덱 폴더 기준 경로, 빌드 시 base64 포함), `alt`, `caption` |
| `motion` | `motion{duration, energy:1~3, loop, cues[{at, kind:hit\|tick\|whoosh\|rise}], scenes[{kind:text\|counter\|bar\|shape, at, dur?, x, y, size, color, enter:rise\|zoom\|slide\|fade, …}]}` |
| `lever` | `title`, `options[{label, title, body, items[], src}]` — 세로 레버(드래그/클릭)로 사양을 고르면 오른쪽에 내용·이미지 연동 |
| `metrics` | `title`, `years[]`, `metrics[{name, unit, values[]}]`, `caption` — 연도 버튼을 누르면 모든 지표 막대가 연동(막대 길이는 지표별 최대값 기준) |
| `closing` | `title`, `subtitle` |

공통: `duration`(초, 자동 발표 시 이 장의 체류 시간).
- `details[{label, title, body, items[]}]` — 어느 슬라이드에든 붙일 수 있는 **사이드 페이지**. 칩을 누르면 아래에서 시트가 올라오고 주변은 어둡게(블러 없음), Esc/바깥 클릭으로 닫습니다.
- 표지의 `startButton: "▶ 발표 시작하기"` — 누르면 `meta.startAt` 페이지부터 자동 발표(+전체화면). 상단 바의 '▶ 발표 시작'도 같습니다.
- 모션의 `fullscreen: true`(진입 시 전체화면 요청), `autoplay: false`(자동 재생 끄기). 전체화면은 브라우저 정책상 키·클릭 등 사용자 조작으로 이동했을 때만 허용되며, 자동 발표 타이머로 넘어갈 때는 거부될 수 있습니다. 색은 `fg/accent/accent2/muted` 토큰 또는 `#hex` 만 허용됩니다.

## 폰트 라이선스 워크플로
눈누 폰트는 모두 OFL이 아닙니다. 폰트마다 눈누 상세 페이지에서 **상업 이용 / 웹폰트·임베딩 / 재배포(HTML 파일 배포)** 를 확인하고
`fonts[].license` 를 채우세요. 확인 전에는 `verified:false` 로 두면 빌드가 경고하고, `--strict` 에서는 실패합니다.
`dist/<이름>.fonts-report.md` 에 폰트별 허용 여부 표가 생성됩니다. (이 도구는 라이선스를 자동 판정하지 않습니다.)

## 보안 · 오프라인 보증
- 빌드가 외부 URL, `<script src>`, `<link>`, `@import`, `<iframe>` 을 발견하면 실패합니다. 이미지의 외부 URL 도 거부합니다.
- 렌더링은 `textContent` 로만 하며, 색상·폰트명은 화이트리스트 검증 후 CSS에 들어갑니다.
- `test/e2e.cjs` 가 file:// 로 열어 네트워크 요청 0건과 콘솔 오류 0건을 확인합니다.
- 효과음은 WebAudio 합성이라 오디오 파일이 없고, **무음이면 AudioContext 를 만들지 않습니다.**
- 이 시스템은 어떤 외부 서비스에도 업로드/공유하지 않습니다. 사내 자료는 `decks/` 와 `dist/` 로컬에만 존재합니다.

## 폰트 방침
눈누 폰트는 사용하지 않습니다. 기본은 시스템 한글 폰트 스택(Apple SD Gothic Neo / Malgun Gothic / Noto Sans CJK KR)이며 `fonts` 는 비워 둡니다.
나중에 폰트를 쓰게 되면 위 '폰트 라이선스 워크플로'를 그대로 적용할 수 있습니다(선택 기능).

## 구현 범위
**구현·검증됨**: JSON 단일 데이터, 9개 슬라이드 유형, 모든 본문 요소의 클릭/Enter 순차 등장, 수치 채우기·카운트업 및 **호버 시 다시 채우기**(수치·차트), 차트(+연도 레버), **범용 레버 슬라이드**, **연도 버튼 연동 지표**, **사이드 페이지(하단 시트)**, **'발표 시작하기'(시작 페이지 지정)**, **글자 크기 배율**, 모션그래픽 타임라인(장면·효과음·스크러버·**전체화면 옵션**), 쇼츠 9:16 전환, 무음 옵션, 자동 발표, 목차, 인라인 편집, 중간 삽입/끝 추가/복제/삭제/이동, 되돌리기·다시하기, 목차 드래그 정렬, 터치 스와이프(코드만, 실기기 미검증), 저장·HTML 내보내기, 이미지 내장, 오프라인 검증.

**미구현/제한**: 영상 파일(MP4/GIF) 내보내기, 레퍼런스 영상 자동 분석(레퍼런스는 파일/스크린샷을 받아 `motion` 데이터로 옮기는 방식), 차트 값의 화면 내 직접 편집(JSON 패널 사용), 글자 크기 변경은 되돌리기 대상이 아님, 눈누 폰트(제외).
