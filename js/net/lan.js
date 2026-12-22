// LAN sessions. One machine volunteers as host: it owns the lobby (game settings, teams), runs the
// real match and streams it out. Up to 9 more machines join, each with 1-4 local players.
//
// Lobby messages go over each peer's reliable channel. In a match the host sends a snapshot every
// tick (unreliable) and a batch of world edits and events whenever something happened (reliable);
// clients send their players' commands every tick (held input unreliable, one-off presses reliable).
(function (GC) {
  'use strict';
  const MAX_DEVICES = 10;
  const MAX_LOCAL = 4;
  const ANNOUNCE_MS = 1500;
  const HOST_TTL_MS = 5000; // a host not heard from for this long drops off the list
  const PEER_TIMEOUT_MS = 6000;
  const ZERO = { forward: 0, strafe: 0, jump: false, sprint: false, crouch: false, attack: false, dig: false, place: false, interact: false };

  // Nothing from another machine is trusted: these keep only values of the expected type.
  const str = (v) => (typeof v === 'string' ? v : '');
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const obj = (v) => (v && typeof v === 'object' ? v : {});
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
  const oneOf = (v, options, fallback) => (options.includes(v) ? v : fallback);
  const cleanName = (s, fallback, max = 16) => str(s).replace(/[<>&"]/g, '').trim().slice(0, max) || fallback;
  // Room for the number localNames adds to a full-length name.
  const playerName = (s) => cleanName(s, 'Player', 20);

  const modeId = (v) => oneOf(v, Object.keys(GC.MODES || {}), 'classic');
  const difficulty = (v) => oneOf(v, [...Object.keys(GC.DIFFICULTY), 'mixed'], 'medium');
  const teamSize = (v) => GC.clamp(Math.round(num(v)), 1, MAX_DEVICES * MAX_LOCAL);

  /** A host's lobby state, as state() builds it. */
  function cleanLobby(state) {
    const l = obj(state), s = obj(l.settings);
    return {
      host: cleanName(l.host, 'Host'), playing: !!l.playing,
      settings: { mode: modeId(s.mode), limit: num(s.limit), perTeam: teamSize(s.perTeam), bots: !!s.bots, ally: difficulty(s.ally), enemy: difficulty(s.enemy) },
      devices: list(l.devices, MAX_DEVICES).map((d) => ({
        id: str(d.id), name: cleanName(d.name, 'Player'),
        players: list(d.players, MAX_LOCAL).map((p) => ({ name: playerName(p.name), team: p.team ? 1 : 0 })),
      })),
    };
  }

  /** A host's match options, as matchOptions() builds them. */
  function cleanMatch(opts) {
    const o = obj(opts);
    return {
      seed: num(o.seed), mode: modeId(o.mode), scoreLimit: num(o.scoreLimit), allyDiff: difficulty(o.allyDiff), enemyDiff: difficulty(o.enemyDiff),
      bots: !!o.bots, perTeam: teamSize(o.perTeam),
      humans: list(o.humans, MAX_DEVICES * MAX_LOCAL).map((h) => ({ name: playerName(h.name), team: h.team ? 1 : 0, device: str(h.device), seat: num(h.seat) })),
    };
  }
  /** Local players' names: the first is yours, the rest numbered after it. */
  const localNames = (name, n) => Array.from({ length: Math.max(1, Math.min(MAX_LOCAL, n)) }, (_, i) => (i ? `${name} ${i + 1}` : name));
  const packInput = (inp) => [inp.forward, inp.strafe,
    (inp.jump ? 1 : 0) | (inp.sprint ? 2 : 0) | (inp.crouch ? 4 : 0) | (inp.attack ? 8 : 0) | (inp.dig ? 16 : 0) | (inp.place ? 32 : 0) | (inp.interact ? 64 : 0)];
  const unpackInput = (f, s, b) => ({ forward: GC.clamp(+f || 0, -1, 1), strafe: GC.clamp(+s || 0, -1, 1),
    jump: !!(b & 1), sprint: !!(b & 2), crouch: !!(b & 4), attack: !!(b & 8), dig: !!(b & 16), place: !!(b & 32), interact: !!(b & 64) });

  /** Where on the network we meet: a typed room code, or else this network's public address. */
  async function openRoom(code, onMessage) {
    let room = (code || '').trim().toLowerCase();
    if (!room) {
      if (!globalThis.RTCPeerConnection) throw new Error('This browser has no WebRTC, so LAN play is unavailable');
      const ip = await GC.publicAddress();
      if (!ip) throw new Error('Could not see this network (STUN blocked?). Agree a room code with the others instead');
      room = 'net:' + ip;
    } else room = 'code:' + room;
    if (!globalThis.crypto || !crypto.subtle) throw new Error('LAN play needs the game served over https (or opened as a local file)');
    return GC.Rendezvous.open(room, onMessage);
  }

  // ===================================================================== host

  class HostSession {
    /**
     * name: host's player name. room: optional room code. localCount(): players on this machine.
     * Callbacks: onLobby(state) whenever the lobby changes, onStatus(text), onStart(opts).
     */
    constructor({ name, room, localCount, settings, onLobby, onStatus, onStart }) {
      Object.assign(this, { onLobby, onStatus, onStart, localCount: localCount || (() => 1) });
      this.isHost = true;
      this.name = cleanName(name, 'Host');
      this.device = 'host';
      this.settings = Object.assign({ mode: 'stamp_bunker', limit: 3, perTeam: GC.PER_TEAM, bots: true, ally: 'medium', enemy: 'medium' }, settings);
      this.devices = [{ id: 'host', name: this.name, players: [] }];
      this.peers = new Map(); // device id -> { peer, lastHeard, rvId }
      this.playing = false;
      this.game = null;
      this.commands = new Map(); // actor id -> latest held command from its device
      this.syncLocal();
      this.ready = openRoom(room, (msg, from) => this.rendezvous(msg, from)).then((rv) => {
        this.rv = rv;
        rv.onStatus = (n) => this.status(n ? 'Hosting: others on this network will see your game' : 'Reconnecting to the matchmaking relays…');
        this.announce();
        this.timer = setInterval(() => this.tickLobby(), ANNOUNCE_MS);
      });
      this.ready.catch((e) => this.status(e.message, true));
    }

    status(text, error = false) { this.onStatus && this.onStatus(text, error); }

    announce() {
      if (!this.rv) return;
      const players = this.devices.reduce((n, d) => n + d.players.length, 0);
      this.rv.broadcast({ t: 'host', name: this.name, mode: this.settings.mode, players, devices: this.devices.length, playing: this.playing });
    }

    tickLobby() {
      this.announce();
      const now = Date.now();
      for (const [id, p] of this.peers) {
        if (now - p.lastHeard > PEER_TIMEOUT_MS) p.peer.close();
        else p.peer.send({ t: 'ping' }); // keeps quiet links (lobby, results screen) alive
      }
    }

    rendezvous(msg, from) {
      if (!msg || typeof from !== 'string') return;
      if (msg.t === 'hello') this.announce();
      else if (msg.t === 'offer') this.offer(msg, from);
    }

    offer(msg, from) {
      const reject = (why) => this.rv.send(from, { t: 'reject', why });
      if (this.playing) return reject('That match has already started');
      if (this.devices.length >= MAX_DEVICES) return reject(`That game is full (${MAX_DEVICES} machines)`);
      const id = 'd' + from;
      if (this.peers.has(id)) this.peers.get(id).peer.close();
      // Links still connecting count too, or offers alone could open any number of them.
      if (this.peers.size >= MAX_DEVICES - 1) return reject(`That game is full (${MAX_DEVICES} machines)`);
      const entry = { lastHeard: Date.now(), rvId: from };
      entry.peer = new GC.Peer({
        initiator: false,
        onSignal: (desc) => this.rv.send(from, { t: 'answer', desc }),
        onOpen: () => { entry.lastHeard = Date.now(); },
        onMessage: (m) => { entry.lastHeard = Date.now(); this.message(id, m); },
        onClose: () => this.drop(id),
      });
      this.peers.set(id, entry);
      entry.peer.signal(msg.desc).catch(() => entry.peer.close());
    }

    drop(id) {
      const entry = this.peers.get(id);
      if (!entry) return;
      this.peers.delete(id);
      if (this.waiting) this.waiting.delete(id);
      const d = this.devices.find((x) => x.id === id);
      if (!d) return;
      this.devices.splice(this.devices.indexOf(d), 1);
      if (this.game) {
        // Their players stand still for the rest of the match.
        for (const a of this.game.humans) if (a.device === id) { Object.assign(a.input, ZERO); this.commands.delete(a.id); }
        this.game.say(`${d.name} left the game`);
      }
      this.changed();
    }

    message(id, m) {
      if (!m) return;
      if (m.t === 'ready') {
        if (this.waiting) this.waiting.delete(id);
      } else if (m.t === 'join') {
        if (this.devices.some((d) => d.id === id)) return;
        const d = { id, name: cleanName(m.name, 'Player'), players: [] };
        this.devices.push(d);
        this.seat(d, localNames(d.name, num(m.count) || 1));
        this.changed();
      } else if (m.t === 'players') {
        const d = this.devices.find((x) => x.id === id);
        if (d && !this.playing) { this.seat(d, localNames(d.name, num(m.count) || 1)); this.changed(); }
      } else if (m.t === 'team') {
        const d = this.devices.find((x) => x.id === id);
        if (d && !this.playing && Number.isInteger(m.seat) && d.players[m.seat]) { d.players[m.seat].team = m.team ? 1 : 0; this.changed(); }
      } else if (m.t === 'in' && this.game) {
        // Held input and aim for each of that device's players.
        for (const r of Array.isArray(m.p) ? m.p.slice(0, MAX_LOCAL) : []) {
          if (!Array.isArray(r)) continue;
          const a = this.actorFor(id, r[0]);
          if (a) this.commands.set(a.id, { input: unpackInput(num(r[1]), num(r[2]), num(r[3])), yaw: num(r[4]), pitch: num(r[5]), actions: [] });
        }
      } else if (m.t === 'act' && this.game) {
        const a = this.actorFor(id, m.id);
        if (!a || typeof m.a !== 'string') return;
        const hint = this.game.act(a, m.a);
        if (hint) this.peers.get(id).peer.send({ t: 'hint', id: a.id, text: hint });
      }
    }

    actorFor(device, actorId) {
      const a = this.game && this.game.humans.find((h) => h.id === actorId);
      return a && a.device === device ? a : null;
    }

    /** Give a device's players seats, keeping teams of those already seated and balancing the rest. */
    seat(d, names) {
      const old = d.players;
      d.players = names.map((name, i) => ({ name, team: old[i] ? old[i].team : null }));
      for (const p of d.players) if (p.team === null) {
        const count = (t) => this.devices.reduce((n, x) => n + x.players.filter((q) => q.team === t).length, 0);
        p.team = count(1) < count(0) ? 1 : 0;
      }
    }

    /** The host's own player count changed in the menu. */
    syncLocal() {
      if (this.playing) return;
      this.seat(this.devices[0], localNames(this.name, this.localCount()));
      this.changed();
    }

    setTeam(deviceId, seat, team) {
      const d = this.devices.find((x) => x.id === deviceId);
      if (!d || !d.players[seat] || this.playing) return;
      d.players[seat].team = team ? 1 : 0;
      this.changed();
    }

    shuffle() {
      const all = this.devices.flatMap((d) => d.players);
      for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
      all.forEach((p, i) => { p.team = i % 2; });
      this.changed();
    }

    setSettings(patch) {
      Object.assign(this.settings, patch);
      this.changed();
    }

    /** Everything a lobby screen shows. */
    state() {
      return {
        host: this.name, playing: this.playing, settings: { ...this.settings },
        devices: this.devices.map((d) => ({ id: d.id, name: d.name, players: d.players.map((p) => ({ ...p })) })),
      };
    }

    changed() {
      const s = this.state();
      for (const [id, p] of this.peers) if (this.devices.some((d) => d.id === id)) p.peer.send({ t: 'lobby', state: s, you: id });
      this.onLobby && this.onLobby(s, 'host');
      this.announce();
    }

    /** The match options everyone builds the same Game from. */
    matchOptions() {
      const s = this.settings;
      const humans = [];
      for (const d of this.devices) d.players.forEach((p, seat) => humans.push({ name: p.name, team: p.team, device: d.id, seat }));
      const per = (t) => humans.filter((h) => h.team === t).length;
      return {
        seed: Math.floor(Math.random() * 1e6), mode: s.mode, scoreLimit: +s.limit, allyDiff: s.ally, enemyDiff: s.enemy,
        bots: !!s.bots, perTeam: s.bots ? Math.max(+s.perTeam, per(0), per(1)) : Math.max(1, per(0), per(1)), humans,
      };
    }

    start() {
      if (this.playing) return;
      const opts = this.matchOptions();
      this.playing = true;
      this.announce();
      // The clock waits (briefly) until every machine has built the match.
      this.waiting = new Set();
      this.waitUntil = Date.now() + 15000;
      for (const [id, p] of this.peers) { this.waiting.add(id); p.peer.send({ t: 'start', opts, you: id }); }
      this.onStart && this.onStart(opts, 'host');
    }

    /** Call once the Game for the match is built. */
    attach(game) {
      this.game = game;
      this.commands.clear();
      this.encoder = new GC.NetSync.Encoder(game);
    }

    /** False while joined machines are still building the match. */
    canStep() {
      if (this.waiting && this.waiting.size && Date.now() < this.waitUntil) return false;
      this.waiting = null;
      return true;
    }

    /** Before each game.update: remote players' latest held input. */
    beforeStep() {
      if (!this.game) return;
      for (const a of this.game.humans) {
        if (a.device === 'host') continue;
        const cmd = this.commands.get(a.id);
        if (cmd) GC.applyCommand(this.game, a, cmd);
      }
    }

    /** After each game.update, before its events are handled and cleared: stream the tick out. */
    afterStep() {
      if (!this.game || !this.peers.size) { if (this.encoder) this.encoder.batch(); return; }
      const snap = JSON.stringify({ t: 's', s: this.encoder.snapshot() });
      const batch = this.encoder.batch();
      const batchText = batch && JSON.stringify({ t: 'b', b: batch });
      for (const p of this.peers.values()) {
        if (batchText) p.peer.sendRaw(batchText, true);
        p.peer.sendRaw(snap, false);
      }
    }

    /** The match is over (or abandoned): everyone back to the lobby. */
    endMatch() {
      this.playing = false;
      this.game = null;
      this.encoder = null;
      for (const p of this.peers.values()) p.peer.send({ t: 'end' });
      this.changed();
    }

    close() {
      clearInterval(this.timer);
      // Say goodbye, then hang up once it has had a moment to go out.
      const peers = [...this.peers.values()];
      this.peers.clear();
      for (const p of peers) p.peer.send({ t: 'bye' });
      setTimeout(() => { for (const p of peers) p.peer.close(); }, 300);
      this.ready.then(() => this.rv.close(), () => {});
    }
  }

  // =================================================================== client

  class ClientSession {
    /**
     * name: this player's name. room: optional room code. localCount(): players on this machine.
     * Callbacks: onHosts(list), onLobby(state, you), onStart(opts, you), onEnd(), onHint(actorId, text),
     * onStatus(text, error), onClosed(reason).
     */
    constructor({ name, room, localCount, onHosts, onLobby, onStart, onEnd, onHint, onStatus, onClosed }) {
      Object.assign(this, { onHosts, onLobby, onStart, onEnd, onHint, onStatus, onClosed, localCount: localCount || (() => 1) });
      this.isHost = false;
      this.name = cleanName(name, 'Player');
      this.hosts = new Map(); // rendezvous id -> { info, seen }
      this.peer = null;
      this.device = null;
      this.game = null;
      this.ready = openRoom(room, (msg, from) => this.rendezvous(msg, from)).then((rv) => {
        this.rv = rv;
        rv.onStatus = (n) => { if (!this.peer) this.status(n ? 'Looking for games on this network…' : 'Reconnecting to the matchmaking relays…'); };
        this.rv.broadcast({ t: 'hello' });
        this.timer = setInterval(() => this.tick(), 1000);
      });
      this.ready.catch((e) => this.status(e.message, true));
    }

    status(text, error = false) { this.onStatus && this.onStatus(text, error); }

    rendezvous(msg, from) {
      if (!msg || typeof from !== 'string') return;
      if (msg.t === 'host') {
        const info = { id: from, name: cleanName(msg.name, 'Host'), mode: modeId(msg.mode), players: num(msg.players), devices: num(msg.devices), playing: !!msg.playing };
        this.hosts.set(from, { info, seen: Date.now() });
        this.listHosts();
      } else if (msg.t === 'answer' && this.peer && from === this.hostId) {
        this.peer.signal(msg.desc).catch(() => this.peer && this.peer.close());
      } else if (msg.t === 'reject' && from === this.hostId && this.peer && !this.peer.isOpen) {
        this.leave(str(msg.why).slice(0, 200));
      }
    }

    tick() {
      const now = Date.now();
      let gone = false;
      for (const [id, h] of this.hosts) if (now - h.seen > HOST_TTL_MS) { this.hosts.delete(id); gone = true; }
      if (gone) this.listHosts();
      if (this.peer) {
        if (now - this.lastHeard > PEER_TIMEOUT_MS) this.peer.close();
        else this.peer.send({ t: 'ping' });
      } else if (this.rv && now % 5000 < 1000) this.rv.broadcast({ t: 'hello' });
    }

    listHosts() { this.onHosts && this.onHosts([...this.hosts.values()].map((h) => h.info)); }

    join(hostId) {
      if (this.peer) return;
      this.hostId = hostId;
      this.lastHeard = Date.now() + 10000; // allow for connecting
      this.status('Connecting…');
      this.peer = new GC.Peer({
        initiator: true,
        onSignal: (desc) => this.rv.send(hostId, { t: 'offer', desc }),
        onOpen: () => {
          this.lastHeard = Date.now();
          this.peer.send({ t: 'join', name: this.name, count: this.localCount() });
          this.status('Connected');
        },
        onMessage: (m) => { this.lastHeard = Date.now(); this.message(m); },
        onClose: () => this.lost(),
      });
    }

    lost() {
      if (!this.peer) return;
      this.peer = null;
      const why = this.byeReason || 'Lost the connection to the host';
      this.byeReason = null;
      this.game = null;
      this.onClosed && this.onClosed(why);
    }

    leave(why) {
      this.byeReason = why || 'You left the game';
      if (this.peer) this.peer.close();
    }

    message(m) {
      if (!m) return;
      switch (m.t) {
        case 'lobby': this.device = str(m.you); this.onLobby && this.onLobby(cleanLobby(m.state), this.device); break;
        case 'start': this.device = str(m.you); this.onStart && this.onStart(cleanMatch(m.opts), this.device); break;
        case 's': if (this.decoder) this.latest = m.s; break;
        case 'b': if (this.decoder) this.batches.push(m.b); break;
        case 'hint': this.onHint && this.onHint(num(m.id), str(m.text).slice(0, 200)); break;
        case 'end': this.game = null; this.decoder = null; this.onEnd && this.onEnd(); break;
        case 'bye': this.byeReason = 'The host closed the game'; break;
      }
    }

    /** The menu's local player count changed. */
    syncLocal() { if (this.peer && this.peer.isOpen && !this.game) this.peer.send({ t: 'players', count: this.localCount() }); }

    setTeam(deviceId, seat, team) { if (this.peer && deviceId === this.device) this.peer.send({ t: 'team', seat, team }); }

    /** Call once the mirror Game for the match is built. */
    attach(game) {
      this.game = game;
      this.decoder = new GC.NetSync.Decoder(game, { own: (a) => a.device === this.device });
      this.latest = null;
      this.batches = [];
      if (this.peer) this.peer.send({ t: 'ready' });
    }

    /** This device's players, in seat order. */
    locals() { return this.game ? this.game.humans.filter((a) => a.device === this.device) : []; }

    /** Once a tick: send our players' commands ([actor, command] pairs) to the host. */
    send(commands) {
      if (!this.peer || !this.game) return;
      const held = [];
      for (const [a, cmd] of commands) {
        held.push([a.id, ...packInput(cmd.input), Math.round(cmd.yaw * 1000) / 1000, Math.round(cmd.pitch * 1000) / 1000]);
        for (const act of cmd.actions) this.peer.send({ t: 'act', id: a.id, a: act });
      }
      this.peer.send({ t: 'in', p: held }, false);
    }

    /** Once a frame: bring the mirror up to date. Returns true if anything new arrived. */
    pump() {
      if (!this.decoder) return false;
      let any = false;
      for (const b of this.batches.splice(0)) { this.decoder.batch(b); any = true; }
      if (this.latest) { any = this.decoder.snapshot(this.latest) || any; this.latest = null; }
      return any;
    }

    close() {
      clearInterval(this.timer);
      this.leave();
      this.ready.then(() => this.rv.close(), () => {});
    }
  }

  GC.Lan = { HostSession, ClientSession, MAX_DEVICES, MAX_LOCAL, localNames, packInput, unpackInput };
})((globalThis.GC = globalThis.GC || {}));
