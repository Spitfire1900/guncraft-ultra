const fs = require('fs');
const names = require('./names.js'), S = require('./summary.json');
const out = process.argv[2];
const row = (k, label, desc) => {
  const a = S[k + '@1'], b = S[k + '@0.35'];
  return `| ${label} | ${desc} | ${a.laid.toFixed(1)} | ${b ? b.laid.toFixed(1) : '-'} | ${a.smashed.toFixed(1)} | ${a.plants.toFixed(2)} | ${a.scores.toFixed(2)} | ${a.builders.toFixed(0)}% |`;
};
const head = '| Idea | What it is | Bricks laid/min | Laid/min if only 35% bother | Blocks smashed on purpose/min | Plants per 8 min | Detonations per 8 min | Lives that laid a brick |\n|---|---|---|---|---|---|---|---|';
for (let r = 1; r <= 5; r++) {
  const keys = Object.keys(names).map((k) => [Math.random(), k]).sort().map((x) => x[1]);
  fs.writeFileSync(`${out}/after_${r}.md`, `All numbers are for 10 players, 64 matches of 8 minutes each. 95% intervals are about ±0.4 plants and ±0.3 detonations.\n\n${head}\n${row('base', 'BEFORE (current rules)', 'No change')}\n${keys.map((k) => row(k, names[k][0], names[k][2])).join('\n')}\n`);
}
