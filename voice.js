/* NƏRDAX səsli danışıq müştərisi (WebRTC). Siqnalizasiya server üzərindən, audio birbaşa (P2P). */
(function () {
  'use strict';

  class VoiceClient {
    constructor(net) {
      this.net = net;
      this.ch = null; // {id, kind, code}
      this.ice = [];
      this.peers = new Map(); // uid -> {uid,name,muted,pc,audio,initiator,pending:[],speaking,state}
      this.local = null;
      this.micOn = true;
      this.deafened = false;
      this.wanted = null; // yenidən qoşulma üçün son qoşulma parametri
      this.joining = false;
      this.listeners = {};
      this.levels = new Map(); // uid|'me' -> {ctx analyser}
      this.ac = null;
      this.meter = null;
      this._bind();
    }

    on(type, fn) { (this.listeners[type] = this.listeners[type] || new Set()).add(fn); return () => this.listeners[type].delete(fn); }
    emit(type, data) { for (const fn of this.listeners[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }
    get active() { return !!this.ch; }
    members() { return [...this.peers.values()].map((p) => ({ uid: p.uid, name: p.name, muted: p.muted, speaking: p.speaking, state: p.state })); }

    _bind() {
      const n = this.net;
      n.on('voice_joined', (m) => this._onJoined(m));
      n.on('voice_peer_joined', (m) => { this._peer(m.uid, m.name, false); this.emit('change'); });
      n.on('voice_peer_left', (m) => { this._drop(m.uid); this.emit('change'); });
      n.on('voice_peer_state', (m) => { const p = this.peers.get(m.uid); if (p) { p.muted = !!m.muted; this.emit('change'); } });
      n.on('voice_signal', (m) => this._onSignal(m.from, m.data));
      n.on('voice_ended', () => { this._teardown(); this.emit('ended'); });
      n.on('voice_left', () => {});
      n.on('error', (m) => { if (this.joining && /^(voice_|cannot_join|not_in_game|already_in_voice)/.test(m.code)) { this._teardown(); this.emit('error', { code: m.code }); } });
      n.on('status', (m) => { if (m.connected && this.ch && this.wanted) this._rejoin(); });
    }

    /** opts: {} = oyun kanalı, {code} = özəl otağa qoşul, {create:true} = özəl otaq yarat. */
    async join(opts = {}) {
      if (this.ch || this.joining) return false;
      this.joining = true;
      try {
        this.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      } catch (e) {
        this.joining = false;
        this.emit('error', { code: 'mic_denied' });
        return false;
      }
      this.micOn = true;
      this.wanted = opts;
      this._send(opts.create ? { type: 'voice_create' } : Object.assign({ type: 'voice_join' }, opts.code ? { code: opts.code } : {}));
      return true;
    }

    _send(m) { return this.net.send(m); }

    _onJoined(m) {
      this.joining = false;
      this.ch = { id: m.channel, kind: m.kind, code: m.code };
      if (m.code) this.wanted = { code: m.code }; // yaradandan sonra rejoin kodla
      this.ice = m.ice || [];
      this._watch('me', this.local);
      for (const p of m.peers) this._peer(p.uid, p.name, true, p.muted);
      this.emit('joined');
      this.emit('change');
    }

    _rejoin() {
      // Server bizi unudub (bağlantı qopub): siqnalizasiyanı yenidən qur, mikrofon axını qalır.
      for (const uid of [...this.peers.keys()]) this._drop(uid);
      this.ch = null;
      this.joining = true;
      this._send(this.wanted && this.wanted.code ? { type: 'voice_join', code: this.wanted.code } : { type: 'voice_join' });
      this.emit('change');
    }

    _peer(uid, name, initiator, muted) {
      let p = this.peers.get(uid);
      if (p) return p;
      const pc = new RTCPeerConnection({ iceServers: this.ice });
      p = { uid, name, muted: !!muted, pc, audio: null, initiator, pending: [], speaking: false, state: 'connecting' };
      this.peers.set(uid, p);
      if (this.local) for (const t of this.local.getTracks()) pc.addTrack(t, this.local);
      pc.onicecandidate = (e) => this._send({ type: 'voice_signal', to: uid, data: { candidate: e.candidate ? e.candidate.toJSON() : null } });
      pc.ontrack = (e) => {
        const stream = e.streams[0] || new MediaStream([e.track]);
        if (!p.audio) {
          p.audio = document.createElement('audio');
          p.audio.autoplay = true; p.audio.playsInline = true;
          p.audio.muted = this.deafened;
          document.body.append(p.audio);
        }
        p.audio.srcObject = stream;
        p.audio.play().catch(() => {});
        this._watch(uid, stream);
      };
      pc.onconnectionstatechange = () => {
        p.state = pc.connectionState;
        if (pc.connectionState === 'failed' && p.initiator) this._offer(p, true);
        this.emit('change');
      };
      if (initiator) this._offer(p, false);
      return p;
    }

    async _offer(p, restart) {
      try {
        const offer = await p.pc.createOffer(restart ? { iceRestart: true } : {});
        await p.pc.setLocalDescription(offer);
        this._send({ type: 'voice_signal', to: p.uid, data: { type: 'offer', sdp: p.pc.localDescription.sdp } });
      } catch (e) { console.error('offer', e); }
    }

    async _onSignal(from, d) {
      if (!this.ch) return;
      const p = this._peer(from, undefined, false);
      try {
        if (d.type === 'offer') {
          await p.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
          await this._flush(p);
          const ans = await p.pc.createAnswer();
          await p.pc.setLocalDescription(ans);
          this._send({ type: 'voice_signal', to: from, data: { type: 'answer', sdp: p.pc.localDescription.sdp } });
        } else if (d.type === 'answer') {
          await p.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
          await this._flush(p);
        } else if ('candidate' in d) {
          if (!p.pc.remoteDescription) p.pending.push(d.candidate);
          else if (d.candidate) await p.pc.addIceCandidate(d.candidate);
        }
      } catch (e) { console.error('signal', e); }
    }
    async _flush(p) {
      const list = p.pending.splice(0);
      for (const c of list) if (c) { try { await p.pc.addIceCandidate(c); } catch { /* */ } }
    }

    // ───── İdarəetmə ─────
    setMic(on) {
      this.micOn = !!on;
      if (this.local) for (const t of this.local.getAudioTracks()) t.enabled = this.micOn;
      this._send({ type: 'voice_state', muted: !this.micOn });
      this.emit('change');
    }
    setDeafen(on) {
      this.deafened = !!on;
      for (const p of this.peers.values()) if (p.audio) p.audio.muted = this.deafened;
      this.emit('change');
    }
    leave() {
      if (this.ch) this._send({ type: 'voice_leave' });
      this._teardown();
      this.emit('left');
    }

    // ───── Təmizlik ─────
    _drop(uid) {
      const p = this.peers.get(uid);
      if (!p) return;
      try { p.pc.close(); } catch { /* */ }
      if (p.audio) { p.audio.srcObject = null; p.audio.remove(); }
      this._unwatch(uid);
      this.peers.delete(uid);
    }
    _stopLocal() {
      if (this.local) { for (const t of this.local.getTracks()) t.stop(); this.local = null; }
    }
    _teardown() {
      for (const uid of [...this.peers.keys()]) this._drop(uid);
      this._unwatch('me');
      this._stopLocal();
      this.ch = null; this.wanted = null; this.joining = false; this.deafened = false;
      clearInterval(this.meter); this.meter = null;
      this.emit('change');
    }

    // ───── Danışıq göstəricisi (səs səviyyəsi) ─────
    _watch(key, stream) {
      if (!stream || !stream.getAudioTracks().length) return;
      try {
        this.ac = this.ac || new (window.AudioContext || window.webkitAudioContext)();
        if (this.ac.state === 'suspended') this.ac.resume();
        const src = this.ac.createMediaStreamSource(stream);
        const an = this.ac.createAnalyser();
        an.fftSize = 512;
        src.connect(an);
        this.levels.set(key, { src, an, buf: new Uint8Array(an.fftSize), on: false });
        if (!this.meter) this.meter = setInterval(() => this._measure(), 150);
      } catch { /* */ }
    }
    _unwatch(key) {
      const l = this.levels.get(key);
      if (l) { try { l.src.disconnect(); } catch { /* */ } this.levels.delete(key); }
    }
    _measure() {
      for (const [key, l] of this.levels) {
        l.an.getByteTimeDomainData(l.buf);
        let max = 0;
        for (const v of l.buf) max = Math.max(max, Math.abs(v - 128));
        let on = max > 12;
        if (key === 'me' && !this.micOn) on = false;
        if (on !== l.on) {
          l.on = on;
          if (key !== 'me') { const p = this.peers.get(key); if (p) p.speaking = on; }
          this.emit('speaking', { uid: key, on });
        }
      }
    }
  }
  window.VoiceClient = VoiceClient;
})();
