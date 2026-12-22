// Finding the other machines on your network without typing an address.
//
// Machines behind the same router share one public address. Each browser asks Google's STUN servers
// what that address is, and uses it (or a room code, if you typed one) to name a private meeting room
// on a few free public MQTT brokers (no account needed). Messages in the room are encrypted with a key
// derived from the same name, so the brokers only ever see noise. Only small messages pass this way:
// announcements and WebRTC connection details. Game traffic then flows directly between the machines.
//
// The room key only says who may read and write in the room; it can be guessed or shared. Who sent a
// message is proven separately: each machine makes a key pair, its id is a hash of the public key, and
// it signs everything it sends, so nobody else in the room can speak as it.
(function (GC) {
  'use strict';
  const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://broker-cn.emqx.io:8084/mqtt'];
  const STUN = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'];
  const VERSION = 'gcu2';
  const SIGN = { name: 'ECDSA', hash: 'SHA-256' }, CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
  const enc = new TextEncoder(), dec = new TextDecoder();
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  /**
   * This network's public address as seen by STUN: IPv4 if there is one, otherwise the IPv6 /64
   * (every device has its own IPv6 address, but they share the network prefix). Null if STUN is blocked.
   */
  async function publicAddress(timeoutMs = 4000) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
    const v4 = new Set(), v6 = new Set();
    try {
      pc.createDataChannel('probe');
      const done = new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        pc.onicecandidate = (e) => {
          if (!e.candidate) { clearTimeout(timer); resolve(); return; }
          const c = e.candidate.candidate;
          if (!/ typ srflx /.test(c)) return;
          const ip = c.split(' ')[4];
          if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) { v4.add(ip); clearTimeout(timer); setTimeout(resolve, 300); }
          else if (ip.includes(':')) v6.add(ip);
        };
      });
      await pc.setLocalDescription(await pc.createOffer());
      await done;
    } finally { pc.close(); }
    if (v4.size) return [...v4].sort()[0];
    if (v6.size) return [...v6].sort()[0].split(':').slice(0, 4).join(':') + '::/64';
    return null;
  }

  /** The sender id that goes with a public key. */
  const idOf = async (publicKey) => hex(await crypto.subtle.digest('SHA-256', publicKey)).slice(0, 32);

  /** Encrypted, signed pub/sub over several brokers at once; whichever delivers first wins, duplicates are dropped. */
  class Rendezvous {
    /** room: the shared secret (public address or room code). onMessage(msg, fromId). */
    static async open(room, onMessage) {
      const r = new Rendezvous();
      const digest = await crypto.subtle.digest('SHA-256', enc.encode(`${VERSION}|${room}`));
      r.base = `${VERSION}/${hex(digest).slice(0, 32)}`;
      r.key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`${VERSION}|key|${room}`)),
        'AES-GCM', false, ['encrypt', 'decrypt']);
      await r.identify();
      r.onMessage = onMessage;
      r.start();
      return r;
    }

    constructor() {
      this.seen = new Map(); // message id -> time, for dropping copies from the other brokers
      this.links = [];
      this.onStatus = null;
    }

    /** A fresh identity for this session: nothing is stored. */
    async identify() {
      const pair = await crypto.subtle.generateKey(CURVE, false, ['sign', 'verify']);
      const publicKey = await crypto.subtle.exportKey('raw', pair.publicKey);
      this.signKey = pair.privateKey;
      this.publicKey = b64(publicKey);
      this.id = await idOf(publicKey);
    }

    start() {
      for (const url of BROKERS) {
        const link = new GC.Mqtt(url, {
          onMessage: (topic, text) => this.receive(topic, text),
          onState: () => this.onStatus && this.onStatus(this.connected()),
        });
        link.subscribe(`${this.base}/all`);
        link.subscribe(`${this.base}/to/${this.id}`);
        this.links.push(link);
      }
    }

    /** How many brokers are reachable right now. */
    connected() { return this.links.filter((l) => l.open).length; }

    async seal(obj) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(obj)));
      return `${b64(iv)}.${b64(data)}`;
    }

    /**
     * The body and sender of a signed envelope, or null unless the sender holds the key its id names.
     * The topic is signed too, so a message to one machine can't be re-sent to another or to everyone.
     */
    async verify(topic, { p, k, s }) {
      const msg = JSON.parse(p);
      const publicKey = unb64(k);
      if (!msg || msg.from !== await idOf(publicKey)) return null;
      const key = await crypto.subtle.importKey('raw', publicKey, CURVE, false, ['verify']);
      return await crypto.subtle.verify(SIGN, key, unb64(s), enc.encode(`${topic}\n${p}`)) ? msg : null;
    }

    async receive(topic, text) {
      let msg;
      try {
        const [iv, data] = text.split('.');
        const sealed = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, this.key, unb64(data))));
        msg = await this.verify(topic, sealed);
      } catch { return; } // someone else's room, or garbage
      // Checked only now, so an unsigned copy can't use up a message id before the real one arrives.
      if (!msg || msg.from === this.id || this.seen.has(msg.mid)) return;
      const now = Date.now();
      this.seen.set(msg.mid, now);
      if (this.seen.size > 500) for (const [k, t] of this.seen) if (now - t > 60000) this.seen.delete(k);
      this.onMessage && this.onMessage(msg.body, msg.from);
    }

    async publish(topic, body) {
      const p = JSON.stringify({ from: this.id, mid: Math.random().toString(36).slice(2), body });
      const s = b64(await crypto.subtle.sign(SIGN, this.signKey, enc.encode(`${topic}\n${p}`)));
      const text = await this.seal({ p, k: this.publicKey, s });
      let sent = 0;
      for (const l of this.links) if (l.publish(topic, text)) sent++;
      return sent > 0;
    }

    /** To everyone in the room. */
    broadcast(body) { return this.publish(`${this.base}/all`, body); }
    /** To one peer, by its rendezvous id. */
    send(to, body) { return this.publish(`${this.base}/to/${to}`, body); }

    close() { for (const l of this.links) l.close(); this.links = []; }
  }

  GC.Rendezvous = Rendezvous;
  GC.publicAddress = publicAddress;
  GC.NET_STUN = STUN;
})((globalThis.GC = globalThis.GC || {}));
