// Checks for the core rules: node test/rules.js
'use strict';
for (const f of ['config', 'world', 'nav', 'game', 'bot', 'brick', 'brickbot']) require(`../js/sim/${f}.js`);
require('../js/client/footsteps.js');
require('../js/client/killcam.js');
require('../js/client/input.js');
const assert = require('assert');
const GC = globalThis.GC;
const { WEAPONS, B } = GC;

const fresh = (mode) => {
  const game = new GC.Game({ seed: 5, mode });
  game.brains.length = 0; // freeze the CPUs
  game.pickups.length = 0;
  for (const s of game.spawners) s.wait = 1e9, s.pickup = null;
  return game;
};
const give = (a, w) => {
  WEAPONS[w].parts.forEach((_, i) => a.parts.add(w + ':' + i));
  if (WEAPONS[w].ammo) a.ammo[w] = WEAPONS[w].ammo;
};
const run = (game, seconds) => { for (let i = 0; i < seconds * 60; i++) game.update(1 / 60); };
/** A cleared lane out from (10.5, 30.5), the player holding a weapon and facing +z down it. */
const range = (w) => {
  const g = fresh(), p = g.player, y = GC.GROUND + 1;
  for (let x = 7; x <= 13; x++) for (let z = 28; z <= 42; z++) for (let dy = 0; dy < 6; dy++) g.world.set(x, y + dy, z, B.AIR);
  for (let x = 7; x <= 13; x++) for (let z = 28; z <= 42; z++) g.world.set(x, y - 1, z, B.STONE);
  give(p, w);
  p.weapon = w;
  p.protectT = 0;
  Object.assign(p.pos, { x: 10.5, y, z: 30.5 });
  p.yaw = Math.PI; p.pitch = 0;
  return { g, p, y };
};

/** Step a range for a while, recording it, ready for a bot to kill the player. */
const watched = () => {
  const { g, p } = range('sword');
  const tape = new GC.Recording(g.world), cam = new GC.Killcam(tape), foe = g.actors.find((a) => a.team !== p.team);
  const step = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) { g.update(1 / 60); tape.record(g); g.events.length = 0; }
  };
  step(8);
  foe.protectT = 0;
  Object.assign(foe.pos, { x: 10.5, y: p.pos.y, z: 34.5 });
  return { g, p, foe, tape, cam, step };
};

