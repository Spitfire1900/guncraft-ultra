// A minimal MQTT 3.1.1 client over WebSocket (QoS 0 only): just enough to pass small messages
// through free public brokers, which need no account. Used only to find LAN games and to swap
// WebRTC connection details; game traffic never goes through a broker.
(function (GC) {
  'use strict';
  const enc = new TextEncoder(), dec = new TextDecoder();

  const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  function packet(type, body) {
    const len = [];
    let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n);
    const out = new Uint8Array(1 + len.length + body.length);
    out[0] = type; out.set(len, 1); out.set(body, 1 + len.length);
    return out;
  }

  class Mqtt {
    /** url: wss://… broker endpoint. onMessage(topic, text). onState('open' | 'closed'). */
    constructor(url, { onMessage, onState } = {}) {
      Object.assign(this, { url, onMessage, onState });
      this.subs = new Set();
      this.nextPid = 1;
      this.open = false;
      this.closed = false;
      this.buf = new Uint8Array(0);
      this.retryMs = 1000;
      this.connect();
    }

    connect() {
      if (this.closed) return;
      let ws;
      try { ws = new WebSocket(this.url, 'mqtt'); } catch { return this.retry(); }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        const id = 'gcu' + Math.random().toString(36).slice(2, 12);
        ws.send(packet(0x10, [...str('MQTT'), 4, 0x02, 0, 60, ...str(id)]));
      };
      ws.onmessage = (e) => this.data(new Uint8Array(e.data));
      ws.onclose = ws.onerror = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        clearInterval(this.ping);
        if (this.open) { this.open = false; this.onState && this.onState('closed'); }
        this.retry();
      };
    }

    retry() {
      if (this.closed) return;
      setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(15000, this.retryMs * 2);
    }

    data(chunk) {
      const b = new Uint8Array(this.buf.length + chunk.length);
      b.set(this.buf); b.set(chunk, this.buf.length);
      let i = 0;
      for (;;) {
        if (b.length - i < 2) break;
        let len = 0, mul = 1, j = i + 1, d;
        do { if (j >= b.length) { d = -1; break; } d = b[j++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
        if (d === -1 || j + len > b.length) break;
        this.handle(b[i], b.subarray(j, j + len));
        i = j + len;
      }
      this.buf = b.slice(i);
    }

    handle(head, body) {
      const type = head >> 4;
      if (type === 2) { // CONNACK
        if (body[1] !== 0) { this.ws.close(); return; }
        this.open = true;
        this.retryMs = 1000;
        for (const t of this.subs) this.sendSub(t);
        this.ping = setInterval(() => this.raw(packet(0xc0, [])), 30000);
        this.onState && this.onState('open');
      } else if (type === 3) { // PUBLISH
        const tl = (body[0] << 8) | body[1];
        const topic = dec.decode(body.subarray(2, 2 + tl));
        const qos = (head >> 1) & 3;
        const payload = dec.decode(body.subarray(2 + tl + (qos ? 2 : 0)));
        this.onMessage && this.onMessage(topic, payload);
      }
    }

    raw(bytes) { if (this.ws && this.ws.readyState === 1) this.ws.send(bytes); }
    sendSub(topic) {
      const pid = this.nextPid++ & 0xffff || 1;
      this.raw(packet(0x82, [pid >> 8, pid & 255, ...str(topic), 0]));
    }
    subscribe(topic) { this.subs.add(topic); if (this.open) this.sendSub(topic); }
    publish(topic, text) {
      if (!this.open) return false;
      this.raw(packet(0x30, [...str(topic), ...enc.encode(text)]));
      return true;
    }
    close() {
      this.closed = true;
      clearInterval(this.ping);
      if (this.ws) { this.raw(packet(0xe0, [])); this.ws.close(); this.ws = null; }
    }
  }

  GC.Mqtt = Mqtt;
})((globalThis.GC = globalThis.GC || {}));
