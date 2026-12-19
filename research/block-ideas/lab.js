// Experiment harness: loads the real sim and patches hooks into it in memory.
// Nothing under js/ is modified.
'use strict';
const path = require('path');
for (const f of ['config', 'world', 'nav', 'game', 'bot']) require(path.join(__dirname, '../../js/sim', f + '.js'));
const GC = globalThis.GC;
const { W, L, H, B, WEAPONS } = GC;

const lab = {
  GC, S: {}, hooks: {}, laid: new Map(), tag: null, P: 1, rangedBreach: false, game: null,
  on(name, fn) { (this.hooks[name] = this.hooks[name] || []).push(fn); },
  run(name, ...args) { for (const f of this.hooks[name] || []) f(...args); },
  any(name, ...args) { for (const f of this.hooks[name] || []) if (f(...args)) return true; return false; },
  bump(k, n = 1) { this.S[k] = (this.S[k] || 0) + n; },
  idx: (x, y, z) => x + W * (z + L * y),
  cell: (i) => [i % W, Math.floor(i / (W * L)), Math.floor(i / W) % L],
  addBlock(name, hardness, drop) { GC.BLOCKS.push({ name, hardness, drop }); return GC.BLOCKS.length - 1; },
  withTag(tag, fn) {
    const prev = this.tag; this.tag = tag;
    try { return fn(); } finally { this.tag = prev; }
  },
  sys(fn) { return this.withTag('sys', fn); },
  give(a, n) { a.blocks.planks = Math.min(GC.MAX_STACK, a.blocks.planks + n); },
  spend(a, n) {
    if (a.blockCount() < n) return false;
    for (const m of GC.MATERIALS) { const k = Math.min(n, a.blocks[m]); a.blocks[m] -= k; n -= k; }
    return true;
  },
  record(g, a, x, y, z) {
    this.laid.set(this.idx(x, y, z), { team: a.team, owner: a, t: g.elapsed, id: g.world.get(x, y, z) });
    a.lifeLaid = true;
  },
  /** Place one block at any distance (mortar, batted blocks). */
  force(g, a, x, y, z) {
    if (!g.canPlace(x, y, z)) return false;
    const m = GC.MATERIALS.find((k) => a.blocks[k] > 0);
    if (!m) return false;
    a.blocks[m]--;
    g.world.set(x, y, z, GC.MATERIAL_BLOCK[m]);
    this.record(g, a, x, y, z);
    this.run('placed', g, a, x, y, z);
    return true;
  },
  wallCells(from, toward, dist, width = 3, height = 2) {
    const dx = toward.x - from.x, dz = toward.z - from.z, d = Math.hypot(dx, dz) || 1;
    const alongX = Math.abs(dz) > Math.abs(dx);
    const bx = Math.floor(from.x + (dx / d) * dist), bz = Math.floor(from.z + (dz / d) * dist), by = Math.floor(from.y + 0.1);
    const out = [];
    for (let j = 0; j < height; j++)
      for (let i = -(width >> 1); i <= (width >> 1); i++) out.push([bx + (alongX ? i : 0), by + j, bz + (alongX ? 0 : i)]);
    return out;
  },
  /** One gesture, whole shape. */
  stamp(g, a, cells) {
    let n = 0;
    for (const c of cells) { a.placeCooldown = 0; if (g.placeBlock(a, ...c)) n++; }
    if (n) a.cooldown = Math.max(a.cooldown, 0.5);
    return n;
  },
  idle(br) { return !(br.target && br.lostFor < 0.4 && GC.dist3(br.a.pos, br.target.pos) < 7); },
  /** Voluntary job: dig or build a list of cells, walking to them if needed. */
  task(br, kind, cells, secs = 8, opts = {}) {
    if (!cells.length) return;
    br.task = Object.assign({ kind, cells: cells.slice(), until: br.game.elapsed + secs, fail: 0 }, opts);
  },
  clearInput(inp) { inp.forward = inp.strafe = 0; inp.jump = inp.attack = inp.interact = false; inp.mineCell = null; },
  runTask(br, dt) {
    const t = br.task, a = br.a, g = br.game, w = g.world;
    if (!t) return false;
    const objective = br.goal && (br.goal.type === 'plant' || br.goal.type === 'defuse');
    if (g.elapsed > t.until || !this.idle(br) || (!t.force && (objective || g.cube.carrier === a)) ||
      (t.kind === 'build' && !a.blockCount())) { br.task = null; return false; }
    t.cells = t.cells.filter((c) => (t.kind === 'dig' ? w.breakable(...c) : !w.solid(...c) && w.inside(...c)));
    if (!t.cells.length) { br.task = null; if (t.done) t.done(); return false; }
    const c = t.cells[0];
    const mid = { x: c[0] + 0.5, y: c[1] + 0.5, z: c[2] + 0.5 };
    const eye = a.eye(), d = GC.dist3(eye, mid);
    this.clearInput(a.input);
    if (d <= 4.8) {
      br.turnTo(Math.atan2(-(mid.x - eye.x), -(mid.z - eye.z)), Math.atan2(mid.y - eye.y, Math.hypot(mid.x - eye.x, mid.z - eye.z)), dt, 12);
      if (t.kind === 'dig') { a.weapon = 'pickaxe'; a.input.mineCell = c; a.digTag = 'tactic'; }
      else if (a.placeCooldown <= 0 && !g.placeBlock(a, ...c)) {
        // blocked (often by ourselves): step back and try another cell
        br.steer(a.pos.x - mid.x, a.pos.z - mid.z);
        t.cells.push(t.cells.shift());
        if (++t.fail > 12) br.task = null;
      }
    } else br.travel(dt, { x: mid.x, y: a.pos.y, z: mid.z }, true);
    return true;
  },
  /** Jump and lay a brick underfoot until feet reach topY. */
  pillar(br, topY) {
    const a = br.a, g = br.game, inp = a.input;
    const cx = Math.floor(a.pos.x), cz = Math.floor(a.pos.z);
    this.clearInput(inp);
    br.steer(cx + 0.5 - a.pos.x, cz + 0.5 - a.pos.z);
    if (Math.hypot(cx + 0.5 - a.pos.x, cz + 0.5 - a.pos.z) < 0.15) inp.forward = inp.strafe = 0;
    if (a.pos.y < topY - 0.05) {
      if (a.onGround) inp.jump = true;
      const y = Math.floor(a.pos.y) - 1;
      if (!a.onGround && !g.world.solid(cx, y, cz)) g.placeBlock(a, cx, y, cz);
    }
  },
};

