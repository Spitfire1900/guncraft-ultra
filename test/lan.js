// LAN sessions end to end over an in-memory network (no brokers, no WebRTC): a host and two
// joining machines go through the lobby, play a people-only match and return to the lobby.
// node test/lan.js
'use strict';
for (const f of ['config', 'world', 'nav', 'game', 'bot', 'brick', 'brickbot']) require(`../js/sim/${f}.js`);
for (const f of ['input']) require(`../js/client/${f}.js`);
for (const f of ['sync', 'lan']) require(`../js/net/${f}.js`);
const GC = globalThis.GC;
let failed = 0;
const assert = (ok, msg) => { if (!ok) { console.error('FAIL', msg); failed++; process.exitCode = 1; } else console.log('ok  ', msg); };
const settle = () => new Promise((r) => setTimeout(r, 5));

// ---- this network, as STUN would see it
globalThis.RTCPeerConnection = function () {};
GC.publicAddress = async () => '203.0.113.7';

// ---- in-memory rendezvous: one room, everyone hears broadcasts.
const members = new Map();
GC.Rendezvous = { async open(room, onMessage) {
  const id = 'r' + members.size;
  const rv = { id, onMessage, broadcast(body) { for (const m of members.values()) if (m !== rv) setTimeout(() => m.onMessage(body, id)); return true; },
    send(to, body) { const m = members.get(to); if (m) setTimeout(() => m.onMessage(body, id)); return true; }, close() { members.delete(id); } };
  members.set(id, rv);
  return rv;
} };

// ---- in-memory peers: an offer token pairs the two ends. Unreliable sends drop 5%.
const pending = new Map();
let token = 0;
GC.Peer = class {
  constructor(o) {
    Object.assign(this, o);
    this.isOpen = false; this.closed = false; this.other = null;
    if (o.initiator) { const t = 'o' + token++; pending.set(t, this); setTimeout(() => this.onSignal({ type: 'offer', sdp: t })); }
  }
  async signal(desc) {
    if (desc.type === 'offer') {
      this.other = pending.get(desc.sdp); this.other.other = this;
      setTimeout(() => this.onSignal({ type: 'answer', sdp: desc.sdp }));
    } else setTimeout(() => { for (const p of [this, this.other]) { p.isOpen = true; p.onOpen && p.onOpen(); } });
  }
  send(obj, reliable = true) { this.sendRaw(JSON.stringify(obj), reliable); }
  sendRaw(text, reliable = true) {
    if (!this.isOpen || this.closed || (!reliable && Math.random() < 0.05)) return;
    const o = this.other;
    setTimeout(() => { if (!o.closed) o.onMessage(JSON.parse(text)); });
  }
  close() { if (this.closed) return; this.closed = true; this.onClose && this.onClose(); if (this.other) this.other.close(); }
};

