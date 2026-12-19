// The LAN section of the menu: host or find a game, the lobby (teams and settings), and wiring a
// networked match into the main loop through GC.loop.
(function (GC) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STORE = 'guncraft-ultra-lan';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DIFFS = ['easy', 'medium', 'hard', 'expert', 'mixed'];
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  let prefs = { name: '', room: '' };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { /* storage unavailable */ }
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch { /* ignore */ } };
  /** The single-player menu's settings, as defaults for a hosted game. */
  const menuSettings = () => { try { return JSON.parse(localStorage.getItem('guncraft-ultra') || '{}'); } catch { return {}; } };

  let root = $('lan');
  if (!root) {
    root = document.createElement('div');
    root.id = 'lan';
    const at = document.querySelector('#menu .buttons');
    at.parentNode.insertBefore(root, at.nextSibling);
  }

  let session = null;
  let view = 'idle'; // idle | browse | lobby | match
  let lobby = null, you = null, hosts = [], status = '', statusError = false;
  let resultShown = false;
  const localCount = () => (GC.localPlayerCount ? GC.localPlayerCount() : 1);
  const defaults = { apply: GC.loop && GC.loop.apply, step: GC.loop && GC.loop.step, locals: GC.loop && GC.loop.locals };

  function setView(v) {
    view = v;
    document.body.dataset.lan = session ? (session.isHost ? 'host' : 'client') + '-' + v : '';
    render();
  }

  function onStatus(text, error) { status = text; statusError = !!error; render(); }

  // --------------------------------------------------------------- actions

  function host() {
    leave();
    const m = menuSettings();
    session = new GC.Lan.HostSession({
      name: prefs.name, room: prefs.room, localCount,
      settings: { mode: m.mode || 'stamp_bunker', limit: +(m.limit || 3), perTeam: +(m.team || GC.PER_TEAM), ally: m.ally || 'medium', enemy: m.enemy || 'medium', bots: true },
      onLobby: (s, y) => { lobby = s; you = y; render(); },
      onStatus, onStart: (opts) => begin(opts, 'host'),
    });
    status = 'Finding this network…';
    setView('lobby');
  }

  function browse() {
    leave();
    hosts = [];
    session = new GC.Lan.ClientSession({
      name: prefs.name, room: prefs.room, localCount,
      onHosts: (list) => { hosts = list; render(); },
      onLobby: (s, y) => { lobby = s; you = y; if (view !== 'match') setView('lobby'); else render(); },
      onStart: (opts, y) => { you = y; begin(opts, y); },
      onEnd: () => backToLobby(),
      onHint: (id, text) => { (hints.get(id) || hints.set(id, []).get(id)).push(text); },
      onStatus,
      onClosed: (why) => {
        const wasMatch = view === 'match';
        restoreLoop();
        lobby = null;
        status = why; statusError = true;
        setView('browse');
        if (wasMatch && GC.toMenu) GC.toMenu();
      },
    });
    status = 'Finding this network…';
    setView('browse');
  }

  function leave() {
    if (!session) return;
    const wasMatch = view === 'match';
    session.close();
    session = null;
    lobby = null;
    restoreLoop();
    if (wasMatch && GC.toMenu) GC.toMenu();
    status = '';
    setView('idle');
  }

  // ----------------------------------------------------------------- match

  const hints = new Map(); // actor id -> hints from the host waiting to show
  let outbox = [];

  function begin(opts, me) {
    const loop = GC.loop;
    resultShown = false;
    loop.live = true;
    loop.locals = (g) => g.humans.filter((a) => a.device === me);
    loop.over = () => { resultShown = true; render(); };
    if (session.isHost) {
      loop.apply = defaults.apply;
      loop.step = (g, dt) => {
        if (!session.canStep()) return;
        session.beforeStep();
        g.update(dt);
        session.afterStep();
      };
    } else {
      // Commands go to the host; the world comes back in snapshots.
      loop.apply = (g, actor, cmd) => {
        outbox.push([actor, { input: { ...cmd.input }, yaw: cmd.yaw, pitch: cmd.pitch, actions: cmd.actions.slice() }]);
        const waiting = hints.get(actor.id);
        hints.delete(actor.id);
        return waiting || [];
      };
      loop.step = () => {
        session.send(outbox);
        outbox = [];
        session.pump();
      };
    }
    setView('match');
    GC.startMatch(opts);
    session.attach(GC.current);
  }

  function restoreLoop() {
    const loop = GC.loop;
    if (!loop) return;
    loop.live = false;
    loop.apply = defaults.apply;
    loop.step = defaults.step;
    loop.locals = defaults.locals;
    loop.over = null;
    outbox = [];
    hints.clear();
  }

  function backToLobby() {
    restoreLoop();
    if (GC.toMenu) GC.toMenu();
    setView(session ? 'lobby' : 'idle');
  }

  if (GC.loop) {
    GC.loop.onPlayers = () => { if (session) session.syncLocal(); };
    GC.loop.start = () => !!session; // in a LAN game only the lobby starts matches
  }

  // ------------------------------------------------------------------ view

  function settingsHtml(s, editable) {
    const modes = GC.MODES || { classic: { name: 'Classic' } };
    const sel = (key, options) => `<select data-set="${key}"${editable ? '' : ' disabled'}>${options.map(([v, label]) =>
      `<option value="${esc(v)}"${String(s[key]) === String(v) ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
    const sizes = [...new Set([...GC.TEAM_SIZES, 6, 8, 10])].sort((a, b) => a - b);
    return `<div class="options">
      <label class="wide">Game mode ${sel('mode', Object.entries(modes).map(([id, m]) => [id, m.name]))}</label>
      <label>Detonations to win ${sel('limit', [[1, 1], [3, 3], [5, 5]])}</label>
      <label>CPU players ${sel('bots', [['true', 'Fill empty slots'], ['false', 'None: people only']])}</label>
      ${s.bots ? `<label>Players per team ${sel('perTeam', sizes.map((n) => [n, `${n} vs ${n}`]))}</label>
      <label>Blue CPUs ${sel('ally', DIFFS.map((d) => [d, cap(d)]))}</label>
      <label>Red CPUs ${sel('enemy', DIFFS.map((d) => [d, cap(d)]))}</label>` : ''}
    </div>`;
  }

  function teamsHtml(s) {
    const canMove = (d) => session.isHost || d.id === you;
    const col = (team) => {
      const rows = [];
      for (const d of s.devices) d.players.forEach((p, seat) => {
        if (p.team !== team) return;
        const mine = d.id === you;
        rows.push(`<li class="${mine ? 'mine' : ''}"><span>${esc(p.name)}</span><small>${d.id === 'host' ? 'host' : esc(d.name)}</small>${
          canMove(d) && !s.playing ? `<button class="mini" data-move="${esc(d.id)}:${seat}:${1 - team}" title="Switch team">⇄</button>` : ''}</li>`);
      });
      const n = rows.length;
      const bots = s.settings.bots ? Math.max(0, +s.settings.perTeam - n) : 0;
      if (bots) rows.push(`<li class="cpu"><span>+ ${bots} CPU</span></li>`);
      return `<div class="team-col t${team}"><h4>${GC.TEAM_NAMES[team]} <small>${n} ${n === 1 ? 'person' : 'people'}</small></h4><ul>${rows.join('')}</ul></div>`;
    };
    return `<div class="teams">${col(0)}${col(1)}</div>`;
  }

  function render() {
    const st = status ? `<p class="lan-status${statusError ? ' error' : ''}">${esc(status)}</p>` : '';
    let html = '';
    if (view === 'idle') {
      html = `<h3>LAN game</h3>
        <p class="lan-help">Play with other computers on this network: no addresses to type. One of you hosts and picks the settings.</p>
        <div class="options">
          <label>Your name <input id="lan-name" maxlength="16" placeholder="Player" value="${esc(prefs.name)}"></label>
          <label>Room code (optional) <input id="lan-room" maxlength="24" placeholder="find games automatically" value="${esc(prefs.room)}"></label>
        </div>
        <div class="buttons"><button id="lan-host">Host a LAN game</button><button id="lan-find">Find LAN games</button></div>${st}`;
    } else if (view === 'browse') {
      const list = hosts.length ? hosts.map((h) => `<li><span><b>${esc(h.name)}</b>'s game · ${esc((GC.MODES && GC.MODES[h.mode] || { name: h.mode }).name)} · ${h.players} player${h.players === 1 ? '' : 's'} on ${h.devices} machine${h.devices === 1 ? '' : 's'}</span>${
        h.playing ? '<small>match in progress</small>' : `<button class="mini" data-join="${esc(h.id)}">Join</button>`}</li>`).join('')
        : '<li class="empty">No games yet. Ask someone on this network to host one.</li>';
      html = `<h3>LAN games</h3><ul class="hosts">${list}</ul>${st}<div class="buttons"><button id="lan-leave" class="quiet">Back</button></div>`;
    } else if (view === 'lobby') {
      if (!lobby) html = `<h3>LAN lobby</h3>${st}<div class="buttons"><button id="lan-leave" class="quiet">Cancel</button></div>`;
      else {
        const isHost = session.isHost;
        const machines = lobby.devices.length;
        html = `<h3>${isHost ? 'Your LAN game' : `${esc(lobby.host)}'s LAN game`} <small>${machines}/${GC.Lan.MAX_DEVICES} machines</small></h3>
          ${settingsHtml(lobby.settings, isHost)}${teamsHtml(lobby)}${st}
          <div class="buttons">${isHost ? '<button id="lan-start">Start LAN match</button><button id="lan-shuffle" class="quiet">Shuffle teams</button>' : '<p class="lan-help">Waiting for the host to start…</p>'}
          <button id="lan-leave" class="quiet">${isHost ? 'Close game' : 'Leave'}</button></div>`;
      }
    } else if (view === 'match') {
      const isHost = session && session.isHost;
      html = `<h3>LAN match</h3><p class="lan-help">The match carries on while this menu is open.</p>
        <div class="buttons">${isHost ? `<button id="lan-end">${resultShown ? 'Back to the lobby' : 'End match for everyone'}</button>` : ''}
        <button id="lan-leave" class="quiet">${isHost ? 'Close game' : 'Leave game'}</button></div>`;
    }
    root.innerHTML = html;
  }

  root.addEventListener('input', (e) => {
    if (e.target.id === 'lan-name') { prefs.name = e.target.value; save(); }
    if (e.target.id === 'lan-room') { prefs.room = e.target.value; save(); }
  });
  root.addEventListener('change', (e) => {
    const key = e.target.dataset && e.target.dataset.set;
    if (!key || !session || !session.isHost) return;
    const v = e.target.value;
    session.setSettings({ [key]: key === 'bots' ? v === 'true' : ['limit', 'perTeam'].includes(key) ? +v : v });
  });
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'lan-host') host();
    else if (t.id === 'lan-find') browse();
    else if (t.id === 'lan-leave') leave();
    else if (t.id === 'lan-start') session.start();
    else if (t.id === 'lan-shuffle') session.shuffle();
    else if (t.id === 'lan-end') { session.endMatch(); backToLobby(); }
    else if (t.dataset.join) session.join(t.dataset.join);
    else if (t.dataset.move) {
      const [dev, seat, team] = t.dataset.move.split(':');
      session.setTeam(dev, +seat, +team);
    }
  });
  window.addEventListener('beforeunload', () => { if (session) session.close(); });

  render();
  GC.lanUI = { get session() { return session; }, leave };
})((globalThis.GC = globalThis.GC || {}));
