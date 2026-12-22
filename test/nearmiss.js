// node test/nearmiss.js  When does someone hear a shot or swing go past? (Real game, pretend sound card.)
'use strict';
for (const f of ['sim/config', 'sim/world', 'sim/nav', 'sim/game', 'sim/bot', 'sim/brick', 'sim/brickbot', 'client/bystander', 'client/audio']) require(`../js/${f}.js`);
const assert = require('assert');

const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
const node = () => new Proxy({ stopped: false, stop() { this.stopped = true; }, start() {}, connect: (n) => n, disconnect() {} }, {
  get: (o, k) => (k in o ? o[k] : (o[k] = param())),
});
const STEP = 1 / 60;

/** A listener standing in the open, an enemy, and whatever `setup` puts in the air. Returns the misses heard. */
function scene(setup, { remote = false, steps = 90 } = {}) {
  const g = new GC.Game({ seed: 5 });
  g.brains.length = 0; // freeze the CPUs
  const [me, foe] = [g.actors.find((a) => a.team === 0), g.actors.find((a) => a.team === 1)];
  for (const a of g.actors) { a.alive = a === me || a === foe; a.input = { ...a.input, attack: false }; a.protectT = 0; }
  for (let x = 20; x < 45; x++) for (let y = 15; y < 26; y++) for (let z = 20; z < 90; z++) g.world.set(x, y, z, 0);
  me.pos = { x: 32.5, y: 18, z: 55.5 }; foe.pos = { x: 32.5, y: 18, z: 85.5 };
  g.projectiles.length = 0;
  const audio = new GC.Audio(), heard = [];
  audio.ctx = new Proxy({ currentTime: 0, sampleRate: 48000 }, { get: (o, k) => (k in o ? o[k] : node) });
  audio.hearing = audio.bus = audio.reverbIn = node();
  audio.pickTake = () => null;
  audio.probe = () => {};
  audio.hold = () => true;
  audio.world = g.world;
  const plain = audio.miss;
  audio.miss = function (type, o) { const v = plain.call(this, type, o); if (v) heard.push({ type, d: o.d, v, due: audio.ctx.currentTime + o.lead }); return v; };
  audio.setListeners([{ pos: me.eye(), yaw: 0 }]);
  const shoot = (type, dx, dy = 0, owner = foe, count = 1) => {
    const e = me.eye();
    for (let i = 0; i < count; i++) g.projectiles.push({ id: g.nextId++, type, owner, life: 3, pos: { x: e.x + dx + i * 0.05, y: e.y + dy, z: e.z + 28 }, vel: { x: 0, y: (0.5 * GC.WEAPONS[type].gravity * 28) / GC.WEAPONS[type].speed, z: -GC.WEAPONS[type].speed } }); // aimed high for its drop
  };
  const ret = setup({ g, me, foe, shoot, audio });
  let crossed = null;
  for (let i = 0; i < steps; i++) {
    g.updateProjectiles(STEP);
    if (crossed === null && g.projectiles.some((p) => p.pos.z < me.pos.z)) crossed = audio.ctx.currentTime;
    if (remote) g.projectiles = g.projectiles.map((p) => ({ ...p, pos: { ...p.pos }, vel: { ...p.vel } }));
    audio.tick(g, [me], true);
    audio.ctx.currentTime += STEP;
  }
  return { heard, crossed, ret };
}

const check = (name, fn) => { fn(); console.log('ok   ' + name); };

