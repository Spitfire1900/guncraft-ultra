// node analyze.js [--table]  : results.jsonl -> summary.json (per variant and propensity)
'use strict';
const fs = require('fs');
const path = require('path');
const rows = fs.readFileSync(path.join(__dirname, 'results.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);

const METRICS = {
  laid: (r) => ((r.placed || 0) - (r.broke_launch || 0)) / r.minutes,
  smashed: (r) => ((r.broke_path || 0) + (r.broke_tactic || 0)) / r.minutes,
  tactic: (r) => (r.broke_tactic || 0) / r.minutes,
  incidental: (r) => ((r.broke_incidental || 0) + (r.broke_knock || 0)) / r.minutes,
  builders: (r) => (100 * (r.buildingLives || 0)) / (r.lives || 1),
  empty: (r) => (100 * (r.emptySec || 0)) / (r.aliveSec || 1),
  stopped: (r) => (r.stopped || 0) / r.minutes,
  takes: (r) => r.cube_take || 0,
  plants: (r) => r.cube_plant || 0,
  scores: (r) => r.cube_score || 0,
  deaths: (r) => (r.deaths || 0) / r.minutes,
};

const groups = {};
for (const r of rows) (groups[`${r.variant}@${r.P}`] = groups[`${r.variant}@${r.P}`] || []).push(r);

const out = {};
for (const [key, list] of Object.entries(groups)) {
  const o = (out[key] = { n: list.length });
  for (const [name, f] of Object.entries(METRICS)) {
    const v = list.map(f);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, v.length - 1));
    o[name] = +mean.toFixed(2);
    o[name + 'Ci'] = +((1.96 * sd) / Math.sqrt(v.length)).toFixed(2); // 95% interval half-width
  }
}
fs.writeFileSync(path.join(__dirname, 'summary.json'), JSON.stringify(out));

if (process.argv.includes('--table')) {
  const cols = Object.keys(METRICS);
  console.log(['variant', 'n', ...cols].join('\t'));
  for (const k of Object.keys(out).sort()) console.log([k, out[k].n, ...cols.map((c) => `${out[k][c]}±${out[k][c + 'Ci']}`)].join('\t'));
}
