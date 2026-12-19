// node shipped.js <mode> [matches] : the modes as built into js/sim, measured like run.js.
'use strict';
const path = require('path');
for (const f of ['config', 'world', 'nav', 'game', 'bot', 'brick', 'brickbot']) require(path.join(__dirname, '../../js/sim', f + '.js'));
const GC = globalThis.GC;
const [mode = 'classic', matches = '8'] = process.argv.slice(2);
const t = { laid: 0, broke: 0, plants: 0, scores: 0, takes: 0, minutes: 0 };
for (let m = 0; m < +matches; m++) {
  const game = new GC.Game({ seed: 100 + m, mode, allyDiff: 'mixed', enemyDiff: 'mixed', humanPlayer: false, scoreLimit: 1e9, duration: 1e9 });
  while (game.elapsed < 480) {
    game.update(1 / 30);
    for (const e of game.events) {
      if (e.type === 'place') t.laid++;
      if (e.type === 'break') t.broke++;
      if (e.type === 'cube' && e.what === 'plant') t.plants++;
      if (e.type === 'cube' && e.what === 'score') t.scores++;
      if (e.type === 'cube' && e.what === 'take') t.takes++;
    }
    game.events.length = 0;
    for (const a of game.actors) if (![a.pos.x, a.pos.y, a.pos.z, a.yaw, a.hp].every(Number.isFinite)) throw new Error('NaN ' + a.name);
  }
  t.minutes += 8;
}
console.log(`${mode.padEnd(13)} laid/min ${(t.laid / t.minutes).toFixed(1)}  dug+smashed/min ${(t.broke / t.minutes).toFixed(1)}  per match: plants ${(t.plants / +matches).toFixed(2)} detonations ${(t.scores / +matches).toFixed(2)} pickups ${(t.takes / +matches).toFixed(1)}`);