const tests = {
  'killcam replays the lead-up from the killer, then ends before the respawn'() {
    const { g, p, foe, tape, cam, step } = watched();
    step(4);
    g.damage(p, 500, foe, 'sword');
    cam.died(g, p, foe, 'sword');
    tape.record(g);
    g.events.length = 0;
    assert.strictEqual(cam.update(1 / 60, g), null, 'the death view comes first');
    let shown = 0, first = null, deaths = 0;
    for (let i = 0; i < 6 * 60 && !p.alive; i++) {
      step(1 / 60);
      const r = cam.update(1 / 60, g);
      if (!r) continue;
      first = first || { victimAlive: r.view.actors[0].alive };
      assert.strictEqual(r.viewer.id, foe.id);
      deaths += r.events.filter((e) => e.type === 'death' && e.id === p.id).length;
      shown += 1 / 60;
    }
    assert(first.victimAlive, 'you are still standing when it starts');
    assert.strictEqual(deaths, 1);
    assert(shown > 3.5 && shown < GC.RULES.respawn - 0.8, 'replay ran ' + shown);
    assert(!cam.active);
  },
  'killcam puts broken and placed blocks back, then changes them again on cue'() {
    const { g, p, foe, tape, cam, step } = watched();
    const y = p.pos.y;
    g.world.set(10, y, 32, B.STONE);
    step(4);
    g.world.set(10, y, 32, B.AIR);    // broken a second before the death
    g.world.set(10, y, 33, B.PLANKS); // and one put up
    step(1);
    g.damage(p, 500, foe, 'sword');
    cam.died(g, p, foe, 'sword');
    step(1);
    g.world.set(10, y, 34, B.BRICK);  // built after the clip: never in it
    const first = cam.update(1 / 60, g), past = first.view.world;
    const at = (w) => [32, 33, 34].map((z) => w.get(10, y, z));
    assert.deepStrictEqual(at(past), [B.STONE, B.AIR, B.AIR]);
    assert.deepStrictEqual(at(g.world), [B.AIR, B.PLANKS, B.BRICK], 'the live world is left alone');
    assert(first.view.stale.length >= 3);
    for (let i = 0; i < 6 * 60 && cam.update(1 / 60, g); i++);
    assert.deepStrictEqual(at(past), [B.AIR, B.PLANKS, B.AIR]);
    assert.strictEqual(tape.changes.length, 1, 'replaying records nothing');
  },
  'killcam is skipped for deaths with no killer and dropped on respawn'() {
    const { g, p, foe, cam, step } = watched();
    for (const killer of [null, p]) {
      cam.died(g, p, killer, 'fall');
      assert(!cam.pending);
    }
    g.damage(p, 500, foe, 'sword');
    cam.died(g, p, foe, 'sword');
    step(1);
    assert(cam.update(1 / 60, g));
    g.spawn(p);
    assert.strictEqual(cam.update(1 / 60, g), null);
    assert(!cam.active);
  },
  'humans take slots on either team, keep their order and extra fields, and bots fill the rest'() {
    const g = new GC.Game({ seed: 5, perTeam: 4, humans: [{ name: 'A', team: 1 }, { team: 0, device: 'x' }, { name: 'C', team: 1 }] });
    assert.deepStrictEqual(g.humans.map((a) => [a.name, a.team, a.isPlayer, a.difficulty]), [['A', 1, true, null], ['Player 2', 0, true, null], ['C', 1, true, null]]);
    assert.strictEqual(g.humans[1].device, 'x');
    assert.strictEqual(g.player, g.humans[0]);
    assert.deepStrictEqual([0, 1].map((t) => g.actors.filter((a) => a.team === t).length), [4, 4]);
    assert.strictEqual(g.brains.length, 5);
    assert(g.brains.every((b) => !b.a.isPlayer));
    assert(g.brains.some((b) => b.a.team === 1 && b.role === 'defender'));
    const many = new GC.Game({ seed: 5, perTeam: 4, humans: Array.from({ length: 6 }, () => ({ team: 0 })) });
    assert.strictEqual(many.world.bases[0].spawns.length, 6);
    assert.strictEqual(many.actors.filter((a) => a.team === 0 && a.isPlayer).length, 6);
  },
  'act: one-off presses switch weapons and materials and explain what is missing'() {
    const g = fresh(), p = g.player;
    assert(/needs 2 parts/.test(g.act(p, 'weapon:sword')));
    give(p, 'sword');
    assert.strictEqual(g.act(p, 'weaponNext'), null);
    assert.strictEqual(p.weapon, 'sword');
    g.act(p, 'weaponPrev');
    assert.strictEqual(p.weapon, 'pickaxe');
    g.act(p, 'material');
    assert.strictEqual(p.material, GC.MATERIALS[1]);
  },
  'controllers: dead zone, button edges, sprint toggle and aim'() {
    assert.deepStrictEqual(GC.stickShape(0.1, -0.1), { x: 0, y: 0 });
    assert.strictEqual(GC.stickShape(0, -1).y, -1);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const gp = { index: 0, id: 'Xbox 360 Controller', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons };
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [gp] }, configurable: true });
    const g = fresh(), p = g.player, c = new GC.Controls(null, 0), sens = { mouse: 1, pad: 1 };
    buttons[9].pressed = true; // still held from the menu: not a press
    assert.strictEqual(c.poll(0.1, p, sens).pause, false);
    buttons[9].pressed = false;
    c.poll(0.1, p, sens);
    buttons[9].pressed = true;
    assert.strictEqual(c.poll(0.1, p, sens).pause, true);
    const yaw = p.yaw;
    Object.assign(gp, { axes: [0, -1, 1, 0] });
    buttons[10].pressed = buttons[5].pressed = true;
    buttons[7].value = 1;
    c.poll(0.1, p, sens);
    assert(p.yaw < yaw, 'right stick right turns right');
    const cmd = c.command(p);
    assert(cmd.input.forward === 1 && cmd.input.sprint && cmd.input.attack && !cmd.input.dig);
    assert.deepStrictEqual(cmd.actions, ['weaponNext']);
    assert.deepStrictEqual(c.command(p).actions, []);
    GC.applyCommand(g, p, cmd);
    assert(p.input.forward === 1 && p.input.sprint);
    delete globalThis.navigator;
  },
  'controllers: a raw Linux Xbox pad is read with trigger and d-pad axes'() {
    const buttons = Array.from({ length: 11 }, () => ({ pressed: false, value: 0 }));
    const s = GC.readPad({ id: 'Xbox 360 (045e)', mapping: '', buttons, axes: [0, 0, -1, 0.5, 0, 1, 1, 0] });
    assert(s.rt && !s.lt && s.right && s.rx === 0.5);
  },
  'splitscreen: devices are shared out and the screen is divided'() {
    const d = (n, pads) => GC.assignDevices(n, pads).map((x) => x.pad);
    assert.deepStrictEqual(d(1, [0]), [0]);
    assert.deepStrictEqual(d(2, [0]), [null, 0]);
    assert.deepStrictEqual(d(2, [0, 1]), [0, 1]);
    assert.deepStrictEqual(d(4, [0, 1, 2]), [null, 0, 1, 2]);
    assert.deepStrictEqual(d(3, []), [null, null, null]);
    assert.strictEqual(GC.layout(2, 1600, 900)[1].y, 450);
    assert.strictEqual(GC.layout(2, 3440, 1000)[1].x, 1720);
    assert.strictEqual(GC.layout(4, 1600, 900).length, 4);
  },
  'teams follow the team size with every role, everyone with only a pickaxe'() {
    const g = fresh();
    assert.deepStrictEqual([0, 1].map((t) => g.actors.filter((a) => a.team === t).length), [GC.PER_TEAM, GC.PER_TEAM]);
    for (const n of GC.TEAM_SIZES) {
      const s = new GC.Game({ seed: 5, perTeam: n, humanPlayer: false });
      assert.deepStrictEqual([0, 1].map((t) => s.actors.filter((a) => a.team === t).length), [n, n]);
      assert.strictEqual(s.world.bases[0].spawns.length, n);
      for (const t of [0, 1]) assert.ok(['attacker', 'support', 'defender'].every((r) => s.brains.some((b) => b.a.team === t && b.role === r)), `${n} per team: every role`);
    }
    for (const a of g.actors) assert.deepStrictEqual(a.weapons(), ['pickaxe']);
  },
  'every weapon past the pickaxe needs 2-5 parts; tiers 2-4 have melee and projectile options'() {
    const rest = GC.WEAPON_ORDER.slice(1).map((id) => WEAPONS[id]);
    assert(rest.every((w) => w.parts.length >= 2 && w.parts.length <= 5));
    for (const n of [2, 3, 4, 5]) {
      const tier = rest.filter((w) => w.parts.length === n);
      assert(tier.some((w) => w.kind === 'ranged'), 'tier ' + n);
      if (n < 5) assert(tier.some((w) => w.kind === 'melee'), 'tier ' + n); // the top tier is the rail alone
    }
  },
  'death drops a pair from each of the top two tiers and respawns with a pickaxe'() {
    const g = fresh(), p = g.player;
    give(p, 'sword');
    give(p, 'rocket');
    p.blocks.dirt = 40;
    p.protectT = 0;
    p.pos = { x: 5.5, y: 14, z: 40.5 }; // away from spawn, so the drops aren't re-collected
    g.damage(p, 999, g.actors[5], 'sword');
    assert.deepStrictEqual(g.pickups.map((i) => i.weapon).sort(), ['rocket', 'rocket', 'sword', 'sword']);
    run(g, GC.RULES.respawn + 0.5);
    assert(p.alive && p.parts.size === 0 && p.blockCount() === 0);
  },
  'drops: one 2-, one 3- and two 4-part weapons give two of a random 4-part weapon and two of the 3-part'() {
    const g = fresh(), p = g.player, seen = new Set();
    give(p, 'sword'); give(p, 'rifle'); give(p, 'rocket'); give(p, 'blunderbuss');
    for (let i = 0; i < 20; i++) {
      g.pickups.length = 0;
      g.dropInventory(p);
      const all = g.pickups.map((it) => it.weapon);
      assert.strictEqual(all.length, 4);
      assert.strictEqual(all.filter((x) => x === 'rifle').length, 2);
      const w = all.filter((x) => x !== 'rifle');
      w.unshift('rifle', 'rifle');
      assert(w[2] === w[3] && ['rocket', 'blunderbuss'].includes(w[2]), all.join());
      assert.strictEqual(new Set(g.pickups.map((it) => it.weapon + it.index)).size, 4);
      seen.add(w[2]);
    }
    assert.strictEqual(seen.size, 2, 'the 4-part weapon is picked at random');
  },
  'drops: the 5-part rail gives two parts before a 4-part weapon gives two'() {
    const g = fresh(), p = g.player;
    give(p, 'rail'); give(p, 'drill'); give(p, 'sword');
    g.dropInventory(p);
    const w = g.pickups.map((it) => it.weapon).sort();
    assert.deepStrictEqual(w, ['drill', 'drill', 'rail', 'rail']);
  },
  'drops: one 2- and one 3-part weapon give two of the 3-part and all of the 2-part'() {
    const g = fresh(), p = g.player;
    give(p, 'bow'); give(p, 'hammer');
    g.dropInventory(p);
    assert.deepStrictEqual(g.pickups.map((it) => it.weapon).sort(), ['bow', 'bow', 'hammer', 'hammer']);
  },
  'drops: with only 4-part parts, up to four of them drop'() {
    const g = fresh(), p = g.player;
    give(p, 'blunderbuss');
    p.parts.add('rail:0');
    g.dropInventory(p);
    const w = g.pickups.map((it) => it.weapon);
    assert.strictEqual(w.length, 4);
    assert(w.filter((x) => x === 'blunderbuss').length >= 3);
  },
  'blocks drop only when there are fewer than 4 parts'() {
    const g = fresh(), p = g.player;
    p.parts.add('bow:0');
    p.blocks.stone = 9;
    p.protectT = 0;
    g.damage(p, 999, null, 'fall');
    assert.deepStrictEqual(g.pickups.map((i) => i.type).sort(), ['blocks', 'part']);
  },
  'each spawner keeps its weapon and part, changing part only every 2 minutes'() {
    const g = new GC.Game({ seed: 7, humanPlayer: false });
    g.brains.length = 0;
    const per = {};
    for (const s of g.spawners) per[s.weapon] = (per[s.weapon] || 0) + 1;
    assert.deepStrictEqual(per, { sword: 6, bow: 6, hammer: 6, rifle: 6, drill: 6, blunderbuss: 6, rocket: 6, rail: 6 });
    const shown = () => g.spawners.map((s) => s.pickup && s.pickup.weapon + ':' + s.pickup.index);
    assert(g.spawners.every((s) => s.pickup && s.pickup.weapon === s.weapon));
    // Mirrored spawners show both teams the same part; a weapon's spawners show different parts.
    for (const w of ['hammer', 'rifle', 'drill', 'blunderbuss', 'rail']) {
      const units = new Map();
      for (const s of g.spawners.filter((s) => s.weapon === w)) {
        if (units.has(s.unit)) assert.strictEqual(units.get(s.unit), s.index);
        units.set(s.unit, s.index);
      }
      assert.strictEqual(new Set(units.values()).size, Math.min(units.size, WEAPONS[w].parts.length), w);
    }
    // Every part of every weapon is out somewhere, so any weapon can be completed.
    for (const w of GC.WEAPON_ORDER.slice(1)) {
      const out = new Set(g.spawners.filter((s) => s.weapon === w).map((s) => s.index));
      assert.strictEqual(out.size, WEAPONS[w].parts.length, w);
    }
    const first = shown();
    // Take a part: it comes back the same part.
    const s0 = g.spawners.find((s) => s.weapon === 'rifle');
    g.pickups.splice(g.pickups.indexOf(s0.pickup), 1);
    s0.pickup = null;
    s0.wait = 1;
    run(g, 2);
    assert.deepStrictEqual(shown(), first);
    run(g, GC.RULES.partRotate - 1.5);
    const later = shown();
    assert(g.spawners.every((s, i) => later[i] !== first[i] && s.pickup.weapon === s.weapon), 'every spawner rotated');
  },
  'crouching lowers the eye, slows you and stops you walking off a ledge'() {
    const g = fresh(), p = g.player;
    run(g, 0.5);
    // Stand on a lone pillar so every direction is a ledge.
    const x = 6, z = 40, top = g.world.surface(x, z) + 4;
    g.world.set(x, top, z, B.STONE);
    p.pos = { x: x + 0.5, y: top + 1, z: z + 0.5 };
    p.vel = { x: 0, y: 0, z: 0 };
    p.input.crouch = true;
    run(g, 0.3);
    assert(p.eye().y - p.pos.y < GC.ACTOR.EYE - 0.3);
    p.input.forward = 1;
    run(g, 2);
    // You may lean out over the edge by up to half your width, but never step off.
    assert(Math.abs(p.pos.x - x - 0.5) < 0.85 && Math.abs(p.pos.z - z - 0.5) < 0.85 && p.pos.y >= top + 1 - 1e-3, 'stayed on the pillar');
    p.input.crouch = false;
    run(g, 1.5);
    assert(p.pos.y < top, 'walks off once standing');
  },
  'no trenches or underground spaces: the ground is solid everywhere below the surface'() {
    for (const seed of [5, 11, 3]) {
      const w = new GC.World(seed, {});
      for (let x = 0; x < GC.W; x++)
        for (let z = 0; z < GC.L; z++)
          for (let y = 1; y < GC.GROUND; y++) assert(w.solid(x, y, z), `seed ${seed}: hollow at ${x},${y},${z}`);
    }
  },
  'pickaxe digs a block over time and collects it'() {
    const g = fresh(), p = g.player;
    run(g, 0.5);
    p.pos = { x: 10.5, y: g.world.surface(10, 30) + 1, z: 30.5 };
    p.pitch = -Math.PI / 2 + 0.001;
    p.input.attack = true;
    run(g, 0.8);
    p.input.attack = false;
    assert(p.blocks.dirt >= 1);
  },
  'power drill digs one block at a time, much faster than the pickaxe'() {
    const { g, p, y } = range('drill');
    for (let x = 9; x <= 11; x++) for (let dy = 0; dy < 3; dy++) g.world.set(x, y + dy, 32, B.STONE);
    p.pitch = Math.atan2((y + 1.5) - p.eye().y, 1.5); // the middle of a 3x3 wall
    p.input.attack = true;
    const wallCount = () => [9, 10, 11].reduce((n, x) => n + [0, 1, 2].filter((dy) => g.world.get(x, y + dy, 32) === B.STONE).length, 0);
    for (let i = 0; i < 60 && wallCount() === 9; i++) g.update(1 / 60);
    assert.strictEqual(wallCount(), 8, 'one block, not a 3x3 face');
    assert(g.elapsed < GC.BLOCKS[B.STONE].hardness / 3, 'quick: ' + g.elapsed.toFixed(2));
  },
  'hammer aim predicts exactly the blocks a swing smashes'() {
    const { g, p, y } = range('hammer');
    for (let x = 8; x <= 12; x++) for (let dy = 0; dy < 4; dy++) for (const z of [33, 34]) g.world.set(x, y + dy, z, B.STONE);
    p.pitch = Math.atan2((y + 1.5) - p.eye().y, 2.5);
    const aim = g.hammerAim(p);
    assert(aim && aim.cells && !aim.victim);
    const key = (c) => c.join(',');
    const predicted = new Set(aim.cells.map(key));
    let smashed = null;
    const emit = g.emit.bind(g);
    g.emit = (type, e) => { if (type === 'smash') smashed = e.cells.map(key); return emit(type, e); };
    p.input.attack = true;
    run(g, 0.05);
    assert(smashed && smashed.length === predicted.size && smashed.every((c) => predicted.has(c)));
  },
  'hammer and rocket destroy several blocks; base blocks survive'() {
    for (const weapon of ['hammer', 'rocket']) {
      const g = fresh(), p = g.player;
      give(p, weapon);
      p.weapon = weapon;
      p.pos = { x: 10.5, y: g.world.surface(10, 30) + 1, z: 30.5 };
      p.pitch = -1.2;
      const count = () => g.world.data.reduce((n, id) => n + (id !== B.AIR), 0);
      const before = count();
      p.input.attack = true;
      run(g, 0.6);
      assert(before - count() >= 5, weapon + ' only removed ' + (before - count()));
      g.smash(p, { x: 20.5, y: GC.GROUND + 2, z: 18.5 }, 2);
      assert.strictEqual(g.world.get(20, GC.GROUND + 2, 18), B.BLUE);
    }
  },
  'collecting every part assembles the weapon'() {
    const g = fresh(), p = g.player;
    run(g, 0.5);
    WEAPONS.rifle.parts.forEach((_, index) => {
      assert(!p.has('rifle'));
      g.collect(p, { type: 'part', weapon: 'rifle', index });
    });
    assert(p.has('rifle') && p.ammo.rifle === WEAPONS.rifle.ammo);
  },
  'cube: take, plant on the enemy target, detonate, score'() {
    const g = fresh(), p = g.player;
    p.pos = { ...g.world.cubeHome };
    run(g, 0.2);
    assert.strictEqual(g.cube.carrier, p);
    p.pos = { ...g.targetPad(0) };
    p.input.interact = true;
    run(g, GC.RULES.plantTime + 0.5);
    assert.strictEqual(g.cube.state, 'planted');
    p.input.interact = false;
    p.pos = { x: 5.5, y: 12, z: 30.5 };
    run(g, GC.RULES.fuse + 0.5);
    assert.deepStrictEqual(g.score, [1, 0]);
  },
  'cube: defenders can defuse'() {
    const g = fresh(), p = g.player, enemy = g.actors[5];
    Object.assign(g.cube, { state: 'planted', team: 1, fuse: 30, pos: { ...g.targetPad(1) } });
    p.pos = { ...g.cube.pos };
    enemy.pos = { x: 5.5, y: 12, z: 60.5 };
    p.input.interact = true;
    run(g, GC.RULES.defuseTime + 0.5);
    assert.strictEqual(g.cube.team, null);
    assert.strictEqual(p.defuses, 1);
  },
  'footsteps: only when moving on the ground, plus landings'() {
    const g = fresh(), p = g.player, steps = new GC.Footsteps(), heard = [];
    const walk = (seconds) => {
      heard.length = 0;
      for (let i = 0; i < seconds * 60; i++) {
        g.update(1 / 60);
        steps.update(g, 1 / 60, (f) => { if (f.actor === p) heard.push(f); });
      }
      return heard.map((f) => f.kind);
    };
    walk(0.5);
    assert.deepStrictEqual(walk(1), []); // standing
    p.input.forward = 1;
    const kinds = walk(1);
    assert(kinds.length >= 2 && kinds.every((k) => k === 'step'), 'walking: ' + kinds);
    assert(heard.every((f) => f.block));
    p.input.forward = 0;
    walk(0.5);
    p.input.jump = true;
    assert.deepStrictEqual(walk(0.3), []); // airborne
    p.input.jump = false;
    assert.deepStrictEqual(walk(1), ['land']);
  },
  'a tie at 20 minutes goes to sudden death'() {
    const g = fresh();
    assert.strictEqual(g.time, 20 * 60);
    g.time = 0.01;
    run(g, 0.1);
    assert(g.overtime && !g.over);
  },
  'classic mode has no brick rules'() {
    const g = fresh();
    assert.strictEqual(g.brick, null);
    assert.strictEqual(g.world.get(25, GC.GROUND + 1, 18), B.BLUE);
  },
  'stamp: spawn with bricks, one press lays a wall that later fades'() {
    const g = fresh('stamp'), p = g.player;
    assert.strictEqual(p.blockCount(), 24);
    p.pos = { x: 32.5, y: GC.GROUND + 1, z: 40.5 };
    p.protectT = 0;
    run(g, 0.3);
    assert.strictEqual(g.brick.wall(p), 6);
    const count = () => g.world.data.reduce((n, id) => n + (id === B.STAMPED), 0);
    assert.strictEqual(count(), 6);
    run(g, 42);
    assert.strictEqual(count(), 0);
    assert(p.blockCount() > 50, 'meter refills');
  },
  'economy: keep half on death, trade bricks for ammo'() {
    const g = fresh('economy'), p = g.player;
    assert.strictEqual(p.blockCount(), 16);
    give(p, 'bow');
    p.ammo.bow = 0;
    p.weapon = 'bow';
    assert.strictEqual(g.brick.trade(p), 'bow');
    assert.deepStrictEqual([p.ammo.bow, p.blockCount()], [6, 4]);
    p.blocks.planks = 40;
    p.protectT = 0;
    g.damage(p, 999, null, 'fall');
    assert(g.pickups.every((i) => i.type !== 'blocks'));
    run(g, GC.RULES.respawn + 0.5);
    assert.strictEqual(p.blockCount(), 36);
  },
  'spawners showing the same part sit far apart, on every rotation'() {
    for (const seed of [5, 11, 2016]) {
      const g = new GC.Game({ seed });
      for (let epoch = 0; epoch < 4; epoch++) {
        for (const a of g.spawners)
          for (const b of g.spawners)
            if (a !== b && a.weapon === b.weapon && a.index === b.index)
              assert(Math.hypot(a.x - b.x, a.z - b.z) >= 25, `${a.weapon} ${a.index} at ${a.x},${a.z} and ${b.x},${b.z}`);
        g.elapsed += GC.RULES.partRotate;
        g.rotateParts();
      }
    }
  },
  'every projectile knocks out the block it hits'() {
    for (const w of ['bow', 'rifle', 'blunderbuss', 'rail']) {
      const { g, p, y } = range(w);
      g.world.set(10, y + 1, 36, B.STONE);
      p.input.attack = true;
      run(g, 0.05);
      p.input.attack = false;
      run(g, 1);
      assert.strictEqual(g.world.get(10, y + 1, 36), B.AIR, w);
      assert.strictEqual(p.ammo[w], WEAPONS[w].ammo - 1, w);
    }
  },
  'right click digs with any weapon in hand, without firing it'() {
    const { g, p, y } = range('bow');
    g.world.set(10, y + 1, 32, B.STONE);
    p.input.dig = true;
    run(g, GC.BLOCKS[B.STONE].hardness + 0.2);
    assert.strictEqual(g.world.get(10, y + 1, 32), B.AIR);
    assert.strictEqual(p.ammo.bow, WEAPONS.bow.ammo);
    assert(p.blocks.stone > 0);
  },
  'walking into a one-block ledge steps up onto it; two blocks still need a jump'() {
    for (const [height, climbs] of [[1, true], [2, false]]) {
      const { g, p, y } = range('sword');
      for (let dy = 0; dy < height; dy++) for (let x = 7; x <= 13; x++) g.world.set(x, y + dy, 33, B.STONE);
      p.input.forward = 1;
      run(g, 1.5);
      p.input.forward = 0;
      assert.strictEqual(p.pos.z > 33.5, climbs, `ledge ${height}: z ${p.pos.z.toFixed(2)}`);
      if (climbs) assert(Math.abs(p.pos.y - (y + 1)) < 0.01 || p.pos.y === y, 'stands on top, then walks off');
    }
  },
  'thunder rail: through every enemy in line, headshots always kill'() {
    const { g, p, y } = range('rail');
    const foes = g.actors.filter((a) => a.team !== p.team).slice(0, 3);
    foes.forEach((f, i) => { Object.assign(f.pos, { x: 10.5, y, z: 33.5 + i * 2 }); f.protectT = 0; });
    p.pitch = Math.atan2(GC.ACTOR.EYE - GC.ACTOR.EYE, 1); // level: the bolt runs at eye height, through the heads
    p.input.attack = true;
    run(g, 0.05);
    p.input.attack = false;
    run(g, 0.5);
    assert(foes.every((f) => !f.alive), foes.map((f) => f.hp).join());
  },
  'thunder rail: bores through three blocks, weakening with each, and stops at the third'() {
    const { g, p, y } = range('rail');
    for (const z of [33, 35, 37, 39]) g.world.set(10, y, z, B.STONE);
    const foe = g.actors.find((a) => a.team !== p.team);
    Object.assign(foe.pos, { x: 10.5, y, z: 36.5 }); // in the gap behind two blocks
    foe.protectT = 0;
    p.pitch = -0.32; // low: chest and legs, not the head
    p.pos.z = 30.5;
    const shoot = () => { p.cooldown = 0; p.input.attack = true; run(g, 0.05); p.input.attack = false; run(g, 0.5); };
    // aim along the lane at body height
    p.pitch = Math.atan2((y + 0.5) - (p.eye().y - 0.08), 6);
    shoot();
    const broken = [33, 35, 37, 39].filter((z) => g.world.get(10, y, z) === B.AIR);
    assert.deepStrictEqual(broken, [33, 35, 37], 'three blocks bored, the fourth stops nothing');
    assert(foe.alive && foe.hp < 100 && foe.hp > 100 - WEAPONS.rail.dmg, `weakened hit: hp ${foe.hp.toFixed(1)}`);
  },
  'crouching enemies are spotted at about half range'() {
    const g = new GC.Game({ seed: 5 }), bot = g.brains[0], me = bot.a;
    const foe = g.actors.find((a) => a.team !== me.team);
    const far = bot.cfg.vision * 0.75;
    Object.assign(me.pos, { x: 32, y: 40, z: 20 }); me.yaw = Math.PI; me.pitch = 0;
    Object.assign(foe.pos, { x: 32, y: 40, z: 20 + far });
    for (let x = 28; x <= 36; x++) for (let z = 18; z <= 22 + far; z++) for (let yy = 40; yy < 44; yy++) g.world.set(x, yy, z, B.AIR);
    foe.crouching = false;
    assert(bot.canSee(foe, false), 'standing: seen');
    foe.crouching = true;
    assert(!bot.canSee(foe, false), 'crouching: missed');
    foe.pos.z = 20 + bot.cfg.vision * 0.4;
    assert(bot.canSee(foe, false), 'crouching up close: seen');
  },
  'powder smoke from a shot hides players from bots until it drifts off'() {
    const g = new GC.Game({ seed: 5 }), bot = g.brains[0], me = bot.a;
    const foe = g.actors.find((a) => a.team !== me.team);
    for (let x = 20; x <= 44; x++) for (let z = 14; z <= 40; z++) for (let yy = 40; yy < 45; yy++) g.world.set(x, yy, z, B.AIR);
    Object.assign(me.pos, { x: 32, y: 40, z: 18 }); me.yaw = Math.PI; me.pitch = 0;
    Object.assign(foe.pos, { x: 32, y: 40, z: 32 }); foe.yaw = 0; foe.pitch = 0;
    assert(bot.canSee(foe, false), 'clear air');
    give(foe, 'blunderbuss'); foe.weapon = 'blunderbuss';
    g.fire(foe, WEAPONS.blunderbuss, 'blunderbuss');
    assert(!bot.canSee(foe, false), 'hidden by the shooter\'s own smoke');
    g.elapsed += GC.SMOKE.blunderbuss[1] + 0.1;
    g.update(1 / 60);
    assert(bot.canSee(foe, false), 'seen again once it clears');
  },
  'castle: team doors, walls that crack before they break'() {
    const g = fresh('castle'), p = g.player, y = GC.GROUND + 1;
    assert.strictEqual(g.world.get(22, y, 18), B.BLUEDOOR);
    const walkThrough = (a) => {
      Object.assign(a.pos, { x: 23, y, z: 16.5 });
      a.yaw = Math.PI; // towards +z
      a.input.forward = 1;
      run(g, 1);
      a.input.forward = 0;
      return a.pos.z > 19;
    };
    assert(walkThrough(p), 'own door');
    assert(!walkThrough(g.actors[5]), 'enemy door');
    assert.strictEqual(g.world.get(22, y, 18), B.BLUEDOOR);
    const at = { x: 28.5, y: y + 1.5, z: 19 };
    const walls = () => g.world.data.reduce((n, id) => n + (id === B.BLUEWALL), 0);
    const before = walls();
    g.explode(at, 4, 2.4, 0, null, 'rocket');
    assert.strictEqual(walls(), before);
    g.explode(at, 4, 2.4, 0, null, 'rocket');
    assert(walls() < before);
  },
  'castle: shots bounce off base walls'() {
    const g = fresh('castle'), p = g.player, y = GC.GROUND + 1;
    give(p, 'rifle');
    p.weapon = 'rifle';
    p.protectT = 0;
    g.world.set(28, y + 1, 18, B.BLUEWALL);
    for (let z = 19; z < 26; z++) for (let dy = 0; dy < 3; dy++) g.world.set(28, y + dy, z, B.AIR);
    Object.assign(p.pos, { x: 28.5, y, z: 24.5 });
    p.yaw = 0; p.pitch = 0; // towards -z
    p.input.attack = true;
    run(g, 0.05);
    p.input.attack = false;
    run(g, 0.5);
    assert.strictEqual(p.ammo.rifle, WEAPONS.rifle.ammo - 1);
    assert.strictEqual(g.world.get(28, y + 1, 18), B.BLUEWALL);
  },
  'bunker: bricks by the planted cube are tough, block the defuse, then vanish'() {
    const g = fresh('eco_bunker'), p = g.player, foe = g.actors[5];
    const pad = g.targetPad(0);
    Object.assign(p.pos, { x: pad.x + 1.5, y: pad.y, z: pad.z });
    g.cube.state = 'carried';
    g.cube.carrier = p;
    p.input.interact = true;
    run(g, GC.RULES.plantTime + 0.5);
    assert.strictEqual(g.cube.state, 'planted');
    p.input.interact = false;
    assert.strictEqual(p.blockCount(), 40);
    Object.assign(foe.pos, { x: pad.x - 2, y: pad.y, z: pad.z });
    assert(g.canDefuse(foe));
    const x = Math.floor(pad.x) - 1, z = Math.floor(pad.z);
    for (const y of [pad.y, pad.y + 1]) for (const dz of [-1, 0, 1]) { p.placeCooldown = 0; g.placeBlock(p, x, y, z + dz); }
    assert.strictEqual(g.world.get(x, pad.y, z), B.BUNKER);
    assert(!g.canDefuse(foe));
    Object.assign(p.pos, { x: 5.5, y: 14, z: 30.5 });
    run(g, GC.RULES.fuse + 0.5);
    assert.strictEqual(g.world.get(x, pad.y, z), B.AIR);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
process.exit(failed ? 1 : 0);
