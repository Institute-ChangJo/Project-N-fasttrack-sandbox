// 테스트 씬 #2 — 지형 생성 · 임페일러 굴착 이동
// 기획 근거
// - 지형: 맵 곳곳에 돌 뭉치(암반 덩어리)가 생성된다
// - 임페일러: 짧은 연필 모양. 뾰족한 앞부분이 드릴, 뒤쪽이 몸통
// - 이동: 드릴 방향을 목적지로 먼저 맞춘 뒤 직진. 직진하면서 앞의 암반을 뚫는다
// 가정(기획 미정 부분)
// - 드릴이 암반에 닿아 있는 동안 전진 속도가 느려진다 (굴착 속도 배율)
// - 제자리 선회 중 선체가 암반에 걸리면 걸린 부분을 갈아내며 느리게 돈다 (갇히지 않도록)
// - 암반은 모두 같은 단단함
(function () {
  const CELL = 8;          // 지형 칸 크기(px)
  const N = 400;           // 맵 한 변 칸 수 → 3200px
  const HALF = N * CELL / 2;
  const EMPTY = 0, ROCK = 1, DUG = 2;

  // 임페일러 선체(연필) — 로컬 좌표, +x가 드릴 방향. 회전 중심 = 원점
  const HULL = { tail: -30, bodyEnd: 12, tip: 40, hw: 16 };

  let grid, shade, img, off, octx, dirty = true;
  let seed = (Math.random() * 1e9) | 0;
  let barSig = '';

  NSandbox.register({
    id: 'terrain-drill',
    title: '#2 지형 생성 · 굴착 이동',
    desc: `
      <b>클릭</b> 임페일러 선택 · <b>우클릭</b> 이동 명령<br>
      임페일러는 <b>드릴(뾰족한 앞부분) 방향을 목적지로 맞춘 뒤 직진</b>하며, 앞을 막는 돌 뭉치를 뚫고 지나간다<br>
      사이드바 <b>지형 재생성</b>으로 새 지형 · 밀도/뭉치 크기 슬라이더는 같은 지형 시드로 바로 다시 생성<br>
      <b>Space</b> 일시정지 · <b>0/1/2/3</b> 배속 · <b>WASD/휠 드래그</b> 카메라 · <b>R</b> 리셋(같은 지형)`,
    params: {
      rockDensity:  { label: '돌 뭉치 밀도 (1000px² 당 개수)', value: 7, min: 0, max: 30, step: 0.5, onChange: regenSame },
      clumpSize:    { label: '돌 뭉치 크기 (반경 px)',          value: 70, min: 20, max: 250, step: 5, onChange: regenSame },
      impalerSpeed: { label: '임페일러 속도',                    value: 35, min: 5, max: 150, step: 5 },
      drillMul:     { label: '굴착 중 속도 배율',                value: 0.35, min: 0.05, max: 1, step: 0.05 },
      turnRate:     { label: '선회 속도 (도/초)',                value: 45, min: 5, max: 180, step: 5 },
      turnGrindMul: { label: '암반에 걸린 선회 속도 배율',       value: 0.25, min: 0.05, max: 1, step: 0.05 },
    },

    setup(world, api) {
      const P = api.params;
      barSig = '';
      world.fx = [];
      world.stats = { dug: 0 };
      grid = new Uint8Array(N * N); shade = new Uint8Array(N * N);
      off = document.createElement('canvas'); off.width = off.height = N;
      octx = off.getContext('2d'); img = octx.createImageData(N, N);

      world.create({ Pos: { x: 0, y: 0 }, Body: { label: '임페일러' }, Unit: { type: 'impaler' },
                     Selectable: { sel: true },
                     Drill: { ang: 0, target: null, state: 'idle', drilling: false, grinding: false } });
      generate(world, P);
      buildSidebar(world, api);

      // --- 굴착 이동: 선회 → 직진 ---
      world.system('drill-move', (w, dt) => {
        for (const [id, d, p] of w.query('Drill', 'Pos')) {
          d.drilling = d.grinding = false;
          if (!d.target) { d.state = 'idle'; continue; }
          const dx = d.target.x - p.x, dy = d.target.y - p.y, dist = Math.hypot(dx, dy);
          if (dist < 1.5) { d.target = null; d.state = 'idle'; api.log('임페일러 도착', 'ok'); continue; }
          const want = Math.atan2(dy, dx), diff = wrap(want - d.ang);
          if (Math.abs(diff) > 0.01) {
            // 1) 선회: 드릴을 목적지 쪽으로
            d.state = 'turn';
            let step = Math.sign(diff) * Math.min(Math.abs(diff), P.turnRate * Math.PI / 180 * dt);
            if (rockUnder(p.x, p.y, d.ang + step, () => true)) {
              step *= P.turnGrindMul; d.grinding = true;
            }
            d.ang += step;
          } else {
            // 2) 직진: 드릴 앞에 암반이 있으면 굴착 속도로
            d.ang = want; d.state = 'go';
            let s = Math.min(dist, P.impalerSpeed * dt);
            const c = Math.cos(d.ang), sn = Math.sin(d.ang);
            if (rockUnder(p.x + c * s, p.y + sn * s, d.ang, lx => lx > HULL.bodyEnd - 2)) {
              s = Math.min(dist, P.impalerSpeed * P.drillMul * dt); d.drilling = true;
            }
            const nx = clamp(p.x + c * s, -HALF + 40, HALF - 40), ny = clamp(p.y + sn * s, -HALF + 40, HALF - 40);
            if (nx !== p.x + c * s || ny !== p.y + sn * s) { d.target = null; api.log('맵 가장자리 — 정지', 'warn'); }
            p.x = nx; p.y = ny;
          }
          const n = carve(p.x, p.y, d.ang);
          w.stats.dug += n;
          if (n && Math.random() < 0.6) { // 파편
            const tx = p.x + Math.cos(d.ang) * HULL.tip, ty = p.y + Math.sin(d.ang) * HULL.tip;
            const a = d.ang + Math.PI + (Math.random() - 0.5) * 2.2, v = 30 + Math.random() * 50;
            w.fx.push({ x: tx, y: ty, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, dur: 0.5 + Math.random() * 0.4 });
          }
        }
        for (const f of w.fx) { f.t += dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= 0.94; f.vy *= 0.94; }
        w.fx = w.fx.filter(f => f.t < f.dur);
      });
    },

    onMouseUp(world, api, e, start) {
      const m = api.mouse;
      const [id, d, p] = world.query('Drill', 'Pos')[0] || [];
      if (!id) return;
      const sel = world.get(id, 'Selectable');
      if (e.button === 0) {
        if (Math.abs(m.x - start.x) > 4 || Math.abs(m.y - start.y) > 4) { // 드래그 박스
          sel.sel = Math.min(start.x, m.x) <= p.x && p.x <= Math.max(start.x, m.x) &&
                    Math.min(start.y, m.y) <= p.y && p.y <= Math.max(start.y, m.y);
        } else sel.sel = inHull(m.x, m.y, p.x, p.y, d.ang, 6);
      } else if (e.button === 2 && sel.sel) {
        d.target = { x: clamp(m.x, -HALF + 40, HALF - 40), y: clamp(m.y, -HALF + 40, HALF - 40) };
      }
    },

    draw(c, world, api) {
      if (dirty) { octx.putImageData(img, 0, 0); dirty = false; }
      c.imageSmoothingEnabled = false;
      c.drawImage(off, -HALF, -HALF, N * CELL, N * CELL);
      c.imageSmoothingEnabled = true;
      c.strokeStyle = '#3a4252'; c.lineWidth = 2; c.strokeRect(-HALF, -HALF, N * CELL, N * CELL);

      for (const [id, d, p] of world.query('Drill', 'Pos')) {
        if (d.target) {
          c.strokeStyle = 'rgba(127,209,255,0.35)'; c.lineWidth = 1; c.setLineDash([5, 4]);
          c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(d.target.x, d.target.y); c.stroke(); c.setLineDash([]);
          c.strokeStyle = '#7fd1ff'; c.beginPath(); c.arc(d.target.x, d.target.y, 5, 0, Math.PI * 2); c.stroke();
        }
        drawPencil(c, p, d, world.get(id, 'Selectable').sel, world.time);
        c.fillStyle = '#cfd6e4'; c.font = '10px sans-serif'; c.textAlign = 'center';
        c.fillText('임페일러', p.x, p.y + 48); c.textAlign = 'left';
      }
      for (const f of world.fx) {
        const k = f.t / f.dur;
        c.fillStyle = `rgba(190,170,140,${1 - k})`; c.fillRect(f.x - 1.5, f.y - 1.5, 3, 3);
      }
    },

    drawHUD(c, world, api) {
      c.fillStyle = '#cfd6e4'; c.font = '13px sans-serif';
      c.fillText(`굴착 ${world.stats.dug}칸 · 지형 시드 ${seed}`, 12, 20);
      updateBottomBar(world, api);
    },
  });

  // ---------- 지형 생성 ----------
  // 밀도/크기 슬라이더: 같은 시드로 즉시 다시 생성
  function regenSame(v, api) {
    const w = NSandbox.world;
    if (NSandbox.state.scene?.id !== 'terrain-drill' || !w?.stats) return;
    generate(w, api.params); w.stats.dug = 0;
  }

  function generate(world, P) {
    const rnd = mulberry32(seed), noise = valueNoise(seed ^ 0x9e37);
    grid.fill(EMPTY);
    const areaK = (N * CELL / 1000) ** 2, count = Math.round(P.rockDensity * areaK);
    for (let i = 0; i < count; i++) {
      // 뭉치 = 겹친 원 여러 개 + 가장자리 노이즈
      const cx = (rnd() - 0.5) * N * CELL, cy = (rnd() - 0.5) * N * CELL;
      const R = P.clumpSize * (0.5 + rnd());
      const parts = 3 + Math.floor(rnd() * 4);
      for (let j = 0; j < parts; j++) {
        const a = rnd() * Math.PI * 2, o = rnd() * R * 0.6;
        const px = cx + Math.cos(a) * o, py = cy + Math.sin(a) * o, rr = R * (0.35 + 0.45 * rnd());
        forCells(px - rr * 1.3, py - rr * 1.3, px + rr * 1.3, py + rr * 1.3, (gx, gy, wx, wy) => {
          const t = Math.hypot(wx - px, wy - py) / rr;
          if (t < 0.75 + 0.5 * noise(gx / 4, gy / 4)) grid[gy * N + gx] = ROCK;
        });
      }
    }
    // 임페일러 주변은 비워 둠
    const imp = world.query('Drill', 'Pos')[0];
    const ip = imp ? imp[2] : { x: 0, y: 0 };
    forCells(ip.x - 110, ip.y - 110, ip.x + 110, ip.y + 110, (gx, gy, wx, wy) => {
      if (Math.hypot(wx - ip.x, wy - ip.y) < 110) grid[gy * N + gx] = EMPTY;
    });
    for (let i = 0; i < N * N; i++) shade[i] = Math.floor(noise((i % N) / 6, Math.floor(i / N) / 6) * 200 + rnd() * 55);
    for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) paint(gx, gy);
    dirty = true;
    let rock = 0; for (let i = 0; i < N * N; i++) if (grid[i] === ROCK) rock++;
    world.stats.rockPct = rock / (N * N);
  }

  function paint(gx, gy) {
    const i = gy * N + gx, o = i * 4, v = grid[i];
    if (v === ROCK) {
      const rim = gx === 0 || gy === 0 || gx === N - 1 || gy === N - 1 ||
        grid[i - 1] !== ROCK || grid[i + 1] !== ROCK || grid[i - N] !== ROCK || grid[i + N] !== ROCK;
      const b = 62 + shade[i] * 0.16 + (rim ? 34 : 0);
      img.data[o] = b + 8; img.data[o + 1] = b + 2; img.data[o + 2] = b - 6; img.data[o + 3] = 255;
    } else if (v === DUG) {
      img.data[o] = 40; img.data[o + 1] = 32; img.data[o + 2] = 25; img.data[o + 3] = 210;
    } else img.data[o + 3] = 0;
  }

  // ---------- 선체 판정 ----------
  // 로컬 좌표(lx: 드릴 방향, ly: 옆)가 연필 선체 안인지. m = 여유(px)
  function localIn(lx, ly, m) {
    if (lx < HULL.tail - m || lx > HULL.tip + m) return false;
    if (lx <= HULL.bodyEnd) return Math.abs(ly) <= HULL.hw + m;
    return Math.abs(ly) <= HULL.hw * (HULL.tip - lx) / (HULL.tip - HULL.bodyEnd) + m;
  }
  function inHull(wx, wy, px, py, ang, m) {
    const dx = wx - px, dy = wy - py, c = Math.cos(ang), s = Math.sin(ang);
    return localIn(dx * c + dy * s, -dx * s + dy * c, m);
  }
  function hullCells(px, py, ang, fn) {
    const R = HULL.tip + 4, c = Math.cos(ang), s = Math.sin(ang);
    forCells(px - R, py - R, px + R, py + R, (gx, gy, wx, wy) => {
      const dx = wx - px, dy = wy - py, lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (localIn(lx, ly, 2)) fn(gx, gy, lx);
    });
  }
  // 해당 자세에서 선체(필터 통과 부분) 아래에 암반이 있는지
  function rockUnder(px, py, ang, filter) {
    let hit = false;
    hullCells(px, py, ang, (gx, gy, lx) => { if (!hit && grid[gy * N + gx] === ROCK && filter(lx)) hit = true; });
    return hit;
  }
  // 선체 아래 암반 제거, 제거한 칸 수 반환
  function carve(px, py, ang) {
    let n = 0;
    hullCells(px, py, ang, (gx, gy) => {
      const i = gy * N + gx;
      if (grid[i] !== ROCK) return;
      grid[i] = DUG; n++;
      paint(gx, gy);
      if (gx > 0) paint(gx - 1, gy); if (gx < N - 1) paint(gx + 1, gy);
      if (gy > 0) paint(gx, gy - 1); if (gy < N - 1) paint(gx, gy + 1);
    });
    if (n) dirty = true;
    return n;
  }

  // ---------- 그리기: 짧은 연필 ----------
  function drawPencil(c, p, d, sel, t) {
    const { tail, bodyEnd, tip, hw } = HULL;
    c.save(); c.translate(p.x, p.y); c.rotate(d.ang);
    // 몸통 (육각 연필 면 느낌의 3줄)
    c.fillStyle = '#c9a35b'; c.fillRect(tail, -hw, bodyEnd - tail, hw * 2);
    c.fillStyle = '#b08a45'; c.fillRect(tail, -hw / 3, bodyEnd - tail, hw * 2 / 3);
    c.fillStyle = '#7d8799'; c.fillRect(tail, -hw, 7, hw * 2);              // 꽁무니 쇠테
    // 드릴(뾰족한 앞부분): 깎인 나무 → 끝 심
    const lead = tip - 9;
    c.fillStyle = '#e6cf9f';
    c.beginPath(); c.moveTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.closePath(); c.fill();
    c.fillStyle = '#4a4f5a';
    const lw = hw * (tip - lead) / (tip - bodyEnd);
    c.beginPath(); c.moveTo(lead, -lw); c.lineTo(tip, 0); c.lineTo(lead, lw); c.closePath(); c.fill();
    // 회전 줄무늬: 굴착·선회 중이면 빠르게
    const spin = d.drilling || d.grinding ? 40 : d.state === 'go' ? 10 : 0;
    c.strokeStyle = 'rgba(80,60,30,0.55)'; c.lineWidth = 1.5;
    c.save();
    c.beginPath(); c.moveTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.closePath(); c.clip();
    const ph = (t * spin) % 8;
    for (let x = bodyEnd - 8 + ph; x < tip; x += 8) { c.beginPath(); c.moveTo(x, -hw); c.lineTo(x + 6, hw); c.stroke(); }
    c.restore();
    // 외곽선
    c.beginPath();
    c.moveTo(tail, -hw); c.lineTo(bodyEnd, -hw); c.lineTo(tip, 0); c.lineTo(bodyEnd, hw); c.lineTo(tail, hw); c.closePath();
    c.strokeStyle = sel ? '#fff' : 'rgba(0,0,0,0.5)'; c.lineWidth = sel ? 1.5 : 1; c.stroke();
    if (d.drilling || d.grinding) { // 드릴 끝 불꽃
      c.fillStyle = `rgba(255,200,120,${0.5 + 0.5 * Math.sin(t * 40)})`;
      c.beginPath(); c.arc(tip, 0, 3.5, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  // ---------- 사이드바 / 하단 바 ----------
  function buildSidebar(world, api) {
    const box = api.sideUI;
    box.innerHTML = `<div class="row"><span class="name">지형</span><span class="cnt" data-terrain></span></div>`;
    const row = document.createElement('div'); row.className = 'row';
    const regen = document.createElement('button'); regen.textContent = '지형 재생성 (새 시드)';
    regen.onclick = () => { seed = (Math.random() * 1e9) | 0; generate(world, api.params); world.stats.dug = 0; api.log(`지형 재생성 — 시드 ${seed}`); };
    row.append(regen); box.append(row);
  }

  function updateBottomBar(world, api) {
    const t = api.sideUI.querySelector('[data-terrain]');
    if (t) t.textContent = `암반 ${(world.stats.rockPct * 100).toFixed(1)}%`;
    const bar = api.bottomUI;
    const [id, d] = world.query('Drill')[0] || [];
    const sel = id && world.get(id, 'Selectable').sel;
    if (!sel) { if (barSig) { bar.hidden = true; bar.innerHTML = ''; barSig = ''; } return; }
    const st = d.grinding ? '<span class="rec">선회 중 (암반 갈아내는 중)</span>'
      : d.drilling ? '<span class="rec">굴착 중</span>'
      : d.state === 'turn' ? '선회 중' : d.state === 'go' ? '직진 중' : '대기';
    const deg = Math.round(((d.ang * 180 / Math.PI) % 360 + 360) % 360);
    const sig = [st, Math.round(deg / 5)].join('|');
    if (sig === barSig) return;
    barSig = sig; bar.hidden = false;
    bar.innerHTML = `<span class="uname">임페일러</span><span class="ustat">${st} · 드릴 방향 ${deg}°</span>`;
  }

  // ---------- 유틸 ----------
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
  // 부드러운 값 노이즈 0~1
  function valueNoise(s) {
    const h = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + s | 0;
      n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
    const sm = t => t * t * (3 - 2 * t);
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi);
      const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
  }
  NSandbox._td = { get grid() { return grid; }, N, CELL, HALF };
})();
