// 테스트 씬 #1 — 신호기 범위와 통신 두절 유닛 회수
// 기획 근거: 신호기 범위를 벗어난 유닛은 마지막 명령만 수행한 뒤 명령 불가가 되며,
// 수송 드론 등으로 회수해야 한다. 임페일러는 신호 없이 작동한다.
NSandbox.register({
  id: 'signal-range',
  title: '#1 신호기 범위 · 두절 유닛 회수',
  desc: `
    <b>좌클릭/드래그</b> 유닛 선택(임페일러 포함) · <b>우클릭</b> 이동 명령 · 두절된 유닛을 <b>우클릭</b>하면 견인(회수)<br>
    <b>B</b> 마우스 위치에 신호기 설치 · <b>X</b> 마우스 근처 신호기 철거<br>
    <b>Space</b> 일시정지 · <b>0/1/2/3</b> 배속 · <b>WASD/휠 드래그</b> 카메라 · <b>R</b> 리셋<br>
    신호기는 <i>연결된 상태에서만</i> 신호를 중계합니다(체인).<br>
    임페일러는 느리지만 신호 없이 움직이며, 이동하면 신호 반경도 함께 옮겨갑니다.`,
  params: {
    impalerRange: { label: '임페일러 신호 반경', value: 220, min: 50, max: 600, step: 10 },
    beaconRange:  { label: '신호기 반경',       value: 160, min: 40, max: 500, step: 10 },
    impalerSpeed: { label: '임페일러 속도',     value: 25,  min: 5,  max: 120, step: 5 },
    droneSpeed:   { label: '드론 속도',         value: 90,  min: 20, max: 300, step: 5 },
    towSpeedMul:  { label: '견인 중 속도 배율', value: 0.6, min: 0.1, max: 1, step: 0.05 },
    maxBeacons:   { label: '신호기 최대 수',     value: 4,   min: 1, max: 12 },
  },

  setup(world, api) {
    const P = api.params;
    world.create({ Pos: { x: 0, y: 0 }, Body: { r: 26, color: '#c9a35b', label: '임페일러' },
                   Emitter: { kind: 'impaler' }, Selectable: { sel: false }, Solid: { mass: 1000 },
                   Mover: { target: null, towing: null, speedKey: 'impalerSpeed' } });
    for (let i = 0; i < 5; i++) {
      world.create({
        Pos: { x: -60 + i * 30, y: 60 }, Body: { r: 8, color: '#6fc3ff', label: 'D' + (i + 1) },
        Mover: { target: null, towing: null, speedKey: 'droneSpeed' }, Receiver: { linked: true }, Selectable: { sel: false },
        Solid: { mass: 1 },
      });
    }

    // --- 시스템 ---
    world.system('signal', w => {
      const em = w.query('Emitter', 'Pos');
      // 루트(임페일러)에서 BFS로 신호 전파
      const live = []; const pending = [];
      for (const [id, e, p] of em) (e.kind === 'impaler' ? live : pending).push({ id, p, r: e.kind === 'impaler' ? P.impalerRange : P.beaconRange });
      for (let i = 0; i < live.length; i++) {
        for (let j = pending.length - 1; j >= 0; j--) {
          const q = pending[j];
          if (dist(live[i].p, q.p) <= live[i].r) { live.push(q); pending.splice(j, 1); }
        }
      }
      for (const [id, e] of em) e.live = live.some(l => l.id === id);
      w.liveEmitters = live;
      for (const [id, rcv, p] of w.query('Receiver', 'Pos')) {
        const towed = w.get(id, 'Towed');
        const now = live.some(l => dist(l.p, p) <= l.r);
        if (now !== rcv.linked) {
          rcv.linked = now;
          const name = w.get(id, 'Body').label;
          api.log(now ? `${name} 신호 복구` : `${name} 신호 두절 — 마지막 명령만 수행`, now ? 'ok' : 'warn');

        }
      }
    });

    world.system('tow', w => {
      for (const [id, m, p] of w.query('Mover', 'Pos')) {
        if (!m.towing) continue;
        const tp = w.get(m.towing, 'Pos');
        if (!tp) { m.towing = null; continue; }
        if (!w.has(m.towing, 'Towed') && dist(p, tp) < w.get(id, 'Body').r + w.get(m.towing, 'Body').r + 6) {
          w.add(m.towing, 'Towed', { by: id });
          w.get(m.towing, 'Mover').target = null;
          m.target = nearestLive(w, p); // 연결 구역으로 복귀
          api.log(`${w.get(id, 'Body').label} → ${w.get(m.towing, 'Body').label} 견인 시작`);
        } else if (!w.has(m.towing, 'Towed')) {
          m.target = { x: tp.x, y: tp.y };
        }
      }
      for (const [id, t, p] of w.query('Towed', 'Pos')) {
        const bp = w.get(t.by, 'Pos'); if (!bp) { w.remove(id, 'Towed'); continue; }
        // 견인 드론이 복귀 지점에 도착했고 견인 대상이 신호권 안이면 회수 완료
        // (신호 경계에서 바로 놓으면 충돌로 밀려나 다시 두절되는 문제 방지)
        const tm = w.get(t.by, 'Mover');
        if (!tm.target && w.get(id, 'Receiver')?.linked) {
          tm.towing = null; w.remove(id, 'Towed');
          api.log(`${w.get(id, 'Body').label} 회수 완료`, 'ok'); continue;
        }
        const d = dist(p, bp);
        const L = w.get(id, 'Body').r + w.get(t.by, 'Body').r + 4; // 견인 줄 길이 (충돌 여백보다 약간 길게)
        if (d > L) { p.x += (bp.x - p.x) * (1 - L / d); p.y += (bp.y - p.y) * (1 - L / d); }
      }
    });

    world.system('move', (w, dt) => {
      for (const [id, m, p] of w.query('Mover', 'Pos')) {
        if (!m.target) continue;
        const sp = P[m.speedKey] * (m.towing && w.has(m.towing, 'Towed') ? P.towSpeedMul : 1);
        const dx = m.target.x - p.x, dy = m.target.y - p.y, d = Math.hypot(dx, dy);
        if (d < 2) { m.target = null; continue; }
        // 막힘 판정: 목적지 근처에서 0.5초 동안 거의 못 움직이면 도착 처리 (서로 밀며 진동하는 것 방지)
        // (lastD = 지난 프레임 시작 시점 거리 → 충돌로 밀려난 것까지 반영된 실제 진척도)
        if (m.lastD !== undefined && m.lastD - d < sp * dt * 0.1 && d < w.get(id, 'Body').r * 4) {
          m.stuck = (m.stuck || 0) + dt;
          if (m.stuck > 0.5) { m.target = null; m.stuck = 0; m.lastD = undefined; continue; }
        } else m.stuck = 0;
        m.lastD = d;
        const s = Math.min(d, sp * dt); p.x += dx / d * s; p.y += dy / d * s;
      }
    });

    // 겹침 방지 (이동 후 마지막에 실행)
    world.system('collision', w => NPhys.separation(w));
  },

  onMouseUp(world, api, e, start) {
    const m = api.mouse;
    if (e.button === 0) {
      const box = { x0: Math.min(start.x, m.x), x1: Math.max(start.x, m.x), y0: Math.min(start.y, m.y), y1: Math.max(start.y, m.y) };
      const isClick = box.x1 - box.x0 < 4 && box.y1 - box.y0 < 4;
      for (const [id, s, p] of world.query('Selectable', 'Pos')) {
        s.sel = isClick ? dist(p, m) < world.get(id, 'Body').r + 4 : (p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1);
      }
    } else if (e.button === 2) {
      const sel = world.query('Selectable', 'Mover').filter(r => r[1].sel);
      // 두절 유닛을 우클릭했는가?
      const hit = world.query('Receiver', 'Pos').find(([id, r, p]) => !r.linked && dist(p, m) < 12);
      const movers = [];
      for (const [id, , mv] of sel) {
        const name = world.get(id, 'Body').label, rcv = world.get(id, 'Receiver');
        // 임페일러는 Receiver가 없음 = 신호와 무관하게 항상 명령 가능, 견인은 하지 않음
        if (rcv && !rcv.linked) { api.log(`${name}: 명령 불가 (신호 두절)`, 'warn'); continue; }
        if (rcv && hit && hit[0] !== id) { mv.towing = hit[0]; mv.target = { ...world.get(hit[0], 'Pos') }; }
        else { mv.towing = null; movers.push([id, mv]); }
      }
      // 여러 유닛이 같은 지점으로 가면 목적지를 겹치지 않게 분산
      const spots = NPhys.spreadTargets({ x: m.x, y: m.y }, movers.map(([id]) => world.get(id, 'Body').r));
      movers.forEach(([, mv], i) => { mv.target = spots[i]; mv.stuck = 0; mv.lastD = undefined; });
    }
  },

  onKey(world, api, e) {
    const m = api.mouse, k = e.key.toLowerCase();
    if (k === 'b') {
      const n = world.query('Emitter').filter(r => r[1].kind === 'beacon').length;
      if (n >= api.params.maxBeacons) return api.log('신호기 최대 수 도달', 'warn');
      world.create({ Pos: { x: m.x, y: m.y }, Body: { r: 7, color: '#9be37b', label: 'B' }, Emitter: { kind: 'beacon' },
                     Solid: { mass: Infinity } });
      api.log(`신호기 설치 (${n + 1}/${api.params.maxBeacons})`);
    }
    if (k === 'x') {
      const b = world.query('Emitter', 'Pos').find(([id, e, p]) => e.kind === 'beacon' && dist(p, m) < 20);
      if (b) { world.destroy(b[0]); api.log('신호기 철거'); }
    }
  },

  draw(c, world, api) {
    const P = api.params;
    // 신호 범위
    for (const [id, e, p] of world.query('Emitter', 'Pos')) {
      const r = e.kind === 'impaler' ? P.impalerRange : P.beaconRange;
      c.fillStyle = e.live ? 'rgba(90,200,140,0.07)' : 'rgba(200,90,90,0.05)';
      c.strokeStyle = e.live ? 'rgba(90,200,140,0.5)' : 'rgba(200,90,90,0.5)';
      c.lineWidth = 1; c.setLineDash(e.live ? [] : [6, 6]);
      c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill(); c.stroke(); c.setLineDash([]);
    }
    // 이동 경로
    for (const [id, m, p] of world.query('Mover', 'Pos')) {
      if (!m.target) continue;
      c.strokeStyle = 'rgba(127,209,255,0.35)'; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(m.target.x, m.target.y); c.stroke();
    }
    // 본체
    for (const [id, b, p] of world.query('Body', 'Pos')) {
      const rcv = world.get(id, 'Receiver'), sel = world.get(id, 'Selectable')?.sel;
      c.fillStyle = rcv && !rcv.linked ? '#555b66' : b.color;
      c.beginPath(); c.arc(p.x, p.y, b.r, 0, Math.PI * 2); c.fill();
      if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke(); }
      if (rcv && !rcv.linked) { c.fillStyle = '#ff6b6b'; c.font = '10px sans-serif'; c.fillText('×', p.x + b.r, p.y - b.r); }
      c.fillStyle = '#cfd6e4'; c.font = '10px sans-serif'; c.textAlign = 'center';
      c.fillText(b.label, p.x, p.y + b.r + 11); c.textAlign = 'left';
    }
  },

  drawHUD(c, world) {
    const rs = world.query('Receiver');
    const lost = rs.filter(r => !r[1].linked).length;
    c.fillStyle = lost ? '#ff8a8a' : '#8fe3b0'; c.font = '13px sans-serif';
    c.fillText(`연결 ${rs.length - lost} / 두절 ${lost}`, 12, 20);
  },
});

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
// 가장 가까운 신호권의 '안쪽 지점'(반경의 절반 위치)을 반환 — 중심으로 가면 임페일러 본체와 부딪힘
function nearestLive(w, p) {
  let best = null, bd = Infinity;
  for (const l of w.liveEmitters || []) {
    const d = dist(l.p, p) - l.r;
    if (d < bd) {
      bd = d;
      const k = (l.r * 0.5) / (dist(l.p, p) || 1);
      best = { x: l.p.x + (p.x - l.p.x) * k, y: l.p.y + (p.y - l.p.y) * k };
    }
  }
  return best;
}