for (const type of ['rifle', 'bow', 'rocket', 'rail', 'blunderbuss']) {
  check(`${type}: a close shot is heard once, as it goes by`, () => {
    const { heard, crossed } = scene(({ shoot }) => shoot(type, 1.2));
    assert.equal(heard.length, 1);
    assert.equal(heard[0].type, type);
    assert(crossed !== null && Math.abs(heard[0].due - crossed) < 0.04, `peaks at ${heard[0].due}, passes at ${crossed}`);
    assert(!heard[0].v.src.stopped);
  });
}
check('a joining machine, whose projectiles are new objects each snapshot, hears it once too', () => {
  assert.equal(scene(({ shoot }) => shoot('rifle', 1.2), { remote: true }).heard.length, 1);
});
check('a volley of pellets is one pass', () => assert.equal(scene(({ shoot, foe }) => shoot('blunderbuss', 1, 0, foe, 10)).heard.length, 1));
check('your own shots make no pass', () => assert.equal(scene(({ shoot, me }) => shoot('rifle', 1.2, 0, me)).heard.length, 0));
check('a shot that hits you is not a miss', () => {
  for (const type of ['rifle', 'bow', 'rocket', 'rail']) assert.equal(scene(({ shoot }) => shoot(type, 0, -0.5)).heard.length, 0, type);
});
check('a shot a wall stops first is not a miss', () => {
  const wall = ({ g, shoot }) => { for (let x = 20; x < 45; x++) for (let y = 15; y < 26; y++) g.world.set(x, y, 58, GC.B.BEDROCK); shoot('rifle', 1.2); };
  assert.equal(scene(wall).heard.length, 0);
});
check('a shot stopped on its way has its sound cut', () => {
  const { heard } = scene(({ g, shoot }) => {
    shoot('rocket', 1.2);
    const step = g.updateProjectiles.bind(g);
    let n = 0;
    g.updateProjectiles = (dt) => { step(dt); if (++n === 40) g.projectiles.length = 0; };
  });
  assert.equal(heard.length, 1);
  assert(heard[0].v.src.stopped);
});
check('a shot far away is not a miss', () => assert.equal(scene(({ shoot }) => shoot('rifle', 14)).heard.length, 0));
check('melee: a swing at the air by your head is a miss; facing away or out of reach is not', () => {
  const swing = (z, yaw) => scene(({ foe, me, audio }) => { foe.pos = { x: 32.5, y: 18, z }; foe.yaw = yaw; foe.pitch = 0; return audio.swipe(foe, 'sword', [me]); }, { steps: 1 }).ret;
  assert.equal(swing(59, 0), true);
  assert.equal(swing(59, Math.PI), false);
  assert.equal(swing(65, 0), false);
});
check('every weapon has a sound for everyone else', () => {
  for (const w of GC.WEAPON_ORDER) {
    assert(GC.SOUNDS['them:use:' + w] && GC.SOUNDS[`miss:${w}:0`], w);
    assert(GC.SOUNDS[w === 'rocket' ? 'them:explosion:hit' : 'them:hit:' + w], w);
  }
});
check("other players' weapons carry no further, and are no louder, than they always were", () => {
  const { SOUNDS, LOOPS } = GC.audioLab;
  for (const n of Object.keys(SOUNDS).filter((k) => k.startsWith('them:') && !SOUNDS[k].sustain)) {
    const was = SOUNDS[n.slice(5)] || SOUNDS.explosion;
    for (const k of ['range', 'loud', 'send', 'deafen']) assert.equal(SOUNDS[n][k], was[k], `${n} ${k}`);
  }
  for (const [n, was] of [['motor', 'drill:motor'], ['grind', 'drill:grind'], ['flight', 'rocket:flight']]) assert.equal(LOOPS['them:' + n][1], LOOPS[was][1], n);
});
check('every one of those sounds renders at its intended level', () => {
  // Rebuilt from source text, as the audio workers do, so a stray outside reference shows up.
  const { SOUNDS, LOOPS, renderTake, loudness } = GC.audioLab;
  for (const name of [...Object.keys(SOUNDS), ...Object.keys(LOOPS)].filter((n) => /^(them|miss):/.test(n) && !(SOUNDS[n] && SOUNDS[n].sustain))) {
    const d = renderTake(name, 48000), want = SOUNDS[name] ? SOUNDS[name].loud : LOOPS[name][1];
    assert(d.every(Number.isFinite), name);
    assert(Math.abs(loudness(d, 48000) - want) < 2.5, `${name}: ${loudness(d, 48000)}, wanted ${want}`);
  }
  const lib = { SOUNDS: { ...SOUNDS }, LOOPS: { ...LOOPS }, Score: GC.audioLab.Score, loudness, renderTake() {} };
  const alone = new Function(`return (${GC.bystanderSounds.toString()})`)()(lib);
  assert(alone.renderTake('miss:rifle:0', 48000).length > 0);
});
console.log('all passed');