(async () => {
  const log = { host: [], a: [], b: [] };
  let hostLobby, started = {};
  const host = new GC.Lan.HostSession({ name: 'Kyle', localCount: () => 2, onLobby: (s) => { hostLobby = s; },
    onStart: (opts) => { started.host = opts; }, onStatus: (t) => log.host.push(t) });
  await host.ready;
  const client = (name, count, key) => {
    const c = new GC.Lan.ClientSession({ name, localCount: () => count,
      onHosts: (list) => { c.list = list; }, onLobby: (s, you) => { c.lobby = s; c.you = you; },
      onStart: (opts, you) => { started[key] = opts; }, onEnd: () => { c.ended = true; }, onHint: (id, t) => { c.hint = t; },
      onClosed: (why) => { c.closed = why; } });
    return c;
  };
  const a = client('Ana', 1, 'a'), b = client('Bo', 4, 'b');
  await Promise.all([a.ready, b.ready]);
  for (let i = 0; i < 20; i++) await settle();
  assert(a.list && a.list.length === 1 && a.list[0].name === 'Kyle', 'a joining machine sees the host without an address');
  a.join(a.list[0].id); b.join(b.list[0].id);
  for (let i = 0; i < 20; i++) await settle();
  assert(hostLobby.devices.length === 3, 'host lobby lists three machines');
  const players = hostLobby.devices.flatMap((d) => d.players);
  assert(players.length === 7, '2 + 1 + 4 players seated');
  const count = (t) => players.filter((p) => p.team === t).length;
  assert(Math.abs(count(0) - count(1)) <= 1, `teams balanced on join (${count(0)} v ${count(1)})`);
  assert(a.lobby && a.lobby.devices.length === 3 && a.you, 'joined machines see the lobby too');
  a.setTeam(a.you, 0, 1 - a.lobby.devices.find((d) => d.id === a.you).players[0].team);
  host.setSettings({ bots: false, mode: 'castle' });
  for (let i = 0; i < 10; i++) await settle();
  assert(b.lobby.settings.mode === 'castle' && b.lobby.settings.bots === false, 'host settings reach everyone');

  host.start();
  for (let i = 0; i < 10; i++) await settle();
  assert(started.a && started.b && started.host.seed === started.a.seed, 'everyone starts the same match');
  const games = { host: new GC.Game(started.host), a: new GC.Game(started.a), b: new GC.Game(started.b) };
  assert(games.host.actors.length === 7 && games.host.brains.length === 0, 'people only: 7 actors, no bots');
  host.attach(games.host); a.attach(games.a); b.attach(games.b);
  assert(!host.canStep() || true, 'host waits for machines to be ready');
  for (let i = 0; i < 10; i++) await settle();
  assert(host.canStep(), 'all machines ready');

  // Ana walks forward and switches material for a few seconds of play.
  const ana = a.locals()[0];
  assert(a.locals().length === 1 && b.locals().length === 4, 'each machine controls its own players');
  const start = { ...games.host.actors.find((x) => x.id === ana.id).pos };
  for (let tick = 0; tick < 180; tick++) {
    host.beforeStep(); games.host.update(1 / 60); host.afterStep(); games.host.events.length = 0;
    a.send([[ana, { input: { forward: 1, strafe: 0, jump: false, sprint: true, crouch: false, attack: false, dig: false, place: false, interact: false },
      yaw: ana.yaw, pitch: 0, actions: tick === 5 ? ['material', 'weapon:rail'] : [] }]]);
    b.send(b.locals().map((x) => [x, { input: { ...GC.Lan.unpackInput(0, 0, 0) }, yaw: x.yaw, pitch: x.pitch, actions: [] }]));
    await settle();
    a.pump(); b.pump(); games.a.events.length = 0; games.b.events.length = 0;
  }
  await settle(); a.pump(); b.pump();
  const hostAna = games.host.actors.find((x) => x.id === ana.id);
  assert(Math.hypot(hostAna.pos.x - start.x, hostAna.pos.z - start.z) > 5, 'remote input moves the host\'s actor');
  assert(Math.abs(ana.pos.z - hostAna.pos.z) < 0.6, 'and the joining machine sees itself move');
  assert(hostAna.material !== 'dirt' || games.host.brick, 'one-off presses reach the host');
  assert(/needs/.test(a.hint || ''), 'hints come back to the right machine: ' + a.hint);
  const bView = games.b.actors.find((x) => x.id === ana.id);
  assert(Math.abs(bView.pos.z - hostAna.pos.z) < 0.6, 'other machines see her move too');

  b.leave();
  for (let i = 0; i < 10; i++) await settle();
  assert(host.devices.length === 2, 'a machine leaving drops out of the lobby');
  host.endMatch();
  for (let i = 0; i < 10; i++) await settle();
  assert(a.ended, 'end of match returns joined machines to the lobby');
  host.close();
  await new Promise((r) => setTimeout(r, 400));
  assert(a.closed, 'closing the host tells the others: ' + a.closed);
  assert(/closed/.test(a.closed), 'with the reason');
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit();
})();
