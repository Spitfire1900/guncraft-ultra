// Records the last few seconds of a match, and plays them back through your killer's eyes after you die.
// One recording serves the whole screen; each local player has a playback of their own.
// No DOM and no changes to the sim: it takes snapshots after each step, so it also runs in Node.
(function (GC) {
  'use strict';

  const KEEP = 6;      // seconds of history
  const LEAD = 3;      // shown before the death
  const TAIL = 0.5;    // shown after it
  const DELAY = 0.8;   // on the ordinary death view first
  const SLOW = { from: -0.35, to: 0.15, rate: 0.4 }; // slow motion around the hit, relative to the death
  // All told about 5 s, inside the shortest respawn (GC.RULES.respawn).

  const xyz = (p) => ({ x: p.x, y: p.y, z: p.z });
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerpPos = (to, a, b, k) => {
    to.x = lerp(a.x, b.x, k);
    to.y = lerp(a.y, b.y, k);
    to.z = lerp(a.z, b.z, k);
  };

  /** The things that happened this step which can be seen or heard again, holding ids rather than live objects. */
  function replayable(e) {
    switch (e.type) {
      case 'shoot': return { type: e.type, id: e.actor.id, weapon: e.weapon };
      case 'swing': return { type: e.type, id: e.actor.id, weapon: e.weapon, at: e.at && xyz(e.at), victim: !!e.victim };
      case 'hurt': return { type: e.type, at: e.victim.center() };
      case 'death': return { type: e.type, id: e.victim.id, cause: e.cause, at: e.victim.center() };
      case 'impact': return { type: e.type, pos: xyz(e.pos), weapon: e.weapon };
      case 'explosion': return { type: e.type, pos: xyz(e.pos), radius: e.radius };
      case 'trail': return { type: e.type, from: xyz(e.from), to: xyz(e.to), id: e.id };
      case 'smash': return { type: e.type, pos: xyz(e.pos), cells: e.cells };
      case 'break': return { type: e.type, x: e.x, y: e.y, z: e.z, block: e.block };
      default: return null;
    }
  }

  function snapshot(game) {
    const c = game.cube;
    return {
      t: game.elapsed,
      actors: game.actors.map((a) => ({
        pos: xyz(a.pos), vel: xyz(a.vel), yaw: a.yaw, pitch: a.pitch, alive: a.alive, crouching: a.crouching,
        onGround: a.onGround, weapon: a.weapon, hp: a.hp, protectT: a.protectT, stepped: a.stepped || 0,
        mining: a.mining && { ...a.mining }, attack: a.input.attack,
      })),
      projectiles: game.projectiles.map((p) => ({ id: p.id, type: p.type, pos: xyz(p.pos), vel: xyz(p.vel) })),
      pickups: game.pickups.map((p) => ({ id: p.id, type: p.type, weapon: p.weapon, index: p.index, pos: xyz(p.pos) })),
      cube: { state: c.state, pos: xyz(c.pos), carrier: c.carrier && c.carrier.id, team: c.team, fuse: c.fuse },
      events: game.events.map(replayable).filter(Boolean),
    };
  }

  class Recording {
    /** Watches the world's blocks from here on, so a replay can put them back as they were. */
    constructor(world) {
      this.frames = [];
      this.changes = []; // blocks changed since the last frame: { x, y, z, was, now }
      const data = world.data.slice(); // every block as last seen
      world.listeners.push((x, y, z, now) => {
        const i = world.idx(x, y, z);
        this.changes.push({ x, y, z, was: data[i], now });
        data[i] = now;
      });
    }

    /** Call after every sim step, before its events are cleared. */
    record(game) {
      this.frames.push({ ...snapshot(game), blocks: this.changes.splice(0) });
      while (this.frames[0].t < game.elapsed - KEEP) this.frames.shift();
    }

    /**
     * A private copy of the world as it stood after the frame at time `t`. `cells` lists where it may differ
     * from the live one. Its `set` notifies only its own listeners.
     */
    worldAt(world, t) {
      const past = Object.create(world);
      past.data = world.data.slice();
      past.listeners = [];
      const cells = [];
      const undo = (changes) => {
        for (let i = changes.length - 1; i >= 0; i--) {
          const c = changes[i];
          past.data[past.idx(c.x, c.y, c.z)] = c.was;
          cells.push(c);
        }
      };
      undo(this.changes);
      for (let i = this.frames.length - 1; i >= 0 && this.frames[i].t > t; i--) undo(this.frames[i].blocks);
      return { world: past, cells };
    }
  }

  class Killcam {
    constructor(recording) {
      this.recording = recording;
      this.stop();
    }

    get active() { return !!this.replay; }

    /** You died. Only another player's kill gets a replay: not a fall, the cube or your own rocket. */
    died(game, victim, killer, cause) {
      this.stop();
      if (killer && killer !== victim) this.pending = { at: game.elapsed, killer, victim, cause };
    }

    stop() { this.pending = this.replay = null; }

    /**
     * Move on by dt seconds. While a replay is running this returns { view, viewer, events, killer, cause }:
     * `view` stands in for the game, `viewer` is the killer to look through and `events` are the ones just passed.
     * Returns null the rest of the time.
     */
    update(dt, game) {
      const due = this.pending || this.replay;
      if (!due) return null;
      if (due.victim.alive || game.over) { this.stop(); return null; }
      if (this.pending) {
        if (game.elapsed < this.pending.at + DELAY) return null;
        this.begin(game);
        dt = 0;
      }
      const r = this.replay, rel = r.t - r.at;
      r.t += dt * (rel >= SLOW.from && rel < SLOW.to ? SLOW.rate : 1);
      if (r.t >= r.end) { this.stop(); return null; }
      const events = [];
      while (r.i + 1 < r.frames.length && r.frames[r.i + 1].t <= r.t) {
        const frame = r.frames[++r.i];
        events.push(...frame.events);
        for (const c of frame.blocks) r.view.world.set(c.x, c.y, c.z, c.now);
      }
      this.pose(r.frames[r.i], r.frames[r.i + 1] || r.frames[r.i]);
      return { view: r.view, viewer: r.viewer, events, killer: r.killer, cause: r.cause };
    }

    begin(game) {
      const { at, killer, victim, cause } = this.pending;
      this.pending = null;
      const frames = this.recording.frames.filter((f) => f.t >= at - LEAD && f.t <= at + TAIL);
      if (!frames.length) return;
      const { world, cells } = this.recording.worldAt(game.world, frames[0].t);
      // Stand-ins for the actors: same name and team, posed from the recording.
      const actors = game.actors.map((a) => Object.assign(Object.create(GC.Actor.prototype), {
        id: a.id, name: a.name, team: a.team, difficulty: a.difficulty,
        pos: xyz(a.pos), vel: xyz(a.vel), input: { attack: false }, parts: new Set(a.parts),
      }));
      this.replay = {
        at, frames, i: 0, t: frames[0].t, end: frames[frames.length - 1].t, killer, victim, cause,
        viewer: actors[game.actors.indexOf(killer)],
        view: { world, stale: cells, actors, pickups: [], projectiles: [], cube: {}, elapsed: 0 },
      };
    }

    /** Set the stand-ins to the moment between two frames. */
    pose(a, b) {
      const { view, viewer, t } = this.replay;
      const k = b.t > a.t ? GC.clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
      view.elapsed = t;
      view.actors.forEach((g, i) => {
        const p = a.actors[i], q = b.actors[i];
        const { pos, vel, yaw, pitch, attack, ...rest } = p;
        Object.assign(g, rest);
        g.input.attack = attack;
        Object.assign(g.vel, vel);
        // Never glide across a respawn.
        const n = p.alive === q.alive ? k : 0;
        lerpPos(g.pos, pos, q.pos, n);
        g.yaw = yaw + Math.atan2(Math.sin(q.yaw - yaw), Math.cos(q.yaw - yaw)) * n;
        g.pitch = lerp(pitch, q.pitch, n);
      });
      viewer.alive = true; // a shot can land after the shooter has died: stay where they fell
      const next = new Map(b.projectiles.map((p) => [p.id, p]));
      view.projectiles = a.projectiles.map((p) => {
        const pos = xyz(p.pos);
        if (next.has(p.id)) lerpPos(pos, p.pos, next.get(p.id).pos, k);
        return { ...p, pos };
      });
      view.pickups = a.pickups;
      view.cube = { ...a.cube, carrier: view.actors.find((g) => g.id === a.cube.carrier) || null };
    }
  }

  Object.assign(GC, { Recording, Killcam });
})((globalThis.GC = globalThis.GC || {}));
