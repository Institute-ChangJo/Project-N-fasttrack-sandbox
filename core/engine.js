// 샌드박스 엔진 — 루프, 입력, 카메라, 파라미터 패널, 씬 전환.
// 씬은 NSandbox.register({ id, title, desc, params, setup(world, ctx), draw(ctx2d, world, ctx) })
(function (g) {
  const scenes = [];
  const FIXED_DT = 1 / 60;

  const state = {
    scene: null, world: null, paused: false, speed: 1,
    params: {}, acc: 0, last: 0,
    cam: { x: 0, y: 0, zoom: 1 },
    mouse: { sx: 0, sy: 0, x: 0, y: 0, down: false, button: 0, dragStart: null },
    keys: new Set(),
  };

  let canvas, c2d, ui = {};

  function register(scene) { scenes.push(scene); }

  // ---------- 좌표 ----------
  function screenToWorld(sx, sy) {
    return { x: (sx - canvas.width / 2) / state.cam.zoom + state.cam.x,
             y: (sy - canvas.height / 2) / state.cam.zoom + state.cam.y };
  }

  // ---------- 씬 로드 ----------
  function loadScene(id) {
    state.scene?.teardown?.(state.world, api);
    ui.sideUI.innerHTML = ''; ui.bottomUI.innerHTML = ''; ui.bottomUI.hidden = true; ui.leftUI.innerHTML = '';
    const scene = scenes.find(s => s.id === id) || scenes[0];
    state.scene = scene;
    state.world = new NECS.World();
    state.cam = { x: 0, y: 0, zoom: 1 };
    // 파라미터 기본값 (이전 값 유지하려면 keepParams)
    state.params = {};
    for (const [k, p] of Object.entries(scene.params || {})) state.params[k] = p.value;
    ui.title.textContent = scene.title;
    ui.desc.innerHTML = scene.desc || '';
    buildParamPanel(scene);
    ui.log.innerHTML = '';
    scene.setup?.(state.world, api);
    location.hash = scene.id;
    ui.select.value = scene.id;
  }

  // 사이드바 페이지. params 항목에 page(탭 이름)·section(소제목)을 적으면 사이드바가 탭으로 나뉜다.
  // 첫 탭(scene.infoPage, 기본 '설명')은 씬 설명 + 씬 전용 UI(sideUI), 나머지 탭은 해당 page의 파라미터.
  function buildParamPanel(scene) {
    ui.params.innerHTML = ''; ui.tabs.innerHTML = '';
    const entries = Object.entries(scene.params || {});
    const pages = [...new Set(entries.map(([, p]) => p.page).filter(Boolean))];
    const info = scene.infoPage || '설명';
    const all = pages.length ? [info, ...pages] : [];
    ui.tabs.hidden = !all.length;
    if (all.length && !all.includes(state.paramPage)) state.paramPage = info;
    const render = () => {
      ui.params.innerHTML = '';
      const onInfo = !all.length || state.paramPage === info;
      ui.descSection.style.display = onInfo ? '' : 'none';
      ui.sideUI.style.display = onInfo ? '' : 'none';
      ui.params.style.display = !all.length || !onInfo ? '' : 'none';
      if (all.length) {
        ui.tabs.innerHTML = '';
        for (const pg of all) {
          const b = document.createElement('button'); b.textContent = pg;
          if (pg === state.paramPage) b.className = 'active';
          b.onclick = () => { state.paramPage = pg; render(); ui.pages.scrollTop = 0; };
          ui.tabs.append(b);
        }
      }
      let section = null;
      for (const [key, p] of entries) {
        if (all.length && p.page !== state.paramPage) continue;
        if (p.section && p.section !== section) {
          section = p.section;
          const h = document.createElement('div'); h.className = 'param-section'; h.textContent = section; ui.params.append(h);
        }
        ui.params.append(paramRow(key, p));
      }
    };
    render();
  }
  function paramRow(key, p) {
    const row = document.createElement('label');
    row.className = 'param';
    const name = document.createElement('span');
    name.textContent = p.label || key;
    const val = document.createElement('b');
    const cur = state.params[key];
    let input;
    if (typeof p.value === 'boolean') {
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = cur;
      input.onchange = () => { state.params[key] = input.checked; p.onChange?.(input.checked, api); };
      val.textContent = '';
    } else {
      input = document.createElement('input'); input.type = 'range';
      input.min = p.min ?? 0; input.max = p.max ?? 100; input.step = p.step ?? 1; input.value = cur;
      val.textContent = cur;
      input.oninput = () => {
        const v = parseFloat(input.value); state.params[key] = v; val.textContent = v;
        p.onChange?.(v, api);
      };
    }
    row.append(name, val, input);
    return row;
  }

  // ---------- 씬에 넘기는 API ----------
  const api = {
    get params() { return state.params; },
    get mouse() { return state.mouse; },
    get cam() { return state.cam; },
    keys: state.keys,
    get sideUI() { return ui.sideUI; },     // 사이드바의 씬 전용 영역 (버튼, 카운터 등)
    get bottomUI() { return ui.bottomUI; }, // 화면 하단 바 (선택 유닛 정보 등)
    get leftUI() { return ui.leftUI; },     // 화면 왼쪽 세로 도구 막대 (커서 모드 아이콘 등)
    log(msg, cls = '') {
      const line = document.createElement('div');
      line.className = 'logline ' + cls;
      line.textContent = `[${state.world.time.toFixed(1)}s] ${msg}`;
      ui.log.prepend(line);
      while (ui.log.childElementCount > 200) ui.log.lastChild.remove();
    },
    reset() { loadScene(state.scene.id); },
  };

  // ---------- 루프 ----------
  function frame(now) {
    const real = Math.min(0.1, (now - state.last) / 1000 || 0);
    state.last = now;
    if (!state.paused) {
      state.acc += real * state.speed;
      let n = 0;
      while (state.acc >= FIXED_DT && n++ < 240) { state.world.step(FIXED_DT); state.acc -= FIXED_DT; }
    }
    render();
    requestAnimationFrame(frame);
  }

  function render() {
    const { width: w, height: h } = canvas;
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    c2d.fillStyle = '#0b0d12'; c2d.fillRect(0, 0, w, h);
    c2d.setTransform(state.cam.zoom, 0, 0, state.cam.zoom,
      w / 2 - state.cam.x * state.cam.zoom, h / 2 - state.cam.y * state.cam.zoom);
    drawGrid(w, h);
    state.scene.draw?.(c2d, state.world, api);
    // 드래그 박스
    const m = state.mouse;
    if (m.down && m.button === 0 && m.dragStart) {
      c2d.strokeStyle = '#7fd1ff'; c2d.lineWidth = 1 / state.cam.zoom; c2d.setLineDash([4, 4]);
      c2d.strokeRect(m.dragStart.x, m.dragStart.y, m.x - m.dragStart.x, m.y - m.dragStart.y);
      c2d.setLineDash([]);
    }
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    state.scene.drawHUD?.(c2d, state.world, api);
    ui.stats.textContent =
      `t=${state.world.time.toFixed(1)}s  x${state.speed}${state.paused ? ' (일시정지)' : ''}  ` +
      `entities=${state.world.alive.size}`;
  }

  function drawGrid(w, h) {
    const z = state.cam.zoom, step = 50;
    const tl = screenToWorld(0, 0), br = screenToWorld(w, h);
    c2d.strokeStyle = '#161a22'; c2d.lineWidth = 1 / z;
    c2d.beginPath();
    for (let x = Math.floor(tl.x / step) * step; x < br.x; x += step) { c2d.moveTo(x, tl.y); c2d.lineTo(x, br.y); }
    for (let y = Math.floor(tl.y / step) * step; y < br.y; y += step) { c2d.moveTo(tl.x, y); c2d.lineTo(br.x, y); }
    c2d.stroke();
  }

  // ---------- 입력 ----------
  function bindInput() {
    const upd = e => {
      const r = canvas.getBoundingClientRect();
      state.mouse.sx = (e.clientX - r.left) * (canvas.width / r.width);
      state.mouse.sy = (e.clientY - r.top) * (canvas.height / r.height);
      const wp = screenToWorld(state.mouse.sx, state.mouse.sy);
      state.mouse.x = wp.x; state.mouse.y = wp.y;
    };
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mousedown', e => {
      upd(e); state.mouse.down = true; state.mouse.button = e.button;
      state.mouse.dragStart = { x: state.mouse.x, y: state.mouse.y };
      state.scene.onMouseDown?.(state.world, api, e);
    });
    window.addEventListener('mousemove', e => {
      upd(e);
      if (state.mouse.down && state.mouse.button === 1) { // 휠 드래그 = 패닝
        state.cam.x -= e.movementX / state.cam.zoom; state.cam.y -= e.movementY / state.cam.zoom;
      }
      state.scene.onMouseMove?.(state.world, api, e);
    });
    window.addEventListener('mouseup', e => {
      if (!state.mouse.down) return;
      upd(e);
      state.scene.onMouseUp?.(state.world, api, e, state.mouse.dragStart);
      state.mouse.down = false; state.mouse.dragStart = null;
    });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const before = screenToWorld(state.mouse.sx, state.mouse.sy);
      state.cam.zoom = Math.max(0.2, Math.min(4, state.cam.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
      const after = screenToWorld(state.mouse.sx, state.mouse.sy);
      state.cam.x += before.x - after.x; state.cam.y += before.y - after.y;
    }, { passive: false });
    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
      state.keys.add(e.key.toLowerCase());
      if (e.code === 'Space') { state.paused = !state.paused; e.preventDefault(); }
      if (e.key === '1') state.speed = 1;
      if (e.key === '2') state.speed = 2;
      if (e.key === '3') state.speed = 4;
      if (e.key === '0') state.speed = 0.25;
      if (e.key.toLowerCase() === 'r' && e.ctrlKey === false) api.reset();
      state.scene.onKey?.(state.world, api, e);
    });
    window.addEventListener('keyup', e => state.keys.delete(e.key.toLowerCase()));
    // WASD 카메라 이동
    setInterval(() => {
      const s = 8 / state.cam.zoom, k = state.keys;
      if (k.has('w')) state.cam.y -= s; if (k.has('s')) state.cam.y += s;
      if (k.has('a')) state.cam.x -= s; if (k.has('d')) state.cam.x += s;
    }, 16);
  }

  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.floor(r.width); canvas.height = Math.floor(r.height);
  }

  function boot() {
    canvas = document.getElementById('view');
    c2d = canvas.getContext('2d');
    ui = {
      title: document.getElementById('scene-title'), desc: document.getElementById('scene-desc'),
      params: document.getElementById('params'), log: document.getElementById('log'),
      stats: document.getElementById('stats'), select: document.getElementById('scene-select'),
      sideUI: document.getElementById('scene-ui'), bottomUI: document.getElementById('bottom-bar'),
      leftUI: document.getElementById('left-bar'),
    };
    // index.html은 Pages에 캐시되므로, 새로 생긴 UI 요소와 스타일은 여기서 만든다
    // 사이드바: 헤더 → 탭 → 페이지 영역(설명·씬 UI·파라미터, 스크롤) → 로그
    ui.descSection = ui.desc.parentElement;
    ui.tabs = document.createElement('div'); ui.tabs.id = 'side-tabs'; ui.tabs.className = 'param-tabs';
    ui.pages = document.createElement('div'); ui.pages.id = 'side-pages';
    const header = ui.select.parentElement;
    header.after(ui.tabs); ui.tabs.after(ui.pages);
    ui.pages.append(ui.descSection, ui.sideUI, ui.params);
    if (!ui.leftUI) {
      ui.leftUI = document.createElement('div'); ui.leftUI.id = 'left-bar';
      document.getElementById('stage').append(ui.leftUI);
    }
    if (!document.getElementById('engine-style')) {
      const st = document.createElement('style'); st.id = 'engine-style';
      st.textContent = `
        #side-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; padding: 8px 12px; border-bottom: 1px solid #1c212b; }
        #side-tabs[hidden] { display: none; }
        #side-tabs button { padding: 5px 2px; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #side-tabs button.active { background: #24324a; border-color: #7fd1ff; color: #fff; }
        #side-pages { flex: 1; min-height: 0; overflow: auto; }
        #side-pages > section:last-child { border-bottom: 0; }
        #log { flex: 0 0 18vh; border-top: 1px solid #1c212b; }
        .param-section { margin: 12px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #222a36; color: #f1d9a6; font-weight: 600; font-size: 12px; }
        .param-section:first-child { margin-top: 0; }
        #left-bar { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 6px;
          padding: 6px; background: rgba(13,15,20,.85); border: 1px solid #2a3140; border-radius: 8px; }
        #left-bar:empty { display: none; }
        #left-bar .tool { width: 52px; padding: 4px 0 2px; display: flex; flex-direction: column; align-items: center; gap: 1px;
          font-size: 10px; line-height: 1.2; color: #97a1b3; }
        #left-bar .tool svg { width: 30px; height: 30px; }
        #left-bar .tool.active { background: #24324a; border-color: #7fd1ff; color: #fff; }
        #left-bar .tool .n { color: #7fd1ff; font-variant-numeric: tabular-nums; }
        `;
      document.head.append(st);
    }
    for (const s of scenes) {
      const o = document.createElement('option'); o.value = s.id; o.textContent = s.title; ui.select.append(o);
    }
    ui.select.onchange = () => loadScene(ui.select.value);
    document.getElementById('btn-reset').onclick = () => api.reset();
    window.addEventListener('resize', resize); resize();
    bindInput();
    loadScene(location.hash.slice(1));
    requestAnimationFrame(t => { state.last = t; frame(t); });
  }

  // 디버그용: 콘솔에서 NSandbox.world 로 현재 월드 확인
  g.NSandbox = { register, boot, FIXED_DT, get world() { return state.world; }, state };
})(window);
