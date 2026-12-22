// Menus, input and the main loop.
(function (GC) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STEP = 1 / 60;
  // Debris colour by block id.
  const BLOCK_COLORS = [0, 0x5f9a40, 0x86603f, 0x808084, 0x68502f, 0x3c7a30, 0xb28c56, 0, 0x8c7870, 0, 0, 0, 0, 0xd2c28c,
    0xb0503a, 0xd06a42, 0x6e4a44, 0x3a5cc4, 0xbc3e36, 0x4a6ab0, 0xb05a50];

  const canvas = $('view');
  const renderer = new GC.Renderer(canvas);
  const audio = new GC.Audio();
  const footsteps = new GC.Footsteps({ jumps: true });
  GC.audio = audio; // reachable from the developer console
  const keyboard = new GC.Keyboard();
  // How a command reaches an actor and how the world moves on. Networked play replaces these.
  GC.loop = {
    live: false, // true in a networked match: the world carries on behind this screen's menu
    locals: (g) => g.humans, // the actors played at this screen
    apply: (g, actor, cmd) => GC.applyCommand(g, actor, cmd),
    step: (g, dt) => g.update(dt),
    // Also optional: over(winner), onPlayers() when the menu's player count changes, and
    // start(), which takes over the Start button by returning true.
  };

  let game = null;
  let locals = []; // one per person at this device: { actor, controls, hud, killcam, replay }
  let recording = null; // the last few seconds of the match, for the killcams
  let state = 'menu'; // menu | playing | paused | over | console
  let timeScale = 1;
  const devConsole = new GC.DevConsole({
    game: () => game,
    newGame: (opts) => { newGame(opts); },
    timeScale: (v) => { if (v !== undefined) timeScale = v; return timeScale; },
    close: () => closeConsole(),
    hud: {
      get showMap() { return !!(locals[0] && locals[0].hud.showMap); },
      set showMap(v) { for (const l of locals) l.hud.showMap = v; },
    },
  });

  function openConsole() {
    if (state !== 'playing' || demo || GC.loop.live) return;
    state = 'console';
    keyboard.clear();
    devConsole.open();
    document.exitPointerLock();
  }

  function closeConsole() {
    if (state !== 'console') return;
    devConsole.close();
    if (game.over) return;
    state = 'playing';
    keyboard.clear();
    lock();
  }
  let demo = false;
  let acc = 0, last = performance.now(), beepT = 0;

  const settings = { mode: 'stamp_bunker', team: String(GC.PER_TEAM), ally: 'medium', enemy: 'medium', limit: '3', sens: '1',
    padsens: '1', players: '1', pads: 'on', seat0: '0', seat1: '0', seat2: '0', seat3: '0' };
  for (const [id, m] of Object.entries(GC.MODES)) $('opt-mode').add(new Option(m.name, id));
  for (const n of GC.TEAM_SIZES) $('opt-team').add(new Option(`${n} vs ${n}`, String(n)));
  for (let i = 0; i < 4; i++) {
    const row = document.createElement('div');
    row.className = 'seat';
    row.id = 'seat-row' + i;
    row.innerHTML = `<b>Player ${i + 1}</b><select id="opt-seat${i}"><option value="0">Blue team</option><option value="1">Red team</option></select><span></span>`;
    $('seats').appendChild(row);
  }
  try { Object.assign(settings, JSON.parse(localStorage.getItem('guncraft-ultra') || '{}')); } catch { /* storage unavailable */ }
  // ?mode=castle opens straight into a mode.
  const asked = new URLSearchParams(location.search).get('mode');
  if (asked) settings.mode = asked;
  if (!GC.MODES[settings.mode]) settings.mode = 'stamp_bunker';
  if (!GC.TEAM_SIZES.includes(+settings.team)) settings.team = String(GC.PER_TEAM);
  if (![1, 2, 3, 4].includes(+settings.players)) settings.players = '1';
  if (!['on', 'off'].includes(settings.pads)) settings.pads = 'on';
  GC.padsEnabled = settings.pads === 'on';
  const seats = () => Array.from({ length: +settings.players }, (_, i) => +settings['seat' + i]);
  const describe = () => {
    $('mode-blurb').textContent = GC.MODES[settings.mode].blurb;
    const teams = new Set(seats()), here = seats().length;
    const split = teams.size > 1;
    $('ally-label').textContent = split ? 'Blue CPU players' : `Your ${settings.team - here} CPU teammates`;
    $('enemy-label').textContent = split ? 'Red CPU players' : `Their ${settings.team} players`;
    for (let i = 0; i < 4; i++) $('seat-row' + i).style.display = i < here ? '' : 'none';
  };
  describe();
  for (const key of Object.keys(settings)) {
    const el = $('opt-' + key);
    el.value = settings[key];
    el.addEventListener('input', () => {
      settings[key] = el.value;
      describe();
      try { localStorage.setItem('guncraft-ultra', JSON.stringify(settings)); } catch { /* ignore */ }
      if (key === 'players' && GC.loop.onPlayers) GC.loop.onPlayers();
      if (key === 'pads') { GC.padsEnabled = el.value === 'on'; showSeats(); if (locals.length) assign(); }
    });
  }

  const devicesFor = (n) => GC.assignDevices(n, GC.pads().map((p) => p.index));

  /** Who is holding what, under each seat in the menu. */
  function showSeats() {
    const list = GC.pads(), devices = devicesFor(+settings.players), ignored = GC.padsEnabled === false;
    devices.forEach((d, i) => {
      const n = list.findIndex((p) => p.index === d.pad);
      const names = [d.keyboard ? 'Keyboard & mouse' : null, n < 0 ? null : `Controller ${n + 1}`].filter(Boolean);
      const el = $('seat-row' + i).lastElementChild;
      el.textContent = names.join(' + ') || (ignored ? 'Nothing: controllers are ignored here' : 'Press a button on a controller');
      el.className = names.length ? '' : 'missing';
    });
    $('pad-status').textContent = ignored ? 'This window ignores controllers, so another game window on this computer can have them.'
      : list.length ? `${list.length} controller${list.length > 1 ? 's' : ''} connected (running two game windows? set one to ignore them)`
        : 'Controllers appear here once you press a button on them.';
  }

  /** Share out the devices again, after controllers come or go. */
  function assign() {
    if (demo) return;
    devicesFor(locals.length).forEach((d, i) => {
      const c = locals[i].controls;
      c.keyboard = d.keyboard ? keyboard : null;
      c.pad = d.pad;
      const gp = c.gamepad();
      c.reset(gp ? GC.readPad(gp) : null); // a button still held from the menu is not a new press
      locals[i].hud.pad = !d.keyboard;
    });
  }

  const split = (n) => (w, h) => GC.layout(n, w, h);

  /** Lay the screen out for the menu (one full view) or the match (one per local player). */
  function arrange(menu) {
    const n = menu ? 1 : locals.length;
    renderer.setViews(n, split(n));
    const w = window.innerWidth, h = window.innerHeight;
    GC.layout(locals.length, w, h).forEach((rect, i) => locals[i].hud.place(rect));
    // With three players the spare quarter of the screen shows the scores.
    const spare = locals.length === 3 && GC.layout(4, w, h)[3];
    const o = $('overview');
    o.style.display = spare ? 'flex' : '';
    if (spare) Object.assign(o.style, { left: `${spare.x}px`, top: `${spare.y}px`, width: `${spare.w}px`, height: `${spare.h}px` });
  }
  window.addEventListener('resize', () => arrange(state === 'menu'));

  function newGame(opts = {}) {
    const teams = seats();
    // "Teammates" and "their players" are from your side, unless people here are on both.
    const flipped = !demo && teams.every((t) => t === 1);
    game = new GC.Game(Object.assign({
      seed: Math.floor(Math.random() * 1e6),
      mode: settings.mode,
      allyDiff: flipped ? settings.enemy : settings.ally,
      enemyDiff: flipped ? settings.ally : settings.enemy,
      scoreLimit: +settings.limit,
      perTeam: +settings.team,
      humanPlayer: !demo,
      humans: demo ? [] : teams.map((team) => ({ team })),
    }, opts));
    for (const l of locals) l.hud.remove();
    recording = new GC.Recording(game.world);
    const actors = demo ? [game.actors[0]] : GC.loop.locals(game);
    locals = actors.map((actor) => ({
      actor, controls: demo ? null : new GC.Controls(null, null), hud: new GC.HUD($('huds')), killcam: new GC.Killcam(recording), replay: null,
    }));
    assign();
    arrange(false);
    renderer.load(game);
    for (const l of locals) {
      l.hud.load(game);
      l.hud.label(l.actor, locals.length > 1);
    }
    GC.current = game;
    acc = 0;
  }

  function showMenu(mode) {
    $('menu').style.display = mode ? 'flex' : 'none';
    document.body.dataset.mode = mode || 'playing';
    $('resume').style.display = mode === 'paused' ? '' : 'none';
    $('start').textContent = mode === 'menu' ? 'Start match' : 'New match';
    $('result').style.display = mode === 'over' ? 'block' : 'none';
    if (mode) showSeats();
    arrange(mode === 'menu');
  }

  function lock() {
    try {
      const p = canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    } catch { /* needs a click */ }
  }

  function play() {
    audio.unlock();
    state = 'playing';
    keyboard.clear();
    if (document.activeElement) document.activeElement.blur();
    assign();
    showMenu(null);
    if (!demo) lock();
  }

  function pause() {
    if (state !== 'playing' || demo) return;
    state = 'paused';
    keyboard.clear();
    showMenu('paused');
    document.exitPointerLock();
  }

  /** Start a match, unless someone at the screen has nothing to play with. */
  function start() {
    showSeats();
    if (devicesFor(+settings.players).some((d) => !d.keyboard && d.pad === null)) return;
    if (GC.loop.start && GC.loop.start()) return;
    demo = false;
    newGame();
    play();
  }

  GC.localPlayerCount = () => +settings.players;
  GC.startMatch = (opts) => {
    demo = false;
    newGame(opts);
    play();
  };
  GC.toMenu = () => {
    if (state === 'console') devConsole.close();
    state = 'menu';
    keyboard.clear();
    showMenu('menu');
    document.exitPointerLock();
  };

  $('start').addEventListener('click', start);
  $('resume').addEventListener('click', play);
  canvas.addEventListener('click', () => { if (state === 'playing' && !document.pointerLockElement) lock(); });
  // Browsers hold sound back until a click or key, which a controller's buttons don't count as.
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => audio.unlock());
  // Losing the mouse (Esc, or clicking another window) pauses, unless player 1 is playing on a
  // controller: then another window on this computer can have the mouse and keyboard meanwhile.
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && !demo && !(locals[0] && locals[0].hud.pad && GC.pads().length)) pause();
  });
  window.addEventListener('blur', () => keyboard.clear());

  window.addEventListener('gamepadconnected', () => { assign(); showSeats(); });
  window.addEventListener('gamepaddisconnected', (e) => {
    const lost = locals.some((l) => l.controls && l.controls.pad === e.gamepad.index);
    if (lost) pause();
    assign();
    showSeats();
  });

  // Controllers work the menu: d-pad or stick to move and change, A to press, Start to play.
  const padSeen = new Map();
  let padFocus = null;
  function menuPads() {
    for (const gp of GC.pads()) {
      const s = GC.readPad(gp);
      s.up = s.up || s.ly < -0.6; s.down = s.down || s.ly > 0.6;
      s.left = s.left || s.lx < -0.6; s.right = s.right || s.lx > 0.6;
      const prev = padSeen.get(gp.index);
      padSeen.set(gp.index, s);
      if (!prev || state === 'playing' || state === 'console') continue;
      const hit = (b) => s[b] && !prev[b];
      const items = [...document.querySelectorAll('#menu select, #menu input, #menu button')].filter((el) => el.offsetParent);
      const at = items.indexOf(padFocus);
      if (hit('up') || hit('down')) {
        const next = at < 0 ? items.indexOf($(state === 'paused' ? 'resume' : 'start')) : (at + (hit('down') ? 1 : -1) + items.length) % items.length;
        if (padFocus) padFocus.classList.remove('padfocus');
        padFocus = items[next];
        padFocus.classList.add('padfocus');
        padFocus.focus();
      } else if ((hit('left') || hit('right')) && at >= 0) {
        const step = hit('right') ? 1 : -1;
        if (padFocus.tagName === 'SELECT') padFocus.selectedIndex = GC.clamp(padFocus.selectedIndex + step, 0, padFocus.length - 1);
        else if (padFocus.tagName === 'INPUT') step > 0 ? padFocus.stepUp() : padFocus.stepDown();
        padFocus.dispatchEvent(new Event('input'));
      } else if (hit('a') && at >= 0 && padFocus.tagName === 'BUTTON') padFocus.click();
      else if (hit('start')) state === 'paused' ? play() : start();
      else if (hit('b') && state === 'paused') play();
    }
  }

  document.addEventListener('mousemove', (e) => {
    if (state !== 'playing' || !document.pointerLockElement || demo) return;
    keyboard.dx += e.movementX;
    keyboard.dy += e.movementY;
    locals[0].hud.pad = false;
  });
  document.addEventListener('mousedown', (e) => {
    if (state !== 'playing' || !document.pointerLockElement) return;
    if (e.button === 0) keyboard.left = true;
    if (e.button === 2) keyboard.right = true;
    if (e.button === 1) { e.preventDefault(); keyboard.actions.push('wall'); }
  });
  document.addEventListener('mouseup', (e) => {
    if (e.button === 0) keyboard.left = false;
    if (e.button === 2) keyboard.right = false;
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('wheel', (e) => {
    if (state !== 'playing' || demo) return;
    keyboard.actions.push(e.deltaY > 0 ? 'weaponNext' : 'weaponPrev');
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote' && state === 'playing') { e.preventDefault(); openConsole(); return; }
    if (state !== 'playing') return;
    if (['Tab', 'Space', 'KeyW', 'KeyS', 'KeyD', 'KeyC', 'ControlLeft', 'ControlRight'].includes(e.code)) e.preventDefault();
    keyboard.keys.add(e.code);
    if (e.code === 'KeyM') audio.muted = !audio.muted;
    if (e.code === 'KeyP' || (e.code === 'Escape' && !document.pointerLockElement)) pause();
    if (demo) return;
    locals[0].hud.pad = false;
    if (e.code === 'Space' && !e.repeat && locals[0].killcam.active) locals[0].killcam.stop();
    const action = GC.Keyboard.action(e.code);
    if (action && state === 'playing') keyboard.actions.push(action);
  });
  document.addEventListener('keyup', (e) => keyboard.keys.delete(e.code));

  /** Sound options for something an actor does: yours is centred, anyone else's comes from them. */
  const from = (actor, mine, own = 1, pos = actor.pos) =>
    (mine.includes(actor) ? { by: actor.id, gain: own } : { by: actor.id, pos });

  /** A weapon sounds different to everyone but the player using it. */
  const heard = (name, own) => (!own && GC.SOUNDS['them:' + name] ? 'them:' + name : name);

  function handleFootsteps() {
    const mine = locals.map((l) => l.actor);
    footsteps.update(game, STEP, (f) => {
      const opts = from(f.actor, mine, 0.45);
      // Sprinting, walking and sneaking each have their own footfall; landings scale with the drop.
      const kind = f.kind !== 'step' ? f.kind : f.strength > 1 ? 'run' : f.strength < 0.5 ? 'sneak' : 'step';
      if (f.kind === 'land') opts.gain = (opts.gain === undefined ? 1 : opts.gain) * f.strength;
      audio.play(`${kind}:${GC.soundMaterial(f.block)}`, opts);
    });
  }

  function handleEvents() {
    const mine = locals.map((l) => l.actor);
    const local = (a) => locals[mine.indexOf(a)]; // undefined for everyone else
    const isMine = (id) => mine.some((a) => a.id === id);
    // A rocket's victims follow its blast in the list.
    const hitSomeone = (blast) => {
      for (let i = game.events.indexOf(blast) + 1; i < game.events.length && game.events[i].type !== 'explosion'; i++) {
        if (game.events[i].type === 'hurt' && game.events[i].cause === 'rocket') return true;
      }
      return false;
    };
    // Ears are at each player's head, even while the death camera hovers above.
    audio.setListeners(mine.map((a) => ({ pos: a.eye(), yaw: a.yaw })));
    for (const e of game.events) {
      switch (e.type) {
        case 'dig': {
          const at = { x: e.x + 0.5, y: e.y + 0.5, z: e.z + 0.5 };
          const material = GC.soundMaterial(game.world.get(e.x, e.y, e.z));
          // A pickaxe rings off stone and wood but only thuds into earth.
          const tool = e.actor.weapon === 'pickaxe' && !GC.hardMaterial(material) ? 'pickaxe:soft' : e.actor.weapon;
          audio.play(heard('dig:' + tool, mine.includes(e.actor)), from(e.actor, mine, 1, at));
          audio.play('block:' + material, from(e.actor, mine, 1, at));
          break;
        }
        case 'break': {
          const at = { x: e.x + 0.5, y: e.y + 0.5, z: e.z + 0.5 };
          renderer.burst(at, BLOCK_COLORS[e.block], 8, 2.5, 0.13);
          audio.play('break:' + GC.soundMaterial(e.block), from(e.actor, mine, 1, at));
          if (e.actor.weapon === 'drill') audio.ease('drill', e.actor.id); // the motor stops with the block
          break;
        }
        case 'place':
          audio.play('place:' + GC.soundMaterial(game.world.get(e.x, e.y, e.z)),
            from(e.actor, mine, 1, { x: e.x + 0.5, y: e.y + 0.5, z: e.z + 0.5 }));
          break;
        case 'swing':
        case 'shoot': {
          const own = mine.indexOf(e.actor);
          if (own >= 0) renderer.views[own].swing = 1;
          if (e.type === 'shoot') renderer.muzzle(e.actor, e.weapon, own);
          if (e.type === 'swing' && e.weapon === 'hammer') renderer.hammerWave(e.actor, e);
          // A swing at thin air right by you is heard as the miss it was.
          if (own < 0 && e.type === 'swing' && !e.victim && audio.swipe(e.actor, e.weapon, mine) && e.weapon !== 'drill') break;
          audio.play(heard('use:' + e.weapon, own >= 0), from(e.actor, mine, 1, e.actor.eye()));
          break;
        }
        case 'empty':
          if (local(e.actor)) {
            audio.play('empty', { by: e.actor.id });
            local(e.actor).hud.message('Out of ammo: restock at your base or grab a matching part', null);
          }
          break;
        case 'hurt': {
          const victim = local(e.victim), attacker = e.attacker !== e.victim && local(e.attacker);
          // Alone at the screen you don't need to see your own blood.
          if (!victim || locals.length > 1) renderer.burst(e.victim.center(), 0xc81e1e, 6, 2, 0.1);
          // What hit them. You hear your own hits at full volume however far away they are.
          // Someone else's rocket is all in the blast, below.
          if (attacker || e.cause !== 'rocket') audio.play(heard('hit:' + e.cause, attacker), { by: e.victim.id, pos: victim || attacker ? undefined : e.victim.center() });
          if (victim) {
            victim.hud.hurtT = 0.35;
            audio.play('hurt', { by: e.victim.id });
            if (victim.controls) victim.controls.rumble(0.7, 150);
          }
          if (attacker) { attacker.hud.hitT = 0.15; audio.play('confirm', { by: e.attacker.id }); }
          break;
        }
        case 'death':
          for (const l of locals) l.hud.kill(e.victim, e.attacker, e.cause);
          if (local(e.victim)) {
            local(e.victim).hud.deathText(e.victim, e.attacker, e.cause);
            local(e.victim).killcam.died(game, e.victim, e.attacker, e.cause);
          }
          break;
        case 'pickup':
          if (local(e.actor)) {
            audio.play('pickup', { by: e.actor.id });
            if (e.item.type === 'part') {
              const w = GC.WEAPONS[e.item.weapon];
              local(e.actor).hud.message(e.ammo ? `Ammo for ${w.name}` : `${w.name}: ${w.parts[e.item.index]} (${e.actor.partCount(e.item.weapon)}/${w.parts.length})`, null);
            }
          }
          break;
        case 'assemble':
          if (local(e.actor)) {
            audio.play('assemble', { by: e.actor.id });
            local(e.actor).hud.message(`${GC.WEAPONS[e.weapon].name.toUpperCase()} ASSEMBLED`, null);
          }
          break;
        case 'smash':
          renderer.smashFlash(e.pos, GC.WEAPONS.hammer.smash, e.cells);
          renderer.burst(e.pos, 0xbbaa99, 14, 3.5, 0.16);
          audio.play(heard('smash', isMine(e.by)), isMine(e.by) ? { by: e.by } : { by: e.by, pos: e.pos });
          break;
        case 'impact':
          renderer.impact(e.pos, e.weapon);
          audio.play(heard('wall:' + e.weapon, isMine(e.by)), { by: e.by, pos: e.pos });
          break;
        case 'trail': renderer.trail(e.from, e.to, e.id); break;
        case 'explosion':
          renderer.explosion(e.pos, e.radius);
          audio.play(!e.by || isMine(e.by) ? 'explosion' : hitSomeone(e) ? 'them:explosion:hit' : 'them:explosion:block', { by: `${e.pos.x},${e.pos.z}`, pos: e.pos });
          for (const l of locals) if (l.controls && l.actor.alive && GC.dist3(l.actor.pos, e.pos) < e.radius * 2) l.controls.rumble(1, 250);
          break;
        case 'message': for (const l of locals) l.hud.message(e.text, e.team); break;
        case 'cube':
          if (e.what === 'plant') audio.play('alarm');
          else audio.play('cube');
          break;
        case 'over': finish(e.winner); break;
      }
    }
    game.events.length = 0;
  }

  /** Show and sound again what one player's killcam has just passed. */
  function handleReplayEvents(index, { view, viewer, events }) {
    const actor = (id) => view.actors.find((a) => a.id === id);
    renderer.inReplay(index, () => {
      for (const e of events) {
        switch (e.type) {
          case 'shoot':
          case 'swing': {
            const own = e.id === viewer.id;
            if (own) {
              renderer.views[index].swing = 1;
              audio.play('use:' + e.weapon, { by: e.id });
            }
            if (e.type === 'shoot') renderer.muzzle(actor(e.id), e.weapon, own ? index : -1);
            else if (e.weapon === 'hammer') renderer.hammerWave(actor(e.id), e);
            break;
          }
          case 'hurt': renderer.burst(e.at, 0xc81e1e, 6, 2, 0.1); break;
          case 'death': renderer.burst(e.at, 0xc81e1e, 16, 3, 0.14); break;
          case 'impact': renderer.impact(e.pos, e.weapon); break;
          case 'explosion': renderer.explosion(e.pos, e.radius); break;
          case 'trail': renderer.trail(e.from, e.to, e.id); break;
          case 'smash': renderer.smashFlash(e.pos, GC.WEAPONS.hammer.smash, e.cells); break;
          case 'break': renderer.burst({ x: e.x + 0.5, y: e.y + 0.5, z: e.z + 0.5 }, BLOCK_COLORS[e.block], 8, 2.5, 0.13); break;
        }
      }
    });
  }

  /** Move each player's killcam on, switching their view into and out of it. */
  function runKillcams(dt) {
    locals.forEach((l, i) => {
      if (state === 'menu') l.killcam.stop();
      const was = l.replay;
      const now = l.replay = l.killcam.update(dt, game);
      if (was && (!now || now.view !== was.view)) renderer.endReplay(i);
      if (!now) return;
      if (!was || now.view !== was.view) renderer.startReplay(i, now.view);
      handleReplayEvents(i, now);
    });
  }

  function finish(winner) {
    state = 'over';
    const teams = new Set(locals.map((l) => l.actor.team));
    const title = winner === null ? 'Draw' : teams.size > 1 ? `${GC.TEAM_NAMES[winner]} wins` : teams.has(winner) ? 'Victory!' : 'Defeat';
    $('result').innerHTML = `<h2>${GC.esc(title)}</h2><p>Blue ${GC.esc(game.score[0])} – ${GC.esc(game.score[1])} Red</p><div class="board">${locals[0].hud.scoreboard()}</div>`;
    showMenu('over');
    document.exitPointerLock();
    if (GC.loop.over) GC.loop.over(winner);
  }

  /** Controller aim slows while it rests on an enemy it can see, which a stick needs and a mouse doesn't. */
  function friction(a) {
    const eye = a.eye(), d = GC.lookDir(a.yaw, a.pitch);
    const wall = game.world.raycast(eye.x, eye.y, eye.z, d.x, d.y, d.z, 50);
    const hit = game.rayActors(eye, d, wall ? wall.dist : 50, a);
    return hit && !game.smokeBlocks(eye, hit.actor.center()) ? 0.5 : 1;
  }

  /** Read every controller and the mouse: the view turns each frame, not just on sim steps. */
  function pollControls(dt) {
    const sens = { mouse: +settings.sens, pad: +settings.padsens };
    for (const l of locals) {
      if (!l.controls) continue;
      const { pause: wantsPause } = l.controls.poll(dt, l.actor, sens, friction);
      const s = l.controls.state;
      if (s && s.a && !l.heldA && l.killcam.active) l.killcam.stop();
      l.heldA = !!(s && s.a);
      // Prompts follow whatever this player touched last.
      if (s && (s.a || s.b || s.x || s.y || s.lt || s.rt || s.lb || s.rb || Math.hypot(s.lx, s.ly) > 0.5 || Math.hypot(s.rx, s.ry) > 0.5)) l.hud.pad = true;
      if (wantsPause) { pause(); return; }
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!game) return;
    menuPads();
    if (state === 'menu' || state === 'over') showSeats();
    if (state === 'playing') pollControls(dt);
    // A networked match doesn't wait for this screen's menu.
    const running = () => state === 'playing' || (GC.loop.live && state === 'paused');
    if (running()) {
      acc += dt * (GC.loop.live ? 1 : timeScale);
      while (acc >= STEP && running()) {
        for (const l of locals) {
          if (!l.controls) continue;
          const cmd = state === 'playing' ? l.controls.command(l.actor) : GC.idleCommand(l.actor);
          for (const hint of GC.loop.apply(game, l.actor, cmd) || []) l.hud.message(hint, null);
        }
        GC.loop.step(game, STEP);
        recording.record(game);
        handleEvents();
        handleFootsteps();
        acc -= STEP;
      }
      if (game.cube.state === 'planted' && (beepT -= dt) <= 0) {
        beepT = GC.clamp(game.cube.fuse / 20, 0.12, 1);
        audio.play('beep', { pos: game.cube.pos });
      }
    }
    devConsole.tick(dt);
    audio.tick(game, locals.map((l) => l.actor), running());
    runKillcams(running() ? dt * (GC.loop.live ? 1 : timeScale) : 0);
    if (state === 'menu') {
      // Slow fly-over behind the menu.
      const t = now / 14000;
      renderer.camera.position.set(32 + Math.sin(t) * 38, 34, 56 + Math.cos(t) * 52);
      renderer.camera.lookAt(32, 8, 56);
      renderer.render(dt, [null]);
      return;
    }
    const step = running() ? dt : 0;
    renderer.render(step, locals.map((l) => (l.replay ? l.replay.viewer : l.actor)));
    locals.forEach((l, i) => l.hud.update(step, l.actor, renderer.views[i].camera, !!l.controls && l.controls.scores(), l.replay));
    if (locals.length === 3) {
      const html = locals[0].hud.scoreboard(), o = $('overview');
      if (o.dataset.shown !== html) o.innerHTML = o.dataset.shown = html;
    }
  }

  // ?demo watches a bot play from its eyes.
  demo = new URLSearchParams(location.search).has('demo');
  newGame();
  if (demo) { state = 'playing'; showMenu(null); }
  else showMenu('menu');
  requestAnimationFrame(frame);
})((globalThis.GC = globalThis.GC || {}));
