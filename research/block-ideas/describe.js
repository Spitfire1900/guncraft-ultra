// Plain-language write-up of every variation, matching what ideas.js actually simulates.
// id: [the rule, how bots played it, what happened]
module.exports = {
  stock: [
    'The game as it ships today. You spawn with only a pickaxe, and the only way to get blocks is to dig them.',
    'The bots that are in the game now. They dig to get through terrain and rarely place anything.',
    'Almost no building. This shows how much of the change below comes from smarter bots.'],
  base: [
    'Today\'s rules, unchanged. This is "Before", the line every idea is compared with.',
    'Smarter bots: they break cover an enemy is hiding behind, and throw up a two-block pillar when shot from range.',
    'Smashing rises, but laying stays tiny because players usually have no blocks to lay.'],

  economy: [
    'You spawn with 16 blocks and keep half of what you were carrying when you die. Digging a block pays three, rocket damage pays some back, 12 blocks can be traded for ammo, and one action raises a small wall.',
    'Raise a 3-wide, 2-high wall when shot from range. Trade blocks for ammo when nearly out.',
    'Fixing supply alone gets people building. Smashing barely moves and the cube game is unaffected.'],
  stamp: [
    'One click stamps a whole wall, paid from a block meter that refills by one a second and survives death (at least 24 on spawn). Stamped walls break very easily and disappear after 40 seconds.',
    'Stamp a wall when shot, and wall in three sides while planting the cube.',
    'The biggest gain from a single idea. Quick, disposable walls also give the other side plenty to smash.'],
  mortar: [
    'Guns can fire a wall at the spot you are aiming at, costing up to 6 blocks and a shot. Rocket damage pays blocks back, and fired walls last 15 seconds.',
    'Wall off a cube carrier, or an enemy they are losing to, from 8 to 40 blocks away.',
    'It almost never fired, because players still had no blocks. It might do better with a block supply.'],
  batter: [
    'Place a block and swat it at someone. It does 25 damage and stays where it lands. You spawn with 8 blocks.',
    'Used only when out of gun ammo, against targets 5 to 20 blocks away.',
    'Everyone gains a ranged attack from the start, and detonations fell by about two thirds.'],
  spall: [
    'Every projectile chips blocks, not just rockets. Breaking natural cover sprays shrapnel into whoever is behind it.',
    'Shoot through whatever an enemy is hiding behind with any gun.',
    'More cover gets destroyed and the match stays healthy, but it adds little building.'],
  collapse: [
    'Blocks with nothing holding them up fall and crush people. Six brick overhangs, each on a single post, are added to the map. Whoever causes a fall gets blocks and ammo.',
    'Break the post when an enemy is under the overhang.',
    'Bots rarely caught anyone, and building did not change much. People might set better traps.'],
  forts: [
    'Base walls become breakable and repairable, with side doors only your team can pass. Standing on your own pad refills blocks, up to 48. A first rocket hit only cracks a wall.',
    'Defenders patch holes; attackers dig their way into the enemy base.',
    'More building and breaking, but detonations halved.'],
  bunker: [
    'When the cube is planted, each living attacker gets 24 blocks. Blocks laid next to the cube are extra tough, and defusers must be able to see the cube. They vanish afterwards.',
    'Attackers box in the cube; defenders dig a hole to see it.',
    'Healthy for the match, but it only matters after a plant, so overall building stays low.'],
  crater: [
    'A detonation blows a crater in the losing base and takes nearby walls with it. For 25 seconds that team gets full blocks to rebuild and digs faster in the enemy base. Walls are breakable.',
    'Some players rebuild, others go and break into the other base.',
    'A modest gain that only happens a couple of times a match.'],
  seams: [
    'Glinting blocks are scattered across the middle of the map. Digging them earns shards that buy the weapon part you are missing.',
    'Detour to mine a nearby seam when not fighting.',
    'Plenty of digging and almost no building. Detonations dipped.'],
  claims: [
    'Wall in a weapon-part spawner to own it, or raise a mast in midfield to spot enemies and refill ammo. The other team can tear either down.',
    'Build rings and masts, and dig out the enemy\'s.',
    'The most smashing of any single idea, but players left the cube to fight over structures.'],
  miasma: [
    'Every 100 seconds, poison gas covers the ground in midfield for 25 seconds. Soft blocks are left behind when it clears.',
    'Pillar up above the gas if holding blocks, otherwise run out of it.',
    'Little extra building, and detonations fell by more than half.'],
  squad: [
    'The team gets marked jobs: wall up a gate, or breach the cover an enemy is using. Teammates who join dig faster and earn ammo.',
    'Up to two bots take each nearby job.',
    'Much more breaching, very little laying, since players still lacked blocks.'],

  foundation: [
    'You cannot plant the cube until 8 blocks ring the enemy pad. The attacking team is handed a few blocks when it picks up the cube.',
    'Attackers lay the ring; defenders tear it down.',
    'It forces bricklaying, but it cost about 3 plants in every 10.'],
  rest: [
    'With your own blocks on at least three sides, you heal quickly. You spawn with 12 blocks.',
    'When hurt, build a quick nest and sit in it for a few seconds.',
    'Cheap and healthy: nearly half of all lives laid a block.'],
  highground: [
    'You do 30% more damage while standing on your own blocks, at least two above the ground. You spawn with 12 blocks.',
    'Pillar up two blocks before shooting at a distant enemy.',
    'Many players build a little. Smashing did not rise.'],

  eco_bunker: [
    'Block economy plus Bunker the bomb: a steady block supply, and a fortress fight after each plant.',
    'Both behaviours together.',
    'A solid, low-risk gain, though well behind the leaders.'],
  mason: [
    'The boldest bundle: Block economy, Breakable forts, Bunker the bomb and Foundation plant.',
    'All four behaviours together.',
    'A lot of building and smashing, but detonations fell by about 40%.'],
  mason_lite: [
    'Mason update with Breakable forts taken out, to find out what was hurting detonations.',
    'The three remaining behaviours.',
    'Detonations recovered but plants did not, and building dropped.'],
  castle: [
    'Mason update with Foundation plant taken out: Block economy, Breakable forts and Bunker the bomb.',
    'The three remaining behaviours.',
    'A healthier match than Mason update. The choice if you want walls that last, but it trails Stamp + Bunker clearly.'],
  stamp_bunker: [
    'Stamp building plus Bunker the bomb: one-click walls from a refilling meter, and a fortress fight after each plant.',
    'Both behaviours together.',
    'The most laying, the most plants, and detonations held up. The recommendation.'],
};
