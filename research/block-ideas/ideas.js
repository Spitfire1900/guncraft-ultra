// One function per design idea: its rules, plus how a bot would use it.
// Voluntary bot behaviour is gated on actor.willing (see PROPENSITY in run.js).
'use strict';

module.exports = function (lab) {
  const GC = lab.GC;
  const { B, WEAPONS, W, L, GROUND: Y, dist3 } = GC;
  const HALF_L = L / 2;
  const brainOf = (g, a) => g.brains.find((b) => b.a === a);
  const hd = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
  const mid = (c) => ({ x: c[0] + 0.5, y: c[1], z: c[2] + 0.5 });
  const near = (cells, pos, n, r = 1e9) => cells
    .map((c) => ({ c, d: Math.hypot(c[0] + 0.5 - pos.x, c[1] - pos.y, c[2] + 0.5 - pos.z) }))
    .filter((o) => o.d < r).sort((p, q) => p.c[1] - q.c[1] || p.d - q.d).slice(0, n).map((o) => o.c);
  const chance = (br, perSec, dt) => br.rand() < perSec * dt;
  const free = (br) => br.a.willing && !br.task && lab.idle(br) && br.game.cube.carrier !== br.a &&
    br.goal.type !== 'plant' && br.goal.type !== 'defuse';
  const refill = (a, frac) => { for (const id in a.ammo) a.ammo[id] = Math.min(WEAPONS[id].ammo, a.ammo[id] + Math.ceil(WEAPONS[id].ammo * frac)); };
  const removeLaid = (g, pred) => {
    for (const [i, v] of lab.laid) if (pred(v, i)) lab.sys(() => g.world.set(...lab.cell(i), B.AIR));
  };

  const quickWall = () => lab.on('hurt', (g, v, att) => {
    if (!v.willing || g.cube.carrier === v || g.elapsed < (v.wallAt || 0) || v.blockCount() < 4 || dist3(v.pos, att.pos) <= 6) return;
    v.wallAt = g.elapsed + 4;
    v.coverAt = g.elapsed + 5;
    lab.stamp(g, v, lab.wallCells(v.pos, att.pos, 1.8));
  });

  const I = {};

  I.economy = () => {
    lab.on('death', (g, v) => { v.kept = Math.floor(v.preBlocks / 2); for (const m of GC.MATERIALS) v.blocks[m] = 0; });
    lab.on('spawn', (g, a) => lab.give(a, 16 + (a.kept || 0)));
    lab.on('broke', (g, a, x, y, z, id, tag) => { if (a.weapon === 'pickaxe' && tag !== 'incidental' && GC.BLOCKS[id].drop) lab.give(a, 2); });
    lab.on('blast', (g, owner, n) => lab.give(owner, Math.floor(n / 3)));
    lab.on('post', (br) => {
      const a = br.a;
      if (!a.willing || a.blockCount() < 12) return;
      const dry = a.weapons().find((id) => WEAPONS[id].ammo && a.ammo[id] <= WEAPONS[id].ammo * 0.25);
      if (dry && lab.spend(a, 12)) { a.ammo[dry] += Math.ceil(WEAPONS[dry].ammo / 4); a.cooldown = Math.max(a.cooldown, 1); }
    });
    quickWall();
  };

  I.stamp = () => {
    const STAMP = lab.addBlock('stamped brick', 0.15);
    GC.MATERIAL_BLOCK.planks = STAMP;
    lab.on('death', (g, v) => { v.meter = v.preBlocks; for (const m of GC.MATERIALS) v.blocks[m] = 0; });
    lab.on('spawn', (g, a) => lab.give(a, Math.max(24, a.meter || 0)));
    lab.on('broke', (g, a, x, y, z, id) => { a.blocks.dirt = a.blocks.stone = 0; if (id !== STAMP) lab.give(a, 2); });
    let next = 1;
    lab.on('tick', (g) => {
      if (g.elapsed < next) return;
      next++;
      for (const a of g.actors) if (a.alive) lab.give(a, 1);
      removeLaid(g, (v) => v.id === STAMP && g.elapsed - v.t > 40);
    });
    quickWall();
    lab.on('channel', (g, a) => {
      if (!a.willing || !a.input.interact || a.channel || g.cube.carrier !== a || !g.onPad(a)) return;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, a.team ? -1 : 1]]) {
        lab.stamp(g, a, lab.wallCells(a.pos, { x: a.pos.x + dx, z: a.pos.z + dz }, 2.2));
      }
    });
  };

  I.mortar = () => {
    lab.on('blast', (g, owner, n) => lab.give(owner, n));
    const shells = new Map();
    lab.on('tick', (g) => {
      for (const [i, t] of shells) if (g.elapsed > t) { shells.delete(i); if (lab.laid.has(i)) lab.sys(() => g.world.set(...lab.cell(i), B.AIR)); }
    });
    lab.on('post', (br) => {
      const a = br.a, t = br.target, g = br.game;
      if (!a.willing || !t || br.lostFor > 0.1 || a.blockCount() < 6 || a.cooldown > 0 || g.elapsed < (a.mortarAt || 0)) return;
      const gun = a.weapons().find((id) => WEAPONS[id].kind === 'ranged' && a.ammo[id]);
      const d = dist3(a.pos, t.pos);
      const carrier = g.cube.carrier === t;
      if (!gun || d < 8 || d > 40 || !(carrier || a.hp < 60 || g.cube.state === 'planted')) return;
      a.mortarAt = g.elapsed + 6;
      const ahead = carrier && Math.hypot(t.vel.x, t.vel.z) > 1;
      const cells = ahead
        ? lab.wallCells(t.pos, { x: t.pos.x + t.vel.x, z: t.pos.z + t.vel.z }, 3)
        : lab.wallCells(t.pos, a.pos, 2);
      let n = 0;
      for (const c of cells) if (lab.force(g, a, ...c)) { n++; shells.set(lab.idx(...c), g.elapsed + 15); }
      if (n) { a.ammo[gun]--; a.cooldown = WEAPONS[gun].cooldown; a.input.attack = false; }
    });
  };

  I.batter = () => {
    WEAPONS.batter = { name: 'batted block', kind: 'ranged', parts: [], dmg: 25, speed: 30, gravity: 14, count: 1, spread: 0.01, life: 2, head: 1 };
    lab.on('spawn', (g, a) => { a.blocks.dirt += 8; });
    lab.on('post', (br) => {
      const a = br.a, t = br.target, g = br.game;
      if (!a.willing || !t || br.lostFor > 0.1 || !a.blockCount() || g.elapsed < (a.batAt || 0)) return;
      if (a.weapons().some((id) => WEAPONS[id].kind === 'ranged' && a.ammo[id])) return;
      const d = dist3(a.pos, t.pos);
      if (d < 5 || d > 20) return;
      const e = a.eye(), c = t.center();
      const x = Math.floor(e.x + ((c.x - e.x) / d) * 1.3), y = Math.floor(e.y), z = Math.floor(e.z + ((c.z - e.z) / d) * 1.3);
      if (!lab.force(g, a, x, y, z)) return;
      a.batAt = g.elapsed + 0.8;
      lab.withTag('launch', () => g.world.set(x, y, z, B.AIR));
      const time = d / 30;
      const v = { x: c.x - e.x, y: c.y - e.y + 7 * time * time, z: c.z - e.z };
      const n = Math.hypot(v.x, v.y, v.z);
      g.projectiles.push({ id: g.nextId++, type: 'batter', owner: a, life: 2, pos: { ...e },
        vel: { x: (v.x / n) * 30, y: (v.y / n) * 30, z: (v.z / n) * 30 } });
    });
    lab.on('projEnd', (g, p, wall) => {
      if (p.type !== 'batter' || !wall) return;
      const x = wall.x + wall.nx, y = wall.y + wall.ny, z = wall.z + wall.nz;
      if (g.canPlace(x, y, z)) lab.sys(() => g.world.set(x, y, z, B.DIRT));
    });
  };

  I.spall = () => {
    lab.rangedBreach = true;
    const hurt = new Map();
    lab.on('removed', (g, x, y, z) => hurt.delete(lab.idx(x, y, z)));
    lab.on('projEnd', (g, p, wall, d) => {
      const w = WEAPONS[p.type];
      if (!wall || w.splash || !g.world.breakable(wall.x, wall.y, wall.z)) return;
      const i = lab.idx(wall.x, wall.y, wall.z);
      const dmg = (hurt.get(i) || 0) + w.dmg;
      if (dmg < GC.BLOCKS[wall.id].hardness * 60) { hurt.set(i, dmg); return; }
      const natural = !lab.laid.has(i);
      lab.withTag(p.aimed ? 'tactic' : 'incidental', () => g.breakBlock(p.owner, wall.x, wall.y, wall.z));
      if (!natural) return;
      const o = { x: wall.x + 0.5, y: wall.y + 0.5, z: wall.z + 0.5 };
      for (const a of g.actors) {
        if (a.team === p.owner.team || !a.alive) continue;
        const c = a.center(), r = dist3(o, c);
        if (r < 3 && (c.x - o.x) * d.x + (c.y - o.y) * d.y + (c.z - o.z) * d.z > r * 0.6) g.damage(a, 25, p.owner, 'spall');
      }
    });
  };

  I.collapse = () => {
    const sites = [];
    for (const [x0, z0] of [[19, 22], [38, 22], [28, 40]]) for (const m of [false, true]) {
      const z = (dz) => (m ? L - 1 - (z0 + dz) : z0 + dz);
      const slab = [], post = [];
      for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) slab.push([x0 + i, Y + 5, z(j)]);
      for (let y = Y + 1; y <= Y + 4; y++) post.push([x0 + 3, y, z(1)]);
      sites.push({ slab, post, x0, z0: Math.min(z(0), z(2)), brokenAt: null });
    }
    const raise = (w, s) => { for (const c of [...s.post, ...s.slab]) if (!w.solid(...c)) w.data[w.idx(...c)] = B.BRICK; };
    lab.on('gen', (w) => {
      for (const s of sites) {
        for (const [x, , z] of s.slab) for (let y = Y + 1; y <= Y + 8; y++) w.data[w.idx(x, y, z)] = B.AIR;
        raise(w, s);
      }
    });
    const pending = [];
    let breaker = null;
    lab.on('broke', (g, a) => { breaker = a; });
    lab.on('blast', (g, owner) => { breaker = owner; });
    const N = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const dirty = [];
    lab.on('removed', (g, x, y, z) => { if (y > Y && lab.tag !== 'knock') dirty.push([x, y, z]); });
    // A group of blocks falls if no face-connected path reaches ground level.
    const floating = (w, start) => {
      const seen = new Set([lab.idx(...start)]), stack = [start], out = [];
      while (stack.length) {
        const c = stack.pop();
        out.push(c);
        if (c[1] <= Y || out.length > 300) return null;
        for (const [dx, dy, dz] of N) {
          const n = [c[0] + dx, c[1] + dy, c[2] + dz];
          if (!w.inside(...n) || !w.solid(...n)) continue;
          const i = lab.idx(...n);
          if (!seen.has(i)) { seen.add(i); stack.push(n); }
        }
      }
      return out;
    };
    lab.on('tick', (g) => {
      const w = g.world, queued = new Set();
      for (const [x, y, z] of dirty.splice(0)) for (const [dx, dy, dz] of N) {
        const n = [x + dx, y + dy, z + dz];
        if (!w.inside(...n) || !w.solid(...n) || n[1] <= Y || queued.has(lab.idx(...n))) continue;
        const group = floating(w, n);
        if (!group) continue;
        for (const c of group) queued.add(lab.idx(...c));
        pending.push({ at: g.elapsed + 0.6, group, by: breaker });
      }
      for (let k = pending.length - 1; k >= 0; k--) {
        const p = pending[k];
        if (g.elapsed < p.at) continue;
        pending.splice(k, 1);
        const cells = p.group.filter((c) => w.solid(...c));
        for (const a of g.actors) {
          if (!a.alive) continue;
          const n = cells.filter((c) => Math.abs(c[0] + 0.5 - a.pos.x) < 0.8 && Math.abs(c[2] + 0.5 - a.pos.z) < 0.8 && c[1] > a.pos.y).length;
          if (n) g.damage(a, Math.min(100, n * 20), p.by, 'collapse');
        }
        lab.withTag('knock', () => { for (const c of cells) w.set(...c, B.AIR); });
        if (p.by) { lab.give(p.by, cells.length >> 1); if (cells.length >= 8) refill(p.by, 0.5); }
      }
      for (const s of sites) {
        if (!w.solid(...s.post[0]) || !w.solid(...s.post[1]) || !w.solid(...s.post[2])) {
          if (s.brokenAt === null) s.brokenAt = g.elapsed;
          else if (g.elapsed - s.brokenAt > 90) {
            for (const c of [...s.post, ...s.slab]) if (!w.solid(...c) && g.canPlace(...c)) lab.sys(() => w.set(...c, B.BRICK));
            s.brokenAt = null;
          }
        } else s.brokenAt = null;
      }
    });
    lab.on('take', (br, dt) => {
      if (!free(br) || !chance(br, 3, dt)) return false;
      const g = br.game, a = br.a;
      for (const s of sites) {
        if (hd(a.pos, mid(s.post[0])) > 16 || !s.post.every((c) => g.world.solid(...c))) continue;
        const victim = g.actors.some((e) => e.alive && e.team !== a.team && e.pos.y < Y + 5 &&
          e.pos.x > s.x0 - 0.5 && e.pos.x < s.x0 + 7.5 && e.pos.z > s.z0 - 0.5 && e.pos.z < s.z0 + 3.5);
        if (victim) lab.task(br, 'dig', [s.post[0]], 8);
      }
      return false;
    });
  };

  // Shared by forts, crater and the bundles: breakable team walls and a rebuild template.
  const template = [[], []];
  let wallsDone = false;
  const doorCells = new Set(); // doorways are never "holes" to repair
  const breakableWalls = () => {
    if (wallsDone) return;
    wallsDone = true;
    for (const id of [B.BLUE, B.RED]) Object.assign(GC.BLOCKS[id], { hardness: 2.5, drop: 'stone' });
    lab.on('gen', (w) => {
      for (const team of [0, 1]) {
        const mz = (z) => (team ? L - 1 - z : z);
        for (let x = 24; x <= 40; x++) for (let z = 2; z <= 8; z++) w.data[w.idx(x, Y, mz(z))] = B.BEDROCK;
        const t = (template[team] = []);
        const gate = (x) => x >= 31 && x <= 33;
        for (let y = Y + 1; y <= Y + 4; y++) {
          for (let x = 20; x <= 44; x++) if (!gate(x)) t.push([x, y, mz(18)]);
          if (y <= Y + 3) for (const x of [20, 44]) for (let z = 2; z <= 17; z++) t.push([x, y, mz(z)]);
        }
      }
    });
  };
  const repairTask = (br) => {
    const g = br.game, a = br.a;
    const missing = template[a.team].filter((c) => !g.world.solid(...c) && !doorCells.has(lab.idx(...c)));
    lab.task(br, 'build', near(missing, a.pos, 6, 14), 7);
  };
  const breachTask = (br) => {
    const g = br.game, a = br.a, w = g.world;
    const solid = template[1 - a.team].filter((c) => c[1] <= Y + 2 && w.breakable(...c));
    const [c] = near(solid.filter((s) => s[1] === Y + 1), a.pos, 1, 8);
    if (c) lab.task(br, 'dig', [[c[0], Y + 2, c[2]], c].filter((s) => w.solid(...s)), 9);
  };

  I.forts = () => {
    breakableWalls();
    const DOOR = [lab.addBlock('blue door', 2.5, 'planks'), lab.addBlock('red door', 2.5, 'planks')];
    const doors = [[], []];
    lab.on('gen', (w) => {
      for (const team of [0, 1]) {
        const mz = (z) => (team ? L - 1 - z : z);
        doors[team] = [];
        for (let y = Y + 1; y <= Y + 3; y++) {
          for (const x of [22, 23, 41, 42]) doors[team].push([x, y, mz(18)]);
          for (const x of [20, 44]) for (const z of [9, 10]) doors[team].push([x, y, mz(z)]);
        }
        for (const c of doors[team]) { w.data[w.idx(...c)] = DOOR[team]; doorCells.add(lab.idx(...c)); }
      }
    });
    // Own doors are not there while you move or plan a path.
    lab.on('open', (g, a, undo) => {
      const w = g.world, open = [];
      for (const c of doors[a.team]) { const i = w.idx(...c); if (w.data[i] === DOOR[a.team]) { w.data[i] = 0; open.push(i); } }
      undo.push(() => { for (const i of open) if (!w.data[i]) w.data[i] = DOOR[a.team]; });
    });
    const cracked = new Set();
    const isWall = (id) => id === B.BLUE || id === B.RED || DOOR.includes(id);
    lab.on('preblast', (g, at, r, restore) => {
      for (const t of template) for (const c of t) {
        const id = g.world.get(...c);
        if (!isWall(id) || Math.hypot(c[0] + 0.5 - at.x, c[1] + 0.5 - at.y, c[2] + 0.5 - at.z) > r) continue;
        const i = lab.idx(...c);
        if (!cracked.has(i)) { cracked.add(i); restore.push([...c, id]); }
      }
    });
    lab.on('death', (g, v) => { v.depot = Math.min(48, v.preBlocks); for (const m of GC.MATERIALS) v.blocks[m] = 0; });
    lab.on('spawn', (g, a) => { a.blocks.planks = Math.max(a.blocks.planks, a.depot || 0); });
    let next = 0.25;
    lab.on('tick', (g) => {
      if (g.elapsed < next) return;
      next += 0.25;
      for (const a of g.actors) if (a.alive && hd(a.pos, g.world.bases[a.team].pad) < 8 && a.blockCount() < 48) lab.give(a, 1);
    });
    lab.on('broke', (g, a, x, y, z, id) => {
      const enemy = id === (a.team ? B.BLUE : B.RED) || id === DOOR[1 - a.team];
      if (enemy && (a.wallN = (a.wallN || 0) + 1) % 6 === 0) for (const w in a.ammo) a.ammo[w]++;
    });
    lab.on('take', (br, dt) => {
      if (!free(br) || !chance(br, 1, dt)) return false;
      const g = br.game, a = br.a;
      if (br.role !== 'attacker' && a.blockCount() > 3 && !br.target && hd(a.pos, g.world.bases[a.team].pad) < 20) repairTask(br);
      else if (br.role !== 'defender' && br.goal.type !== 'loot') breachTask(br);
      return false;
    });
  };

  I.bunker = () => {
    const BUNKER = lab.addBlock('bunker brick', 1.5);
    let used = 0;
    lab.on('start', (g) => {
      const w = g.world, orig = w.isProtected.bind(w);
      w.isProtected = (x, y, z) => {
        for (const b of w.bases) if (Math.abs(x - Math.floor(b.pad.x)) <= 2 && Math.abs(z - Math.floor(b.pad.z)) <= 2 && y <= Y + 4) {
          return x === Math.floor(b.pad.x) && z === Math.floor(b.pad.z) && y === Y + 1;
        }
        return orig(x, y, z);
      };
      const canDefuse = g.canDefuse.bind(g);
      g.canDefuse = (a) => canDefuse(a) && w.lineOfSight(a.eye(), { x: g.cube.pos.x, y: g.cube.pos.y + 0.5, z: g.cube.pos.z });
    });
    lab.on('plant', (g, planter) => { used = 0; for (const a of g.actors) if (a.alive && a.team === planter.team) lab.give(a, 24); });
    lab.on('placed', (g, a, x, y, z) => {
      if (g.cube.state !== 'planted' || a.team !== g.cube.team || used >= 40 || dist3({ x: x + 0.5, y, z: z + 0.5 }, g.cube.pos) > 4) return;
      used++;
      lab.sys(() => g.world.set(x, y, z, BUNKER));
      lab.bump('placedSys', -1);
      lab.record(g, a, x, y, z);
    });
    let was = false;
    lab.on('tick', (g) => {
      const planted = g.cube.state === 'planted';
      if (was && !planted) removeLaid(g, (v) => v.id === BUNKER);
      was = planted;
    });
    const ring = (g) => {
      const px = Math.floor(g.cube.pos.x), py = Math.floor(g.cube.pos.y), pz = Math.floor(g.cube.pos.z), out = [];
      for (let dy = 0; dy <= 2; dy++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        if (dy < 2 && !dx && !dz) continue;
        out.push([px + dx, py + dy, pz + dz]);
      }
      return out;
    };
    lab.on('take', (br, dt) => {
      const g = br.game, a = br.a, c = g.cube;
      if (c.state !== 'planted') return false;
      if (c.team === a.team) {
        if (a.willing && !br.task && lab.idle(br) && a.blockCount() && chance(br, 4, dt)) {
          lab.task(br, 'build', ring(g).filter((s) => !g.world.solid(...s)).slice(0, 12), 10);
        }
        return false;
      }
      // Defender close to a bunkered cube: dig a sight line.
      if (br.goal.type !== 'defuse' || dist3(a.pos, c.pos) > 4.5 || g.canDefuse(a) || !lab.idle(br)) return false;
      const e = a.eye(), t = { x: c.pos.x, y: c.pos.y + 0.5, z: c.pos.z }, d = dist3(e, t);
      const hit = g.world.raycast(e.x, e.y, e.z, (t.x - e.x) / d, (t.y - e.y) / d, (t.z - e.z) / d, d);
      if (!hit || !g.world.breakable(hit.x, hit.y, hit.z)) return false;
      lab.clearInput(a.input);
      br.turnTo(Math.atan2(-(t.x - e.x), -(t.z - e.z)), Math.atan2(t.y - e.y, hd(e, t)), dt, 12);
      a.weapon = 'pickaxe';
      a.input.mineCell = [hit.x, hit.y, hit.z];
      a.digTag = 'tactic';
      return true;
    });
  };

  I.crater = () => {
    breakableWalls();
    GC.RULES.cubeReset = 25;
    let window = 0, victim = null;
    lab.on('detonate', (g, team) => {
      const at = g.targetPad(team);
      window = g.elapsed + 25;
      victim = 1 - team;
      lab.sys(() => {
        for (let x = Math.floor(at.x) - 8; x <= at.x + 8; x++) for (let y = Y - 3; y <= Y + 9; y++)
          for (let z = Math.floor(at.z) - 8; z <= at.z + 8; z++) {
            if (g.world.breakable(x, y, z) && Math.hypot(x + 0.5 - at.x, y + 0.5 - at.y, z + 0.5 - at.z) <= 8) g.world.set(x, y, z, B.AIR);
          }
        // the front and side walls go too
        for (const c of template[1 - team]) if (Math.abs(c[0] + 0.5 - at.x) < 6 && g.world.breakable(...c)) g.world.set(...c, B.AIR);
      });
    });
    lab.on('tick', (g) => {
      if (g.elapsed < window) for (const a of g.actors) if (a.alive && a.team === victim && hd(a.pos, g.world.bases[victim].pad) < 18) a.blocks.planks = 64;
    });
    lab.on('mining', (g, a, dt) => {
      if (g.elapsed < window && a.team === victim && hd(a.pos, g.world.bases[1 - victim].pad) < 18) {
        const m = a.mining;
        m.progress += (dt * 0.5) / GC.BLOCKS[g.world.get(m.x, m.y, m.z)].hardness || 0;
      }
    });
    lab.on('take', (br, dt) => {
      if (br.game.elapsed >= window || !free(br) || br.role === 'attacker' || !chance(br, 2, dt)) return false;
      if (br.a.team === victim) repairTask(br);
      else breachTask(br);
      return false;
    });
  };

  I.seams = () => {
    const SEAM = lab.addBlock('part seam', 0.8);
    let seams = [];
    lab.on('gen', (w) => {
      seams = [];
      const rand = GC.rng(99);
      while (seams.length < 60) {
        const x = 3 + Math.floor(rand() * (W - 6)), z = 22 + Math.floor(rand() * (HALF_L - 28));
        const y = w.surface(x, z);
        if (y < Y || y > Y + 3 || w.get(x, y, z) !== B.GRASS) continue;
        for (const sz of [z, L - 1 - z]) {
          const sy = w.surface(x, sz) + 1;
          w.data[w.idx(x, sy, sz)] = SEAM;
          seams.push({ c: [x, sy, sz], at: null });
        }
      }
    });
    lab.on('broke', (g, a, x, y, z, id) => { if (id === SEAM) a.shards = (a.shards || 0) + 1; });
    lab.on('death', (g, v) => { v.shards = Math.floor((v.shards || 0) / 2); });
    let next = 1;
    lab.on('tick', (g) => {
      if (g.elapsed < next) return;
      next++;
      for (const s of seams) {
        if (g.world.solid(...s.c)) { s.at = null; continue; }
        if (s.at === null) s.at = g.elapsed + 90;
        else if (g.elapsed > s.at && g.canPlace(...s.c)) lab.sys(() => g.world.set(...s.c, SEAM));
      }
      for (const a of g.actors) {
        if (!a.alive || !a.shards) continue;
        const wanted = ['rail', 'rocket', 'drill', 'hammer', 'crossbow', 'blunderbuss', 'bow', 'sword']
          .filter((w) => !a.has(w))
          .sort((p, q) => (a.partCount(q) - a.partCount(p)) || WEAPONS[p].parts.length - WEAPONS[q].parts.length)[0];
        if (!wanted) continue;
        const cost = { 2: 3, 3: 4, 4: 6 }[WEAPONS[wanted].parts.length];
        if (a.shards < cost) continue;
        a.shards -= cost;
        g.collect(a, { type: 'part', weapon: wanted, index: WEAPONS[wanted].parts.findIndex((_, i) => !a.parts.has(wanted + ':' + i)) });
      }
    });
    lab.on('take', (br, dt) => {
      if (!free(br) || br.target || !chance(br, 1.5, dt) || br.a.tier() >= 3) return false;
      const live = seams.filter((s) => br.game.world.solid(...s.c)).map((s) => s.c);
      lab.task(br, 'dig', near(live, br.a.pos, 1, 11), 9);
      return false;
    });
  };

  I.claims = () => {
    const sockets = [[16, Y + 1, HALF_L], [47, Y + 1, HALF_L]];
    const quarry = [];
    lab.on('gen', (w) => {
      quarry.length = 0;
      for (const [sx, , sz] of sockets) {
        for (let x = sx - 1; x <= sx + 1; x++) for (let z = sz - 2; z <= sz + 1; z++) for (let y = Y + 1; y <= Y + 8; y++) w.data[w.idx(x, y, z)] = 0;
        for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) for (let y = Y + 1; y <= Y + 2; y++) {
          const c = [sx - 2 + i, y, sz + 4 + j];
          w.data[w.idx(...c)] = B.DIRT;
          quarry.push(c);
        }
      }
    });
    const column = (s) => [0, 1, 2, 3, 4, 5].map((dy) => [s[0], s[1] + dy, s[2]]);
    const mastTeam = (s) => {
      const v = column(s).map((c) => lab.laid.get(lab.idx(...c)));
      return v.every((e) => e && e.team === v[0].team) ? v[0].team : null;
    };
    const ringOf = (s) => {
      const out = [], x = Math.floor(s.x), y = Math.floor(s.y), z = Math.floor(s.z);
      for (let dy = 0; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++)
        if (Math.max(Math.abs(dx), Math.abs(dz)) === 2) out.push([x + dx, y + dy, z + dz]);
      return out;
    };
    const countFor = (s, team) => ringOf(s).reduce((n, c) => n + (lab.laid.get(lab.idx(...c))?.team === team ? 1 : 0), 0);
    let next = 1, ticks = 0, regrow = 45;
    lab.on('start', (g) => {
      const wants = g.wants.bind(g);
      g.wants = (a, p) => !(p.spawner && p.spawner.claim != null && p.spawner.claim !== a.team) && wants(a, p);
      const collect = g.collect.bind(g);
      g.collect = (a, p) => { collect(a, p); if (p.spawner && p.spawner.claim === a.team) { lab.give(a, 8); p.spawner.quick = true; } };
    });
    lab.on('tick', (g) => {
      for (const s of g.spawners) if (s.quick && !s.pickup) { s.wait = Math.min(s.wait, 8); s.quick = false; }
      if (g.elapsed < next) return;
      next++; ticks++;
      const held = [0, 0];
      for (const s of g.spawners) {
        if (s.claim != null && countFor(s, s.claim) < 8) {
          const raider = g.closest(s, 6, (a) => a.team !== s.claim);
          if (raider) lab.give(raider, 16);
          s.claim = null;
        }
        if (s.claim != null) held[s.claim]++;
      }
      for (const s of g.spawners) for (const t of [0, 1]) if (s.claim == null && held[t] < 3 && countFor(s, t) >= 12) { s.claim = t; held[t]++; lab.bump('claims'); }
      for (const so of sockets) {
        const t = mastTeam(so);
        if (t === null || ticks % 5) continue;
        for (const a of g.actors) if (a.alive && a.team === t && hd(a.pos, mid(so)) < 20) for (const w in a.ammo) a.ammo[w] = Math.min(WEAPONS[w].ammo, a.ammo[w] + 1);
      }
      if (g.elapsed > regrow) { regrow += 45; for (const c of quarry) if (g.canPlace(...c)) lab.sys(() => g.world.set(...c, B.DIRT)); }
    });
    lab.on('take', (br, dt) => {
      const g = br.game, a = br.a;
      // A live mast shows you enemies around it.
      if (!br.target) for (const so of sockets) {
        if (mastTeam(so) !== a.team) continue;
        const e = g.actors.find((o) => o.alive && o.team !== a.team && hd(o.pos, mid(so)) < 20 && br.canSee(o, true));
        if (e) { br.target = e; br.seenFor = 0; br.lostFor = 0; }
      }
      if (!free(br) || br.target || br.role === 'defender' || !chance(br, 1.5, dt)) return false;
      for (const so of sockets) {
        if (hd(a.pos, mid(so)) > 24) continue;
        const t = mastTeam(so);
        if (t === a.team) continue;
        if (t !== null) { lab.task(br, 'dig', [so.slice()], 8); return false; }
        if (a.blockCount() >= 6) { lab.task(br, 'build', column(so).filter((c) => !g.world.solid(...c)), 12); return false; }
        lab.task(br, 'dig', near(quarry.filter((c) => g.world.solid(...c)), a.pos, 8), 10);
        return false;
      }
      for (const s of g.spawners) {
        if (hd(a.pos, s) > 10 || Math.abs(a.pos.y - s.y) > 2) continue;
        if (s.claim != null && s.claim !== a.team) {
          lab.task(br, 'dig', ringOf(s).filter((c) => lab.laid.get(lab.idx(...c))?.team === s.claim).slice(0, 6), 9);
          return false;
        }
        if (s.claim == null && a.blockCount() >= 6) {
          lab.task(br, 'build', ringOf(s).filter((c) => !g.world.solid(...c)).slice(0, 12 - countFor(s, a.team)), 10);
          return false;
        }
      }
      return false;
    });
  };

  I.miasma = () => {
    const SILT = lab.addBlock('silt', 0.15, 'dirt');
    const inZone = (p) => p.z > 30 && p.z < L - 30;
    const phase = (t) => { const k = t % 100; return t > 99 && k < 25 ? 'gas' : k > 85 ? 'warn' : null; };
    const rand = GC.rng(5);
    let was = null;
    lab.on('broke', (g, a, x, y, z, id) => { if (id === SILT) a.blocks.dirt = Math.min(64, a.blocks.dirt + 1); });
    lab.on('tick', (g, dt) => {
      const p = phase(g.elapsed);
      if (p === 'gas') for (const a of g.actors) if (a.alive && inZone(a.pos) && a.pos.y < Y + 3.9) g.damage(a, 8 * dt, null, 'gas');
      if (was === 'gas' && p !== 'gas') lab.sys(() => {
        for (let n = 0; n < 150; n++) {
          const x = 2 + Math.floor(rand() * (W - 4)), z = 31 + Math.floor(rand() * (L - 62));
          const y = g.world.surface(x, z) + 1;
          if (y < Y + 5 && g.canPlace(x, y, z)) g.world.set(x, y, z, SILT);
        }
      });
      was = p;
    });
    lab.on('take', (br) => {
      const g = br.game, a = br.a;
      if (!phase(g.elapsed) || !inZone(a.pos)) { a.perch = null; return false; }
      if (a.willing && (a.perch != null || a.blockCount() >= 3)) {
        if (a.perch == null) { if (!a.onGround) return false; a.perch = Y + 4; }
        if (a.pos.y < a.perch - 0.05) {
          if (!a.blockCount()) { a.perch = null; return false; }
          lab.pillar(br, a.perch);
          return true;
        }
        return false;
      }
      if (g.cube.carrier === a) return false;
      lab.clearInput(a.input);
      br.travel(1 / 30, { x: a.pos.x, y: Y + 1, z: a.pos.z < HALF_L ? 26 : L - 26 }, true);
      return true;
    });
    // On top of a pillar: fight from there, don't walk off.
    lab.on('post', (br) => {
      if (br.a.perch != null && br.a.pos.y >= br.a.perch - 0.05) { br.a.input.forward = br.a.input.strafe = 0; br.a.input.jump = false; br.a.input.mineCell = null; }
    });
    lab.on('death', (g, v) => { v.perch = null; });
  };

  I.squad = () => {
    const jobs = [[], []];
    const done = (g, job) => () => {
      if (job.paid) return;
      job.paid = true;
      lab.bump('jobsDone');
      for (const a of job.workers) if (a.alive) for (const w in a.ammo) a.ammo[w] = Math.min(WEAPONS[w].ammo, a.ammo[w] + 3);
    };
    let next = 2;
    lab.on('tick', (g) => {
      if (g.elapsed < next) return;
      next += 2;
      for (const team of [0, 1]) {
        jobs[team] = jobs[team].filter((j) => !j.paid && g.elapsed < j.until);
        if (jobs[team].length) continue;
        const mz = (z) => (team ? L - 1 - z : z);
        for (const gx of [22.5, 32.5, 42]) {
          const gate = { x: gx, y: Y + 1, z: mz(16) + 0.5 };
          if (g.actors.some((e) => e.alive && e.team !== team && hd(e.pos, gate) < 30)) {
            jobs[team].push({ kind: 'build', cells: lab.wallCells(gate, { x: gx, z: gate.z + (team ? -1 : 1) }, 0), pos: gate, workers: [], until: g.elapsed + 20 });
            break;
          }
        }
        // Breach order: cover someone is hiding behind.
        for (const br of g.brains) {
          if (br.a.team !== team || !br.a.alive || !br.target || br.lostFor < 0.3) continue;
          const e = br.a.eye(), c = br.target.center(), d = dist3(e, c);
          const hit = g.world.raycast(e.x, e.y, e.z, (c.x - e.x) / d, (c.y - e.y) / d, (c.z - e.z) / d, d);
          if (!hit || !g.world.breakable(hit.x, hit.y, hit.z) || hit.y <= Y) continue;
          const cells = [];
          for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
            const s = Math.abs(c.x - e.x) > Math.abs(c.z - e.z) ? [hit.x, hit.y + j, hit.z + i] : [hit.x + i, hit.y + j, hit.z];
            if (s[1] > Y && g.world.breakable(...s)) cells.push(s);
          }
          jobs[team].push({ kind: 'dig', cells, pos: mid([hit.x, hit.y, hit.z]), workers: [], until: g.elapsed + 12 });
          break;
        }
      }
    });
    lab.on('take', (br, dt) => {
      if (!free(br) || !chance(br, 2, dt)) return false;
      const a = br.a;
      for (const j of jobs[a.team]) {
        if (j.workers.length >= 2 || j.workers.includes(a) || hd(a.pos, j.pos) > 20 || (j.kind === 'build' && !a.blockCount())) continue;
        j.workers.push(a);
        lab.task(br, j.kind, j.cells, 10, { done: done(br.game, j) });
        a.onJob = br.task;
        break;
      }
      return false;
    });
    lab.on('mining', (g, a, dt) => {
      const br = brainOf(g, a);
      if (br && br.task && br.task === a.onJob) a.mining.progress += (dt * GC.DIFFICULTY[a.difficulty].digSpeed) / GC.BLOCKS[g.world.get(a.mining.x, a.mining.y, a.mining.z)].hardness || 0;
    });
  };

  // ------------------------------------------------------ bold brick-laying ideas

  I.foundation = () => {
    const ring = (pad) => {
      const x = Math.floor(pad.x), z = Math.floor(pad.z), out = [];
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === 2) out.push([x + dx, Y + 1, z + dz]);
      return out;
    };
    const standing = (g, pad) => ring(pad).filter((c) => g.world.solid(...c)).length;
    lab.on('start', (g) => {
      const w = g.world, prev = w.isProtected.bind(w);
      const open = new Set(w.bases.flatMap((b) => ring(b.pad).map((c) => lab.idx(...c))));
      w.isProtected = (x, y, z) => !open.has(lab.idx(x, y, z)) && prev(x, y, z);
    });
    let holder = null;
    const hod = (a) => { if (a.blockCount() < 12) lab.give(a, 12 - a.blockCount()); };
    lab.on('tick', (g) => {
      const c = g.cube, team = c.carrier ? c.carrier.team : null;
      if (team !== null && team !== holder) for (const a of g.actors) if (a.alive && a.team === team) hod(a);
      holder = team;
    });
    lab.on('spawn', (g, a) => { if (g.cube && g.cube.carrier && g.cube.carrier.team === a.team) hod(a); });
    lab.on('channel', (g, a) => {
      if (g.cube.carrier === a && a.input.interact && standing(g, g.targetPad(a.team)) < 8) { a.input.interact = false; lab.bump('plantBlocked'); }
    });
    lab.on('detonate', (g, team) => {
      lab.sys(() => { for (const c of ring(g.targetPad(team))) if (g.world.breakable(...c)) g.world.set(...c, B.AIR); });
    });
    lab.on('take', (br, dt) => {
      const g = br.game, a = br.a, c = g.cube;
      if (c.carrier && c.carrier.team === a.team) {
        const pad = g.targetPad(a.team);
        if (br.task || !a.blockCount() || hd(a.pos, pad) > 14 || standing(g, pad) >= 10 || !lab.idle(br)) return false;
        lab.task(br, 'build', near(ring(pad).filter((s) => !g.world.solid(...s)), a.pos, 4), 8, { force: true });
      } else if (free(br) && !br.target && chance(br, 2, dt)) {
        const mine = g.world.bases[a.team].pad;
        if (hd(a.pos, mine) < 16 && standing(g, mine) > 0) lab.task(br, 'dig', near(ring(mine).filter((s) => g.world.breakable(...s)), a.pos, 4), 8);
      }
      return false;
    });
  };

  I.rest = () => {
    lab.on('spawn', (g, a) => { if (a.blockCount() < 12) lab.give(a, 12 - a.blockCount()); });
    const nest = (a) => {
      const x = Math.floor(a.pos.x), y = Math.floor(a.pos.y + 0.1), z = Math.floor(a.pos.z), out = [];
      for (let dy = 0; dy <= 1; dy++) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) out.push([x + dx, y + dy, z + dz]);
      return out;
    };
    const walls = (a) => nest(a).filter((c) => lab.laid.get(lab.idx(...c))?.team === a.team).length;
    lab.on('tick', (g, dt) => {
      for (const a of g.actors) if (a.alive && a.hp < 100 && walls(a) >= 3) a.hp = Math.min(100, a.hp + 20 * dt);
    });
    lab.on('take', (br) => {
      const g = br.game, a = br.a;
      if (g.elapsed < (a.restUntil || 0)) {
        if (a.hp >= 95 || !lab.idle(br)) { a.restUntil = 0; return false; }
        const i = a.input;
        lab.clearInput(i);
        const t = br.target;
        if (t && br.lostFor < 0.1) { br.fight(1 / 30, t, dist3(a.pos, t.pos), true); i.forward = i.strafe = 0; i.jump = false; i.mineCell = null; }
        return true;
      }
      if (!a.willing || a.hp > 65 || a.blockCount() < 3 || !a.onGround || g.elapsed < (a.nestAt || 0) || g.cube.carrier === a || !lab.idle(br) || br.goal.type === 'defuse') return false;
      a.nestAt = g.elapsed + 12;
      const toward = br.target ? br.target.pos : g.targetPad(a.team);
      const cells = nest(a).sort((p, q) => hd(mid(p), toward) - hd(mid(q), toward)).slice(0, 6);
      for (const c of cells) { a.placeCooldown = 0; g.placeBlock(a, ...c); }
      a.cooldown = Math.max(a.cooldown, 1);
      if (walls(a) >= 3) a.restUntil = g.elapsed + 4;
      return false;
    });
  };

  I.highground = () => {
    lab.on('spawn', (g, a) => { if (a.blockCount() < 12) lab.give(a, 12 - a.blockCount()); });
    lab.on('dmg', (g, v, amount, att) => {
      const below = lab.laid.get(lab.idx(Math.floor(att.pos.x), Math.floor(att.pos.y - 0.05), Math.floor(att.pos.z)));
      return below && below.team === att.team && att.pos.y >= Y + 3 ? amount * 1.3 : amount;
    });
    lab.on('death', (g, v) => { v.perchUntil = 0; });
    lab.on('take', (br) => {
      const g = br.game, a = br.a, t = br.target;
      if (g.elapsed < (a.climbUntil || 0)) {
        if (a.pos.y >= a.climbTo - 0.05 || !a.blockCount()) { a.climbUntil = 0; a.perchUntil = g.elapsed + 5; return false; }
        lab.pillar(br, a.climbTo);
        return true;
      }
      if (!a.willing || !t || br.lostFor > 0.2 || g.cube.carrier === a || br.goal.type === 'defuse' || g.elapsed < (a.perchAt || 0)) return false;
      if (a.blockCount() < 2 || !a.onGround || dist3(a.pos, t.pos) < 12 || !a.weapons().some((id) => WEAPONS[id].kind === 'ranged' && a.ammo[id])) return false;
      a.perchAt = g.elapsed + 10;
      a.climbUntil = g.elapsed + 2.5;
      a.climbTo = Math.floor(a.pos.y + 0.1) + 2;
      return false;
    });
    lab.on('post', (br) => {
      if (br.game.elapsed < (br.a.perchUntil || 0) && br.target) { br.a.input.forward = br.a.input.strafe = 0; br.a.input.jump = false; br.a.input.mineCell = null; }
    });
  };

  return I;
};
