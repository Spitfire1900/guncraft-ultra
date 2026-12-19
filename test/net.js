// Network mirroring: a host match streamed through JSON into a client copy that is never stepped.
// node test/net.js
'use strict';
for (const f of ['config', 'world', 'nav', 'game', 'bot', 'brick', 'brickbot']) require(`../js/sim/${f}.js`);
require('../js/net/sync.js');
const GC = globalThis.GC;
const assert = (ok, msg) => { if (!ok) { console.error('FAIL', msg); process.exitCode = 1; } };

for (const mode of ['classic', 'castle', 'stamp_bunker']) {
  const opts = { seed: 42, mode, humanPlayer: false, perTeam: 5 };
  const host = new GC.Game(opts), client = new GC.Game(opts);
  const enc = new GC.NetSync.Encoder(host), dec = new GC.NetSync.Decoder(client);
  let bytes = 0, maxSnap = 0, batches = 0, events = 0;
  const seen = new Set();
  for (let i = 0; i < 60 * 240; i++) {
    host.update(1 / 60);
    const snap = JSON.stringify(enc.snapshot());
    const batch = enc.batch();
    host.events.length = 0;
    bytes += snap.length; maxSnap = Math.max(maxSnap, snap.length);
    // Lose a tenth of the snapshots, as an unreliable channel might.
    if (i % 10 !== 3) dec.snapshot(JSON.parse(snap));
    if (batch) { const s = JSON.stringify(batch); bytes += s.length; batches++; dec.batch(JSON.parse(s)); }
    for (const e of client.events) { events++; seen.add(e.type); for (const k of ['actor', 'victim']) if (k in e) assert(e[k] instanceof GC.Actor, `${e.type}.${k} is an actor`); }
    client.events.length = 0;
    if (host.over) break;
  }
  // The last snapshot always gets through here.
  dec.snapshot(enc.snapshot());
  let worldDiff = 0;
  for (let i = 0; i < host.world.data.length; i++) if (host.world.data[i] !== client.world.data[i]) worldDiff++;
  assert(worldDiff === 0, `${mode}: world differs in ${worldDiff} cells`);
  for (let i = 0; i < host.actors.length; i++) {
    const h = host.actors[i], c = client.actors[i];
    assert(Math.abs(h.pos.x - c.pos.x) < 0.01 && Math.abs(h.pos.z - c.pos.z) < 0.01, `${mode}: ${h.name} position`);
    assert(h.alive === c.alive && Math.ceil(h.hp) === c.hp && h.weapon === c.weapon, `${mode}: ${h.name} state`);
    assert([...h.parts].sort().join() === [...c.parts].sort().join(), `${mode}: ${h.name} parts`);
    assert(h.kills === c.kills && h.deaths === c.deaths, `${mode}: ${h.name} score`);
  }
  assert(host.pickups.length === client.pickups.length, `${mode}: pickups`);
  assert(host.score.join() === client.score.join(), `${mode}: score`);
  assert(host.cube.state === client.cube.state, `${mode}: cube`);
  const secs = host.elapsed;
  console.log(`${mode}: ${secs.toFixed(0)} s, ${batches} batches, ${events} events (${seen.size} kinds), ` +
    `${(bytes / secs / 1024).toFixed(1)} KB/s per client, largest snapshot ${maxSnap} B, world diff ${worldDiff}`);
}

// The reliable batch can overtake the unreliable snapshot sent before it: that must not undo a death.
{
  const opts = { seed: 42, mode: 'classic', humanPlayer: false, perTeam: 5 };
  const host = new GC.Game(opts), client = new GC.Game(opts);
  const enc = new GC.NetSync.Encoder(host), dec = new GC.NetSync.Decoder(client);
  const stale = enc.snapshot();
  enc.snapshot();
  const victim = host.actors[1];
  victim.protectT = 0;
  host.damage(victim, 1000, host.actors[host.actors.length - 1], 'sword');
  assert(!victim.alive, 'late snapshot: the victim died on the host');
  dec.batch(JSON.parse(JSON.stringify(enc.batch())));
  dec.snapshot(stale);
  assert(!client.actors[1].alive, 'late snapshot: an older one revived a dead player');
  console.log('late snapshot after a death: checked');
}