// ------------------------------------------------------------------ patches

const G = GC.Game.prototype, Bt = GC.Bot.prototype;
const wrap = (proto, name, make) => { const orig = proto[name]; proto[name] = make(orig); };

const generate = GC.World.prototype.generate;
GC.World.prototype.generate = function () { generate.call(this); lab.run('gen', this); };

wrap(G, 'spawn', (orig) => function (a, slot) {
  orig.call(this, a, slot);
  a.willing = this.rand() < lab.P;
  a.lifeLaid = false;
  lab.run('spawn', this, a);
});

wrap(G, 'kill', (orig) => function (v, att, cause) {
  v.preBlocks = v.blockCount();
  lab.bump('lives');
  if (v.lifeLaid) lab.bump('buildingLives');
  lab.run('death', this, v);
  orig.call(this, v, att, cause);
});

wrap(G, 'damage', (orig) => function (v, amount, att, cause) {
  if (att && att !== v) for (const f of lab.hooks.dmg || []) amount = f(this, v, amount, att);
  const hit = orig.call(this, v, amount, att, cause);
  if (hit && v.alive && att && att !== v) lab.run('hurt', this, v, att, cause);
  return hit;
});

wrap(G, 'breakBlock', (orig) => function (a, x, y, z) {
  const id = this.world.get(x, y, z);
  const tag = lab.tag;
  orig.call(this, a, x, y, z);
  lab.run('broke', this, a, x, y, z, id, tag);
});

