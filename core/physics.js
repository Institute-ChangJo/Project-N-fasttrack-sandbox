// 유닛 충돌(겹침 방지) — 원형 바디끼리 밀어내기.
// 대상: Pos + Body(r) + Solid{ mass }  (mass = Infinity 이면 밀리지 않는 고정체: 구조물 등)
// 공간 해시로 근처 개체만 검사하므로 개체 수가 늘어도 버틸 수 있음.
(function (g) {
  // gap: 유닛 사이에 항상 띄워 둘 여백(px). 0이면 테두리끼리 맞닿음
  function separation(world, { cell = 64, iterations = 4, gap = 3, ignore } = {}) {
    const rows = world.query('Solid', 'Pos', 'Body');
    for (let it = 0; it < iterations; it++) {
      const grid = new Map();
      for (const row of rows) {
        const p = row[2];
        const k = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell);
        (grid.get(k) || grid.set(k, []).get(k)).push(row);
      }
      for (const [idA, sA, pA, bA] of rows) {
        const cx = Math.floor(pA.x / cell), cy = Math.floor(pA.y / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const bucket = grid.get(gx + ',' + gy); if (!bucket) continue;
          for (const [idB, sB, pB, bB] of bucket) {
            if (idB <= idA) continue;                 // 쌍마다 한 번만
            if (ignore && ignore(world, idA, idB)) continue;
            let dx = pB.x - pA.x, dy = pB.y - pA.y;
            const min = bA.r + bB.r + gap, d2 = dx * dx + dy * dy;
            if (d2 >= min * min) continue;
            let d = Math.sqrt(d2);
            if (d < 1e-6) { const a = (idA * 2.399) % (Math.PI * 2); dx = Math.cos(a); dy = Math.sin(a); d = 1; }
            else { dx /= d; dy /= d; }
            const overlap = min - (d < 1e-6 ? 0 : d);
            const iA = sA.mass === Infinity ? 0 : 1 / sA.mass;
            const iB = sB.mass === Infinity ? 0 : 1 / sB.mass;
            const sum = iA + iB; if (sum === 0) continue;
            pA.x -= dx * overlap * (iA / sum); pA.y -= dy * overlap * (iA / sum);
            pB.x += dx * overlap * (iB / sum); pB.y += dy * overlap * (iB / sum);
          }
        }
      }
    }
  }

  // 그룹 이동 시 목적지를 겹치지 않게 나선형으로 분산 (가장 큰 유닛 기준 간격)
  function spreadTargets(center, radii) {
    const out = []; const placed = [];
    const order = radii.map((r, i) => i).sort((a, b) => radii[b] - radii[a]);
    for (const i of order) {
      const r = radii[i];
      let ang = 0, rad = 0, pos;
      for (let tries = 0; tries < 500; tries++) {
        pos = { x: center.x + Math.cos(ang) * rad, y: center.y + Math.sin(ang) * rad };
        if (placed.every(q => Math.hypot(q.x - pos.x, q.y - pos.y) >= q.r + r + 6)) break;
        ang += 0.9; rad += 1.5;
      }
      placed.push({ ...pos, r }); out[i] = pos;
    }
    return out;
  }

  g.NPhys = { separation, spreadTargets };
})(typeof window !== 'undefined' ? window : globalThis);
