// Mirroring a match over the network. The host runs the real simulation; every tick it packs the
// moving state into a snapshot (sent unreliably, newest wins) and the world edits and events into a
// batch (sent reliably, in order). A client builds the same Game from the same options, never steps
// it, and copies both in. DOM-free so it can be tested in Node.
(function (GC) {
  'use strict';
  const WO = () => GC.WEAPON_ORDER;
  const CUBE = ['home', 'carried', 'dropped', 'planted', 'exploded'];
  const CHANNEL = [null, 'plant', 'defuse'];
  const STICKY = 20; // ticks a changed slow-moving value keeps being resent, so one lost packet can't hide it
  const REFRESH = 90; // ticks between full resends of every slow value

  const r2 = (v) => Math.round(v * 100) / 100;
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // What arrives from a host is not trusted: take only values of the expected type.
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const str = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const side = (v) => (v === 0 || v === 1 ? v : null);
  const isWeapon = (w) => typeof w === 'string' && Object.hasOwn(GC.WEAPONS, w);

  /** A death's dropped inventory: parts and block stacks. */
  function cleanDrop(d) {
    const dropped = [];
    for (const it of Array.isArray(d && d.dropped) ? d.dropped : []) {
      if (!it) continue;
      if (isWeapon(it.weapon)) {
        if (Number.isInteger(it.index) && GC.WEAPONS[it.weapon].parts[it.index]) dropped.push({ weapon: it.weapon, index: it.index });
      } else if (GC.MATERIALS.includes(it.material)) dropped.push({ material: it.material, count: num(it.count) });
    }
    return { dropped, destroyed: num(d && d.destroyed) };
  }

  function partsMask(a) {
    let mask = 0, bit = 0;
    for (const w of WO()) for (let i = 0; i < GC.WEAPONS[w].parts.length; i++, bit++) if (a.parts.has(w + ':' + i)) mask += 2 ** bit;
    return mask;
  }
  function setParts(a, mask) {
    a.parts.clear();
    let bit = 0;
    for (const w of WO()) for (let i = 0; i < GC.WEAPONS[w].parts.length; i++, bit++) if (Math.floor(mask / 2 ** bit) % 2) a.parts.add(w + ':' + i);
  }

  /** The host's side: builds snapshots and event batches for one Game. */
  class Encoder {
    constructor(game) {
      this.game = game;
      this.tick = 0;
      this.blocks = [];
      this.sent = new Map(); // sticky key -> { json, until }
      game.world.listeners.push((x, y, z, id) => this.blocks.push(x, y, z, id));
    }

    /** Include a slow-moving value only while it recently changed, or on a periodic refresh. */
    sticky(key, value) {
      const json = JSON.stringify(value);
      let s = this.sent.get(key);
      if (!s || s.json !== json) this.sent.set(key, (s = { json, until: this.tick + STICKY }));
      return this.tick <= s.until || this.tick % REFRESH === 0 ? value : undefined;
    }

    snapshot() {
      const g = this.game, t = ++this.tick;
      const actors = g.actors.map((a) => {
        const inp = a.input;
        const flags = (a.alive ? 1 : 0) | (a.crouching ? 2 : 0) | (a.onGround ? 4 : 0) | (inp.attack ? 8 : 0) |
          (inp.jump ? 16 : 0) | (a.mining ? 32 : 0) | (a.cooldown > 0.2 ? 64 : 0) | (inp.dig ? 128 : 0) |
          (inp.sprint ? 256 : 0) | (a.protectT > 0 ? 512 : 0);
        return [a.id, r3(a.pos.x), r3(a.pos.y), r3(a.pos.z), r2(a.vel.x), r2(a.vel.y), r2(a.vel.z), r3(a.yaw), r3(a.pitch),
          Math.ceil(a.hp), flags, WO().indexOf(a.weapon), r2(a.respawnT), a.stepped || 0,
          a.channel ? CHANNEL.indexOf(a.channel.type) : 0, a.channel ? r3(a.channel.progress) : 0,
          Math.sign(inp.forward), Math.sign(inp.strafe)];
      });
      const slow = {};
      let anySlow = false;
      for (const a of g.actors) {
        const v = this.sticky('a' + a.id, [a.kills, a.deaths, a.plants, a.defuses, partsMask(a),
          WO().map((w) => a.ammo[w] || 0), a.blocks.dirt, a.blocks.stone, a.blocks.planks, GC.MATERIALS.indexOf(a.material)]);
        if (v) { slow[a.id] = v; anySlow = true; }
      }
      const snap = {
        k: t,
        t: [r3(g.time), r3(g.elapsed), g.overtime ? 1 : 0, g.score[0], g.score[1]],
        a: actors,
        j: g.projectiles.map((p) => [p.id, WO().indexOf(p.type), p.owner ? p.owner.id : 0,
          r2(p.pos.x), r2(p.pos.y), r2(p.pos.z), r2(p.vel.x), r2(p.vel.y), r2(p.vel.z)]),
        c: [CUBE.indexOf(g.cube.state), r2(g.cube.pos.x), r2(g.cube.pos.y), r2(g.cube.pos.z),
          g.cube.carrier ? g.cube.carrier.id : 0, g.cube.team === null ? -1 : g.cube.team, r2(g.cube.fuse), r2(g.cube.timer)],
      };
      if (anySlow) snap.s = slow;
      const pickups = this.sticky('p', g.pickups.map((p) => p.type === 'part'
        ? [p.id, 0, WO().indexOf(p.weapon), p.index, r2(p.pos.x), r2(p.pos.y), r2(p.pos.z)]
        : [p.id, 1, p.blocks.dirt, p.blocks.stone, p.blocks.planks, r2(p.pos.x), r2(p.pos.y), r2(p.pos.z)]));
      if (pickups) snap.p = pickups;
      const smokes = this.sticky('m', g.smokes.map((s) => [r2(s.at.x), r2(s.at.y), r2(s.at.z), r2(s.radius), r2(s.life), r3(s.born)]));
      if (smokes) snap.m = smokes;
      return snap;
    }

    /** World edits and events since the last batch (null if nothing happened). Call before the events are cleared. */
    batch() {
      const g = this.game;
      if (!this.blocks.length && !g.events.length) return null;
      const out = { k: this.tick, b: this.blocks, e: g.events.map(encodeEvent) };
      this.blocks = [];
      return out;
    }
  }

  /** Events carry actors and items by reference: send actors as ids and items as plain parts. */
  function encodeEvent(e) {
    const out = {};
    for (const [k, v] of Object.entries(e)) {
      if (v instanceof GC.Actor) out[k] = { '@a': v.id };
      else if (k === 'item') out[k] = { type: v.type, weapon: v.weapon, index: v.index, blocks: v.blocks };
      else out[k] = v;
    }
    if (e.type === 'death') out.lastDrop = e.victim.lastDrop;
    return out;
  }

  /** The client's side: copies snapshots and batches into a Game that is never stepped. */
  class Decoder {
    constructor(game, { own = () => false } = {}) {
      this.game = game;
      this.own = own; // actor -> true for this device's players, whose aim the client keeps
      this.byId = new Map(game.actors.map((a) => [a.id, a]));
      this.last = 0;
      this.pickups = new Map();
      // Actor -> tick of their last death or spawn. An older snapshot can turn up after that batch.
      this.lifeTick = new Map();
      for (const a of game.actors) a.remote = true;
    }

    actor(id) { return this.byId.get(id) || null; }

    snapshot(s) {
      if (s.k <= this.last) return false; // late or duplicate: a newer one has already been shown
      this.last = s.k;
      const g = this.game, W = WO();
      g.time = num(s.t[0]); g.elapsed = num(s.t[1]);
      g.overtime = !!s.t[2];
      g.score[0] = num(s.t[3]); g.score[1] = num(s.t[4]);
      for (const r of s.a) {
        const a = this.byId.get(r[0]);
        if (!a) continue;
        a.pos.x = r[1]; a.pos.y = r[2]; a.pos.z = r[3];
        a.vel.x = r[4]; a.vel.y = r[5]; a.vel.z = r[6];
        // You aim your own players locally; the host only echoes it back late. A respawn resets aim (see batch).
        if (!this.own(a)) { a.yaw = r[7]; a.pitch = r[8]; }
        a.hp = num(r[9]);
        const f = r[10];
        if (!(s.k < this.lifeTick.get(a))) a.alive = !!(f & 1);
        a.crouching = !!(f & 2); a.onGround = !!(f & 4);
        a.mining = f & 32 ? a.mining || {} : null;
        a.cooldown = f & 64 ? 1 : 0;
        a.protectT = f & 512 ? 1 : 0;
        if (!this.own(a)) {
          a.input.attack = !!(f & 8); a.input.jump = !!(f & 16); a.input.dig = !!(f & 128); a.input.sprint = !!(f & 256);
          a.input.forward = r[16]; a.input.strafe = r[17];
        }
        a.weapon = W[r[11]] || 'pickaxe';
        a.respawnT = num(r[12]);
        a.stepped = r[13];
        a.channel = r[14] ? { type: CHANNEL[r[14]], progress: r[15] } : null;
      }
      if (s.s) for (const [id, v] of Object.entries(s.s)) {
        const a = this.byId.get(+id);
        if (!a) continue;
        [a.kills, a.deaths, a.plants, a.defuses] = [0, 1, 2, 3].map((i) => num(v[i]));
        setParts(a, v[4]);
        a.ammo = {};
        W.forEach((w, i) => { if (GC.WEAPONS[w].ammo !== undefined) a.ammo[w] = num(v[5][i]); });
        a.blocks.dirt = num(v[6]); a.blocks.stone = num(v[7]); a.blocks.planks = num(v[8]);
        a.material = GC.MATERIALS[v[9]] || a.material;
      }
      g.projectiles = s.j.map((r) => ({ id: r[0], type: W[r[1]], owner: this.byId.get(r[2]) || null,
        pos: { x: r[3], y: r[4], z: r[5] }, vel: { x: r[6], y: r[7], z: r[8] }, life: 1 }));
      const c = g.cube;
      c.state = CUBE[s.c[0]];
      c.pos = { x: s.c[1], y: s.c[2], z: s.c[3] };
      c.carrier = this.byId.get(s.c[4]) || null;
      c.team = s.c[5] < 0 ? null : s.c[5];
      c.fuse = num(s.c[6]); c.timer = num(s.c[7]);
      if (s.p) {
        // Keep pickup objects stable by id: the renderer and HUD key off them.
        const next = new Map();
        g.pickups = s.p.map((r) => {
          let p = this.pickups.get(r[0]);
          if (r[1] === 0) {
            p = p || { id: r[0], type: 'part', weapon: W[r[2]], index: r[3], pos: {} };
            p.pos.x = r[4]; p.pos.y = r[5]; p.pos.z = r[6];
          } else {
            p = p || { id: r[0], type: 'blocks', blocks: { dirt: r[2], stone: r[3], planks: r[4] }, pos: {} };
            p.pos.x = r[5]; p.pos.y = r[6]; p.pos.z = r[7];
          }
          next.set(p.id, p);
          return p;
        });
        this.pickups = next;
      }
      if (s.m) g.smokes = s.m.map((r) => ({ at: { x: r[0], y: r[1], z: r[2] }, radius: r[3], life: r[4], born: r[5] }));
      return true;
    }

    /** World edits, then events (in that order, as on the host: handlers read the world after the edit). */
    batch(b) {
      const g = this.game;
      for (let i = 0; i < b.b.length; i += 4) g.world.set(b.b[i], b.b[i + 1], b.b[i + 2], b.b[i + 3]);
      for (const raw of b.e) {
        const e = {};
        for (const [k, v] of Object.entries(raw)) e[k] = v && typeof v === 'object' && '@a' in v ? this.actor(v['@a']) : v;
        // Actors are only ever ids on the wire: never take a stand-in object for one.
        for (const k of ['actor', 'victim', 'attacker']) if (k in e && !(e[k] instanceof GC.Actor)) e[k] = null;
        if (e.actor === null || e.victim === null) continue;
        if ((e.type === 'assemble' && !isWeapon(e.weapon)) || (e.type === 'pickup' && !(e.item && (e.item.type !== 'part' || isWeapon(e.item.weapon))))) continue;
        if ('cause' in e) e.cause = str(e.cause);
        if ('text' in e) e.text = str(e.text);
        if ('team' in e) e.team = side(e.team);
        if ('winner' in e) e.winner = side(e.winner);
        if (e.type === 'death') {
          e.lastDrop = cleanDrop(e.lastDrop);
          e.victim.lastDrop = e.lastDrop;
          e.victim.alive = false;
          this.lifeTick.set(e.victim, b.k);
        }
        if (e.type === 'spawn' && e.actor) {
          // Respawning faces you back up the field: take the host's aim this once.
          const a = e.actor;
          a.yaw = a.team === 0 ? Math.PI : 0;
          a.pitch = 0;
          a.alive = true;
          this.lifeTick.set(a, b.k);
        }
        if (e.type === 'over') { g.over = true; g.winner = e.winner; }
        g.events.push(e);
      }
    }
  }

  GC.NetSync = { Encoder, Decoder, encodeEvent };
})((globalThis.GC = globalThis.GC || {}));
