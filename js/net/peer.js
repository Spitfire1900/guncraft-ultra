// One direct WebRTC link between two machines, with two data channels: 'r' is reliable and ordered
// (lobby, events, world edits, button presses), 'u' is unreliable and unordered (snapshots, held input),
// where a late packet is worthless because a newer one is already on its way.
// Connection details are gathered in full before they are sent (no trickle), so signalling is one
// offer and one answer through the rendezvous.
(function (GC) {
  'use strict';
  const GATHER_MS = 1200; // on a LAN the local candidates come at once; this only caps the wait for the rest

  class Peer {
    /**
     * initiator: the joining side makes the offer.
     * Callbacks: onSignal(description) to pass to the other side, onOpen(), onMessage(obj), onClose().
     */
    constructor({ initiator, onSignal, onOpen, onMessage, onClose }) {
      Object.assign(this, { initiator, onSignal, onOpen, onMessage, onClose });
      this.pc = new RTCPeerConnection({ iceServers: [{ urls: GC.NET_STUN }] });
      this.channels = {};
      this.isOpen = false;
      this.closed = false;
      this.pc.onconnectionstatechange = () => {
        if (['failed', 'closed'].includes(this.pc.connectionState)) this.close();
      };
      if (initiator) {
        this.attach(this.pc.createDataChannel('r', { ordered: true }));
        this.attach(this.pc.createDataChannel('u', { ordered: false, maxRetransmits: 0 }));
        this.offer();
      } else {
        this.pc.ondatachannel = (e) => this.attach(e.channel);
      }
    }

    attach(ch) {
      this.channels[ch.label] = ch;
      ch.onopen = () => {
        if (!this.isOpen && this.channels.r && this.channels.u &&
          this.channels.r.readyState === 'open' && this.channels.u.readyState === 'open') {
          this.isOpen = true;
          this.onOpen && this.onOpen();
        }
      };
      ch.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        this.onMessage && this.onMessage(msg);
      };
      ch.onclose = () => this.close();
    }

    async gathered() {
      if (this.pc.iceGatheringState === 'complete') return;
      await new Promise((resolve) => {
        const t = setTimeout(resolve, GATHER_MS);
        this.pc.addEventListener('icegatheringstatechange', () => {
          if (this.pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); }
        });
      });
    }

    async offer() {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      await this.gathered();
      if (!this.closed) this.onSignal(this.pc.localDescription.toJSON());
    }

    /** The other side's offer or answer. */
    async signal(desc) {
      if (this.closed) return;
      await this.pc.setRemoteDescription(desc);
      if (desc.type === 'offer') {
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        await this.gathered();
        if (!this.closed) this.onSignal(this.pc.localDescription.toJSON());
      }
    }

    /** reliable: true for anything that must arrive; false for state that the next packet replaces. */
    send(obj, reliable = true) { this.sendRaw(JSON.stringify(obj), reliable); }

    sendRaw(text, reliable = true) {
      const ch = this.channels[reliable ? 'r' : 'u'];
      if (!ch || ch.readyState !== 'open') return;
      // A slow link: drop snapshots rather than queue them up (they would only arrive stale).
      if (!reliable && ch.bufferedAmount > 256 * 1024) return;
      try { ch.send(text); } catch { this.close(); }
    }

    close() {
      if (this.closed) return;
      this.closed = true;
      this.isOpen = false;
      try { this.pc.close(); } catch { /* already gone */ }
      this.onClose && this.onClose();
    }
  }

  GC.Peer = Peer;
})((globalThis.GC = globalThis.GC || {}));