wrap(G, 'placeBlock', (orig) => function (a, x, y, z) {
  const ok = orig.call(this, a, x, y, z);
  if (ok) { lab.record(this, a, x, y, z); lab.run('placed', this, a, x, y, z); }
  return ok;
});

wrap(G, 'fire', (orig) => function (a, w, id) {
  const n = this.projectiles.length;
  orig.call(this, a, w, id);
  for (let i = n; i < this.projectiles.length; i++) this.projectiles[i].aimed = a.aimBlock;
});

wrap(G, 'explode', (orig) => function (at, splash, blast, dmg, owner, cause) {
  const restore = [];
  lab.run('preblast', this, at, blast, restore);
  const before = (lab.blasted = []);
  lab.withTag(lab.curProj && lab.curProj.aimed ? 'tactic' : 'incidental', () => orig.call(this, at, splash, blast, dmg, owner, cause));
  lab.blasted = null;
  for (const [x, y, z, id] of restore) lab.sys(() => this.world.set(x, y, z, id));
  if (owner) lab.run('blast', this, owner, before.length - restore.length, at);
});

// Same as the stock function, plus a hook when a projectile hits a block or expires.
G.updateProjectiles = function (dt) {
  for (let i = this.projectiles.length - 1; i >= 0; i--) {
    const p = this.projectiles[i];
    const w = WEAPONS[p.type];
    p.life -= dt;
    p.vel.y -= w.gravity * dt;
    const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z);
    const d = { x: p.vel.x / speed, y: p.vel.y / speed, z: p.vel.z / speed };
    const step = speed * dt;
    const wall = this.world.raycast(p.pos.x, p.pos.y, p.pos.z, d.x, d.y, d.z, step);
    const hit = this.rayActors(p.pos, d, wall ? wall.dist : step, p.owner);
    const t = hit ? hit.dist : wall ? wall.dist : step;
    p.pos.x += d.x * t; p.pos.y += d.y * t; p.pos.z += d.z * t;
    if (hit || wall || p.life <= 0) {
      if (wall && !hit && lab.laid.has(lab.idx(wall.x, wall.y, wall.z))) lab.bump('stopped');
      this.projectiles.splice(i, 1);
      if (w.splash) {
        lab.curProj = p;
        this.explode({ x: p.pos.x - d.x * 0.2, y: p.pos.y - d.y * 0.2, z: p.pos.z - d.z * 0.2 }, w.splash, w.blast, w.dmg, p.owner, p.type);
        lab.curProj = null;
      } else if (hit) {
        const head = p.pos.y > hit.actor.pos.y + 1.4;
        this.damage(hit.actor, w.dmg * (head ? w.head : 1), p.owner, p.type);
      }
      lab.run('projEnd', this, p, hit ? null : wall, d);
    }
  }
};

wrap(G, 'updateActions', (orig) => function (a, dt) {
  const tag = a.input.mineCell ? a.digTag || 'path' : 'incidental';
  lab.withTag(tag, () => orig.call(this, a, dt));
  if (a.mining) lab.run('mining', this, a, dt);
});

wrap(G, 'move', (orig) => function (a, dt) {
  const undo = [];
  lab.run('open', this, a, undo);
  orig.call(this, a, dt);
  for (const f of undo) f();
});

wrap(G, 'updateChannel', (orig) => function (a, dt) {
  lab.run('channel', this, a);
  const before = this.cube.state;
  orig.call(this, a, dt);
  if (before !== 'planted' && this.cube.state === 'planted') lab.run('plant', this, a);
});

wrap(G, 'detonate', (orig) => function () {
  const team = this.cube.team;
  orig.call(this);
  lab.run('detonate', this, team);
});

wrap(G, 'update', (orig) => function (dt) {
  lab.run('tick', this, dt);
  orig.call(this, dt);
});

