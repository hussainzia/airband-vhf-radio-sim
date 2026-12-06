// Radio sound: band-limited hiss whose level follows signal quality, a
// squelch-tail burst when a transmission ends, a heterodyne whine when two
// stations transmit at once, and speech via the browser's speech synthesis.

export class RadioAudio {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.muted = false;
    this.voices = [];
    this.speaking = null;
  }

  start() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);

    // Continuous hiss, shaped like a VHF AM receiver's audio (≈300 Hz - 3 kHz).
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3000;
    this.hiss = ctx.createGain();
    this.hiss.gain.value = 0;
    noise.connect(hp).connect(lp).connect(this.hiss).connect(this.master);
    noise.start();

    // Heterodyne: two carriers a few hundred Hz apart beat against each other.
    this.het = ctx.createGain();
    this.het.gain.value = 0;
    for (const f of [870, 1240]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(this.het);
      o.start();
    }
    this.het.connect(this.master);

    this._loadVoices();
    window.speechSynthesis?.addEventListener?.('voiceschanged', () => this._loadVoices());
  }

  _loadVoices() {
    const all = window.speechSynthesis?.getVoices?.() || [];
    const en = all.filter(v => /^en/i.test(v.lang));
    this.voices = en.length ? en : all;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05);
  }

  setMuted(m) {
    this.muted = m;
    this.setVolume(this.volume);
    if (m) window.speechSynthesis?.cancel();
  }

  /** Called every frame with the receiver state. */
  update({ receiving, rb, hetero, squelchOpen, transmitting }) {
    if (!this.ctx) return;
    let hiss = 0;
    if (transmitting) hiss = 0;
    else if (receiving) hiss = [0.25, 0.2, 0.14, 0.08, 0.035, 0.012][rb] ?? 0.012;
    else if (squelchOpen) hiss = 0.12;
    const now = this.ctx.currentTime;
    this.hiss.gain.setTargetAtTime(hiss, now, 0.04);
    this.het.gain.setTargetAtTime(hetero && !transmitting ? 0.05 : 0, now, 0.03);
  }

  /** The short "kssh" you hear when a transmission ends and the squelch closes. */
  squelchTail() {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    src.connect(bp).connect(g).connect(this.master);
    src.start(now, Math.random());
    src.stop(now + 0.2);
  }

  /** Press-to-talk click. */
  click() {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    o.type = 'square';
    o.frequency.value = 2200;
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.04);
  }

  _voiceFor(who, isAtc) {
    if (!this.voices.length) return null;
    let h = 0;
    for (const c of who) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return this.voices[isAtc ? h % Math.min(2, this.voices.length) : h % this.voices.length];
  }

  speak(tx, rb) {
    const synth = window.speechSynthesis;
    if (!synth || this.muted || rb <= 1) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(tx.speech);
    const isAtc = tx.speaker === 'atc';
    const v = this._voiceFor(tx.who, isAtc);
    if (v) u.voice = v;
    let h = 0;
    for (const c of tx.who) h += c.charCodeAt(0);
    u.rate = isAtc ? 1.12 : 1.02 + (h % 7) / 50;
    u.pitch = isAtc ? 0.95 : 0.8 + (h % 9) / 20;
    u.volume = this.volume * (rb >= 4 ? 1 : rb === 3 ? 0.7 : 0.45);
    this.speaking = tx.id;
    synth.speak(u);
  }

  stopSpeech(txId) {
    if (this.speaking === txId) window.speechSynthesis?.cancel();
  }
}
