// 최소 ECS 코어 — Unity DOTS 개념(Entity / Component / System)을 웹에서 흉내 낸 것.
// Entity = 정수 id, Component = 이름별 Map(id -> data), System = (world, dt) => void
(function (g) {
  class World {
    constructor() {
      this.nextId = 1;
      this.alive = new Set();
      this.stores = new Map();   // componentName -> Map<id, data>
      this.systems = [];         // { name, fn, enabled }
      this.time = 0;
      this.events = [];          // 프레임 단위 이벤트 큐 (로그/디버그용)
    }
    create(components = {}) {
      const id = this.nextId++;
      this.alive.add(id);
      for (const [k, v] of Object.entries(components)) this.add(id, k, v);
      return id;
    }
    destroy(id) {
      this.alive.delete(id);
      for (const s of this.stores.values()) s.delete(id);
    }
    add(id, name, data = {}) {
      if (!this.stores.has(name)) this.stores.set(name, new Map());
      this.stores.get(name).set(id, data);
      return data;
    }
    remove(id, name) { this.stores.get(name)?.delete(id); }
    get(id, name) { return this.stores.get(name)?.get(id); }
    has(id, name) { return !!this.stores.get(name)?.has(id); }
    // query('Position', 'Velocity') -> [[id, pos, vel], ...]
    query(...names) {
      const [first, ...rest] = names.map(n => this.stores.get(n) || new Map());
      const out = [];
      for (const [id, d0] of first) {
        const row = [id, d0];
        let ok = true;
        for (const s of rest) { const d = s.get(id); if (d === undefined) { ok = false; break; } row.push(d); }
        if (ok) out.push(row);
      }
      return out;
    }
    system(name, fn) { this.systems.push({ name, fn, enabled: true }); return this; }
    emit(type, payload) { this.events.push({ t: this.time, type, payload }); }
    step(dt) {
      this.time += dt;
      for (const s of this.systems) if (s.enabled) s.fn(this, dt);
    }
    count(name) { return this.stores.get(name)?.size || 0; }
  }
  g.NECS = { World };
})(typeof window !== 'undefined' ? window : globalThis);
