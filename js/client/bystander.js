// How everyone else's weapons sound: what you hear when you are NOT the one holding it. Your own weapons
// use the recipes in audio.js. The set was designed together, so each weapon keeps one register, one
// texture and one rhythm, and you can tell what just missed you.
//
// A near miss is a source flying past on a straight line: its pitch falls and its level peaks as it goes
// by. What it does to you (the shock front, the slap of air on your ear) is added at the closest moment.
(function (GC) {
  'use strict';

  /** Adds the sounds to a synth() library. Refers to nothing outside itself: it also runs in the audio workers. */
  GC.bystanderSounds = function (lib) {
    'use strict';
    const { SOUNDS, LOOPS, Score, loudness } = lib;
    const TAU = Math.PI * 2;
    const rnd = (a, b) => a + Math.random() * (b - a);

    // ---------------------------------------------------------------- envelopes and layers
    const hit = (a, d) => (t) => (t < a ? t / a : Math.exp(-(t - a) / d));
    const bell = (p, up, down) => (t) => Math.exp(-(((t - p) / (t < p ? up : down)) ** 2));
    const flat = () => 1;
    const sine = (f, depth) => { const p = rnd(0, TAU); return (t) => 1 - depth * (0.5 + 0.5 * Math.sin(TAU * f * t + p)); };
    /** Uneven gusting: several unrelated wobbles, so it never reads as a beat. */
    const ragged = (depth, k = 1) => {
      const w = [7.3, 12.7, 19.1, 31].map((f) => [f * k * rnd(0.85, 1.15), rnd(0, TAU)]);
      return (t) => Math.max(0.05, 1 + depth * w.reduce((a, [f, p]) => a + Math.sin(TAU * f * t + p), 0) / 2);
    };
    const air = (s, at, dur, type, f, q, amp, env, more) => s.noise({ at, dur, type, f, q, amp, env, ...more });
    const puff = (s, at, type, f, q, amp, decay, attack = 0.001) => air(s, at, attack + decay * 7, type, f, q, amp, hit(attack, decay));
    const thud = (s, at, f, amp, decay) => s.tone({ at, dur: decay * 7, f, f1: f * 0.45, drop: decay * 0.35, amp, env: hit(0.0015, decay) });
    const ring = (s, at, amp, ...list) => s.modes({ at, amp, list });
    const many = (s, n, at, spread, bias, fn) => s.scatter(n, at, spread, bias, fn);
    const spark = (s, at, amp, f = 5000) => puff(s, at, 'hp', f * rnd(0.6, 1.3), 0.7, amp, 0.0009, 0.0001);
    const arcs = (s, n, at, spread, amp) => many(s, n, at, spread, 1.2, (t) => spark(s, t, amp * (Math.random() < 0.15 ? 2 : rnd(0.3, 1))));
    /** The slap of displaced air against your ear. */
    const slap = (s, at, f, amp, decay) => { thud(s, at, f, amp, decay); puff(s, at, 'lp', f * 5, 0.7, amp * 0.5, decay * 0.6, 0.002); };
    const flesh = (s, at, amp, size = 1) => { thud(s, at, 140 / size, amp, 0.035 * size); puff(s, at, 'lp', 900, 0.8, amp * 0.6, 0.014 * size); };
    const chips = (s, n, at, spread, amp, f) => many(s, n, at, spread, 1.6, (t, u) => puff(s, t, 'bp', f * rnd(0.6, 1.5), 3, amp * (1 - 0.7 * u) * rnd(0.4, 1), 0.002, 0.0002));

    /** Projectile noise that lasts the whole flight. */
    const wind = (s, L, type, f, q, amp, mod) => air(s, 0, L, type, f, q, amp, flat, { mod });
    const drone = (s, L, wave, f, amp, more) => s.tone({ dur: L, wave, f, amp, env: flat, ...more });

    // ---------------------------------------------------------------- near misses

    // Rendered at three miss distances: blocks, level (dB), how much slower it sweeps by, what the air
    // leaves of it, and how much of the slap reaches you.
    const MISS = [
      { blocks: 0.5, db: 0, slow: 1, lp: 0, near: 1 },
      { blocks: 5, db: -10, slow: 1.8, lp: 7000, near: 0.25 },
      { blocks: 15, db: -19, slow: 2.8, lp: 2800, near: 0 },
    ];

    // mach: speed against sound, which sets the pitch drop. tau: how long the pass takes. at: when it is
    // closest. len: total length. All in seconds. src(s, len, c) is the projectile's own noise, closest at c.
    const PASS = {
      pickaxe: { // Tumbling head: two uneven blades of air, point then flat
        loud: -9, mach: 0.12, tau: 0.08, at: 0.16, len: 0.45,
        src: (s, L, c) => { for (const [d, f, g] of [[-0.045, 780, 0.8], [0.045, 430, 1.2]]) air(s, 0, L, 'bp', f, 1.6, g, bell(c + d, 0.03, 0.03)); },
        you: (s, a, k) => { slap(s, a + 0.045, 105, 0.8 * k, 0.035); ring(s, a + 0.05, 0.25, [690, 0.03, 1]); },
      },
      sword: { // Razor pass: a thin, bright slice that leaves the edge ringing
        loud: -10, mach: 0.16, tau: 0.035, at: 0.13, len: 0.5,
        src: (s, L) => { wind(s, L, 'bp', 3400, 1.5, 1); wind(s, L, 'bp', 1500, 1.2, 0.4); },
        you: (s, a, k) => { ring(s, a, 0.35 + 0.35 * k, [3080, 0.11, 1], [4970, 0.07, 0.5]); puff(s, a, 'hp', 5000, 0.7, 0.5 * k, 0.01, 0.004); slap(s, a, 170, 0.5 * k, 0.02); },
      },
      bow: { // Fwip: shorter and sharper, gone before you turn
        loud: -10, mach: 0.28, tau: 0.022, at: 0.09, len: 0.28,
        src: (s, L) => { wind(s, L, 'bp', 1900, 1.2, 1); wind(s, L, 'bp', 950, 1.5, 0.6, sine(52, 0.8)); },
        you: (s, a, k) => slap(s, a, 175, 0.35 * k, 0.016),
      },
      hammer: { // Falling wall: a huge soft shove of air you feel first
        loud: -6, mach: 0.08, tau: 0.1, at: 0.24, len: 0.75,
        src: (s, L) => { wind(s, L, 'bp', 105, 1, 1.4); wind(s, L, 'bp', 210, 1.3, 0.35); },
        you: (s, a, k) => slap(s, a + 0.01, 72, 1.8 * k, 0.09),
      },
      rifle: { // Crack: the shock front snaps in your ear, then a thin zip away
        loud: -6, mach: 0.42, tau: 0.012, at: 0.045, len: 0.3,
        src: (s, L) => { wind(s, L, 'bp', 2300, 1, 0.5); wind(s, L, 'bp', 900, 1, 0.4); },
        you: (s, a, k) => { s.crack({ at: a, amp: 5, len: 0.0011 }); puff(s, a, 'hp', 1800, 0.7, 1.7, 0.0035, 0.0001); slap(s, a + 0.002, 210, 1.7 * k, 0.014); air(s, a + 0.004, 0.2, 'bp', 1300, 0.8, 0.4, hit(0.002, 0.03), { f1: 500 }); },
      },
      drill: { // Teeth: harsher: you hear the flutes chopping the air
        loud: -9, mach: 0.14, tau: 0.07, at: 0.2, len: 0.6,
        src: (s, L) => { drone(s, L, 'square', 150, 0.5); wind(s, L, 'bp', 1700, 0.9, 1.5, sine(75, 1)); drone(s, L, 'saw', 1208, 0.35); },
        you: (s, a, k) => slap(s, a, 140, 0.15 * k, 0.025),
      },
      blunderbuss: { // Whistling scrap: ragged bits, each on its own falling note
        loud: -9, mach: 0.34, tau: 0.07, at: 0.17, len: 0.55,
        src: (s, L, c) => { for (let i = 0; i < 8; i++) { const p = c + rnd(-0.08, 0.1); s.tone({ dur: L, wave: 'tri', f: rnd(700, 1900), amp: 0.5, env: bell(p, 0.022, 0.03), vib: [rnd(25, 60), 0.05] }); } wind(s, L, 'bp', 1100, 1, 0.4, ragged(0.8, 3)); },
        you: (s, a, k) => slap(s, a, 120, 0.9 * k, 0.03),
      },
      rocket: { // Freight: swells for half a second, then rips past
        loud: -5, mach: 0.34, tau: 0.12, at: 0.55, len: 1.35,
        src: (s, L) => { wind(s, L, 'bp', 420, 0.6, 1.2, ragged(0.5)); wind(s, L, 'bp', 1300, 0.8, 0.35, ragged(0.7, 2)); wind(s, L, 'lp', 160, 0.7, 0.7); },
        you: (s, a, k) => { slap(s, a, 85, 1.5 * k, 0.07); air(s, a, 0.5, 'hp', 3200, 0.7, 0.35 * k, hit(0.03, 0.1)); },
      },
      rail: { // Arc snap: a shock, then the air keeps sparking round your head
        loud: -6, mach: 0.45, tau: 0.03, at: 0.06, len: 0.6,
        src: (s, L) => { drone(s, L, 'saw', 410, 0.7); wind(s, L, 'hp', 3000, 0.7, 0.4); },
        you: (s, a, k) => { s.crack({ at: a, amp: 2.6, len: 0.0007 }); slap(s, a, 120, 1.2 * k, 0.03); s.tone({ at: a, dur: 0.16, wave: 'saw', f: 1900, f1: 170, glide: 0.09, amp: 0.7, env: hit(0.001, 0.045) }); arcs(s, 34, a + 0.01, 0.42, 0.5 + 0.8 * k); },
      },
    };

    for (const type in PASS) MISS.forEach((w, i) => {
      const p = PASS[type], k = 1 + (w.slow - 1) * 0.5;
      SOUNDS[`miss:${type}:${i}`] = { pass: p, near: w.near, lp: w.lp, loud: p.loud + w.db, tau: p.tau * w.slow, at: p.at * k, dur: p.len * k, takes: 3, pitch: 0 };
    });

    function renderPass(d, rate) {
      const p = d.pass, n = Math.ceil(d.dur * rate), pos = new Float32Array(n), amp = new Float32Array(n);
      let ph = 0, c = 0;
      for (let i = 0; i < n; i++) {
        const x = (i / rate - d.at) / d.tau, r = Math.hypot(1, x);
        pos[i] = ph;
        amp[i] = Math.pow(r, -1.25);
        if (i / rate <= d.at) c = ph / rate;
        ph += 1 / (1 + (p.mach * x) / r); // Doppler
      }
      const from = new Score(rate, ph / rate + 0.01), s = new Score(rate, d.dur);
      p.src(from, ph / rate, c);
      const edge = Math.min(0.03, d.at * 0.4) * rate;
      for (let i = 0; i < n; i++) {
        const j = Math.floor(pos[i]), f = pos[i] - j;
        s.out[i] = (from.out[j] * (1 - f) + (from.out[j + 1] || 0) * f) * amp[i] * Math.min(1, i / edge, (n - i) / (0.12 * n));
      }
      p.you(s, d.at, d.near);
      if (d.lp) s.post([['lp', d.lp]]);
      const g = Math.pow(10, (d.loud - loudness(s.out, rate)) / 20);
      return s.out.map((v) => { const x = v * g, a = Math.abs(x); return a < 0.7 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27)); });
    }

    const plain = lib.renderTake;
    lib.renderTake = (name, rate) => (SOUNDS[name] && SOUNDS[name].pass ? renderPass(SOUNDS[name], rate) : plain(name, rate));
    lib.MISS = MISS;

    // ---------------------------------------------------------------- shots, swings and impacts

    // Only the character differs from the wielder's version: how far each carries, how loud it is and how much
    // it echoes come from the sound it stands in for, so these give nobody away from further off.
    const def = (name, dur, render, extra) => {
      const { range, loud, send, deafen } = SOUNDS[name] || SOUNDS[name.split(':')[0]];
      SOUNDS['them:' + name] = { range, loud, send, deafen, dur, render, takes: 3, pitch: 0.03, ...extra };
    };

    // Pickaxe, Short jab: tighter, more iron than air
    def('use:pickaxe', 0.3, (s) => { air(s, 0, 0.18, 'bp', 620, 1.5, 0.8, bell(0.07, 0.035, 0.03)); ring(s, 0.09, 0.7, [540, 0.03, 1], [1310, 0.014, 0.5]); puff(s, 0.09, 'bp', 700, 1.5, 0.5, 0.008); });
    // Pickaxe, Hook and wrench: thud, then a wet pull free
    def('hit:pickaxe', 0.45, (s) => { flesh(s, 0, 1, 1.1); air(s, 0.09, 0.2, 'bp', 700, 2, 0.5, bell(0.07, 0.05, 0.03), { f1: 1300, mod: sine(38, 0.8) }); });
    // Pickaxe, Deep bite: duller, more rock than metal
    def('dig:pickaxe', 0.4, (s) => { thud(s, 0, 190, 0.7, 0.02); puff(s, 0, 'bp', 650, 1, 1.2, 0.014); ring(s, 0.004, 0.9, [740, 0.03, 1]); chips(s, 12, 0.03, 0.2, 0.3, 1400); });
    // Sword, Two-hand sweep: longer, rounder, less ring
    def('use:sword', 0.45, (s) => air(s, 0, 0.38, 'bp', 1500, 1.1, 1, bell(0.17, 0.09, 0.07), { f1: 2900 }));
    // Sword, Slice: a wet cut with steel over it
    def('hit:sword', 0.45, (s) => { air(s, 0, 0.14, 'bp', 3600, 1, 0.9, hit(0.006, 0.025), { f1: 1500 }); flesh(s, 0.006, 0.5, 0.8); ring(s, 0.01, 0.3, [3080, 0.08, 1], [4970, 0.05, 0.5]); });
    // Sword, Skate: the edge skids along the stone
    def('dig:sword', 0.4, (s) => { ring(s, 0, 0.5, [3080, 0.06, 1], [4720, 0.03, 0.6]); air(s, 0.004, 0.2, 'bp', 3700, 2.5, 0.6, hit(0.004, 0.05), { f1: 2600, mod: sine(110, 0.6) }); });
    // Bow, Pluck and creak: string slap over a woody knock
    def('use:bow', 0.45, (s) => { s.pluck({ f: 148, dur: 0.3, amp: 0.9, decay: 0.05, bright: 0.5 }); ring(s, 0, 0.8, [215, 0.035, 1], [470, 0.02, 0.6]); air(s, 0.01, 0.2, 'bp', 1400, 1.5, 0.35, hit(0.01, 0.05), { mod: sine(46, 0.9) }); });
    // Bow, Quivering shaft: lands, then the wood trembles
    def('hit:bow', 0.5, (s) => { flesh(s, 0, 0.8, 0.8); s.tone({ at: 0.01, dur: 0.35, wave: 'tri', f: 250, amp: 0.55, env: (t) => hit(0.002, 0.08)(t) * (0.55 + 0.45 * Math.sin(TAU * 27 * t)) }); });
    // Bow, Thock: arrowhead into the block, shaft buzzing
    def('wall:bow', 0.45, (s) => { ring(s, 0, 1, [410, 0.03, 1], [930, 0.014, 0.6]); puff(s, 0, 'bp', 1700, 1, 0.6, 0.004); s.tone({ at: 0.005, dur: 0.3, wave: 'tri', f: 290, amp: 0.4, env: (t) => hit(0.002, 0.07)(t) * (0.5 + 0.5 * Math.sin(TAU * 33 * t)) }); });
    // War Hammer, Heave: slow, low and wide
    def('use:hammer', 0.75, (s) => { air(s, 0, 0.65, 'bp', 90, 1, 1.2, bell(0.32, 0.17, 0.1), { f1: 260 }); });
    // War Hammer, Crusher: a body-sized boom
    def('hit:hammer', 0.7, (s) => { thud(s, 0, 95, 1.6, 0.1); puff(s, 0, 'lp', 600, 0.7, 0.9, 0.035); chips(s, 6, 0.01, 0.06, 0.4, 800); });
    // War Hammer, Quake: one hit and falling masonry
    def('smash', 1.1, (s) => { thud(s, 0, 85, 1.5, 0.1); puff(s, 0, 'lp', 330, 0.7, 0.8, 0.03); many(s, 9, 0.12, 0.4, 1.5, (t, u) => puff(s, t, 'lp', rnd(250, 700), 1, 0.6 * (1 - u) * rnd(0.4, 1), 0.012)); });
    // Rifle, Long rifle: same snap with a rolling low tail
    def('use:rifle', 0.9, (s) => { s.crack({ amp: 3.5, len: 0.0014 }); s.blast({ amp: 2.8, T: 0.0045 }); puff(s, 0, 'bp', 1000, 0.5, 1.1, 0.024, 0.0002); air(s, 0.01, 0.8, 'lp', 700, 0.7, 0.35, hit(0.02, 0.15), { f1: 200 }); });
    // Rifle, Smack: one hard slap
    def('hit:rifle', 0.25, (s) => { puff(s, 0, 'bp', 1900, 0.7, 1.4, 0.005, 0.0002); thud(s, 0.001, 190, 1, 0.022); });
    // Rifle, Tchk: dry strike, a spit of stone
    def('wall:rifle', 0.3, (s) => { puff(s, 0, 'hp', 1600, 0.7, 1.3, 0.004, 0.0002); thud(s, 0, 260, 0.6, 0.012); chips(s, 10, 0.008, 0.1, 0.35, 3000); });
    // Power Drill, Stutter: three catching bites
    def('hit:drill', 0.4, (s) => { for (let i = 0; i < 3; i++) { const t = i * 0.07; s.tone({ at: t, dur: 0.065, wave: 'saw', f: 140 - i * 12, amp: 0.9, env: hit(0.002, 0.03) }); puff(s, t, 'bp', 1000, 1, 0.8, 0.012); } }, { gap: 0.2 });
    // Blunderbuss, Loose powder: a broken, spitting boom
    def('use:blunderbuss', 1.1, (s) => { many(s, 6, 0, 0.13, 1.1, (t, u) => { s.blast({ at: t, amp: 1.6 * (1 - 0.3 * u), T: rnd(0.006, 0.012) }); puff(s, t, 'lp', rnd(900, 1800), 0.7, 0.8, 0.035); }); thud(s, 0.01, 105, 1.1, 0.09); many(s, 12, 0.1, 0.4, 1.4, (t, u) => spark(s, t, 0.4 * (1 - u), 2600)); });
    // Blunderbuss, Pepper: a patter of small thuds
    def('hit:blunderbuss', 0.35, (s) => many(s, 7, 0, 0.09, 1.2, (t) => { thud(s, t, rnd(170, 280), 0.7, 0.014); puff(s, t, 'bp', rnd(900, 2000), 1.2, 0.7, 0.005); }), { gap: 0.12 });
    // Blunderbuss, Crumble: heavier shot, blocks giving way
    def('wall:blunderbuss', 0.7, (s) => { many(s, 9, 0, 0.08, 1.2, (t) => { thud(s, t, rnd(180, 320), 0.6, 0.012); puff(s, t, 'bp', rnd(700, 1500), 1, 0.8, 0.007); }); chips(s, 16, 0.08, 0.4, 0.35, 1500); }, { gap: 0.12 });
    // Rocket Launcher, Whoomph: soft-fronted ignition into a roar
    def('use:rocket', 1.2, (s) => { thud(s, 0.01, 90, 1.3, 0.1); air(s, 0, 1.1, 'bp', 300, 0.6, 1.2, hit(0.035, 0.24), { f1: 650, mod: ragged(0.5) }); });
    // Rocket Launcher, Body blast: deep burst, thick and close
    def('explosion:hit', 1.8, (s) => { s.blast({ amp: 2.5, T: 0.013 }); thud(s, 0, 75, 1.6, 0.16); air(s, 0, 1.6, 'lp', 1300, 0.7, 1.2, hit(0.004, 0.26), { f1: 160, mod: ragged(0.4) }); });
    // Rocket Launcher, Muffled breach: deeper, as if it went off inside the wall
    def('explosion:block', 2, (s) => { thud(s, 0, 70, 1.8, 0.2); air(s, 0, 1.6, 'lp', 420, 0.8, 1.4, hit(0.012, 0.25), { f1: 120, mod: ragged(0.4) }); many(s, 18, 0.25, 1.3, 1.4, (t, u) => puff(s, t, 'lp', rnd(300, 800), 1, 0.7 * (1 - u), 0.013)); });
    // Thunder Rail, Discharge: thunder snap over a diving buzz
    def('use:rail', 1.2, (s) => { s.crack({ amp: 2.5, len: 0.0008 }); s.tone({ dur: 0.4, wave: 'saw', f: 2200, f1: 90, glide: 0.2, amp: 0.9, env: hit(0.001, 0.09) }); thud(s, 0, 100, 0.35, 0.05); arcs(s, 60, 0.02, 0.9, 1.8); });
    // Thunder Rail, Searing hit: a fizzing jolt
    def('hit:rail', 0.6, (s) => { s.tone({ dur: 0.3, wave: 'saw', f: 900, f1: 110, glide: 0.12, amp: 0.8, env: hit(0.001, 0.06) }); flesh(s, 0, 0.7); arcs(s, 30, 0, 0.4, 0.9); });
    // Thunder Rail, Bore: a zap that sinks into the stone
    def('wall:rail', 0.7, (s) => { s.tone({ dur: 0.35, wave: 'saw', f: 1500, f1: 80, glide: 0.2, amp: 0.8, env: hit(0.001, 0.08) }); puff(s, 0, 'bp', 700, 0.8, 0.8, 0.02); arcs(s, 24, 0.03, 0.5, 0.7); });

    // Power Drill, Rattling motor and Hammer drill: loops, so they last as long as the trigger is held.
    LOOPS['them:motor'] = [1, LOOPS['drill:motor'][1], (s) => {
      s.tone({ dur: 1.1, wave: 'square', f: 146, amp: 0.6, env: flat, jitter: 0.01 });
      air(s, 0, 1.1, 'bp', 1700, 1.5, 0.6, flat, { mod: sine(36, 1) });
    }];
    LOOPS['them:grind'] = [1, LOOPS['drill:grind'][1], (s) => {
      for (let i = 0; i < 31; i++) { const t = i / 28; puff(s, t, 'bp', 1200, 0.8, 1, 0.006); thud(s, t, 200, 0.5, 0.01); }
    }];
    SOUNDS['them:use:drill'] = { range: 48, sustain: 'theirDrill', load: 0, hold: 0.145, takes: 0 };
    SOUNDS['them:dig:drill'] = { range: 48, sustain: 'theirDrill', load: 1, hold: 0.26, takes: 0 };

    // Rocket Launcher, the approach: the same roar as Freight, for as long as it is in the air.
    LOOPS['them:flight'] = [1.2, LOOPS['rocket:flight'][1], (s) => {
      air(s, 0, 1.3, 'bp', 420, 0.6, 1.2, flat, { mod: ragged(0.5) });
      air(s, 0, 1.3, 'bp', 1300, 0.8, 0.35, flat, { mod: ragged(0.7, 2) });
      air(s, 0, 1.3, 'lp', 160, 0.7, 0.7, flat);
    }];
    return lib;
  };
})((globalThis.GC = globalThis.GC || {}));
