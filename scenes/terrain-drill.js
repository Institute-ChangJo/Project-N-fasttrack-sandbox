// 테스트 씬 #2 — 지형 · 굴착 이동 · 채굴 드릴쉽 · 채굴 로켓 · 연료/회수 · 신호기
// 기획 근거
// - 지형: 맵 곳곳에 돌 뭉치(암반)가 생성되고, 일부는 광물이 섞인 광맥
// - 임페일러: 짧은 연필 모양의 거대한 굴착선. 드릴 방향을 목적지로 맞춘 뒤 직진하며 암반을 뚫음
// - 채굴 드릴쉽: 작은 굴착선. 같은 방식으로 뚫으며 이동하고 광물을 캐서 싣고 다님 (자동 귀환 없음).
//   하단 바 [복귀]로 임페일러에 돌아오면 광물 하역 + 연료 주입.
//   연료 효율이 높아 오래 쓰지만, 연료가 바닥나면 멈추고 수송 드론이 회수해야 함
// - 채굴 로켓: 설치해 두었다가 발사해 일직선 터널을 빠르게 뚫음. 한 번 발사하면 연료를 전부 소모하고
//   터널 끝에 멈추며, 수송 드론이 회수해야 함. 수송 드론이 들고 가서 먼 곳에 설치할 수도 있음
// - 로켓·드릴쉽이 캔 광물은 각자 표시되고, 임페일러로 회수될 때 전부 임페일러 인벤토리에 저장
// - 수송 드론 1기는 유닛 1기만 들 수 있음
// - 회수된 드릴쉽·로켓은 임페일러에서 연료 주입을 받아야 재사용 가능. 주입 중에는 상호작용 불가
// - 신호기: #1과 동일 (체인 중계, 두절 유닛은 마지막 명령만 수행 후 명령 불가 → 회수/폐기)
//   단, 채굴 드릴쉽은 신호가 닿지 않아도 명령 가능. 임페일러는 신호와 무관
// - 땅이 파일 때마다 작은 '톡' 효과음
// - 임페일러 전체 이동: 체인 시프트(기본) = 임페일러가 움직이는 동안 '구조물'·'타워' 유형 유닛이 체인으로 결속되어 함께 이동,
//   정지하면 해제. 관성 항행 = 임페일러만 단독 이동. 신호기는 타워 유형 (두절된 신호기도 결속, 들려 있는 유닛은 제외)
// 가정(기획 미정 부분)
// - 드릴이 암반에 닿아 있는 동안 전진이 느려지고, 선회 중 선체가 걸리면 걸린 부분을 갈아내며 느리게 돎
// - 암반은 모두 같은 단단함. 광물 칸을 뚫으면 드릴쉽은 적재, 임페일러는 바로 저장
// - 드릴쉽 적재량은 무제한. 채굴 지점의 광물이 바닥나면 그 자리에서 대기
// - 드론이 운반 중인 로켓은 신호 없이도 목적지까지 감. 단, 설치한 뒤 조준·발사에는 신호가 필요
// - 수송 드론·신호기는 비행 유닛이라 지형에 막히지 않음. 견인되는 유닛도 들려서 지형 위로 이동
(function () {
  const CELL = 8, N = 400, HALF = N * CELL / 2;
  const EMPTY = 0, ROCK = 1, DUG = 2, ORE = 3;
  const solid = v => v === ROCK || v === ORE;

  // 굴착 유닛 선체(연필) — 로컬 좌표, +x가 드릴 방향
  const KINDS = {
    impaler: { hull: { tail: -60, bodyEnd: 24, tip: 82, hw: 30 }, r: 58,
               speedKey: 'impalerSpeed', drillKey: 'drillMul', turnKey: 'turnRate', body: '#c9a35b', stripe: '#b08a45' },
    ship:    { hull: { tail: -14, bodyEnd: 5, tip: 19, hw: 8 }, r: 14,
               speedKey: 'shipSpeed', drillKey: 'shipDrillMul', turnKey: 'shipTurnRate', body: '#7fa8c9', stripe: '#6a92b3' },
  };
  const FLYERS = {
    drone:  { r: 8, color: '#6fc3ff', speedKey: 'droneSpeed',  mass: 1, maxKey: 'maxDrones',  prefix: 'D' },
    beacon: { r: 7, color: '#9be37b', speedKey: 'beaconSpeed', mass: 3, maxKey: 'maxBeacons', prefix: 'S' },
  };
  const NAMES = { impaler: '임페일러', ship: '드릴쉽', rocket: '로켓', drone: '수송 드론', beacon: '신호기' };
  // 유닛 유형 — 체인 시프트는 구조물(structure)·타워(tower)만 결속
  const CATEGORY = { ship: 'mining', rocket: 'mining', drone: 'drone', beacon: 'tower' };
  const CHAINED_CATEGORIES = ['structure', 'tower'];
  const MINE_RADIUS = 160; // 채굴 지점에서 광물을 찾는 반경

  let grid, shade, img, off, octx, dirty = true;
  let seed = (Math.random() * 1e9) | 0;
  let barSig = '', serial = {}, placing = false, carryPick = null; // carryPick: 운반 위치를 고르는 중인 로켓 id
  // 커서 모드: all = 일반, drone/ship/rocket/beacon = 해당 유닛만 선택. massCarry = 일괄 수송 진행 상태
  let cursorMode = 'all', massCarry = null, modeSig = '';

  NSandbox.register({
    id: 'terrain-drill',
    title: '#2 지형 · 굴착 · 드릴쉽 · 로켓 · 연료 · 신호기',
    desc: `
      <b>클릭/드래그</b> 선택 · <b>우클릭</b> 이동 명령 · 유닛 하나를 클릭하면 하단 바에 정보 표시<br>
      <b>왼쪽 아이콘</b> → 커서 모드 전환(그 유닛만 선택됨) + 하단 바에 <b>일괄 명령</b> · <b>Esc</b> 일반 모드<br>
      임페일러·드릴쉽은 <b>드릴 방향을 맞춘 뒤 직진</b>하며 암반을 뚫는다 (신호기·수송 드론은 비행)<br>
      <b>임페일러 클릭</b> → 하단 바 전체 이동 모드: <b>체인 시프트</b>(기본, 구조물·타워=신호기가 함께 이동) / <b>관성 항행</b>(단독)<br>
      <b>드릴쉽 선택 후 광맥(청록색) 우클릭</b> → 채굴. 하단 바 <b>[복귀]</b> → 임페일러로 돌아와 광물 하역·연료 주입<br>
      <b>[로켓 설치]</b> → 임페일러 주변 빈 땅 클릭. 로켓 선택 후 <b>우클릭 조준</b>(여러 기면 평행 조준), <b>[발사]/F</b> · 로켓 모드 하단 바 <b>[일괄 발사]</b><br>
      드론 모드 <b>[일괄 수송 후 정렬]</b> → 로켓 범위 드래그 → 지점 클릭: 터널이 겹치지 않게 가로 한 줄로 정렬<br>
      로켓 하단 바 <b>[드론 운반]</b> → 놓을 곳 클릭: 수송 드론이 들고 가서 설치 (드론 1기 = 유닛 1기)<br>
      연료가 바닥난 드릴쉽·발사한 로켓·신호 두절 유닛 → 하단 바 <b>[회수]</b>(수송 드론) / <b>[폐기]</b><br>
      회수된 드릴쉽·로켓은 임페일러에서 <b>연료 주입</b> (주입 중 명령 불가) · 드릴쉽은 신호 없이도 명령 가능<br>
      <b>Space</b> 일시정지 · <b>0/1/2/3</b> 배속 · <b>WASD/휠 드래그</b> 카메라 · <b>R</b> 리셋(같은 지형)`,
    infoPage: '설명·재생산', // 사이드바 첫 탭 이름 (설명 + 지형 정보 + 재생산)
    params: {
      droneSpeed:   { page: '수송 드론', label: '속도', value: 200, min: 20, max: 400, step: 5 },
      towSpeedMul:  { page: '수송 드론', label: '견인·운반 중 속도 배율', value: 0.7, min: 0.1, max: 1, step: 0.05 },
      maxDrones:    { page: '수송 드론', label: '허용 개수', value: 10, min: 1, max: 20 },
      shipSpeed:    { page: '채굴 드릴쉽', label: '속도', value: 120, min: 10, max: 300, step: 5 },
      shipDrillMul: { page: '채굴 드릴쉽', label: '굴착 중 속도 배율', value: 0.5, min: 0.05, max: 1, step: 0.05 },
      shipTurnRate: { page: '채굴 드릴쉽', label: '선회 속도 (도/초)', value: 200, min: 10, max: 360, step: 10 },
      shipFuel:     { page: '채굴 드릴쉽', label: '연료 탱크', value: 180, min: 10, max: 500, step: 10 },
      shipBurn:     { page: '채굴 드릴쉽', label: '연료 소모 (초당, 이동 중)', value: 0.6, min: 0, max: 10, step: 0.1 },
      shipBurnDrill:{ page: '채굴 드릴쉽', label: '굴착 중 연료 소모 배율', value: 2.5, min: 1, max: 10, step: 0.5 },
      injectRate:   { page: '채굴 드릴쉽', label: '연료 주입 속도 (초당)', value: 30, min: 1, max: 200 },
      maxShips:     { page: '채굴 드릴쉽', label: '허용 개수', value: 5, min: 1, max: 12 },
      rocketRange:  { page: '채굴 로켓', label: '사거리', value: 800, min: 100, max: 2000, step: 50 },
      rocketSpeed:  { page: '채굴 로켓', label: '속도', value: 450, min: 50, max: 1000, step: 25 },
      rocketBore:   { page: '채굴 로켓', label: '터널 반폭', value: 20, min: 4, max: 40 },
      rocketRefuel: { page: '채굴 로켓', label: '연료 주입 시간 (초)', value: 8, min: 0.5, max: 30, step: 0.5 },
      installRange: { page: '채굴 로켓', label: '설치 가능 거리 (임페일러로부터)', value: 260, min: 80, max: 600, step: 10 },
      maxRockets:   { page: '채굴 로켓', label: '허용 개수', value: 10, min: 1, max: 20 },
      beaconRange:  { page: '신호기', label: '신호 반경', value: 390, min: 40, max: 800, step: 10 },
      beaconSpeed:  { page: '신호기', label: '이동 속도', value: 120, min: 10, max: 300, step: 5 },
      maxBeacons:   { page: '신호기', label: '허용 개수', value: 5, min: 1, max: 12 },
      rockDensity:  { page: '지형', section: '돌 뭉치', label: '밀도 (1000px² 당 개수)', value: 2.5, min: 0, max: 30, step: 0.5, onChange: regenSame },
      clumpSize:    { page: '지형', section: '돌 뭉치', label: '크기 (반경 px)', value: 250, min: 20, max: 400, step: 5, onChange: regenSame },
      oreAmount:    { page: '지형', section: '광맥', label: '광맥 비율 (암반 중)', value: 0.2, min: 0, max: 1, step: 0.05, onChange: regenSame },
      impalerRange: { page: '기타', section: '임페일러', label: '신호 반경', value: 300, min: 50, max: 800, step: 10 },
      impalerSpeed: { page: '기타', section: '임페일러', label: '속도', value: 90, min: 5, max: 200, step: 5 },
      drillMul:     { page: '기타', section: '임페일러', label: '굴착 중 속도 배율', value: 0.2, min: 0.05, max: 1, step: 0.05 },
      turnRate:     { page: '기타', section: '임페일러', label: '선회 속도 (도/초)', value: 100, min: 5, max: 360, step: 5 },
      turnGrindMul: { page: '기타', section: '임페일러', label: '암반에 걸린 선회 속도 배율 (드릴쉽 공통)', value: 0.2, min: 0.05, max: 1, step: 0.05 },
      sfxOn:        { page: '기타', section: '효과음', label: '굴착 효과음', value: true },
      sfxVolume:    { page: '기타', section: '효과음', label: '볼륨', value: 0.4, min: 0, max: 1, step: 0.05 },
      sfxInterval:  { page: '기타', section: '효과음', label: '최소 간격 (초)', value: 0.03, min: 0.01, max: 0.3, step: 0.01 },
    },

    setup(world, api) {
      const P = api.params;
      barSig = ''; serial = {}; placing = false; carryPick = null; cursorMode = 'all'; massCarry = null; modeSig = '';
      world.fx = [];
      world.stats = { dug: 0, ore: 0, rockPct: 0, orePct: 0 };
      grid = new Uint8Array(N * N); shade = new Uint8Array(N * N);
      off = document.createElement('canvas'); off.width = off.height = N;
      octx = off.getContext('2d'); img = octx.createImageData(N, N);

      world.create({ Pos: { x: 0, y: 0 }, Body: { r: KINDS.impaler.r, label: '임페일러' }, Unit: { type: 'impaler' },
                     Selectable: { sel: false }, Solid: { mass: 1000 }, Emitter: {},
                     Drill: { kind: 'impaler', ang: 0, target: null, state: 'idle', drilling: false, grinding: false },
                     Nav: { mode: 'chain', chained: [], snapT: 0 } }); // 전체 이동: chain=체인 시프트(기본), inertia=관성 항행
      generate(world, P);
      // 시작 상태: 드릴쉽 2/2, 수송 드론 5/5, 신호기 2/3, 로켓 0/3
      spawnShip(world, { x: -95, y: -55 }); spawnShip(world, { x: -95, y: 55 });
      for (let i = 0; i < 5; i++) spawnFlyer(world, 'drone', { x: -60 + i * 30, y: 95 });
      spawnFlyer(world, 'beacon', { x: 240, y: -40 });
      spawnFlyer(world, 'beacon', { x: 390, y: -40 });
      buildSidebar(world, api);
      buildLeftBar(world, api);

      // --- 신호 전파 (#1과 동일): 임페일러에서 BFS, 연결된 신호기만 중계 ---
      world.system('signal', w => {
        const ems = w.query('Emitter', 'Pos', 'Unit').map(([id, , p, u]) =>
          ({ id, p, r: u.type === 'impaler' ? P.impalerRange : P.beaconRange, root: u.type === 'impaler' }));
        const live = ems.filter(e => e.root), pending = ems.filter(e => !e.root);
        for (let i = 0; i < live.length; i++)
          for (let j = pending.length - 1; j >= 0; j--)
            if (dist(live[i].p, pending[j].p) <= live[i].r) live.push(...pending.splice(j, 1));
        const liveIds = new Set(live.map(l => l.id));
        w.liveEmitters = live;
        for (const [id, rcv, p, u] of w.query('Receiver', 'Pos', 'Unit')) {
          const now = u.type === 'beacon' ? liveIds.has(id) : live.some(l => dist(l.p, p) <= l.r);
          if (now !== rcv.linked) {
            rcv.linked = now;
            if (u.type === 'ship') api.log(now ? `${label(w, id)} 신호 복구` : `${label(w, id)} 신호권 밖 — 드릴쉽은 계속 명령 가능`, now ? 'ok' : '');
            else api.log(now ? `${label(w, id)} 신호 복구` : `${label(w, id)} 신호 두절 — 마지막 명령만 수행`, now ? 'ok' : 'warn');
          }
        }
      });

      // --- 회수: 수송 드론이 대상에게 가서 견인 ---
      world.system('recover', w => {
        for (const [id, m, p] of w.query('Mover', 'Pos')) {
          if (m.mode !== 'recover' && m.mode !== 'carry') continue;
          const tp = w.get(m.towing, 'Pos');
          if (!tp) { endRecover(w, id); api.log(`${label(w, id)} 대상 소실 — 임무 해제`, 'warn'); continue; }
          if (!w.has(m.towing, 'Towed')) {
            if (dist(p, tp) < w.get(id, 'Body').r + w.get(m.towing, 'Body').r + 6) {
              w.add(m.towing, 'Towed', { by: id, carry: m.mode === 'carry' });
              const tm = w.get(m.towing, 'Mover'), td = w.get(m.towing, 'Drill');
              if (tm) tm.target = null; if (td) { td.target = null; td.state = 'idle'; }
              if (m.mode === 'carry') { m.target = { ...m.carryTo }; api.log(`${label(w, id)} → ${label(w, m.towing)} 운반 시작`); }
              else {
                m.target = towDest(w, m.towing, p);
                api.log(`${label(w, id)} → ${label(w, m.towing)} 견인 시작${needsFuel(w, m.towing) ? ' (임페일러로)' : ''}`);
              }
            } else m.target = { x: tp.x, y: tp.y };
          }
        }
        const imp = impaler(w), ip = imp && w.get(imp, 'Pos');
        for (const [id, t, p] of w.query('Towed', 'Pos')) {
          const bp = w.get(t.by, 'Pos'); if (!bp) { w.remove(id, 'Towed'); continue; }
          const tm = w.get(t.by, 'Mover'), r = w.get(id, 'Body').r;
          if (t.carry) {
            // 운반: 목적지에 닿으면 그 자리에 설치
            const to = tm.carryTo;
            if (dist(bp, to) < 6 || (!tm.target && dist(bp, to) < 30)) {
              p.x = to.x; p.y = to.y;
              if (tm.alignAng !== undefined && w.has(id, 'Rocket')) w.get(id, 'Rocket').ang = tm.alignAng;
              w.remove(id, 'Towed'); endRecover(w, t.by);
              // 내려놓은 곳이 신호권 밖이면 드론은 스스로 가장 가까운 신호권으로 돌아옴
              if (!w.get(t.by, 'Receiver')?.linked) tm.target = nearestLive(w, bp);
              api.log(`${label(w, id)} ${w.has(id, 'Rocket') ? '설치' : '내려놓기'} 완료 (운반)`, 'ok'); continue;
            }
            if (!tm.target) tm.target = { ...to };
          } else if (needsFuel(w, id) || w.get(id, 'Miner')) {
            // 연료 소진 유닛 → 임페일러 옆에 내려놓고 연료 주입 시작
            if (ip && dist(p, ip) < KINDS.impaler.r + r + 40) {
              w.remove(id, 'Towed'); endRecover(w, t.by);
              const got = deposit(w, id);
              api.log(`${label(w, id)} 회수 완료${got ? ` — 광물 ${got} 인벤토리 저장` : ''} · 연료 주입 시작`, 'ok');
              startInject(w, id); continue;
            }
            tm.target = towDest(w, id, bp);
          } else {
            if (!tm.target && w.get(id, 'Receiver')?.linked) {
              api.log(`${label(w, id)} 회수 완료`, 'ok');
              w.remove(id, 'Towed'); endRecover(w, t.by); continue;
            }
            if (!tm.target) tm.target = nearestLive(w, bp);
          }
          const L = r + w.get(t.by, 'Body').r + 4, d = dist(p, bp);
          if (d > L) { p.x += (bp.x - p.x) * (1 - L / d); p.y += (bp.y - p.y) * (1 - L / d); }
        }
      });

      // --- 연료 주입 (임페일러) ---
      world.system('inject', (w, dt) => {
        for (const [id, inj] of w.query('Inject')) {
          inj.t += dt;
          const f = w.get(id, 'Fuel');
          if (w.has(id, 'Rocket')) f.cur = f.max * Math.min(1, inj.t / inj.dur);
          else f.cur = Math.min(f.max, f.cur + P.injectRate * dt);
          if (inj.t >= inj.dur || f.cur >= f.max) {
            f.cur = f.max; w.remove(id, 'Inject');
            const r = w.get(id, 'Rocket');
            if (r) { r.state = 'ready'; r.flown = 0; }
            const mn = w.get(id, 'Miner');
            if (mn) { mn.mode = 'idle'; mn.site = null; }
            api.log(`${label(w, id)} 연료 주입 완료${r ? ' — 다시 발사 가능' : ''}`, 'ok');
          }
        }
      });

      // --- 드릴쉽: 채굴(자동 귀환 없음) / [복귀] 시 임페일러로 돌아와 하역 + 연료 주입 ---
      world.system('mining', w => {
        const imp = impaler(w), ip = imp && w.get(imp, 'Pos');
        for (const [id, mn, d, p] of w.query('Miner', 'Drill', 'Pos')) {
          if (w.has(id, 'Inject') || w.has(id, 'Towed') || w.get(id, 'Fuel').cur <= 0) continue;
          if (mn.mode === 'mine' && !d.target) {
            const ore = nearestOre(mn.site, p);
            if (ore) d.target = ore;
            else { mn.mode = 'idle'; mn.site = null; api.log(`${label(w, id)} 채굴 지점 광물 바닥 — 대기 (광물 ${mn.cargo}, [복귀]로 회수)`, 'warn'); }
          }
          if (mn.mode === 'return') {
            if (!ip) { mn.mode = 'idle'; continue; }
            if (dist(ip, p) < KINDS.impaler.r + KINDS.ship.r + 14) {
              const got = deposit(w, id);
              api.log(`${label(w, id)} 복귀 — 광물 ${got} 인벤토리 저장 (총 ${w.stats.ore})`, 'ok');
              d.target = null; mn.mode = 'idle'; mn.site = null;
              if (w.get(id, 'Fuel').cur < w.get(id, 'Fuel').max - 0.5) startInject(w, id);
            } else d.target = { x: ip.x, y: ip.y };
          }
        }
      });

      // --- 굴착 이동: 선회 → 직진 ---
      world.system('drill-move', (w, dt) => {
        for (const [id, d, p] of w.query('Drill', 'Pos')) {
          const K = KINDS[d.kind];
          d.drilling = d.grinding = false; d.step = null;
          if (w.has(id, 'Towed') || w.has(id, 'Inject')) { d.state = 'idle'; continue; }
          const fuel = w.get(id, 'Fuel');
          if (fuel && fuel.cur <= 0) { d.target = null; d.state = 'idle'; continue; }
          if (!d.target) { d.state = 'idle'; carveAndCollect(w, id, p, d); continue; }
          const dx = d.target.x - p.x, dy = d.target.y - p.y, dd = Math.hypot(dx, dy);
          if (dd < 1.5) { d.target = null; d.state = 'idle'; if (!w.get(id, 'Miner') || w.get(id, 'Miner').mode === 'idle') api.log(`${label(w, id)} 도착`, 'ok'); continue; }
          const want = Math.atan2(dy, dx), diff = wrap(want - d.ang);
          if (Math.abs(diff) > 0.01) {
            d.state = 'turn';
            let step = Math.sign(diff) * Math.min(Math.abs(diff), P[K.turnKey] * Math.PI / 180 * dt);
            if (solidUnder(K.hull, p.x, p.y, d.ang + step, () => true)) { step *= P.turnGrindMul; d.grinding = true; }
            d.ang += step;
          } else {
            d.ang = want; d.state = 'go';
            let s = Math.min(dd, P[K.speedKey] * dt);
            const c = Math.cos(d.ang), sn = Math.sin(d.ang);
            if (solidUnder(K.hull, p.x + c * s, p.y + sn * s, d.ang, lx => lx > K.hull.bodyEnd - 2)) {
              s = Math.min(dd, P[K.speedKey] * P[K.drillKey] * dt); d.drilling = true;
            }
            const nx = clamp(p.x + c * s, -HALF + 40, HALF - 40), ny = clamp(p.y + sn * s, -HALF + 40, HALF - 40);
            if (nx !== p.x + c * s || ny !== p.y + sn * s) { d.target = null; api.log(`${label(w, id)} 맵 가장자리 — 정지`, 'warn'); }
            d.step = { x: nx - p.x, y: ny - p.y };
            p.x = nx; p.y = ny;
          }
          if (fuel) { // 드릴쉽 연료: 움직이는 동안 소모, 굴착·갈아내기 중엔 더 많이
            fuel.cur = Math.max(0, fuel.cur - P.shipBurn * (d.drilling || d.grinding ? P.shipBurnDrill : 1) * dt);
            if (fuel.cur <= 0) {
              d.target = null; d.state = 'idle';
              const mn = w.get(id, 'Miner'); if (mn) { mn.mode = 'idle'; mn.site = null; }
              api.log(`${label(w, id)} 연료 고갈 — 정지. 수송 드론 회수 필요`, 'warn');
            }
          }
          carveAndCollect(w, id, p, d);
        }
      });

      // --- 비행 이동 (신호기·수송 드론, #1과 동일) ---
      // --- 임페일러 전체 이동(체인 시프트): 임페일러가 움직이는 동안 구조물·타워가 체인으로 결속되어 함께 이동 ---
      world.system('chain', (w, dt) => {
        const imp = impaler(w); if (!imp) return;
        const nav = w.get(imp, 'Nav'), d = w.get(imp, 'Drill');
        const moving = d.state === 'turn' || d.state === 'go';
        if (nav.mode === 'chain' && moving) {
          if (!nav.chained.length) { // 결속 시작
            nav.chained = w.query('Unit').filter(([id, u]) => chainable(w, id, u)).map(r => r[0]);
            nav.snapT = 0;
            for (const id of nav.chained) { const um = w.get(id, 'Mover'); if (um) { um.target = null; um.lastD = undefined; } }
            if (nav.chained.length) api.log(`체인 시프트 — ${nav.chained.length}기 결속`);
          }
          nav.snapT += dt;
          nav.chained = nav.chained.filter(id => w.alive.has(id) && !w.has(id, 'Towed') && !busyWith(w, id));
          if (d.step) for (const id of nav.chained) { const p = w.get(id, 'Pos'); p.x += d.step.x; p.y += d.step.y; }
        } else if (nav.chained.length) { // 정지하거나 관성 항행으로 전환 → 해제
          api.log(`체인 해제 — ${nav.chained.length}기`); nav.chained = [];
        }
      });

      world.system('fly', (w, dt) => {
        for (const [id, m, p] of w.query('Mover', 'Pos')) {
          if (!m.target || w.has(id, 'Towed')) continue;
          const towingNow = m.towing && w.has(m.towing, 'Towed');
          const sp = P[m.speedKey] * (towingNow ? P.towSpeedMul : 1);
          const dx = m.target.x - p.x, dy = m.target.y - p.y, d = Math.hypot(dx, dy);
          if (d < 2) { m.target = null; m.lastD = undefined; continue; }
          if (m.lastD !== undefined && m.lastD - d < sp * dt * 0.1 && d < w.get(id, 'Body').r * 4) {
            m.stuck = (m.stuck || 0) + dt;
            if (m.stuck > 0.5) { m.target = null; m.stuck = 0; m.lastD = undefined; continue; }
          } else m.stuck = 0;
          m.lastD = d;
          const s = Math.min(d, sp * dt); p.x += dx / d * s; p.y += dy / d * s;
        }
      });

      // --- 채굴 로켓 비행: 연료를 전부 쓰며 일직선 굴착 → 터널 끝에서 정지 ---
      world.system('rocket', (w, dt) => {
        for (const [id, r, p] of w.query('Rocket', 'Pos')) {
          if (r.state !== 'flying') continue;
          const total = P.rocketSpeed * dt, c = Math.cos(r.ang), s = Math.sin(r.ang), f = w.get(id, 'Fuel');
          for (let moved = 0; moved < total; moved += 4) {
            const st = Math.min(4, total - moved);
            p.x += c * st; p.y += s * st; r.flown += st;
            f.cur = f.max * Math.max(0, 1 - r.flown / P.rocketRange);
            const [n, ore] = carveCircle(p.x, p.y, P.rocketBore);
            if (n) { w.stats.dug += n; r.ore += ore; sfx.tick(ore > 0, 0.8); }
            if (r.flown >= P.rocketRange || Math.abs(p.x) > HALF - 20 || Math.abs(p.y) > HALF - 20) {
              r.state = 'spent'; f.cur = 0;
              w.add(id, 'Selectable', { sel: false }); w.add(id, 'Solid', { mass: 3 }); w.add(id, 'Receiver', { linked: true });
              w.fx.push({ kind: 'boom', x: p.x, y: p.y, t: 0, dur: 0.6 });
              api.log(`${label(w, id)} 터널 완성 (${Math.round(r.flown)}px) — 연료 소진, 회수 필요`, 'warn');
              break;
            }
          }
          if (r.state === 'flying' && Math.random() < 0.8)
            w.fx.push({ kind: 'smoke', x: p.x - c * 10, y: p.y - s * 10, vx: -c * 20 + (Math.random() - 0.5) * 20, vy: -s * 20 + (Math.random() - 0.5) * 20, t: 0, dur: 0.7 });
        }
      });

      world.system('collide', w => NPhys.separation(w, { gap: 3 }));
      world.system('fx', (w, dt) => {
        for (const f of w.fx) { f.t += dt; if (f.vx !== undefined) { f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= 0.94; f.vy *= 0.94; } }
        w.fx = w.fx.filter(f => f.t < f.dur);
      });
    },

    onMouseDown() { sfx.ensure(); }, // 브라우저 정책상 첫 클릭/키 입력 뒤부터 소리가 남

    onKey(world, api, e) {
      sfx.ensure();
      if (e.key === 'Escape' && placing) { placing = false; api.log('로켓 설치 취소'); }
      if (e.key === 'Escape' && carryPick) { carryPick = null; api.log('로켓 운반 취소'); }
      if (e.key === 'Escape') {
        if (massCarry) { massCarry = null; api.log('일괄 수송 취소'); }
        else if (!placing && !carryPick) setMode(world, 'all');
      }
      if (e.key.toLowerCase() === 'f')
        for (const [id, s] of world.query('Selectable', 'Rocket')) if (s.sel) fireRocket(world, api, id);
    },

    onMouseUp(world, api, e, start) {
      const m = api.mouse, P = api.params;
      if (placing) {
        if (e.button === 0) tryPlaceRocket(world, api, m);
        else if (e.button === 2) { placing = false; api.log('로켓 설치 취소'); }
        return;
      }
      if (massCarry) { // 일괄 수송: 드래그로 범위 → 클릭으로 목적지
        if (e.button === 2) { massCarry = null; api.log('일괄 수송 취소'); return; }
        if (e.button !== 0) return;
        if (massCarry.phase === 'box') {
          const box = { x0: Math.min(start.x, m.x), x1: Math.max(start.x, m.x), y0: Math.min(start.y, m.y), y1: Math.max(start.y, m.y) };
          if (box.x1 - box.x0 < 6 || box.y1 - box.y0 < 6) { api.log('일괄 수송: 드래그로 범위를 지정하세요', 'warn'); return; }
          const pool = massCarry.align ? alignable(world) : carriable(world);
          const ids = pool.filter(id => { const p = world.get(id, 'Pos'); return p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1; });
          if (!ids.length) { api.log(massCarry.align ? '범위 안에 정렬할 수 있는 채굴 로켓(발사 대기) 없음' : '범위 안에 옮길 수 있는 개체 없음', 'warn'); return; }
          massCarry = { phase: 'dest', ids, align: massCarry.align };
          api.log(`${massCarry.align ? '일괄 수송 후 정렬' : '일괄 수송'}: ${ids.length}기 지정 — ${massCarry.align ? '정렬할 줄의 가운데를' : '옮길 지점을'} 클릭`);
        } else massCarryGo(world, api, { x: m.x, y: m.y });
        return;
      }
      if (carryPick) {
        if (e.button === 0) {
          if (!world.alive.has(carryPick)) carryPick = null;
          else if (!canDrop(world, m, carryPick)) api.log('여기에는 내려놓을 수 없음 (암반·유닛과 겹침·맵 밖)', 'warn');
          else if (startCarry(world, api, carryPick, { x: m.x, y: m.y })) carryPick = null;
        } else if (e.button === 2) { carryPick = null; api.log('로켓 운반 취소'); }
        return;
      }
      if (e.button === 0) {
        const box = { x0: Math.min(start.x, m.x), x1: Math.max(start.x, m.x), y0: Math.min(start.y, m.y), y1: Math.max(start.y, m.y) };
        const isClick = box.x1 - box.x0 < 4 && box.y1 - box.y0 < 4;
        let pick = null;
        if (isClick) { // 클릭: 가장 가까운 하나만
          let bd = Infinity;
          for (const [id, , p] of world.query('Selectable', 'Pos')) {
            if (!modeAllows(world, id)) continue;
            const d = dist(p, m); if (d < world.get(id, 'Body').r + 4 && d < bd) { bd = d; pick = id; }
          }
        }
        for (const [id, s, p] of world.query('Selectable', 'Pos'))
          s.sel = modeAllows(world, id) && (isClick ? id === pick : (p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1));
        return;
      }
      if (e.button !== 2) return;
      const sel = world.query('Selectable', 'Pos').filter(r => r[1].sel).filter(([id]) => canCommand(world, api, id));
      const rks = sel.filter(([id]) => world.has(id, 'Rocket'));
      if (rks.length === 1) { const [[id, , p]] = rks; world.get(id, 'Rocket').ang = Math.atan2(m.y - p.y, m.x - p.x); }
      else if (rks.length > 1) {
        // 여러 기: 한 점으로 모이지 않도록 무리 중심 → 클릭 지점 방향으로 모두 평행 조준
        const cx = rks.reduce((a, r) => a + r[2].x, 0) / rks.length, cy = rks.reduce((a, r) => a + r[2].y, 0) / rks.length;
        const ang = Math.atan2(m.y - cy, m.x - cx);
        for (const [id] of rks) world.get(id, 'Rocket').ang = ang;
        const n = overlapPairs(world, rks.map(r => r[0]), ang);
        if (n) api.log(`로켓 ${rks.length}기 평행 조준 — 터널이 겹치는 로켓 ${n}쌍 (드론 [일괄 수송 후 정렬]로 가로 정렬 권장)`, 'warn');
        else api.log(`로켓 ${rks.length}기 평행 조준 — 겹치는 터널 없음`, 'ok');
      }
      const units = sel.filter(([id]) => !world.has(id, 'Rocket'));
      if (!units.length) return;
      const ships = units.filter(([id]) => world.has(id, 'Miner'));
      const onOre = ships.length && oreNear(m.x, m.y, 14);
      if (onOre) { // 드릴쉽: 채굴 명령
        for (const [id] of ships) {
          const mn = world.get(id, 'Miner');
          mn.mode = 'mine'; mn.site = { x: m.x, y: m.y }; world.get(id, 'Drill').target = null;
        }
        api.log(`드릴쉽 ${ships.length}기 채굴 명령`);
      }
      const movers = onOre ? units.filter(([id]) => !world.has(id, 'Miner')) : units;
      const spots = NPhys.spreadTargets({ x: m.x, y: m.y }, movers.map(([id]) => world.get(id, 'Body').r));
      movers.forEach(([id], i) => {
        const t = { x: clamp(spots[i].x, -HALF + 40, HALF - 40), y: clamp(spots[i].y, -HALF + 40, HALF - 40) };
        const d = world.get(id, 'Drill'), mv = world.get(id, 'Mover'), mn = world.get(id, 'Miner');
        if (mn) { mn.mode = 'idle'; mn.site = null; }
        if (d) d.target = t;
        if (mv) { mv.target = t; mv.stuck = 0; mv.lastD = undefined; }
      });
    },

    draw(c, world, api) {
      const P = api.params, m = api.mouse;
      if (dirty) { octx.putImageData(img, 0, 0); dirty = false; }
      c.imageSmoothingEnabled = false;
      c.drawImage(off, -HALF, -HALF, N * CELL, N * CELL);
      c.imageSmoothingEnabled = true;
      c.strokeStyle = '#3a4252'; c.lineWidth = 2; c.strokeRect(-HALF, -HALF, N * CELL, N * CELL);

      // 신호 범위
      const liveIds = new Set((world.liveEmitters || []).map(l => l.id));
      for (const [id, , p, u] of world.query('Emitter', 'Pos', 'Unit')) {
        const r = u.type === 'impaler' ? P.impalerRange : P.beaconRange, live = liveIds.has(id);
        c.fillStyle = live ? 'rgba(90,200,140,0.06)' : 'rgba(200,90,90,0.04)';
        c.strokeStyle = live ? 'rgba(90,200,140,0.5)' : 'rgba(200,90,90,0.45)';
        c.lineWidth = 1; c.setLineDash(live ? [] : [6, 6]);
        c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill(); c.stroke(); c.setLineDash([]);
      }
      // 채굴 지점
      for (const [id, mn] of world.query('Miner')) {
        if (!mn.site) continue;
        c.strokeStyle = 'rgba(90,210,220,0.35)'; c.lineWidth = 1; c.setLineDash([3, 5]);
        c.beginPath(); c.arc(mn.site.x, mn.site.y, MINE_RADIUS, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      }
      // 이동 목표선
      for (const [id, d, p] of world.query('Drill', 'Pos')) {
        if (!d.target) continue;
        const mn = world.get(id, 'Miner');
        c.strokeStyle = mn?.mode === 'return' ? 'rgba(255,179,107,0.45)' : mn?.mode === 'mine' ? 'rgba(90,210,220,0.45)' : 'rgba(127,209,255,0.35)';
        c.lineWidth = 1; c.setLineDash([5, 4]);
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(d.target.x, d.target.y); c.stroke(); c.setLineDash([]);
        if (!mn || mn.mode === 'idle') { c.strokeStyle = '#7fd1ff'; c.beginPath(); c.arc(d.target.x, d.target.y, 5, 0, Math.PI * 2); c.stroke(); }
      }
      for (const [id, mv, p] of world.query('Mover', 'Pos')) {
        if (!mv.target) continue;
        const busy = mv.mode === 'recover' || mv.mode === 'carry';
        c.strokeStyle = mv.mode === 'carry' ? 'rgba(241,196,107,0.7)' : busy ? 'rgba(255,179,107,0.6)' : 'rgba(127,209,255,0.35)';
        c.lineWidth = 1; c.setLineDash(busy ? [4, 3] : []);
        if (mv.mode === 'carry') { c.beginPath(); c.arc(mv.carryTo.x, mv.carryTo.y, 12, 0, Math.PI * 2); c.stroke(); }
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(mv.target.x, mv.target.y); c.stroke(); c.setLineDash([]);
      }
      // 로켓 설치 범위 / 고스트
      const imp = impaler(world), ip = imp && world.get(imp, 'Pos');
      if (placing && ip) {
        c.strokeStyle = 'rgba(255,179,107,0.5)'; c.lineWidth = 1; c.setLineDash([6, 6]);
        c.beginPath(); c.arc(ip.x, ip.y, P.installRange, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
        const ok = canPlace(world, P, m);
        drawRocket(c, m, Math.atan2(m.y - ip.y, m.x - ip.x), { alpha: ok ? 0.6 : 0.25, tint: ok ? null : '#ff6b6b' });
      }
      // 로켓 운반 위치 고르기
      if (carryPick && world.alive.has(carryPick)) {
        const ok = canDrop(world, m, carryPick), rp = world.get(carryPick, 'Pos');
        c.strokeStyle = 'rgba(241,196,107,0.5)'; c.setLineDash([4, 4]); c.lineWidth = 1;
        c.beginPath(); c.moveTo(rp.x, rp.y); c.lineTo(m.x, m.y); c.stroke(); c.setLineDash([]);
        drawRocket(c, m, world.get(carryPick, 'Rocket').ang, { alpha: ok ? 0.6 : 0.25, tint: ok ? null : '#ff6b6b' });
      }
      // 일괄 수송 대상 표시
      if (massCarry) {
        const ids = massCarry.phase === 'dest' ? massCarry.ids : massCarry.align ? alignable(world) : carriable(world);
        c.strokeStyle = massCarry.phase === 'dest' ? '#f1c46b' : 'rgba(241,196,107,0.35)'; c.lineWidth = 1.5; c.setLineDash([3, 3]);
        for (const id of ids) {
          const p = world.get(id, 'Pos'); if (!p) continue;
          c.beginPath(); c.arc(p.x, p.y, world.get(id, 'Body').r + 6, 0, Math.PI * 2); c.stroke();
        }
        c.setLineDash([]);
        if (massCarry.phase === 'dest' && massCarry.align) { // 가로 한 줄 미리보기 + 조준 방향(위)
          for (const q of alignRow(massCarry.ids.length, m, P)) {
            c.globalAlpha = 0.18; c.fillStyle = '#f1c46b'; c.fillRect(q.x - P.rocketBore, q.y - 120, P.rocketBore * 2, 120); c.globalAlpha = 1;
            drawRocket(c, q, -Math.PI / 2, { alpha: 0.6 });
          }
        } else if (massCarry.phase === 'dest') {
          c.strokeStyle = 'rgba(241,196,107,0.8)'; c.beginPath(); c.arc(m.x, m.y, 10 + 4 * Math.sqrt(massCarry.ids.length), 0, Math.PI * 2); c.stroke();
        }
      }
      { // 체인 시프트 결속선: 0.2초 동안 임페일러에서 뻗어 나가 달라붙음
        const imp = impaler(world), nav = imp && world.get(imp, 'Nav');
        if (nav?.chained.length) {
          const ip = world.get(imp, 'Pos'), k = Math.min(1, nav.snapT / 0.2);
          c.strokeStyle = 'rgba(201,163,91,0.8)'; c.lineWidth = 2; c.setLineDash([3, 3]);
          for (const id of nav.chained) {
            const q = world.get(id, 'Pos'); if (!q) continue;
            c.beginPath(); c.moveTo(ip.x, ip.y); c.lineTo(ip.x + (q.x - ip.x) * k, ip.y + (q.y - ip.y) * k); c.stroke();
          }
          c.setLineDash([]);
        }
      }
      // 견인 줄
      for (const [id, t, p] of world.query('Towed', 'Pos')) {
        const bp = world.get(t.by, 'Pos'); if (!bp) continue;
        c.strokeStyle = '#ffb36b'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(bp.x, bp.y); c.stroke();
      }
      // 로켓
      for (const [id, r, p] of world.query('Rocket', 'Pos')) {
        const sel = world.get(id, 'Selectable')?.sel;
        if (r.state === 'ready' && sel && !world.has(id, 'Inject')) { // 조준선 = 사거리
          c.strokeStyle = 'rgba(255,179,107,0.6)'; c.lineWidth = P.rocketBore * 2; c.globalAlpha = 0.12;
          c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + Math.cos(r.ang) * P.rocketRange, p.y + Math.sin(r.ang) * P.rocketRange); c.stroke();
          c.globalAlpha = 1; c.lineWidth = 1; c.setLineDash([6, 4]); c.stroke(); c.setLineDash([]);
        }
        drawRocket(c, p, r.ang, { sel, flying: r.state === 'flying', t: world.time, tint: r.state === 'spent' ? '#6b7280' : null });
        if (r.state !== 'flying') unitMarks(c, world, id, p, 9, P, 20);
      }
      // 굴착선
      for (const [id, d, p] of world.query('Drill', 'Pos')) {
        drawPencil(c, p, d, world.get(id, 'Selectable').sel, world.time, world.get(id, 'Fuel')?.cur <= 0);
        if (d.kind === 'ship') unitMarks(c, world, id, p, 14, P, 24);
        else label2(c, '임페일러', p.x, p.y + 82);
      }
      // 비행 유닛
      for (const [id, b, p, u, mv] of world.query('Body', 'Pos', 'Unit', 'Mover')) {
        const lost = !world.get(id, 'Receiver').linked, sel = world.get(id, 'Selectable')?.sel, T = FLYERS[u.type];
        c.fillStyle = lost ? '#555b66' : T.color;
        c.beginPath();
        if (u.type === 'beacon') { c.moveTo(p.x, p.y - b.r - 2); c.lineTo(p.x + b.r + 2, p.y); c.lineTo(p.x, p.y + b.r + 2); c.lineTo(p.x - b.r - 2, p.y); c.closePath(); }
        else c.arc(p.x, p.y, b.r, 0, Math.PI * 2);
        c.fill();
        if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke(); }
        if (mv.mode === 'recover' || mv.mode === 'carry') { c.strokeStyle = mv.mode === 'carry' ? '#f1c46b' : '#ffb36b'; c.lineWidth = 1.5; c.beginPath(); c.arc(p.x, p.y, b.r + 4, 0, Math.PI * 2); c.stroke(); }
        if (lost) { c.fillStyle = '#ff6b6b'; c.font = '10px sans-serif'; c.fillText('×', p.x + b.r, p.y - b.r); }
        label2(c, b.label, p.x, p.y + b.r + 12);
      }
      for (const f of world.fx) {
        const k = f.t / f.dur;
        if (f.kind === 'boom') {
          c.strokeStyle = `rgba(255,140,80,${1 - k})`; c.lineWidth = 3 * (1 - k) + 1;
          c.beginPath(); c.arc(f.x, f.y, 6 + 30 * k, 0, Math.PI * 2); c.stroke();
        } else if (f.kind === 'smoke') {
          c.fillStyle = `rgba(160,160,170,${0.4 * (1 - k)})`; c.beginPath(); c.arc(f.x, f.y, 3 + 6 * k, 0, Math.PI * 2); c.fill();
        } else { c.fillStyle = f.ore ? `rgba(120,220,230,${1 - k})` : `rgba(190,170,140,${1 - k})`; c.fillRect(f.x - 1.5, f.y - 1.5, 3, 3); }
      }
    },

    drawHUD(c, world, api) {
      const rs = world.query('Receiver', 'Unit').filter(r => r[2].type !== 'ship');
      const lost = rs.filter(r => !r[1].linked).length;
      let y = 20;
      c.font = '13px sans-serif';
      c.fillStyle = '#cfd6e4'; c.fillText(`임페일러 인벤토리: 광물 ${world.stats.ore} · 굴착 ${world.stats.dug}칸 · 지형 시드 ${seed}`, 12, y); y += 20;
      c.fillStyle = lost ? '#ff8a8a' : '#8fe3b0'; c.fillText(`신호 연결 ${rs.length - lost} / 두절 ${lost}`, 12, y); y += 20;
      if (placing) { c.fillStyle = '#ffb36b'; c.fillText('로켓 설치: 임페일러 주변 빈 땅을 클릭 (우클릭/Esc 취소)', 12, y); y += 20; }
      if (carryPick) { c.fillStyle = '#f1c46b'; c.fillText('로켓 운반: 수송 드론이 내려놓을 빈 땅을 클릭 (우클릭/Esc 취소)', 12, y); y += 20; }
      if (massCarry) {
        const nm = massCarry.align ? '일괄 수송 후 정렬' : '일괄 수송';
        c.fillStyle = '#f1c46b';
        c.fillText(massCarry.phase === 'box' ? `${nm}: ${massCarry.align ? '정렬할 채굴 로켓' : '옮길'} 범위를 드래그 (우클릭/Esc 취소)`
          : `${nm}: ${massCarry.ids.length}기 — ${massCarry.align ? '가로 한 줄의 가운데를' : '옮길 지점을'} 클릭 (우클릭/Esc 취소)`, 12, y); y += 20;
      }
      if (api.params.sfxOn && sfx.ctx?.state !== 'running') { c.fillStyle = '#7d8799'; c.fillText('효과음은 화면을 한 번 클릭하면 켜짐', 12, y); }
      updateSidebar(world, api);
      updateLeftBar(world);
      updateBottomBar(world, api);
    },
  });

  // ---------- 효과음: 땅이 파질 때 '톡' ----------
  // 파일 없이 Web Audio로 합성. 짧게 떨어지는 음 + 아주 짧은 잡음. 광물은 조금 맑고 높게
  const sfx = {
    ctx: null, last: 0, noise: null,
    ensure() {
      if (!this.ctx) {
        try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
        const len = Math.floor(this.ctx.sampleRate * 0.03), buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = buf.getChannelData(0); for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
        this.noise = buf;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },
    tick(ore, pitch = 1) {
      const P = NSandbox.state.params, ctx = this.ctx;
      if (!P.sfxOn || !ctx || ctx.state !== 'running' || NSandbox.state.paused) return;
      const now = ctx.currentTime;
      if (now - this.last < P.sfxInterval) return;
      this.last = now;
      const vol = P.sfxVolume * 0.5, f = (ore ? 1500 : 850) * pitch * (0.9 + Math.random() * 0.2);
      const g = ctx.createGain(); g.connect(ctx.destination);
      g.gain.setValueAtTime(vol, now); g.gain.exponentialRampToValueAtTime(0.0001, now + (ore ? 0.09 : 0.05));
      const o = ctx.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(f, now); o.frequency.exponentialRampToValueAtTime(f * 0.45, now + 0.04);
      o.connect(g); o.start(now); o.stop(now + 0.1);
      const n = ctx.createBufferSource(), ng = ctx.createGain(), hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 2000; ng.gain.value = vol * 0.5;
      n.buffer = this.noise; n.connect(hp); hp.connect(ng); ng.connect(ctx.destination); n.start(now);
    },
  };

  // ---------- 유닛 생성 / 폐기 / 회수 / 주입 ----------
  function spawnShip(world, pos) {
    serial.ship = (serial.ship || 0) + 1;
    const F = NSandbox.state.params.shipFuel;
    return world.create({ Pos: { ...pos }, Body: { r: KINDS.ship.r, label: 'M' + serial.ship }, Unit: { type: 'ship' },
      Selectable: { sel: false }, Solid: { mass: 5 }, Receiver: { linked: true }, Fuel: { cur: F, max: F },
      Drill: { kind: 'ship', ang: 0, target: null, state: 'idle', drilling: false, grinding: false },
      Miner: { mode: 'idle', site: null, cargo: 0 } });
  }
  function spawnFlyer(world, type, pos) {
    const T = FLYERS[type];
    serial[type] = (serial[type] || 0) + 1;
    const comps = { Pos: { ...pos }, Body: { r: T.r, label: T.prefix + serial[type] }, Unit: { type },
      Mover: { target: null, speedKey: T.speedKey, mode: null, towing: null },
      Receiver: { linked: true }, Selectable: { sel: false }, Solid: { mass: T.mass } };
    if (type === 'beacon') comps.Emitter = {};
    return world.create(comps);
  }
  function canPlace(world, P, m) {
    const imp = impaler(world), ip = imp && world.get(imp, 'Pos');
    if (!ip || dist(m, ip) > P.installRange) return false;
    let blocked = false;
    forCells(m.x - 12, m.y - 12, m.x + 12, m.y + 12, (gx, gy, wx, wy) => {
      if (solid(grid[gy * N + gx]) && Math.hypot(wx - m.x, wy - m.y) < 12) blocked = true;
    });
    if (blocked) return false;
    for (const [id, b, p] of world.query('Body', 'Pos')) if (dist(p, m) < b.r + 12) return false;
    return true;
  }
  function tryPlaceRocket(world, api, m) {
    const P = api.params;
    if (countOf(world, 'rocket') >= P.maxRockets) { placing = false; return; }
    if (!canPlace(world, P, m)) { api.log('여기에는 설치할 수 없음 (설치 거리 밖·암반·유닛과 겹침)', 'warn'); return; }
    const ip = world.get(impaler(world), 'Pos');
    serial.rocket = (serial.rocket || 0) + 1;
    world.create({ Pos: { x: m.x, y: m.y }, Body: { r: 9, label: 'R' + serial.rocket }, Unit: { type: 'rocket' },
      Selectable: { sel: false }, Solid: { mass: Infinity }, Receiver: { linked: true }, Fuel: { cur: 1, max: 1 },
      Rocket: { state: 'ready', ang: Math.atan2(m.y - ip.y, m.x - ip.x), flown: 0, ore: 0 } });
    api.log(`채굴 로켓 R${serial.rocket} 설치`, 'ok');
    placing = false;
  }
  function fireRocket(world, api, id) {
    const r = world.get(id, 'Rocket'); if (!r || r.state !== 'ready' || !canCommand(world, api, id)) return;
    r.state = 'flying'; r.flown = 0;
    world.remove(id, 'Selectable'); world.remove(id, 'Solid'); world.remove(id, 'Receiver');
    api.log(`${label(world, id)} 발사`);
  }
  function destroyUnit(world, id) {
    const p = world.get(id, 'Pos');
    world.fx.push({ kind: 'boom', x: p.x, y: p.y, t: 0, dur: 0.6 });
    const towed = world.get(id, 'Towed');
    if (towed) endRecover(world, towed.by);
    for (const [oid, m] of world.query('Mover')) if (m.towing === id) endRecover(world, oid);
    if (carryPick === id) carryPick = null;
    const mine = world.get(id, 'Mover');
    if (mine?.towing) world.remove(mine.towing, 'Towed');
    world.destroy(id);
  }
  function endRecover(world, id) {
    const m = world.get(id, 'Mover'); if (!m) return;
    if (m.towing) world.remove(m.towing, 'Towed');
    m.mode = null; m.towing = null; m.target = null; m.carryTo = null; m.alignAng = undefined;
  }
  // 회수된 유닛이 캔 광물 → 임페일러 인벤토리
  function deposit(world, id) {
    const mn = world.get(id, 'Miner'), r = world.get(id, 'Rocket');
    const got = (mn?.cargo || 0) + (r?.ore || 0);
    world.stats.ore += got;
    if (mn) mn.cargo = 0; if (r) r.ore = 0;
    return got;
  }
  // 수송 드론(대기·연결)이 로켓을 들고 가서 목적지에 설치. 드론 1기 = 유닛 1기
  function idleDrone(world, near, exclude) {
    let best = null, bd = Infinity;
    for (const [id, u, m, p, rcv] of world.query('Unit', 'Mover', 'Pos', 'Receiver')) {
      if (u.type !== 'drone' || id === exclude || !rcv.linked || m.mode || world.has(id, 'Towed')) continue;
      const d = dist(p, near); if (d < bd) { bd = d; best = id; }
    }
    return best;
  }
  function startCarry(world, api, unitId, to, quiet, alignAng) {
    const best = idleDrone(world, world.get(unitId, 'Pos'), unitId);
    if (!best) { if (!quiet) api.log('운반 가능한 수송 드론 없음 (연결된 대기 드론 필요)', 'warn'); return false; }
    const m = world.get(best, 'Mover');
    m.mode = 'carry'; m.towing = unitId; m.carryTo = to; m.target = { ...world.get(unitId, 'Pos') }; m.stuck = 0; m.lastD = undefined;
    m.alignAng = alignAng;
    if (!quiet) api.log(`${label(world, best)} 운반 모드 — ${label(world, unitId)}를 들러 출동`);
    return true;
  }
  function canDrop(world, m, rocketId) {
    if (Math.abs(m.x) > HALF - 40 || Math.abs(m.y) > HALF - 40) return false;
    let blocked = false;
    forCells(m.x - 12, m.y - 12, m.x + 12, m.y + 12, (gx, gy, wx, wy) => {
      if (solid(grid[gy * N + gx]) && Math.hypot(wx - m.x, wy - m.y) < 12) blocked = true;
    });
    if (blocked) return false;
    for (const [id, b, p] of world.query('Body', 'Pos')) if (id !== rocketId && !world.get(id, 'Mover') && dist(p, m) < b.r + 12) return false;
    return true;
  }
  function startRecover(world, api, targetId, quiet) {
    const tp = world.get(targetId, 'Pos');
    const best = idleDrone(world, tp, targetId);
    if (!best) { if (!quiet) api.log('회수 가능한 수송 드론 없음 (연결된 대기 드론 필요)', 'warn'); return false; }
    const m = world.get(best, 'Mover');
    m.mode = 'recover'; m.towing = targetId; m.target = { ...tp }; m.stuck = 0; m.lastD = undefined;
    if (!quiet) api.log(`${label(world, best)} 회수 모드 — ${label(world, targetId)}에게 출동`);
    return true;
  }
  function busyWith(world, id) { // 이미 드론이 붙었거나 들려 있는지
    return world.has(id, 'Towed') || world.query('Mover').some(r => r[1].towing === id);
  }

  // ---------- 커서 모드 / 일괄 명령 ----------
  const MODES = [
    ['all', '일반', '일반 모드 — 모든 유닛 선택'],
    ['drone', '수송 드론', '수송 드론만 선택'],
    ['ship', '드릴쉽', '채굴 드릴쉽만 선택'],
    ['rocket', '로켓', '채굴 로켓만 선택'],
    ['beacon', '신호기', '신호기만 선택'],
  ];
  const ICONS = {
    all: '<svg viewBox="0 0 30 30"><path d="M8 4 L8 24 L13 19 L17 27 L20 25.5 L16 18 L23 18 Z" fill="#cfd6e4" stroke="#0b0d12" stroke-width="1"/></svg>',
    drone: '<svg viewBox="0 0 30 30"><line x1="6" y1="8" x2="24" y2="22" stroke="#4a8fbf" stroke-width="2"/><line x1="24" y1="8" x2="6" y2="22" stroke="#4a8fbf" stroke-width="2"/>'
         + '<circle cx="6" cy="8" r="3" fill="none" stroke="#6fc3ff"/><circle cx="24" cy="8" r="3" fill="none" stroke="#6fc3ff"/><circle cx="6" cy="22" r="3" fill="none" stroke="#6fc3ff"/><circle cx="24" cy="22" r="3" fill="none" stroke="#6fc3ff"/>'
         + '<circle cx="15" cy="15" r="6" fill="#6fc3ff"/></svg>',
    ship: '<svg viewBox="0 0 30 30"><rect x="3" y="10" width="15" height="10" fill="#7fa8c9"/><rect x="3" y="13.3" width="15" height="3.4" fill="#6a92b3"/><rect x="3" y="10" width="2.5" height="10" fill="#7d8799"/>'
         + '<path d="M18 10 L28 15 L18 20 Z" fill="#e6cf9f"/><path d="M24.8 13.4 L28 15 L24.8 16.6 Z" fill="#4a4f5a"/></svg>',
    rocket: '<svg viewBox="0 0 30 30"><g transform="rotate(-35 15 15)"><path d="M5 12 L19 12 L26 15 L19 18 L5 18 Z" fill="#d8dde6"/><path d="M5 12 L2 7 L9 12 Z M5 18 L2 23 L9 18 Z" fill="#e07a4f"/>'
         + '<path d="M5 13.5 L0 15 L5 16.5 Z" fill="#ffb36b"/></g></svg>',
    beacon: '<svg viewBox="0 0 30 30"><path d="M15 8 L22 15 L15 22 L8 15 Z" fill="#9be37b"/><path d="M5 9 A12 12 0 0 0 5 21 M25 9 A12 12 0 0 1 25 21" fill="none" stroke="#9be37b" stroke-width="1.5"/></svg>',
  };
  function buildLeftBar(world, api) {
    const box = api.leftUI; box.innerHTML = '';
    for (const [mode, name, tip] of MODES) {
      const b = document.createElement('button'); b.className = 'tool'; b.dataset.mode = mode; b.title = tip;
      b.innerHTML = `${ICONS[mode]}<span>${name}</span><span class="n" data-n="${mode}"></span>`;
      b.onclick = () => setMode(world, mode);
      box.append(b);
    }
  }
  function setMode(world, mode) {
    cursorMode = mode; massCarry = null; barSig = ''; modeSig = '';
    for (const [id, s] of world.query('Selectable')) if (!modeAllows(world, id)) s.sel = false; // 다른 유닛 선택 해제
  }
  function modeAllows(world, id) { return cursorMode === 'all' || world.get(id, 'Unit').type === cursorMode; }
  function updateLeftBar(world) {
    for (const b of document.querySelectorAll('#left-bar .tool')) {
      const mode = b.dataset.mode; b.classList.toggle('active', mode === cursorMode);
      const n = b.querySelector('.n');
      if (mode !== 'all') { const t = String(countOf(world, mode)); if (n.textContent !== t) n.textContent = t; }
    }
  }
  // 일괄 명령 하단 바
  function modeBar(world, api) {
    const bar = api.bottomUI, ids = world.query('Unit').filter(r => r[1].type === cursorMode).map(r => r[0]);
    const lostOf = id => !world.get(id, 'Receiver')?.linked;
    let info = '', buttons = [];
    const btn = (text, title, fn, disabled = false) => {
      const b = document.createElement('button'); b.textContent = text; b.title = title; b.disabled = disabled;
      b.onclick = () => { fn(); barSig = ''; }; buttons.push(b);
    };
    if (cursorMode === 'ship') {
      const empty = ids.filter(id => world.get(id, 'Fuel').cur <= 0).length, inj = ids.filter(id => world.has(id, 'Inject')).length;
      const mining = ids.filter(id => world.get(id, 'Miner').mode === 'mine').length;
      const ore = ids.reduce((a, id) => a + world.get(id, 'Miner').cargo, 0);
      info = `${ids.length}기 · 채굴 ${mining} · 연료 고갈 ${empty} · 주입 중 ${inj} · 싣고 있는 광물 ${ore}`;
      btn('일괄 회수', '연료가 남은 드릴쉽은 [복귀], 연료가 바닥난 드릴쉽은 수송 드론이 회수', () => batchShips(world, api));
    } else if (cursorMode === 'rocket') {
      const ready = ids.filter(id => world.get(id, 'Rocket').state === 'ready').length, spent = ids.filter(id => world.get(id, 'Rocket').state === 'spent').length;
      const ore = ids.reduce((a, id) => a + world.get(id, 'Rocket').ore, 0);
      info = `${ids.length}기 · 발사 대기 ${ready} · 연료 소진 ${spent} · 캔 광물 ${ore}`;
      btn('일괄 발사', '설치된(발사 대기) 채굴 로켓을 모두 발사 — 신호가 닿는 로켓만', () => batchFire(world, api), ready === 0);
      btn('일괄 회수', '연료가 소진된 로켓과 신호가 끊긴 로켓을 수송 드론이 회수', () => batchRockets(world, api));
    } else if (cursorMode === 'drone') {
      const busy = ids.filter(id => world.get(id, 'Mover').mode).length, lost = ids.filter(lostOf).length;
      info = `${ids.length}기 · 대기 ${ids.length - busy - lost} · 임무 중 ${busy} · 두절 ${lost}`;
      btn('일괄 회수', '대기 중인 드론은 임페일러 곁으로 복귀, 신호가 끊긴 드론은 다른 드론이 회수', () => batchDrones(world, api));
      btn(massCarry && !massCarry.align ? '일괄 수송 지정 중…' : '일괄 수송', '드래그로 범위를 지정한 뒤 옮길 지점을 클릭 — 범위 안 개체를 드론 1기당 1기씩 들어 옮김',
          () => { massCarry = { phase: 'box' }; placing = false; carryPick = null; api.log('일괄 수송: 옮길 범위를 드래그'); }, !!massCarry);
      btn(massCarry?.align ? '정렬 지정 중…' : '일괄 수송 후 정렬', '드래그로 채굴 로켓 범위를 지정한 뒤 줄의 가운데를 클릭 — 터널이 겹치지 않는 간격으로 가로 한 줄 정렬, 조준은 위쪽',
          () => { massCarry = { phase: 'box', align: true }; placing = false; carryPick = null; api.log('일괄 수송 후 정렬: 정렬할 채굴 로켓 범위를 드래그'); }, !!massCarry);
    } else if (cursorMode === 'beacon') {
      const lost = ids.filter(lostOf).length;
      info = `${ids.length}기 · 연결 ${ids.length - lost} · 벗어남 ${lost}`;
      btn('벗어난 신호기 일괄 회수', '신호가 끊긴(비활성) 신호기를 전부 수송 드론이 회수', () => batchBeacons(world, api), lost === 0);
    }
    const title = MODES.find(m => m[0] === cursorMode)[1];
    const sig = ['mode', cursorMode, info, buttons.map(b => b.textContent + b.disabled).join()].join('|');
    if (sig === barSig) return;
    barSig = sig; bar.hidden = false;
    bar.innerHTML = `<span class="uname">${title} 선택 모드</span><span class="ustat">${info}</span>`;
    bar.append(...buttons);
  }
  // 드론 배정 결과 로그
  function reportBatch(api, what, ok, short) {
    api.log(`${what}: ${ok}기 명령${short ? ` · 대기 드론 부족으로 ${short}기 남음` : ''}`, short ? 'warn' : 'ok');
  }
  function batchShips(world, api) {
    const ip = world.get(impaler(world), 'Pos');
    let ok = 0, short = 0;
    for (const [id, mn, d, p, f] of world.query('Miner', 'Drill', 'Pos', 'Fuel')) {
      if (world.has(id, 'Inject') || busyWith(world, id)) continue;
      if (f.cur > 0) {
        const docked = dist(p, ip) < KINDS.impaler.r + KINDS.ship.r + 14;
        if (docked && !mn.cargo && f.cur >= f.max - 0.5) continue;
        mn.mode = 'return'; mn.site = null; d.target = null; ok++;
      } else if (startRecover(world, api, id, true)) ok++; else short++;
    }
    reportBatch(api, '드릴쉽 일괄 회수', ok, short);
  }
  function batchFire(world, api) {
    const quiet = { params: api.params, log() {} };
    let ok = 0, noSig = 0;
    for (const [id, r] of world.query('Rocket')) {
      if (r.state !== 'ready' || world.has(id, 'Inject') || busyWith(world, id)) continue;
      if (!world.get(id, 'Receiver')?.linked) { noSig++; continue; }
      fireRocket(world, quiet, id); ok++;
    }
    api.log(`로켓 일괄 발사: ${ok}기${noSig ? ` · 신호 두절로 ${noSig}기 발사 불가` : ''}`, noSig ? 'warn' : 'ok');
  }
  function batchRockets(world, api) {
    let ok = 0, short = 0;
    for (const [id, r] of world.query('Rocket')) {
      if (r.state === 'flying' || world.has(id, 'Inject') || busyWith(world, id)) continue;
      if (r.state !== 'spent' && world.get(id, 'Receiver')?.linked) continue;
      if (startRecover(world, api, id, true)) ok++; else short++;
    }
    reportBatch(api, '로켓 일괄 회수', ok, short);
  }
  function batchDrones(world, api) {
    const ip = world.get(impaler(world), 'Pos');
    const idle = world.query('Unit', 'Mover', 'Receiver').filter(([id, u, m, r]) => u.type === 'drone' && !m.mode && r.linked && !world.has(id, 'Towed'));
    // 대기 드론은 임페일러 곁으로
    const spots = NPhys.spreadTargets({ x: ip.x, y: ip.y + KINDS.impaler.r + 40 }, idle.map(() => FLYERS.drone.r));
    idle.forEach(([id, , m], i) => { m.target = spots[i]; m.stuck = 0; m.lastD = undefined; });
    // 두절 드론은 남은 대기 드론이 회수 (회수하러 가는 드론은 복귀 대신 회수)
    let ok = 0, short = 0;
    for (const [id, u, rcv] of world.query('Unit', 'Receiver')) {
      if (u.type !== 'drone' || rcv.linked || busyWith(world, id)) continue;
      if (startRecover(world, api, id, true)) ok++; else short++;
    }
    api.log(`수송 드론 일괄 회수: 대기 ${idle.length - ok}기 복귀${ok ? ` · 두절 ${ok}기 회수 출동` : ''}${short ? ` · 드론 부족으로 ${short}기 남음` : ''}`, short ? 'warn' : 'ok');
  }
  function batchBeacons(world, api) {
    let ok = 0, short = 0;
    for (const [id, u, rcv] of world.query('Unit', 'Receiver')) {
      if (u.type !== 'beacon' || rcv.linked || busyWith(world, id)) continue;
      if (startRecover(world, api, id, true)) ok++; else short++;
    }
    reportBatch(api, '벗어난 신호기 일괄 회수', ok, short);
  }
  // 일괄 수송 대상: 드릴쉽·로켓(비행 중 제외)·신호기. 임페일러·드론은 제외, 주입 중·이미 들린 개체 제외
  function carriable(world) {
    return world.query('Unit', 'Pos').filter(([id, u]) => {
      if (!['ship', 'rocket', 'beacon'].includes(u.type)) return false;
      if (u.type === 'rocket' && world.get(id, 'Rocket').state === 'flying') return false;
      return !world.has(id, 'Inject') && !busyWith(world, id);
    }).map(r => r[0]);
  }
  // 정렬 대상: 발사 대기 중인 채굴 로켓
  function alignable(world) {
    return carriable(world).filter(id => world.get(id, 'Rocket')?.state === 'ready');
  }
  // 가로 한 줄 위치: 터널 폭(반폭×2)에 여유를 더한 간격 → 위로 쏘면 터널이 서로 겹치지 않음
  function alignRow(n, c, P) {
    const gap = Math.max(26, P.rocketBore * 2 + 8);
    return Array.from({ length: n }, (_, i) => ({ x: clamp(c.x + (i - (n - 1) / 2) * gap, -HALF + 40, HALF - 40), y: clamp(c.y, -HALF + 40, HALF - 40) }));
  }
  // 평행 조준했을 때 터널이 겹치는 로켓 쌍 수
  function overlapPairs(world, ids, ang) {
    const nx = -Math.sin(ang), ny = Math.cos(ang), W = NSandbox.state.params.rocketBore * 2;
    let n = 0;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = world.get(ids[i], 'Pos'), b = world.get(ids[j], 'Pos');
      if (Math.abs((b.x - a.x) * nx + (b.y - a.y) * ny) < W) n++;
    }
    return n;
  }
  function massCarryGo(world, api, to) {
    if (massCarry.align) {
      const ids = massCarry.ids.filter(id => world.alive.has(id) && alignable(world).includes(id))
        .sort((a, b) => world.get(a, 'Pos').x - world.get(b, 'Pos').x); // 왼쪽 로켓이 왼쪽 자리로 → 경로가 덜 엇갈림
      const row = alignRow(ids.length, to, NSandbox.state.params);
      let ok = 0;
      ids.forEach((id, i) => { if (startCarry(world, api, id, row[i], true, -Math.PI / 2)) ok++; });
      reportBatch(api, '일괄 수송 후 정렬', ok, ids.length - ok);
      massCarry = null; return;
    }
    const ids = massCarry.ids.filter(id => world.alive.has(id) && carriable(world).includes(id));
    const spots = NPhys.spreadTargets(to, ids.map(id => world.get(id, 'Body').r + 4)).map(freeSpot);
    let ok = 0;
    ids.forEach((id, i) => { if (startCarry(world, api, id, spots[i], true)) ok++; });
    reportBatch(api, '일괄 수송', ok, ids.length - ok);
    massCarry = null;
  }
  // 암반이 아닌 가장 가까운 지점 (내려놓을 곳)
  function freeSpot(p) {
    const ok = q => { let b = false; forCells(q.x - 12, q.y - 12, q.x + 12, q.y + 12, (gx, gy, wx, wy) => { if (solid(grid[gy * N + gx]) && Math.hypot(wx - q.x, wy - q.y) < 12) b = true; }); return !b; };
    for (let r = 0; r < 400; r += 8)
      for (let a = 0; a < Math.PI * 2; a += r ? 8 / r : 7) {
        const q = { x: clamp(p.x + Math.cos(a) * r, -HALF + 40, HALF - 40), y: clamp(p.y + Math.sin(a) * r, -HALF + 40, HALF - 40) };
        if (ok(q)) return q;
      }
    return p;
  }
  function startInject(world, id) {
    const P = NSandbox.state.params, f = world.get(id, 'Fuel');
    const dur = world.has(id, 'Rocket') ? P.rocketRefuel : Math.max(0.2, (f.max - f.cur) / P.injectRate);
    world.add(id, 'Inject', { t: 0, dur });
    const d = world.get(id, 'Drill'); if (d) { d.target = null; d.state = 'idle'; }
  }
  function needsFuel(world, id) {
    const r = world.get(id, 'Rocket'); if (r) return r.state === 'spent';
    const f = world.get(id, 'Fuel'); return !!f && f.cur <= 0;
  }
  // 견인 목적지: 연료 소진이면 임페일러 옆, 아니면 가장 가까운 신호권 안
  function towDest(world, id, from) {
    if (needsFuel(world, id)) {
      const ip = world.get(impaler(world), 'Pos'), d = dist(ip, from) || 1, R = KINDS.impaler.r + 12;
      return { x: ip.x + (from.x - ip.x) / d * R, y: ip.y + (from.y - ip.y) / d * R };
    }
    return nearestLive(world, from);
  }
  // 명령 가능 여부 (불가하면 이유를 로그로)
  function canCommand(world, api, id) {
    const u = world.get(id, 'Unit').type;
    if (world.has(id, 'Inject')) { api.log(`${label(world, id)}: 연료 주입 중 — 명령 불가`, 'warn'); return false; }
    if (world.has(id, 'Towed')) return false;
    const mm = world.get(id, 'Mover')?.mode;
    if (mm === 'recover' || mm === 'carry') { api.log(`${label(world, id)}: ${mm === 'carry' ? '운반' : '회수'} 모드 중 — 명령 불가`, 'warn'); return false; }
    if (needsFuel(world, id)) { api.log(`${label(world, id)}: 연료 소진 — 회수 필요`, 'warn'); return false; }
    if (u !== 'impaler' && u !== 'ship' && !world.get(id, 'Receiver')?.linked) { api.log(`${label(world, id)}: 명령 불가 (신호 두절)`, 'warn'); return false; }
    if (isChained(world, id)) { api.log(`${label(world, id)}: 체인 결속 중 — 명령 불가`, 'warn'); return false; }
    return true;
  }

  // ---------- 지형 생성 ----------
  function regenSame(v, api) {
    const w = NSandbox.world;
    if (NSandbox.state.scene?.id !== 'terrain-drill' || !w?.stats) return;
    generate(w, api.params); w.stats.dug = 0;
  }
  function generate(world, P) {
    const rnd = mulberry32(seed), noise = valueNoise(seed ^ 0x9e37), oreNoise = valueNoise(seed ^ 0x51ed);
    grid.fill(EMPTY);
    const count = Math.round(P.rockDensity * (N * CELL / 1000) ** 2);
    for (let i = 0; i < count; i++) {
      // 뭉치 = 겹친 원 여러 개 + 가장자리 노이즈
      const cx = (rnd() - 0.5) * N * CELL, cy = (rnd() - 0.5) * N * CELL;
      const R = P.clumpSize * (0.5 + rnd()), parts = 3 + Math.floor(rnd() * 4);
      for (let j = 0; j < parts; j++) {
        const a = rnd() * Math.PI * 2, o = rnd() * R * 0.6;
        const px = cx + Math.cos(a) * o, py = cy + Math.sin(a) * o, rr = R * (0.35 + 0.45 * rnd());
        forCells(px - rr * 1.3, py - rr * 1.3, px + rr * 1.3, py + rr * 1.3, (gx, gy, wx, wy) => {
          if (Math.hypot(wx - px, wy - py) / rr < 0.75 + 0.5 * noise(gx / 4, gy / 4)) grid[gy * N + gx] = ROCK;
        });
      }
    }
    // 광맥: 암반 중 노이즈 상위 oreAmount 비율
    const vals = [];
    for (let i = 0; i < N * N; i++) if (grid[i] === ROCK) vals.push(oreNoise((i % N) / 5, Math.floor(i / N) / 5));
    if (P.oreAmount > 0 && vals.length) {
      const sorted = Float32Array.from(vals).sort();
      const th = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - P.oreAmount)))];
      for (let i = 0; i < N * N; i++) if (grid[i] === ROCK && oreNoise((i % N) / 5, Math.floor(i / N) / 5) >= th) grid[i] = ORE;
    }
    // 굴착 유닛 주변은 비워 둠
    for (const [, , p, b] of world.query('Drill', 'Pos', 'Body')) clearAround(p, b.r + 70);
    for (let i = 0; i < N * N; i++) shade[i] = Math.floor(noise((i % N) / 6, Math.floor(i / N) / 6) * 200 + rnd() * 55);
    for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) paint(gx, gy);
    dirty = true;
    let rock = 0, ore = 0; for (let i = 0; i < N * N; i++) { if (grid[i] === ROCK) rock++; else if (grid[i] === ORE) ore++; }
    world.stats.rockPct = (rock + ore) / (N * N); world.stats.orePct = ore / (N * N);
  }
  function clearAround(p, R) {
    forCells(p.x - R, p.y - R, p.x + R, p.y + R, (gx, gy, wx, wy) => { if (Math.hypot(wx - p.x, wy - p.y) < R) grid[gy * N + gx] = EMPTY; });
  }
  function paint(gx, gy) {
    const i = gy * N + gx, o = i * 4, v = grid[i], d = img.data;
    if (solid(v)) {
      const rim = gx === 0 || gy === 0 || gx === N - 1 || gy === N - 1 ||
        !solid(grid[i - 1]) || !solid(grid[i + 1]) || !solid(grid[i - N]) || !solid(grid[i + N]);
      const b = 62 + shade[i] * 0.16 + (rim ? 34 : 0);
      if (v === ORE) { d[o] = b * 0.45; d[o + 1] = b + 55; d[o + 2] = b + 70; }
      else { d[o] = b + 8; d[o + 1] = b + 2; d[o + 2] = b - 6; }
      d[o + 3] = 255;
    } else if (v === DUG) { d[o] = 40; d[o + 1] = 32; d[o + 2] = 25; d[o + 3] = 210; }
    else d[o + 3] = 0;
  }

  // ---------- 굴착 판정 ----------
  function localIn(H, lx, ly, m) {
    if (lx < H.tail - m || lx > H.tip + m) return false;
    if (lx <= H.bodyEnd) return Math.abs(ly) <= H.hw + m;
    return Math.abs(ly) <= H.hw * (H.tip - lx) / (H.tip - H.bodyEnd) + m;
  }
  function hullCells(H, px, py, ang, fn) {
    const R = Math.max(H.tip, -H.tail, H.hw) + 4, c = Math.cos(ang), s = Math.sin(ang);
    forCells(px - R, py - R, px + R, py + R, (gx, gy, wx, wy) => {
      const dx = wx - px, dy = wy - py, lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (localIn(H, lx, ly, 2)) fn(gx, gy, lx);
    });
  }
  function solidUnder(H, px, py, ang, filter) {
    let hit = false;
    hullCells(H, px, py, ang, (gx, gy, lx) => { if (!hit && solid(grid[gy * N + gx]) && filter(lx)) hit = true; });
    return hit;
  }
  function dig(gx, gy) {
    grid[gy * N + gx] = DUG; paint(gx, gy);
    if (gx > 0) paint(gx - 1, gy); if (gx < N - 1) paint(gx + 1, gy);
    if (gy > 0) paint(gx, gy - 1); if (gy < N - 1) paint(gx, gy + 1);
    dirty = true;
  }
  // 선체 아래 암반 제거 → 광물은 드릴쉽 적재 / 임페일러 저장
  function carveAndCollect(w, id, p, d) {
    const H = KINDS[d.kind].hull;
    let rock = 0, ore = 0;
    hullCells(H, p.x, p.y, d.ang, (gx, gy) => {
      const v = grid[gy * N + gx]; if (!solid(v)) return;
      if (v === ORE) ore++; else rock++;
      dig(gx, gy);
    });
    if (!rock && !ore) return;
    w.stats.dug += rock + ore;
    sfx.tick(ore > 0, d.kind === 'impaler' ? 0.7 : 1.15);
    const mn = w.get(id, 'Miner');
    if (mn) mn.cargo += ore;
    else if (ore) w.stats.ore += ore;
    if (Math.random() < 0.6) { // 파편
      const tx = p.x + Math.cos(d.ang) * H.tip, ty = p.y + Math.sin(d.ang) * H.tip;
      const a = d.ang + Math.PI + (Math.random() - 0.5) * 2.2, v = 30 + Math.random() * 50;
      w.fx.push({ kind: 'chip', ore: ore > 0, x: tx, y: ty, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, dur: 0.5 + Math.random() * 0.4 });
    }
  }
  function carveCircle(x, y, r) { // → [파낸 칸 수, 그중 광물 칸 수]
    let n = 0, ore = 0;
    forCells(x - r, y - r, x + r, y + r, (gx, gy, wx, wy) => {
      const v = grid[gy * N + gx];
      if (solid(v) && Math.hypot(wx - x, wy - y) <= r) { if (v === ORE) ore++; dig(gx, gy); n++; }
    });
    return [n, ore];
  }
  function oreNear(x, y, r) {
    let hit = false;
    forCells(x - r, y - r, x + r, y + r, (gx, gy, wx, wy) => { if (grid[gy * N + gx] === ORE && Math.hypot(wx - x, wy - y) <= r) hit = true; });
    return hit;
  }
  // 채굴 지점 반경 안에서 드릴쉽과 가장 가까운 광물 칸
  function nearestOre(site, from) {
    let best = null, bd = Infinity;
    forCells(site.x - MINE_RADIUS, site.y - MINE_RADIUS, site.x + MINE_RADIUS, site.y + MINE_RADIUS, (gx, gy, wx, wy) => {
      if (grid[gy * N + gx] !== ORE || Math.hypot(wx - site.x, wy - site.y) > MINE_RADIUS) return;
      const d = Math.hypot(wx - from.x, wy - from.y);
      if (d < bd) { bd = d; best = { x: wx, y: wy }; }
    });
    return best;
  }

  // ---------- 그리기 ----------
  function drawPencil(c, p, d, sel, t, empty) {
    const K = KINDS[d.kind], { tail, bodyEnd, tip, hw } = K.hull;
    c.save(); c.translate(p.x, p.y); c.rotate(d.ang);
    c.fillStyle = empty ? '#5b6270' : K.body; c.fillRect(tail, -hw, bodyEnd - tail, hw * 2);
    c.fillStyle = empty ? '#4f5562' : K.stripe; c.fillRect(tail, -hw / 3, bodyEnd - tail, hw * 2 / 3);
    c.fillStyle = '#7d8799'; c.fillRect(tail, -hw, Math.max(3, (bodyEnd - tail) * 0.12), hw * 2); // 꽁무니 쇠테
    const lead = tip - (tip - bodyEnd) * 0.32;
    c.fillStyle = '#e6cf9f';
    c.beginPath(); c.moveTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.closePath(); c.fill();
    c.fillStyle = '#4a4f5a';
    const lw = hw * (tip - lead) / (tip - bodyEnd);
    c.beginPath(); c.moveTo(lead, -lw); c.lineTo(tip, 0); c.lineTo(lead, lw); c.closePath(); c.fill();
    const spin = d.drilling || d.grinding ? 40 : d.state === 'go' ? 10 : 0, gap = Math.max(4, hw / 2);
    c.strokeStyle = 'rgba(80,60,30,0.55)'; c.lineWidth = Math.max(1.5, hw / 10);
    c.save();
    c.beginPath(); c.moveTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.closePath(); c.clip();
    for (let x = bodyEnd - gap + (t * spin) % gap; x < tip; x += gap) { c.beginPath(); c.moveTo(x, -hw); c.lineTo(x + gap * 0.75, hw); c.stroke(); }
    c.restore();
    c.beginPath();
    c.moveTo(tail, -hw); c.lineTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.lineTo(tail, hw); c.closePath();
    c.strokeStyle = sel ? '#fff' : 'rgba(0,0,0,0.5)'; c.lineWidth = sel ? 1.5 : 1; c.stroke();
    if (d.drilling || d.grinding) {
      c.fillStyle = `rgba(255,200,120,${0.5 + 0.5 * Math.sin(t * 40)})`;
      c.beginPath(); c.arc(tip, 0, Math.max(2, hw * 0.22), 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  function drawRocket(c, p, ang, { sel = false, alpha = 1, tint = null, flying = false, t = 0 } = {}) {
    c.save(); c.globalAlpha = alpha; c.translate(p.x, p.y); c.rotate(ang);
    if (flying) {
      c.fillStyle = `rgba(255,170,80,${0.6 + 0.4 * Math.sin(t * 50)})`;
      c.beginPath(); c.moveTo(-9, -4); c.lineTo(-20 - Math.random() * 6, 0); c.lineTo(-9, 4); c.closePath(); c.fill();
    } else {
      c.strokeStyle = 'rgba(160,170,185,0.8)'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, 11, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = tint || '#d8dde6';
    c.beginPath(); c.moveTo(-9, -4); c.lineTo(5, -4); c.lineTo(12, 0); c.lineTo(5, 4); c.lineTo(-9, 4); c.closePath(); c.fill();
    c.fillStyle = tint || '#e07a4f';
    c.beginPath(); c.moveTo(-9, -4); c.lineTo(-12, -8); c.lineTo(-5, -4); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(-9, 4); c.lineTo(-12, 8); c.lineTo(-5, 4); c.closePath(); c.fill();
    if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, 13, 0, Math.PI * 2); c.stroke(); }
    c.restore();
  }
  // 이름·연료 막대·주입 진행·두절 표시
  function unitMarks(c, world, id, p, r, P, dy) {
    const f = world.get(id, 'Fuel'), inj = world.get(id, 'Inject'), rcv = world.get(id, 'Receiver');
    const ore = world.get(id, 'Miner')?.cargo ?? world.get(id, 'Rocket')?.ore ?? 0;
    label2(c, world.get(id, 'Body').label + (ore ? ` · 광물 ${ore}` : ''), p.x, p.y + dy + 10);
    if (f) {
      const k = f.cur / f.max, w = 22;
      c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(p.x - w / 2, p.y + dy - 6, w, 3);
      c.fillStyle = k > 0.3 ? '#f1c46b' : '#ff6b6b'; c.fillRect(p.x - w / 2, p.y + dy - 6, w * k, 3);
    }
    if (inj) {
      c.strokeStyle = '#f1c46b'; c.lineWidth = 2;
      c.beginPath(); c.arc(p.x, p.y, r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, inj.t / inj.dur)); c.stroke();
    }
    if (rcv && !rcv.linked) { c.fillStyle = world.get(id, 'Unit').type === 'ship' ? '#ffb36b' : '#ff6b6b'; c.font = '10px sans-serif'; c.fillText('×', p.x + r, p.y - r); }
    if (world.has(id, 'Towed')) { c.strokeStyle = '#ffb36b'; c.lineWidth = 1.5; c.setLineDash([3, 3]); c.beginPath(); c.arc(p.x, p.y, r + 5, 0, Math.PI * 2); c.stroke(); c.setLineDash([]); }
  }
  function label2(c, text, x, y) {
    c.fillStyle = '#cfd6e4'; c.font = '10px sans-serif'; c.textAlign = 'center'; c.fillText(text, x, y); c.textAlign = 'left';
  }

  // ---------- 사이드바 / 하단 바 ----------
  const SIDE = [['beacon', '신호기', '재생산', 'maxBeacons'], ['drone', '수송 드론', '재생산', 'maxDrones'],
                ['ship', '채굴 드릴쉽', '재생산', 'maxShips'], ['rocket', '채굴 로켓', '설치', 'maxRockets']];
  function buildSidebar(world, api) {
    const box = api.sideUI;
    box.innerHTML = `<h1>지형</h1><div class="row"><span class="name">암반 / 광맥</span><span class="cnt" data-terrain></span></div>`;
    const row = document.createElement('div'); row.className = 'row';
    const regen = document.createElement('button'); regen.textContent = '지형 재생성 (새 시드)';
    regen.onclick = () => { seed = (Math.random() * 1e9) | 0; generate(world, api.params); world.stats.dug = 0; api.log(`지형 재생성 — 시드 ${seed}`); };
    row.append(regen); box.append(row);
    const h = document.createElement('h1'); h.textContent = '유닛 / 재생산'; box.append(h);
    for (const [type, name, btnText, maxKey] of SIDE) {
      const r = document.createElement('div'); r.className = 'row';
      r.innerHTML = `<span class="name">${name}</span><span class="cnt" data-cnt="${type}"></span>`;
      const b = document.createElement('button'); b.textContent = btnText; b.dataset.btn = type;
      b.onclick = () => {
        if (countOf(world, type) >= api.params[maxKey]) return;
        if (type === 'rocket') { placing = true; return; }
        const imp = impaler(world), ip = world.get(imp, 'Pos');
        const a = type === 'ship' ? world.get(imp, 'Drill').ang + Math.PI + (Math.random() - 0.5) : Math.random() * Math.PI * 2;
        const R = KINDS.impaler.r + 30;
        const pos = { x: ip.x + Math.cos(a) * R, y: ip.y + Math.sin(a) * R };
        const id = type === 'ship' ? spawnShip(world, pos) : spawnFlyer(world, type, pos);
        api.log(`${label(world, id)} 재생산`, 'ok');
      };
      r.append(b); box.append(r);
    }
  }
  function updateSidebar(world, api) {
    const t = api.sideUI.querySelector('[data-terrain]');
    if (t) t.textContent = `${(world.stats.rockPct * 100).toFixed(1)}% / ${(world.stats.orePct * 100).toFixed(1)}%`;
    for (const [type, , , maxKey] of SIDE) {
      const n = countOf(world, type), max = api.params[maxKey];
      const cnt = api.sideUI.querySelector(`[data-cnt="${type}"]`), btn = api.sideUI.querySelector(`[data-btn="${type}"]`);
      if (!cnt) return;
      cnt.textContent = `${n}/${max}`; btn.disabled = n >= max || (type === 'rocket' && placing);
    }
  }

  function updateBottomBar(world, api) {
    const bar = api.bottomUI, P = api.params;
    const sel = world.query('Selectable', 'Unit').filter(r => r[1].sel);
    if (sel.length !== 1 && cursorMode !== 'all') return modeBar(world, api);
    if (sel.length !== 1) { if (barSig) { bar.hidden = true; bar.innerHTML = ''; barSig = ''; } return; }
    const id = sel[0][0], type = sel[0][2].type;
    const inj = world.get(id, 'Inject'), towed = world.has(id, 'Towed');
    const beingRecovered = towed || world.query('Mover').some(r => (r[1].mode === 'recover' || r[1].mode === 'carry') && r[1].towing === id);
    const carrying = towed && world.get(id, 'Towed').carry;
    const rcv = world.get(id, 'Receiver'), lost = rcv && !rcv.linked, fuel = world.get(id, 'Fuel');
    const parts = [];
    let buttons = [];

    if (type === 'impaler' || type === 'ship') {
      const d = world.get(id, 'Drill'), mn = world.get(id, 'Miner');
      parts.push(d.grinding ? '<span class="rec">선회 중 (암반 갈아내는 중)</span>'
        : d.drilling ? '<span class="rec">굴착 중</span>'
        : d.state === 'turn' ? '선회 중' : d.state === 'go' ? '직진 중' : '대기');
      if (mn) parts.push(({ mine: '채굴 중', return: '복귀 중', idle: '채굴 대기' })[mn.mode], `캔 광물 ${mn.cargo}`);
      if (mn && !inj && !beingRecovered && fuel.cur > 0 && mn.mode !== 'return') {
        const b = document.createElement('button'); b.textContent = '복귀';
        b.title = '임페일러로 돌아가 광물 하역 + 연료 주입';
        b.onclick = () => { mn.mode = 'return'; mn.site = null; d.target = null; api.log(`${label(world, id)} 복귀 명령`); barSig = ''; };
        buttons.push(b);
      }
      parts.push(`드릴 방향 ${Math.round(toDeg(d.ang) / 5) * 5}°`);
      if (type === 'ship' && lost) parts.push('<span class="rec">신호권 밖 (명령 가능)</span>');
      if (type === 'impaler') {
        const nav = world.get(id, 'Nav');
        parts.push(`전체 이동 · ${nav.mode === 'chain' ? '체인 시프트' : '관성 항행'}${nav.chained.length ? ` · ${nav.chained.length}기 결속 중` : ''}`);
        for (const [mode, name, tip] of [['chain', '체인 시프트', '구조물·타워(신호기)를 체인으로 묶어 함께 이동'], ['inertia', '관성 항행', '임페일러만 단독 이동']]) {
          const b = document.createElement('button'); b.textContent = name; b.title = tip;
          if (nav.mode === mode) b.className = 'active';
          b.onclick = () => { if (nav.mode !== mode) { nav.mode = mode; api.log(`항행 모드: ${name}`); } barSig = ''; };
          buttons.push(b);
        }
      }
    } else if (type === 'rocket') {
      const r = world.get(id, 'Rocket');
      parts.push(r.state === 'spent' ? '<span class="lost">연료 소진</span>' : `조준 ${Math.round(toDeg(r.ang) / 5) * 5}° · 사거리 ${P.rocketRange}px`);
      parts.push(`캔 광물 ${r.ore}`);
      if (r.state === 'ready' && !inj && !lost && !beingRecovered) {
        const cb = document.createElement('button'); cb.textContent = carryPick === id ? '위치 선택 중…' : '드론 운반';
        cb.title = '수송 드론이 들고 가서 원하는 곳에 설치'; cb.disabled = carryPick === id;
        cb.onclick = () => { carryPick = id; placing = false; barSig = ''; };
        const b = document.createElement('button'); b.textContent = '발사 (F)'; b.className = 'danger';
        b.onclick = () => { fireRocket(world, api, id); barSig = ''; };
        buttons.push(cb, b);
      }
    } else {
      parts.push(`${countOf(world, type)}/${P[FLYERS[type].maxKey]}`);
      const mm = world.get(id, 'Mover');
      if (mm.mode === 'recover') parts.push('<span class="rec">회수 모드</span>');
      if (mm.mode === 'carry') parts.push('<span class="rec">운반 중</span>');
      if (isChained(world, id)) parts.push('<span class="rec">체인 결속 중</span>');
    }
    if (fuel && !world.has(id, 'Rocket')) parts.push(`연료 ${Math.ceil(fuel.cur)}/${fuel.max}`);
    if (inj) parts.push(`<span class="rec">연료 주입 중 ${Math.floor(inj.t / inj.dur * 10) * 10}% — 명령 불가</span>`);
    else if (beingRecovered) parts.push(`<span class="rec">${carrying || world.query('Mover').some(r => r[1].mode === 'carry' && r[1].towing === id) ? '운반 중' : '회수 중'}</span>`);
    else if (lost && type !== 'ship') parts.push('<span class="lost">신호 두절</span>');
    else if (type === 'ship' && fuel.cur <= 0) parts.push('<span class="lost">연료 고갈</span>');

    // 회수/폐기: 신호 두절(드릴쉽 제외) 또는 연료 소진
    if (!inj && (needsFuel(world, id) || (lost && type !== 'ship'))) {
      const rec = document.createElement('button'); rec.textContent = '회수'; rec.disabled = beingRecovered;
      rec.onclick = () => { startRecover(world, api, id); barSig = ''; };
      const del = document.createElement('button'); del.textContent = '폐기'; del.className = 'danger';
      del.onclick = () => { api.log(`${label(world, id)} 폐기(자폭)`, 'warn'); destroyUnit(world, id); barSig = ''; };
      buttons = [rec, del];
    }
    const html = `<span class="uname">${label(world, id)}</span><span class="ustat">${parts.join(' · ')}</span>`;
    const sig = [id, html, buttons.map(b => b.textContent + b.disabled + b.className).join()].join('|');
    if (sig === barSig) return;
    barSig = sig; bar.hidden = false; bar.innerHTML = html; bar.append(...buttons);
  }

  // ---------- 유틸 ----------
  function impaler(w) { return w.query('Unit').find(r => r[1].type === 'impaler')?.[0]; }
  function chainable(w, id, u) {
    return CHAINED_CATEGORIES.includes(CATEGORY[u.type]) && !w.has(id, 'Towed') && !busyWith(w, id);
  }
  function isChained(w, id) { const imp = impaler(w); return !!imp && w.get(imp, 'Nav').chained.includes(id); }
  function countOf(w, type) { return w.query('Unit').filter(r => r[1].type === type).length; }
  function label(w, id) { const u = w.get(id, 'Unit'), b = w.get(id, 'Body'); return u.type === 'impaler' ? '임페일러' : `${NAMES[u.type]} ${b.label}`; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function toDeg(a) { return Math.round(((a * 180 / Math.PI) % 360 + 360) % 360); }
  // 가장 가까운 신호권의 안쪽 지점(반경 절반 위치)
  function nearestLive(w, p) {
    let best = null, bd = Infinity;
    for (const l of w.liveEmitters || []) {
      const d0 = dist(l.p, p), d = d0 - l.r;
      if (d < bd) { bd = d; const k = (l.r * 0.5) / (d0 || 1); best = { x: l.p.x + (p.x - l.p.x) * k, y: l.p.y + (p.y - l.p.y) * k }; }
    }
    return best;
  }
  function forCells(x0, y0, x1, y1, fn) {
    const gx0 = Math.max(0, Math.floor((x0 + HALF) / CELL)), gx1 = Math.min(N - 1, Math.floor((x1 + HALF) / CELL));
    const gy0 = Math.max(0, Math.floor((y0 + HALF) / CELL)), gy1 = Math.min(N - 1, Math.floor((y1 + HALF) / CELL));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++)
      fn(gx, gy, (gx + 0.5) * CELL - HALF, (gy + 0.5) * CELL - HALF);
  }
  function wrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function mulberry32(a) {
    return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function valueNoise(s) { // 부드러운 값 노이즈 0~1
    const h = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + s | 0;
      n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
    const sm = t => t * t * (3 - 2 * t);
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi);
      const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
  }
  // 테스트용 노출
  NSandbox._td = { get grid() { return grid; }, N, CELL, HALF, ORE, fireRocket, tryPlaceRocket, startRecover, startCarry, canDrop, canCommand, sfx, setMode, modeAllows, isChained, batchShips, batchRockets, batchDrones, batchBeacons, batchFire, carriable, alignable, massCarryGo, overlapPairs,
                   setMassCarry: v => { massCarry = v; }, get cursorMode() { return cursorMode; },
                   setPlacing: v => { placing = v; } };
})();
