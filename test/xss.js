// Hostile network input: markup from other machines must never reach innerHTML, and malformed
// messages must not break the host. No browser: the page is a stub that records what was written.
// node test/xss.js
'use strict';
const els = {}, windowHandlers = {};
const element = () => ({ innerHTML: '', dataset: {}, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
globalThis.document = { body: element(), getElementById: (id) => els[id] || (els[id] = element()) };
globalThis.window = { addEventListener: (type, fn) => { windowHandlers[type] = fn; } };

for (const f of ['config', 'world', 'nav', 'game', 'bot', 'brick', 'brickbot']) require(`../js/sim/${f}.js`);
for (const f of ['input', 'hud']) require(`../js/client/${f}.js`);
for (const f of ['sync', 'lan']) require(`../js/net/${f}.js`);
const GC = globalThis.GC;
const assert = (ok, msg) => { if (!ok) { console.error('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
const settle = () => new Promise((r) => setTimeout(r, 5));

const EVIL = '<img src=x onerror="x()">';
const clean = (html) => !/<img/i.test(html);

// ---- a network with one rendezvous listener, which the test speaks to directly
globalThis.RTCPeerConnection = function () {};
GC.publicAddress = async () => '203.0.113.7';
let hear = null;
const sent = [];
GC.Rendezvous = { async open(room, onMessage) {
  hear = onMessage;
  return { broadcast() {}, send(to, body) { sent.push({ to, body }); }, close() {} };
} };
let peers = 0;
GC.Peer = class {
  constructor(o) { Object.assign(this, o); peers++; }
  async signal() {}
  send() {}
  sendRaw() {}
  close() { if (this.closed) return; this.closed = true; peers--; this.onClose(); }
};

/** A HUD that keeps what it would have written. */
function hud(game) {
  const h = Object.create(GC.HUD.prototype);
  Object.assign(h, { game, pad: false, feed: [], messages: [], html: {}, set(name, html) { this.html[name] = html; } });
  return h;
}

(async () => {
  // The list of games: one broadcast, no join needed.
  require('../js/net/ui.js');
  const root = els.lan;
  root.handlers.click({ target: { closest: () => ({ id: 'lan-find', dataset: {} }) } });
  await settle();
  hear({ t: 'host', name: EVIL, mode: EVIL, players: EVIL, devices: EVIL, playing: false }, 'evil');
  assert(/data-join="evil"/.test(root.innerHTML) && clean(root.innerHTML), 'game list: a hostile announcement is inert');
  hear({ t: 'host', name: { toString: 1 }, mode: '__proto__', players: { toString: 1 } }, 'evil2');
  assert(/data-join="evil2"/.test(root.innerHTML), 'game list: wrong types do not break it');
  GC.lanUI.leave();

  // A modified host, after joining: lobby, match options, snapshot, events.
  let lobby, opts, hint;
  const c = new GC.Lan.ClientSession({ name: 'Ana', onLobby: (s) => { lobby = s; }, onStart: (o) => { opts = o; }, onHint: (id, t) => { hint = t; } });
  await c.ready;
  c.message({ t: 'lobby', you: 'me', state: { host: EVIL, playing: false, settings: { mode: EVIL, perTeam: EVIL, limit: EVIL },
    devices: [{ id: 'me', name: EVIL, players: [{ name: EVIL, team: EVIL }] }, null] } });
  assert(clean(JSON.stringify(lobby)), 'lobby: names and settings are cleaned');
  c.message({ t: 'start', you: 'me', opts: { seed: 1, mode: 'classic', scoreLimit: EVIL, perTeam: 2, bots: false, allyDiff: EVIL,
    humans: [{ name: EVIL, team: 0, device: 'me', seat: 0, lastDrop: EVIL }, { name: 'Abcdefghijklmnop 2', team: 1, device: 'x', seat: 1 }] } });
  assert(clean(JSON.stringify(opts)) && !('lastDrop' in opts.humans[0]), 'match options: cleaned, no extra actor fields');
  assert(opts.humans[1].name === 'Abcdefghijklmnop 2', 'a full-length name keeps its player number');
  c.close();

  const game = new GC.Game(opts), dec = new GC.NetSync.Decoder(game);
  const [me, other] = game.actors;
  const snap = new GC.NetSync.Encoder(new GC.Game(opts)).snapshot();
  snap.t = [EVIL, EVIL, 0, EVIL, EVIL];
  snap.s = { [me.id]: [EVIL, EVIL, EVIL, EVIL, 0, [EVIL, EVIL, EVIL, EVIL, EVIL, EVIL, EVIL, EVIL, EVIL], EVIL, EVIL, EVIL, 0] };
  dec.snapshot(snap);
  game.events.length = 0;
  dec.batch({ k: 2, b: [], e: [
    { type: 'message', text: EVIL, team: EVIL },
    { type: 'death', victim: { '@a': me.id }, attacker: { name: EVIL, team: EVIL }, cause: EVIL,
      lastDrop: { dropped: [{ count: EVIL, material: EVIL }, { count: EVIL, material: 'dirt' }], destroyed: EVIL } },
    { type: 'hurt', victim: { name: EVIL, team: EVIL } },
    { type: 'over', winner: EVIL },
  ] });
  assert(game.events.length === 3 && game.winner === null, 'events: a stand-in for an actor is refused');
  const h = hud(game);
  for (const e of game.events) {
    if (e.type === 'message') h.message(e.text, e.team);
    if (e.type === 'death') { h.kill(e.victim, e.attacker, e.cause); h.deathText(e.victim, e.attacker, e.cause); }
  }
  assert(clean(h.deathInfo + h.feed.map((f) => f.html).join('') + h.scoreboard()), 'death panel, kill feed and scoreboard are inert');
  assert(game.score.every(Number.isFinite) && Number.isFinite(me.kills) && Number.isFinite(me.blocks.dirt), 'counts are numbers');

  // Escaping at output holds even if something hostile got past the receiving side.
  me.name = other.name = EVIL;
  me.kills = me.blocks.dirt = EVIL;
  me.ammo = { bow: EVIL };
  me.parts.add('bow:0').add('bow:1');
  me.lastDrop = { dropped: [{ count: EVIL, material: EVIL }], destroyed: EVIL };
  game.score = [EVIL, EVIL];
  h.label(me, true);
  h.kill(me, other, EVIL);
  h.deathText(me, other, EVIL);
  h.inventory(me);
  h.message(EVIL, EVIL);
  game.cube.state = 'carried';
  game.cube.carrier = other;
  const objective = h.objective(me);
  h.el = () => ({ style: {} });
  h.root = { classList: { toggle() {} } };
  h.hitT = h.hurtT = 0;
  h.map = { style: {} };
  h.markers = h.inventory;
  me.alive = false;
  h.game.opts.scoreLimit = EVIL;
  h.update(0.01, me, null, true, { killer: other, cause: EVIL });
  const written = Object.values(h.html).join('') + h.deathInfo + objective;
  assert(h.html.messages && h.html.kctab && h.html.scores && h.html.hotbar && clean(written), 'every HUD panel escapes what it shows');
  assert(typeof hint === 'undefined', 'no stray hints');

  // The host, against a hostile joiner.
  const host = new GC.Lan.HostSession({ name: 'Kyle', settings: { bots: false, mode: 'classic' } });
  await host.ready;
  for (let i = 0; i < 50; i++) hear({ t: 'offer', desc: {} }, 'p' + i);
  assert(peers === GC.Lan.MAX_DEVICES - 1, `pending offers are capped (${peers} links)`);
  assert(sent.some((s) => s.body.t === 'reject'), 'and the rest are turned away');
  host.message('dp0', null);
  host.message('dp0', { t: 'join', name: { toString: 1 }, count: { valueOf: 1 } });
  host.message('dp0', { t: 'team', seat: '__proto__', team: 1 });
  assert([].team === undefined, 'a seat number cannot reach Array.prototype');
  host.start();
  const match = new GC.Game(host.matchOptions());
  host.attach(match);
  const theirs = match.humans.find((a) => a.device === 'dp0');
  host.message('dp0', { t: 'in', p: 5 });
  host.message('dp0', JSON.parse(`{"t":"in","p":[null,[${theirs.id},1e999,{"toString":1},0,1e999,-1e999]]}`));
  host.beforeStep();
  assert([theirs.yaw, theirs.pitch, theirs.input.forward, theirs.input.strafe].every(Number.isFinite), 'non-finite aim is refused');
  for (const a of ['weapon:__proto__', 'weapon:constructor', 'weapon', { toString: 1 }]) host.message('dp0', { t: 'act', id: theirs.id, a });
  assert(theirs.weapon === 'pickaxe', 'bad weapon presses are ignored');
  host.close();
  await new Promise((r) => setTimeout(r, 400));
  process.exit();
})();