wrap(Bt, 'update', (orig) => function (dt) {
  const undo = [];
  lab.run('open', this.game, this.a, undo);
  this.a.digTag = 'path';
  this.a.aimBlock = false;
  orig.call(this, dt);
  for (const f of undo) f();
});

wrap(Bt, 'act', (orig) => function (dt) {
  if (!this.goal) return orig.call(this, dt);
  if (lab.any('take', this, dt)) return;
  if (lab.runTask(this, dt)) return;
  orig.call(this, dt);
  lab.run('post', this, dt);
});

/** "Competent" bots: break cover a target hides behind, throw up a pillar when shot. */
lab.smartBots = function () {
  this.on('post', (br) => {
    const a = br.a, t = br.target, g = br.game;
    if (!a.willing || !t || !t.alive || br.lostFor < 0.4 || br.lostFor > 2.5) return;
    const e = a.eye(), c = t.center(), d = GC.dist3(e, c);
    const hit = g.world.raycast(e.x, e.y, e.z, (c.x - e.x) / d, (c.y - e.y) / d, (c.z - e.z) / d, d);
    if (!hit || !g.world.breakable(hit.x, hit.y, hit.z)) return;
    const aim = () => {
      const dx = hit.x + 0.5 - e.x, dy = hit.y + 0.5 - e.y, dz = hit.z + 0.5 - e.z;
      a.yaw = Math.atan2(-dx, -dz); a.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    };
    const ranged = a.weapons().find((id) => WEAPONS[id].kind === 'ranged' && a.ammo[id] && (WEAPONS[id].splash || this.rangedBreach));
    if (ranged && hit.dist > 5) { a.weapon = ranged; aim(); a.input.attack = true; a.aimBlock = true; }
    else if (hit.dist < 5) { if (WEAPONS[a.weapon].kind !== 'melee') a.weapon = 'pickaxe'; a.input.mineCell = [hit.x, hit.y, hit.z]; a.digTag = 'tactic'; }
  });
  this.on('hurt', (g, v, att) => {
    const br = g.brains.find((b) => b.a === v);
    if (!br || !v.willing || br.task || v.blockCount() < 2 || g.cube.carrier === v || g.elapsed < (v.coverAt || 0)) return;
    if (GC.dist3(v.pos, att.pos) <= 6) return;
    v.coverAt = g.elapsed + 5;
    this.stamp(g, v, this.wallCells(v.pos, att.pos, 1.4, 1, 2));
  });
};

// ------------------------------------------------------------------ running

lab.play = function (seed, minutes) {
  const game = new GC.Game({ seed, allyDiff: 'mixed', enemyDiff: 'mixed', humanPlayer: false, scoreLimit: 1e9, duration: 1e9 });
  this.game = game;
  game.world.listeners.push((x, y, z, id) => {
    const tag = this.tag;
    if (id === B.AIR) {
      this.laid.delete(this.idx(x, y, z));
      this.bump('broke_' + (tag === null ? 'other' : tag));
      if (this.blasted) this.blasted.push([x, y, z]);
      this.run('removed', game, x, y, z);
    } else this.bump(tag === 'sys' ? 'placedSys' : 'placed');
  });
  this.run('start', game);
  const dt = 1 / 30;
  let next = 1;
  while (game.elapsed < minutes * 60) {
    game.update(dt);
    for (const e of game.events) {
      if (e.type === 'death') { this.bump('deaths'); if (e.cause === 'gas' || e.cause === 'collapse') this.bump('envDeaths'); }
      if (e.type === 'cube') this.bump('cube_' + e.what);
    }
    game.events.length = 0;
    if (game.elapsed >= next) {
      next++;
      for (const a of game.actors) if (a.alive) { this.bump('aliveSec'); this.bump('held', a.blockCount()); if (!a.blockCount()) this.bump('emptySec'); }
    }
  }
  this.S.minutes = game.elapsed / 60;
  return this.S;
};

module.exports = lab;
