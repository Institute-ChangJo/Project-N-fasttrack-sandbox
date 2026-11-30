// 테스트 씬 #1 — 신호기 범위 · 두절 유닛 회수/폐기 · 재생산
// 기획 근거
// - 신호기 범위를 벗어난 유닛은 마지막 명령만 수행한 뒤 명령 불가 → 회수하거나 폐기(자폭)
// - 회수: 수송 드론 1기가 '회수 모드'로 들어가 대상에게 가서 끌고 옴.
//         회수 모드 드론은 가장 가까운 신호권 안에 들어올 때까지 신호 없이도 스스로 움직임
// - 재생산: 사이드바 버튼으로 신호기·수송 드론을 생산 (허용 개수 안에서). 임페일러는 신호와 무관
(function () {
  const TYPES = {
    drone:  { name: '수송 드론', r: 8, color: '#6fc3ff', speedKey: 'droneSpeed',  mass: 1, maxKey: 'maxDrones', prefix: 'D' },
    beacon: { name: '신호기',    r: 7, color: '#9be37b', speedKey: 'beaconSpeed', mass: 3, maxKey: 'maxBeacons', prefix: 'S' },
  };
  let serial = {};
  let barSig = '';

  NSandbox.register({
    id: 'signal-range',
    title: '#1 신호기 범위 · 회수/폐기 · 재생산 · 전체 이동',
    desc: `
      <b>클릭/드래그</b> 선택 · <b>우클릭</b> 이동 · 유닛 하나를 클릭하면 하단 바에 정보 표시<br>
      신호 두절 유닛 클릭 → 하단 바에서 <b>회수</b>(수송 드론 출동) / <b>폐기</b>(자폭)<br>
      사이드바 <b>재생산</b>으로 허용 개수만큼 다시 생산 (임페일러 옆에 생성)<br>
      <b>임페일러 클릭</b> → 하단 바에서 전체 이동 모드 전환: <b>체인 시프트</b>(기본, 드론 외 유닛이 함께 이동) / <b>관성 항행</b>(임페일러 단독)<br>
      <b>Space</b> 일시정지 · <b>0/1/2/3</b> 배속 · <b>WASD/휠 드래그</b> 카메라 · <b>R</b> 리셋`,
    params: {
      impalerRange: { label: '임페일러 신호 반경', value: 220, min: 50, max: 600, step: 10 },
      beaconRange:  { label: '신호기 반경',       value: 160, min: 40, max: 500, step: 10 },
      impalerSpeed: { label: '임페일러 속도',     value: 25,  min: 5,  max: 120, step: 5 },
      droneSpeed:   { label: '수송 드론 속도',    value: 90,  min: 20, max: 300, step: 5 },
      beaconSpeed:  { label: '신호기 이동 속도',  value: 50,  min: 10, max: 200, step: 5 },
      towSpeedMul:  { label: '견인 중 속도 배율', value: 0.6, min: 0.1, max: 1, step: 0.05 },
      maxBeacons:   { label: '신호기 허용 개수',   value: 3,   min: 1, max: 12 },
      maxDrones:    { label: '수송 드론 허용 개수', value: 5,  min: 1, max: 12 },
    },

    setup(world, api) {
      const P = api.params;
      serial = {}; barSig = '';
      world.fx = [];
      world.create({ Pos: { x: 0, y: 0 }, Body: { r: 26, color: '#c9a35b', label: '임페일러' },
                     Unit: { type: 'impaler' }, Emitter: {}, Selectable: { sel: false }, Solid: { mass: 1000 },
                     Mover: { target: null, speedKey: 'impalerSpeed' },
                     Nav: { mode: 'chain', chained: [], snapT: 0 } }); // 전체 이동: chain=체인 시프트(기본), inertia=관성 항행
      // 시작 상태: 수송 드론 5/5, 신호기 2/3
      for (let i = 0; i < 5; i++) spawn(world, 'drone', { x: -60 + i * 30, y: 60 });
      spawn(world, 'beacon', { x: 190, y: -20 });
      spawn(world, 'beacon', { x: 330, y: -20 });

      buildSidebar(world, api);

      // --- 신호 전파 ---
      world.system('signal', w => {
        // 임페일러에서 BFS: 연결된 발신원 범위 안에 있는 신호기만 중계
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
            const name = w.get(id, 'Body').label;
            api.log(now ? `${name} 신호 복구` : `${name} 신호 두절 — 마지막 명령만 수행`, now ? 'ok' : 'warn');
          }
        }
      });

      // --- 회수 모드 ---
      world.system('recover', w => {
        for (const [id, m, p] of w.query('Mover', 'Pos')) {
          if (m.mode !== 'recover') continue;
          const tp = w.get(m.towing, 'Pos');
          if (!tp) { endRecover(w, id); api.log(`${label(w, id)} 회수 대상 소실 — 회수 모드 해제`, 'warn'); continue; }
          if (!w.has(m.towing, 'Towed')) {
            // 대상에게 접근 중
            if (dist(p, tp) < w.get(id, 'Body').r + w.get(m.towing, 'Body').r + 6) {
              w.add(m.towing, 'Towed', { by: id });
              w.get(m.towing, 'Mover').target = null;
              m.target = nearestLive(w, p);
              api.log(`${label(w, id)} → ${label(w, m.towing)} 견인 시작`);
            } else m.target = { x: tp.x, y: tp.y };
          }
        }
        for (const [id, t, p] of w.query('Towed', 'Pos')) {
          const bp = w.get(t.by, 'Pos'); if (!bp) { w.remove(id, 'Towed'); continue; }
          const tm = w.get(t.by, 'Mover');
          // 복귀 지점 도착 + 대상이 신호권 안 → 회수 완료
          if (!tm.target && w.get(id, 'Receiver')?.linked) {
            api.log(`${label(w, id)} 회수 완료`, 'ok');
            w.remove(id, 'Towed'); endRecover(w, t.by); continue;
          }
          if (!tm.target) tm.target = nearestLive(w, bp); // 막혀서 멈췄으면 다시 복귀 지점으로
          const L = w.get(id, 'Body').r + w.get(t.by, 'Body').r + 4, d = dist(p, bp);
          if (d > L) { p.x += (bp.x - p.x) * (1 - L / d); p.y += (bp.y - p.y) * (1 - L / d); }
        }
      });

      // --- 이동 ---
      world.system('move', (w, dt) => {
        for (const [id, m, p] of w.query('Mover', 'Pos')) {
          m.step = null;
          if (!m.target) continue;
          const towingNow = m.towing && w.has(m.towing, 'Towed');
          const sp = P[m.speedKey] * (towingNow ? P.towSpeedMul : 1);
          const dx = m.target.x - p.x, dy = m.target.y - p.y, d = Math.hypot(dx, dy);
          if (d < 2) { m.target = null; m.lastD = undefined; continue; }
          // 막힘 판정: 목적지 근처에서 0.5초간 거의 못 움직이면 도착 처리
          if (m.lastD !== undefined && m.lastD - d < sp * dt * 0.1 && d < w.get(id, 'Body').r * 4) {
            m.stuck = (m.stuck || 0) + dt;
            if (m.stuck > 0.5) { m.target = null; m.stuck = 0; m.lastD = undefined; continue; }
          } else m.stuck = 0;
          m.lastD = d;
          const s = Math.min(d, sp * dt); p.x += dx / d * s; p.y += dy / d * s;
          m.step = { x: dx / d * s, y: dy / d * s };
        }
      });

      // --- 전체 이동(체인 시프트): 임페일러가 움직이는 동안 드론을 제외한 유닛이 체인으로 결속되어 함께 이동 ---
      world.system('chain', (w, dt) => {
        const imp = impaler(w); if (!imp) return;
        const nav = w.get(imp, 'Nav'), m = w.get(imp, 'Mover');
        const moving = !!m.step;
        if (nav.mode === 'chain' && moving) {
          if (!nav.chained.length) { // 결속 시작
            nav.chained = w.query('Unit').filter(([id, u]) => u.type !== 'drone' && u.type !== 'impaler' && !w.has(id, 'Towed')).map(r => r[0]);
            nav.snapT = 0;
            for (const id of nav.chained) { const um = w.get(id, 'Mover'); um.target = null; um.lastD = undefined; }
            if (nav.chained.length) api.log(`체인 시프트 — ${nav.chained.length}기 결속`);
          }
          nav.snapT += dt;
          nav.chained = nav.chained.filter(id => w.alive.has(id) && !w.has(id, 'Towed'));
          for (const id of nav.chained) { const p = w.get(id, 'Pos'); p.x += m.step.x; p.y += m.step.y; }
        } else if (nav.chained.length) { // 정지하거나 관성 항행으로 전환 → 해제
          api.log(`체인 해제 — ${nav.chained.length}기`); nav.chained = [];
        }
      });

      world.system('collision', w => NPhys.separation(w));
      world.system('fx', (w, dt) => { for (const f of w.fx) f.t += dt; w.fx = w.fx.filter(f => f.t < f.dur); });
    },

    onMouseUp(world, api, e, start) {
      const m = api.mouse;
      if (e.button === 0) {
        const box = { x0: Math.min(start.x, m.x), x1: Math.max(start.x, m.x), y0: Math.min(start.y, m.y), y1: Math.max(start.y, m.y) };
        const isClick = box.x1 - box.x0 < 4 && box.y1 - box.y0 < 4;
        let pick = null;
        if (isClick) { // 클릭: 가장 가까운 하나만
          let bd = Infinity;
          for (const [id, , p] of world.query('Selectable', 'Pos')) {
            const d = dist(p, m); if (d < world.get(id, 'Body').r + 4 && d < bd) { bd = d; pick = id; }
          }
        }
        for (const [id, s, p] of world.query('Selectable', 'Pos'))
          s.sel = isClick ? id === pick : (p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1);
      } else if (e.button === 2) {
        const movers = [];
        for (const [id, s, mv] of world.query('Selectable', 'Mover')) {
          if (!s.sel) continue;
          const rcv = world.get(id, 'Receiver');
          if (rcv && !rcv.linked) { api.log(`${label(world, id)}: 명령 불가 (신호 두절)`, 'warn'); continue; }
          if (mv.mode === 'recover') { api.log(`${label(world, id)}: 회수 모드 중 — 명령 불가`, 'warn'); continue; }
          if (world.has(id, 'Towed')) continue;
          if (isChained(world, id)) { api.log(`${label(world, id)}: 체인 결속 중 — 명령 불가`, 'warn'); continue; }
          movers.push([id, mv]);
        }
        const spots = NPhys.spreadTargets({ x: m.x, y: m.y }, movers.map(([id]) => world.get(id, 'Body').r));
        movers.forEach(([, mv], i) => { mv.target = spots[i]; mv.stuck = 0; mv.lastD = undefined; });
      }
    },

    draw(c, world, api) {
      const P = api.params;
      for (const [id, , p, u] of world.query('Emitter', 'Pos', 'Unit')) {
        const r = u.type === 'impaler' ? P.impalerRange : P.beaconRange;
        const live = (world.liveEmitters || []).some(l => l.id === id);
        c.fillStyle = live ? 'rgba(90,200,140,0.07)' : 'rgba(200,90,90,0.04)';
        c.strokeStyle = live ? 'rgba(90,200,140,0.5)' : 'rgba(200,90,90,0.45)';
        c.lineWidth = 1; c.setLineDash(live ? [] : [6, 6]);
        c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill(); c.stroke(); c.setLineDash([]);
      }
      for (const [id, m, p] of world.query('Mover', 'Pos')) {
        if (!m.target) continue;
        c.strokeStyle = m.mode === 'recover' ? 'rgba(255,179,107,0.6)' : 'rgba(127,209,255,0.35)';
        c.setLineDash(m.mode === 'recover' ? [4, 3] : []);
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(m.target.x, m.target.y); c.stroke(); c.setLineDash([]);
      }
      { // 체인 시프트 결속선: 0.2초 동안 임페일러에서 뻗어 나가 달라붙음
        const imp = impaler(world);
        const nav = imp && world.get(imp, 'Nav');
        if (nav?.chained.length) {
          const ip = world.get(imp, 'Pos'), k = Math.min(1, nav.snapT / 0.2);
          c.strokeStyle = 'rgba(201,163,91,0.8)'; c.lineWidth = 2; c.setLineDash([3, 3]);
          for (const id of nav.chained) {
            const p = world.get(id, 'Pos'); if (!p) continue;
            c.beginPath(); c.moveTo(ip.x, ip.y); c.lineTo(ip.x + (p.x - ip.x) * k, ip.y + (p.y - ip.y) * k); c.stroke();
          }
          c.setLineDash([]);
        }
      }
      for (const [id, t, p] of world.query('Towed', 'Pos')) { // 견인 줄
        const bp = world.get(t.by, 'Pos'); if (!bp) continue;
        c.strokeStyle = '#ffb36b'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(bp.x, bp.y); c.stroke();
      }
      for (const [id, b, p, u] of world.query('Body', 'Pos', 'Unit')) {
        const rcv = world.get(id, 'Receiver'), sel = world.get(id, 'Selectable')?.sel, mv = world.get(id, 'Mover');
        const lost = rcv && !rcv.linked;
        c.fillStyle = lost ? '#555b66' : b.color;
        c.beginPath();
        if (u.type === 'beacon') { // 신호기는 마름모
          c.moveTo(p.x, p.y - b.r - 2); c.lineTo(p.x + b.r + 2, p.y); c.lineTo(p.x, p.y + b.r + 2); c.lineTo(p.x - b.r - 2, p.y); c.closePath();
        } else c.arc(p.x, p.y, b.r, 0, Math.PI * 2);
        c.fill();
        if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke(); }
        if (mv?.mode === 'recover') { c.strokeStyle = '#ffb36b'; c.lineWidth = 1.5; c.beginPath(); c.arc(p.x, p.y, b.r + 4, 0, Math.PI * 2); c.stroke(); }
        if (lost) { c.fillStyle = '#ff6b6b'; c.font = '10px sans-serif'; c.fillText('×', p.x + b.r, p.y - b.r); }
        c.fillStyle = '#cfd6e4'; c.font = '10px sans-serif'; c.textAlign = 'center';
        c.fillText(b.label, p.x, p.y + b.r + 12); c.textAlign = 'left';
      }
      for (const f of world.fx) { // 폐기 폭발
        const k = f.t / f.dur;
        c.strokeStyle = `rgba(255,140,80,${1 - k})`; c.lineWidth = 3 * (1 - k) + 1;
        c.beginPath(); c.arc(f.x, f.y, 6 + 34 * k, 0, Math.PI * 2); c.stroke();
        c.fillStyle = `rgba(255,200,120,${0.6 * (1 - k)})`;
        c.beginPath(); c.arc(f.x, f.y, 4 + 14 * k, 0, Math.PI * 2); c.fill();
      }
    },

    drawHUD(c, world, api) {
      const rs = world.query('Receiver');
      const lost = rs.filter(r => !r[1].linked).length;
      c.fillStyle = lost ? '#ff8a8a' : '#8fe3b0'; c.font = '13px sans-serif';
      c.fillText(`연결 ${rs.length - lost} / 두절 ${lost}`, 12, 20);
      updateSidebar(world, api);
      updateBottomBar(world, api);
    },
  });

  // ---------- 생성 / 폐기 ----------
  function spawn(world, type, pos) {
    const T = TYPES[type];
    serial[type] = (serial[type] || 0) + 1;
    const comps = {
      Pos: { ...pos }, Body: { r: T.r, color: T.color, label: T.prefix + serial[type] },
      Unit: { type }, Mover: { target: null, speedKey: T.speedKey, mode: null, towing: null },
      Receiver: { linked: true }, Selectable: { sel: false }, Solid: { mass: T.mass },
    };
    if (type === 'beacon') comps.Emitter = {};
    return world.create(comps);
  }

  function destroyUnit(world, id) {
    const p = world.get(id, 'Pos');
    world.fx.push({ x: p.x, y: p.y, t: 0, dur: 0.6 });
    const towed = world.get(id, 'Towed');
    if (towed) endRecover(world, towed.by);                 // 끌려오던 중이면 견인 드론 해제
    for (const [oid, m] of world.query('Mover'))            // 이 유닛을 회수하러 가던 드론 해제
      if (m.mode === 'recover' && m.towing === id) endRecover(world, oid);
    const mine = world.get(id, 'Mover');
    if (mine?.towing) { world.remove(mine.towing, 'Towed'); }
    world.destroy(id);
  }

  function endRecover(world, id) {
    const m = world.get(id, 'Mover'); if (!m) return;
    if (m.towing) world.remove(m.towing, 'Towed');
    m.mode = null; m.towing = null; m.target = null;
  }

  function startRecover(world, api, targetId) {
    // 연결 상태이고 회수 모드가 아닌 수송 드론 중 가장 가까운 기체
    const tp = world.get(targetId, 'Pos');
    let best = null, bd = Infinity;
    for (const [id, u, m, p, rcv] of world.query('Unit', 'Mover', 'Pos', 'Receiver')) {
      if (u.type !== 'drone' || id === targetId || !rcv.linked || m.mode || world.has(id, 'Towed')) continue;
      const d = dist(p, tp); if (d < bd) { bd = d; best = id; }
    }
    if (!best) return api.log('회수 가능한 수송 드론 없음 (연결된 대기 드론 필요)', 'warn');
    const m = world.get(best, 'Mover');
    m.mode = 'recover'; m.towing = targetId; m.target = { ...tp }; m.stuck = 0; m.lastD = undefined;
    api.log(`${label(world, best)} 회수 모드 — ${label(world, targetId)}에게 출동`);
  }

  function countOf(world, type) { return world.query('Unit').filter(r => r[1].type === type).length; }

  // ---------- 사이드바: 개수 + 재생산 ----------
  function buildSidebar(world, api) {
    const box = api.sideUI;
    box.innerHTML = '<h1>유닛 / 재생산</h1>';
    for (const type of ['beacon', 'drone']) {
      const row = document.createElement('div'); row.className = 'row';
      row.innerHTML = `<span class="name">${TYPES[type].name}</span><span class="cnt" data-cnt="${type}"></span>`;
      const btn = document.createElement('button'); btn.textContent = '재생산'; btn.dataset.btn = type;
      btn.onclick = () => {
        if (countOf(world, type) >= api.params[TYPES[type].maxKey]) return;
        const imp = world.query('Unit', 'Pos', 'Body').find(r => r[1].type === 'impaler');
        const a = Math.random() * Math.PI * 2, R = imp[3].r + 18;
        const id = spawn(world, type, { x: imp[2].x + Math.cos(a) * R, y: imp[2].y + Math.sin(a) * R });
        api.log(`${label(world, id)} 재생산`, 'ok');
      };
      row.append(btn); box.append(row);
    }
  }
  function updateSidebar(world, api) {
    for (const type of ['beacon', 'drone']) {
      const n = countOf(world, type), max = api.params[TYPES[type].maxKey];
      const cnt = api.sideUI.querySelector(`[data-cnt="${type}"]`), btn = api.sideUI.querySelector(`[data-btn="${type}"]`);
      if (!cnt) return;
      cnt.textContent = `${n}/${max}`; btn.disabled = n >= max;
    }
  }

  // ---------- 하단 바: 선택 유닛 정보 ----------
  function updateBottomBar(world, api) {
    const bar = api.bottomUI;
    const sel = world.query('Selectable', 'Unit').filter(r => r[1].sel);
    if (sel.length !== 1) { if (barSig) { bar.hidden = true; bar.innerHTML = ''; barSig = ''; } return; }
    const id = sel[0][0], type = sel[0][2].type;
    if (type === 'impaler') return impalerBar(world, api, id);
    const lost = !world.get(id, 'Receiver').linked;
    const beingRecovered = world.has(id, 'Towed') || world.query('Mover').some(r => r[1].mode === 'recover' && r[1].towing === id);
    const recovering = world.get(id, 'Mover').mode === 'recover';
    const n = countOf(world, type), max = api.params[TYPES[type].maxKey];
    const sig = [id, lost, beingRecovered, recovering, n, max].join('|');
    if (sig === barSig) return;
    barSig = sig; bar.hidden = false;
    const status = beingRecovered ? '<span class="rec">회수 중</span>'
      : recovering ? '<span class="rec">회수 모드</span>'
      : lost ? '<span class="lost">신호 두절</span>' : '연결됨';
    bar.innerHTML = `<span class="uname">${TYPES[type].name} ${world.get(id, 'Body').label}</span>
      <span class="ustat">${n}/${max} · ${status}</span>`;
    if (lost) {
      const rec = document.createElement('button'); rec.textContent = '회수'; rec.disabled = beingRecovered;
      rec.onclick = () => { startRecover(world, api, id); barSig = ''; };
      const del = document.createElement('button'); del.textContent = '폐기'; del.className = 'danger';
      del.onclick = () => { api.log(`${label(world, id)} 폐기(자폭)`, 'warn'); destroyUnit(world, id); barSig = ''; };
      bar.append(rec, del);
    }
  }

  // 임페일러 하단 바: 전체 이동 모드 전환
  function impalerBar(world, api, id) {
    const bar = api.bottomUI, nav = world.get(id, 'Nav');
    const sig = ['imp', id, nav.mode, nav.chained.length].join('|');
    if (sig === barSig) return;
    barSig = sig; bar.hidden = false;
    bar.innerHTML = `<span class="uname">임페일러</span>
      <span class="ustat">전체 이동 · ${nav.mode === 'chain' ? '체인 시프트' : '관성 항행'}${nav.chained.length ? ` · ${nav.chained.length}기 결속 중` : ''}</span>`;
    for (const [mode, name, tip] of [['chain', '체인 시프트', '드론을 제외한 유닛을 체인으로 묶어 함께 이동'],
                                      ['inertia', '관성 항행', '임페일러만 단독 이동']]) {
      const b = document.createElement('button'); b.textContent = name; b.title = tip;
      if (nav.mode === mode) b.className = 'active';
      b.onclick = () => { if (nav.mode !== mode) { nav.mode = mode; api.log(`항행 모드: ${name}`); } barSig = ''; };
      bar.append(b);
    }
  }

  // ---------- 유틸 ----------
  function impaler(w) { return w.query('Unit').find(r => r[1].type === 'impaler')?.[0]; }
  function isChained(w, id) { const imp = impaler(w); return !!imp && w.get(imp, 'Nav').chained.includes(id); }
  function label(w, id) { const u = w.get(id, 'Unit'), b = w.get(id, 'Body'); return b ? `${TYPES[u.type]?.name || ''} ${b.label}`.trim() : '?'; }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  // 가장 가까운 신호권의 안쪽 지점(반경 절반 위치) — 중심으로 가면 임페일러 본체와 부딪힘
  function nearestLive(w, p) {
    let best = null, bd = Infinity;
    for (const l of w.liveEmitters || []) {
      const d0 = dist(l.p, p), d = d0 - l.r;
      if (d < bd) { bd = d; const k = (l.r * 0.5) / (d0 || 1); best = { x: l.p.x + (p.x - l.p.x) * k, y: l.p.y + (p.y - l.p.y) * k }; }
    }
    return best;
  }
  // 테스트용 노출
  NSandbox._sr = { spawn, destroyUnit, startRecover, countOf };
})();
