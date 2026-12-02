# Project N — 패스트트랙 샌드박스

유닛·기능을 웹에서 빠르게 붙여 보고 운용 재미를 검증하는 테스트 베드.
의존성 없음(바닐라 JS + Canvas), 빌드 없음.

## 실행
- `index.html`을 더블클릭해서 브라우저로 열면 끝.
- 또는 `python -m http.server` 후 http://localhost:8000
- 주소 뒤 `#씬id` 로 특정 씬 바로 열기 (예: `index.html#signal-range`)

## 구조
```
core/ecs.js      최소 ECS (Entity=id, Component=Map, System=함수) — DOTS 설계와 개념 맞춤
core/physics.js  겹침 방지(Solid 컴포넌트, 공간 해시), 그룹 이동 목적지 분산
core/engine.js   고정 60Hz 루프, 배속/일시정지, 카메라, 선택 드래그, 파라미터 슬라이더 자동 생성, 로그
scenes/*.js      테스트 씬 1개 = 파일 1개
```

## 공통 조작
Space 일시정지 · 0/1/2/3 배속(0.25/1/2/4) · WASD·휠 드래그 카메라 · 휠 줌 · R 리셋

## 씬 추가
1. `scenes/새씬.js` 에 `NSandbox.register({ id, title, desc, params, setup, draw, ... })`
2. `files.js` 의 목록에 `'scenes/새씬.js'` 한 줄 추가 (index.html은 Pages 캐시 때문에 목록을 두지 않음)
씬 전용 UI는 `api.sideUI`(사이드바), `api.bottomUI`(하단 바)에 붙인다.
`params` 에 적은 값은 우측 패널에 슬라이더/체크박스로 자동 노출되고, 실행 중에 바로 반영된다.

## 씬 목록
- `#1 signal-range` — 신호기 범위·체인 중계, 두절 유닛은 마지막 명령만 수행 후 명령 불가, 하단 바에서 회수(수송 드론 회수 모드)/폐기(자폭), 사이드바 재생산(신호기 2/3·수송 드론 5/5 시작), 임페일러 전체 이동(체인 시프트/관성 항행), 유닛 겹침 방지
- `#2 terrain-drill` — 돌 뭉치 지형 생성(밀도·뭉치 크기 슬라이더, 시드 재생성), 연필 모양 임페일러: 드릴 방향을 목적지로 맞춘 뒤 직진하며 암반 굴착

## 공통 규칙
- 유닛은 서로 겹치지 않는다. `Solid: { mass }` 를 붙이면 충돌 대상. 무거울수록 덜 밀리고, `mass: Infinity` 는 고정체(구조물).
