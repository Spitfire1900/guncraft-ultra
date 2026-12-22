// Sender identity in the matchmaking room: the real Rendezvous over an in-memory broker.
// Someone who is in the room (has its key) must still not be able to speak as anyone else.
// node test/rendezvous.js
'use strict';
require('../js/net/rendezvous.js');
const GC = globalThis.GC;
const assert = (ok, msg) => { if (!ok) { console.error('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
const settle = () => new Promise((r) => setTimeout(r, 40));

const links = [], wire = [];
GC.Mqtt = class {
  constructor(url, { onMessage }) { this.onMessage = onMessage; this.subs = new Set(); this.open = true; links.push(this); }
  subscribe(topic) { this.subs.add(topic); }
  publish(topic, text) { wire.push({ topic, text }); deliver(topic, text); return true; }
  close() {}
};
function deliver(topic, text) { for (const l of links) if (l.subs.has(topic)) setTimeout(() => l.onMessage(topic, text)); }

(async () => {
  const heard = { host: [], joiner: [] };
  const open = (log) => GC.Rendezvous.open('code:test', (body, from) => log && log.push({ body, from }));
  const host = await open(heard.host), joiner = await open(heard.joiner), attacker = await open();
  const toJoiner = `${joiner.base}/to/${joiner.id}`;
  const last = () => heard.joiner[heard.joiner.length - 1];

  assert(/^[0-9a-f]{32}$/.test(host.id) && host.id !== joiner.id, 'each machine gets its own id from its key');
  await host.send(joiner.id, { t: 'answer' });
  await settle();
  assert(heard.joiner.length === 1 && last().from === host.id, 'a real message arrives once (three brokers) with its sender');
  const genuine = wire[wire.length - 1];

  heard.joiner.length = 0;
  const forge = async (envelope, topic = toJoiner) => { deliver(topic, await attacker.seal(envelope)); await settle(); };
  const p = JSON.stringify({ from: host.id, mid: 'forged', body: { t: 'reject' } });
  const sign = async (text, topic) => Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' },
    attacker.signKey, new TextEncoder().encode(`${topic}\n${text}`))).toString('base64');

  await forge({ from: host.id, mid: 'old', body: { t: 'reject' } });
  assert(!heard.joiner.length, 'an unsigned message is dropped');
  await forge({ p, k: attacker.publicKey, s: await sign(p, toJoiner) });
  assert(!heard.joiner.length, 'the host\'s id with the attacker\'s key is dropped');
  await forge({ p, k: host.publicKey, s: await sign(p, toJoiner) });
  assert(!heard.joiner.length, 'the host\'s key with the attacker\'s signature is dropped');

  const real = attacker.id;
  for (const id of [host.id, '#', 'a/b']) {
    attacker.id = id;
    await attacker.send(joiner.id, { t: 'reject' });
    await attacker.broadcast({ t: 'reject' });
  }
  attacker.id = real;
  await settle();
  assert(!heard.joiner.length, 'claiming another or a malformed id gets nothing through');

  joiner.seen.clear();
  deliver(`${joiner.base}/all`, genuine.text);
  await settle();
  assert(!heard.joiner.length, 'a message to one machine can\'t be re-sent to everyone');

  await attacker.send(joiner.id, { t: 'hello' });
  await settle();
  assert(last() && last().from === attacker.id, 'under its own id the attacker is heard as itself');
})();
