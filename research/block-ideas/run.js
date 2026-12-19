// node run.js <variant> <seed> [minutes] [propensity]   -> one JSON line
'use strict';
const lab = require('./lab.js');
const I = require('./ideas.js')(lab);

const BUNDLES = {
  stock: null,                 // current game, current bots
  base: [],                    // current rules, competent bots (the "before")
  eco_bunker: ['economy', 'bunker'],
  mason: ['economy', 'forts', 'bunker', 'foundation'],
  mason_lite: ['economy', 'bunker', 'foundation'],
  castle: ['economy', 'forts', 'bunker'],
  stamp_bunker: ['stamp', 'bunker'],
};

const [variant = 'base', seed = '100', minutes = '8', P = '1'] = process.argv.slice(2);
const list = variant in BUNDLES ? BUNDLES[variant] : variant.split('+');
lab.P = +P;
if (list) {
  lab.smartBots();
  for (const name of list) I[name]();
}
const S = lab.play(+seed, +minutes);
console.log(JSON.stringify({ variant, seed: +seed, P: +P, ...S }));
