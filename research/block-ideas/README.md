# Block-idea experiments

Simulates design ideas for more building and smashing. Patches the sim in memory; `js/` is untouched.

- `node run.js <variant> <seed> [minutes] [propensity]` prints one match as JSON. Append to `results.jsonl`.
- `node analyze.js --table` aggregates `results.jsonl` into `summary.json`.
- `node report.js` builds `report.html` from `summary.json`, `scores.json` and `report.template.html`.

Variants are the keys in `names.js`, plus `base` and `stock`.
