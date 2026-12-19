// node report.js  : summary.json + scores.json + names.js + describe.js -> report.html
'use strict';
const fs = require('fs');
const path = require('path');
const names = require('./names.js');
const about = require('./describe.js');
const S = require('./summary.json');
const scores = require('./scores.json');
const here = (f) => path.join(__dirname, f);

const VERDICT = {
  stamp_bunker: ['Build this', 'Most bricks with healthy plants and detonations. Cheaper than any option with breakable base walls.'],
  castle: ['Worth a playtest', 'Walls that last, and a healthy match. Lays no more than Stamp building alone, and is the most work to build.'],
  eco_bunker: ['Safe fallback', 'A large gain with the least risk. Roughly 60% of the leader\'s brick laying.'],
  stamp: ['Build', 'The biggest single change for brick laying. One click lays several bricks.'],
  economy: ['Build', 'Fixes block supply for little code. Barely changes smashing.'],
  bunker: ['Build with supply', 'Healthy for the cube game, but alone it only matters after a plant.'],
  forts: ['Only with Bunker', 'A moderate gain in building, but detonations halved on its own.'],
  mason: ['Trim it', 'Lots of building, but detonations fell by about 40%.'],
  mason_lite: ['Skip', 'Foundation plant still costs plants.'],
  foundation: ['Skip', 'Forces bricks onto the objective and costs about 3 plants in 10.'],
  rest: ['Good add-on', 'Cheap, healthy, and nearly half of lives laid a brick.'],
  highground: ['Maybe', 'Gets many players laying, but little smashing and detonations dipped slightly.'],
  claims: ['Rework', 'The most smashing of any single idea, but it pulls players off the cube.'],
  seams: ['Not for bricks', 'Lots of digging, almost no laying.'],
  squad: ['Not for bricks', 'More breaching, very little laying.'],
  spall: ['Optional spice', 'Shooting cover works. The effect on building is small.'],
  crater: ['Low priority', 'Modest gain that only happens after a detonation.'],
  collapse: ['Spectacle only', 'Bots rarely caught anyone underneath. Humans might bait it more.'],
  mortar: ['Drop', 'With no block supply it almost never fires.'],
  batter: ['Drop', 'Detonations fell by about two thirds.'],
  miasma: ['Drop', 'Detonations fell by more than half.'],
};

const mean = (a) => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const data = Object.keys(names).map((id) => ({
  id, name: names[id][0], group: names[id][1], what: names[id][2], verdict: VERDICT[id], about: about[id],
  full: S[id + '@1'], low: S[id + '@0.35'],
  before: mean(scores.before[id]), after: mean(scores.after[id]),
  beforeAll: scores.before[id] || null, afterAll: scores.after[id] || null,
}));
const payload = { data, base: S['base@1'], baseLow: S['base@0.35'], stock: S['stock@1'], about: { stock: about.stock, base: about.base } };

const html = fs.readFileSync(here('report.template.html'), 'utf8')
  .replace('/*DATA*/null', JSON.stringify(payload).replace(/</g, '\\u003c'));
fs.writeFileSync(here('report.html'), html);
console.log('report.html', html.length, 'bytes');
