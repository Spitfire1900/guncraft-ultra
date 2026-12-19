// Local players' controls: keyboard and mouse, game controllers (Gamepad API), and who uses which.
// A player's controls produce a command { input, yaw, pitch, actions } that applyCommand puts on an
// actor, so the same command can come from this device or from another one.
(function (GC) {
  'use strict';

  const PITCH = 1.55;
  const DEAD = 0.2;
  const TURN = { yaw: 3.4, pitch: 2.2 }; // radians a second at full stick
  const BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right'];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Round dead zone: nothing near the centre, then the full 0..1 range in the stick's direction. */
  function stick(x, y, curve = 1) {
    const len = Math.hypot(x, y);
    if (len < DEAD) return { x: 0, y: 0 };
    const k = Math.min(1, (len - DEAD) / (0.95 - DEAD)) ** curve / len;
    return { x: x * k, y: y * k };
  }

  /**
   * One controller's state under Xbox names. Browsers normally give the "standard" layout; some
   * Linux drivers give the Xbox 360 pad raw, with the triggers and d-pad as axes.
   */
  function readPad(gp) {
    const held = (i) => !!gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4);
    const axis = (i) => gp.axes[i] || 0;
    const raw = gp.mapping !== 'standard' && gp.axes.length >= 8 && /x-?box|xinput|045e/i.test(gp.id);
    const map = raw
      ? { a: held(0), b: held(1), x: held(2), y: held(3), lb: held(4), rb: held(5), back: held(6), start: held(7),
        ls: held(9), rs: held(10), lt: axis(2) > 0.2, rt: axis(5) > 0.2,
        left: axis(6) < -0.5, right: axis(6) > 0.5, up: axis(7) < -0.5, down: axis(7) > 0.5 }
      : Object.fromEntries(BUTTONS.map((name, i) => [name, held(i)]));
    return Object.assign(map, { lx: axis(0), ly: axis(1), rx: axis(raw ? 3 : 2), ry: axis(raw ? 4 : 3) });
  }

  /**
   * Connected controllers, in the browser's order. They appear once a button has been pressed.
   * Browsers hand every controller to every window, focused or not, so a window can opt out
   * (GC.padsEnabled = false): two copies of the game on one computer then don't share a pad.
   */
  function pads() {
    if (GC.padsEnabled === false) return [];
    const list = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    return [...list].filter((p) => p && p.connected);
  }

  /**
   * Who uses what. Keyboard and mouse always drive player 1. With a controller for everyone they are
   * handed out in order; with fewer, player 1 keeps the keyboard and the others take the controllers.
   */
  function assignDevices(players, padIds) {
    const enough = padIds.length >= players;
    return Array.from({ length: players }, (_, i) => {
      const pad = padIds[enough ? i : i - 1];
      return { keyboard: i === 0, pad: pad === undefined ? null : pad };
    });
  }

  /** Screen rectangles (CSS pixels, from the top left) for each local player. */
  function layout(players, w, h) {
    if (players <= 1) return [{ x: 0, y: 0, w, h }];
    const hw = Math.floor(w / 2), hh = Math.floor(h / 2);
    if (players === 2) {
      return w / h > 2.2 ? [{ x: 0, y: 0, w: hw, h }, { x: w - hw, y: 0, w: hw, h }]
        : [{ x: 0, y: 0, w, h: hh }, { x: 0, y: h - hh, w, h: hh }];
    }
    return [0, 1, 2, 3].slice(0, players).map((i) => ({ x: (i % 2) * (w - hw), y: Math.floor(i / 2) * (h - hh), w: hw, h: hh }));
  }

  /** Keys held and mouse buttons down, plus one-off presses and mouse movement waiting to be used. */
  class Keyboard {
    constructor() {
      this.keys = new Set();
      this.left = this.right = false;
      this.actions = [];
      this.dx = 0;
      this.dy = 0;
    }
    clear() {
      this.keys.clear();
      this.left = this.right = false;
      this.actions.length = 0;
      this.dx = this.dy = 0;
    }
    /** The one-off action a key press stands for, if any. */
    static action(code) {
      const n = /^Digit([1-9])$/.exec(code);
      if (n) return GC.WEAPON_ORDER[+n[1] - 1] ? 'weapon:' + GC.WEAPON_ORDER[+n[1] - 1] : null;
      return { KeyQ: 'material', KeyG: 'drop', KeyF: 'wall', KeyR: 'trade' }[code] || null;
    }
    held() {
      const k = (c) => (this.keys.has(c) ? 1 : 0), any = (...c) => c.some((x) => this.keys.has(x));
      return {
        forward: k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown'),
        strafe: k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft'),
        jump: any('Space'),
        sprint: any('ShiftLeft', 'ShiftRight'),
        crouch: any('KeyC', 'ControlLeft', 'ControlRight'),
        attack: this.left,
        dig: this.right, // right click always digs, so a bow or gun never leaves you stuck
        place: any('KeyB'),
        interact: any('KeyE'),
      };
    }
  }

  const nothing = () => ({ forward: 0, strafe: 0, jump: false, sprint: false, crouch: false, attack: false, dig: false, place: false, interact: false });

  /** Hands off: stand still, still looking the same way. */
  const idleCommand = (actor) => ({ input: nothing(), yaw: actor.yaw, pitch: actor.pitch, actions: [] });

  /** One local player's controls: the keyboard, a controller, or both. */
  class Controls {
    constructor(keyboard, pad) {
      this.keyboard = keyboard; // a Keyboard, or null
      this.pad = pad;           // gamepad index, or null
      this.actions = [];
      this.reset();
    }
    /** Forget held state, so a button still down from a menu doesn't count as a fresh press. */
    reset(state) {
      this.state = state || null;
      this.prev = state || {};
      this.sprinting = false;
      this.crouched = false;
      this.actions.length = 0;
      this.primed = !!state;
    }
    gamepad() { return this.pad === null ? null : pads().find((p) => p.index === this.pad) || null; }

    /**
     * Once a frame: read the controller, turn the view and queue one-off presses.
     * `slow(actor)` scales the turn rate (aim friction). Returns { pause } presses.
     */
    poll(dt, actor, sens, slow) {
      const kb = this.keyboard;
      if (kb && (kb.dx || kb.dy)) {
        if (actor.alive) this.turn(actor, -kb.dx * 0.0022 * sens.mouse, -kb.dy * 0.0022 * sens.mouse);
        kb.dx = kb.dy = 0;
      }
      const gp = this.gamepad();
      if (!gp) { this.state = null; return { pause: false }; }
      const s = readPad(gp);
      if (!this.primed) { this.prev = s; this.primed = true; }
      const hit = (b) => s[b] && !this.prev[b];
      const look = stick(s.rx, s.ry, 2);
      if (actor.alive && (look.x || look.y)) {
        const k = dt * sens.pad * (slow ? slow(actor) : 1);
        this.turn(actor, -look.x * TURN.yaw * k, -look.y * TURN.pitch * k);
      }
      if (hit('ls')) this.sprinting = !this.sprinting;
      if (hit('rs')) this.crouched = !this.crouched;
      for (const [b, action] of [['lb', 'weaponPrev'], ['rb', 'weaponNext'], ['up', 'wall'], ['down', 'drop'], ['left', 'material'], ['right', 'trade']]) {
        if (hit(b)) this.actions.push(action);
      }
      const pause = hit('start');
      this.state = this.prev = s;
      return { pause };
    }

    turn(actor, dyaw, dpitch) {
      actor.yaw += dyaw;
      actor.pitch = clamp(actor.pitch + dpitch, -PITCH, PITCH);
    }

    /** True while this player asks for the score table. */
    scores() { return !!((this.keyboard && this.keyboard.keys.has('Tab')) || (this.state && this.state.back)); }

    /** What this player wants right now; takes the queued presses with it. */
    command(actor) {
      const input = this.keyboard ? this.keyboard.held() : nothing();
      const s = this.state;
      if (s) {
        const move = stick(s.lx, s.ly);
        input.forward = clamp(input.forward - move.y, -1, 1);
        input.strafe = clamp(input.strafe + move.x, -1, 1);
        if (-move.y < 0.3) this.sprinting = false;
        input.jump = input.jump || s.a;
        input.sprint = input.sprint || this.sprinting;
        input.crouch = input.crouch || s.b || this.crouched;
        input.attack = input.attack || s.rt;
        input.dig = input.dig || s.lt;
        input.place = input.place || s.y;
        input.interact = input.interact || s.x;
      }
      const actions = this.actions.splice(0);
      if (this.keyboard) actions.push(...this.keyboard.actions.splice(0));
      return { input, yaw: actor.yaw, pitch: actor.pitch, actions };
    }

    rumble(strength, ms) {
      const gp = this.gamepad(), motor = gp && gp.vibrationActuator;
      if (!motor || !motor.playEffect) return;
      const p = motor.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 });
      if (p && p.catch) p.catch(() => {});
    }
  }

  /** Put a command on an actor. Returns any hints for the player who sent it. */
  function applyCommand(game, actor, cmd) {
    Object.assign(actor.input, cmd.input);
    actor.yaw = cmd.yaw;
    actor.pitch = clamp(cmd.pitch, -PITCH, PITCH);
    return cmd.actions.map((a) => game.act(actor, a)).filter(Boolean);
  }

  Object.assign(GC, { Keyboard, Controls, idleCommand, applyCommand, assignDevices, layout, readPad, pads, stickShape: stick });
})((globalThis.GC = globalThis.GC || {}));
