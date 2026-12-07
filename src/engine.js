// The simulated world: your aircraft, the ATC stations, other traffic, and
// every radio transmission. No DOM or audio in here, so it runs (and is tested)
// in Node as well as the browser.
//
// Two clocks:
//   t     real seconds  - radio timeline (speech runs at normal speed)
//   simT  sim seconds   - aircraft movement (can be sped up with "warp")

import { carrierKey, displayFreq, coerce, stepKhz, stepMhz } from './channels.js';
import { link } from './propagation.js';
import {
  PHONETIC, toSpeech, speechSeconds, normalize, detectFacility, garble,
} from './phraseology.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const CALLSIGN = 'N347KL';
const AIRCRAFT_TX_WATTS = 10;
const ANTENNA_FT = 6;

// --- geography (nautical miles, x east / y north, Kestrel airport at the origin) ---
export const SITES = {
  kestrel: { x: 0.2, y: 0.45, h: 110, label: 'Kestrel tower' },
  radar: { x: 0.45, y: -0.7, h: 150, label: 'Departure radar' },
  harbor: { x: 98, y: 34, h: 420, label: 'Harbor Center antenna' },
};

export const AIRPORT = {
  name: 'Kestrel International',
  runway: { east: { x: 0.8, y: 0 }, west: { x: -0.8, y: 0 }, name: '27', heading: 270 },
  apron: { x: 0.35, y: 0.4, w: 0.32, h: 0.15 },
  taxiways: [
    { name: 'A', pts: [[-0.8, 0.25], [0.8, 0.25]] },
    { name: 'B', pts: [[0.5, 0.42], [0.5, 0.25]] },
    { name: 'C', pts: [[0.8, 0.25], [0.8, 0.0]] },
    { name: 'D', pts: [[-0.8, 0.25], [-0.8, 0.0]] },
  ],
  holdShort: { x: 0.8, y: 0.09 },
  start: { x: 0.5, y: 0.47 },
  taxiRoute: [{ x: 0.5, y: 0.42 }, { x: 0.5, y: 0.25 }, { x: 0.8, y: 0.25 }, { x: 0.8, y: 0.09 }],
  harborCity: { x: 100, y: 30 },
};

export const STATIONS = [
  { id: 'atis', name: 'Kestrel ATIS', facility: 'atis', channel: 127855, site: 'kestrel', txW: 25 },
  { id: 'delivery', name: 'Kestrel Delivery', facility: 'delivery', channel: 121730, site: 'kestrel', txW: 25 },
  { id: 'ground', name: 'Kestrel Ground', facility: 'ground', channel: 121900, site: 'kestrel', txW: 25 },
  { id: 'tower', name: 'Kestrel Tower', facility: 'tower', channel: 118300, site: 'kestrel', txW: 25 },
  { id: 'departure', name: 'Kestrel Departure', facility: 'departure', channel: 124350, site: 'radar', txW: 50 },
  { id: 'center', name: 'Harbor Center', facility: 'center', channel: 132605, site: 'harbor', txW: 50 },
];

export const OBJECTIVES = [
  { id: 'atis', label: 'Report the ATIS letter on first contact' },
  { id: 'clearance', label: 'Copy and read back the IFR clearance' },
  { id: 'taxi', label: 'Read back taxi and hold-short instructions' },
  { id: 'takeoff', label: 'Get cleared for takeoff by Tower' },
  { id: 'departure', label: 'Check in with Departure (with altitude)' },
  { id: 'climb', label: 'Read back the climb to 8000' },
  { id: 'center', label: 'Check in with Harbor Center' },
];

// Background chatter. "p" lines are spoken by another aircraft, "c" by the controller.
const CHATTER = {
  delivery: [
    [['p', 'Kestrel Delivery, Harbor Express 9, request clearance to Lakeview.'],
      ['c', 'Harbor Express 9, cleared to Lakeview via the Kestrel One departure, then as filed. Climb and maintain 5000, departure frequency 124.35, squawk 3352.'],
      ['p', 'Cleared to Lakeview, Kestrel One, 5000, 124.35, squawk 3352, Harbor Express 9.'],
      ['c', 'Harbor Express 9, readback correct.']],
    [['p', 'Kestrel Delivery, Skyline 214, information {atis}, request clearance to Northport.'],
      ['c', 'Skyline 214, cleared to Northport via the Kestrel One departure, then as filed. Climb and maintain 6000, squawk 5127.'],
      ['p', 'Cleared to Northport, Kestrel One, 6000, squawk 5127, Skyline 214.']],
  ],
  ground: [
    [['p', 'Kestrel Ground, Kestrel Air 212, stand 4, request pushback.'],
      ['c', 'Kestrel Air 212, Kestrel Ground, pushback approved, facing west.'],
      ['p', 'Pushback approved, facing west, Kestrel Air 212.']],
    [['p', 'Kestrel Ground, N52PR, at the flying club with {atis}, request taxi for a VFR flight to the north.'],
      ['c', 'N52PR, runway 27, taxi via Alpha, hold short runway 27.'],
      ['p', 'Runway 27 via Alpha, hold short runway 27, N52PR.']],
    [['p', 'Kestrel Ground, Skyline 88, clear of runway 27 at Delta.'],
      ['c', 'Skyline 88, taxi to the ramp via Alpha, Bravo.'],
      ['p', 'Alpha, Bravo to the ramp, Skyline 88.']],
  ],
  departure: [
    [['p', 'Kestrel Departure, Kestrel Air 451, 3000 climbing 5000.'],
      ['c', 'Kestrel Air 451, Kestrel Departure, radar contact. Climb and maintain 10000.'],
      ['p', 'Climb and maintain 10000, Kestrel Air 451.']],
    [['c', 'Harbor Express 9, turn right heading 090, traffic 2 o\'clock, 5 miles, a Cessna at 4000.'],
      ['p', 'Right heading 090, looking for the traffic, Harbor Express 9.']],
    [['p', 'Kestrel Departure, N8812C, request flight following to Lakeview, 4500.'],
      ['c', 'N8812C, squawk 4613, Kestrel altimeter {alt}.'],
      ['p', 'Squawk 4613, N8812C.']],
  ],
  center: [
    [['p', 'Harbor Center, Skyline 102, level 9000.'],
      ['c', 'Skyline 102, Harbor Center, roger. Harbor altimeter {alt}.']],
    [['c', 'Kestrel Air 77, descend and maintain 6000, expect the visual approach runway 27.'],
      ['p', 'Descend and maintain 6000, Kestrel Air 77.']],
    [['p', 'Harbor Center, N8812C, request higher, 6500.'],
      ['c', 'N8812C, climb and maintain 8500.'],
      ['p', 'Climb and maintain 8500, N8812C.']],
  ],
};

const ARRIVALS = ['Skyline 88', 'Kestrel Air 318', 'Harbor Express 12', 'Kestrel Air 77'];

function makeWeather(rng) {
  const letter = 'abcdefghjklmnoprstuvw'[Math.floor(rng() * 21)];
  const temp = 10 + Math.floor(rng() * 14);
  let altimeter = 2981 + Math.floor(rng() * 28);
  if (altimeter === 3000) altimeter = 3001;
  return {
    letter,
    letterWord: PHONETIC[letter],
    windDir: 250 + 10 * Math.floor(rng() * 5),
    windKt: 4 + Math.floor(rng() * 10),
    temp,
    dew: temp - 3 - Math.floor(rng() * 6),
    altimeter,
    clouds: 2500 + 500 * Math.floor(rng() * 4),
  };
}

function makeSquawk(rng) {
  for (;;) {
    const code = Array.from({ length: 4 }, () => Math.floor(rng() * 8)).join('');
    if (!/^(7[567]00|1200|7000|2000|0000)$/.test(code) && !code.endsWith('00')) return code;
  }
}

/** Callsign of the aircraft speaking a chatter line. */
function aiCallsign(line) {
  const parts = line.split(',');
  if (/^(Kestrel|Harbor) (Delivery|Ground|Tower|Departure|Center)$/.test(parts[0].trim())) return parts[1].trim();
  return parts.at(-1).replace(/\.$/, '').trim();
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

export class World {
  constructor({ seed = (Date.now() >>> 0), utc = new Date() } = {}) {
    this.rng = mulberry32(seed);
    this.t = 0;
    this.simT = 0;
    this.callsign = CALLSIGN;
    this.wx = makeWeather(this.rng);
    this.wx.time = `${String(utc.getUTCHours()).padStart(2, '0')}50`;
    this.squawk = makeSquawk(this.rng);
    this.radio = { active: 127855, standby: 121730, mode: '8.33' };
    this.ac = { ...AIRPORT.start, alt: 0, hdg: 180, gs: 0, vs: 0, phase: 'parked', targetAlt: 4000, leg: 0 };
    this.trail = [];
    this.stations = STATIONS.map(s => ({
      ...s, site: SITES[s.site], key: carrierKey(s.channel), queue: [],
      aiNext: 10 + this.rng() * 25,
    }));
    this.txs = [];
    this.lastEnd = new Map();
    this.pending = null;
    this.flags = {};
    this.objectives = OBJECTIVES.map(o => ({ ...o, done: false }));
    this.mistakes = [];
    this.traffic = [];
    this.nextArrival = 45 + this.rng() * 60;
    this.timers = [];
    this.lastUserTx = -99;
    this.rx = { tx: null, rb: 0, dbm: -Infinity, hetero: false };
    this.completed = false;
    this.listeners = {};
    this._id = 0;
  }

  // ---------------------------------------------------------------- events
  on(evt, fn) {
    (this.listeners[evt] ||= []).push(fn);
    return this;
  }

  emit(evt, ...args) {
    for (const fn of this.listeners[evt] || []) fn(...args);
  }

  // ---------------------------------------------------------------- radio controls
  station(id) {
    return this.stations.find(s => s.id === id);
  }

  tune(name) {
    this.radio.active = coerce(name, this.radio.mode);
  }

  setStandby(name) {
    this.radio.standby = coerce(name, this.radio.mode);
  }

  flip() {
    [this.radio.active, this.radio.standby] = [this.radio.standby, this.radio.active];
  }

  stepStandby(which, dir) {
    const r = this.radio;
    r.standby = which === 'mhz' ? stepMhz(r.standby, dir) : stepKhz(r.standby, dir, r.mode);
  }

  setMode(mode) {
    this.radio.mode = mode;
    this.radio.active = coerce(this.radio.active, mode);
    this.radio.standby = coerce(this.radio.standby, mode);
  }

  get transmitting() {
    return this.txs.find(x => x.speaker === 'you' && !x.done) || null;
  }

  isBusy(key) {
    return this.txs.some(x => x.key === key && !x.done);
  }

  antenna() {
    return { x: this.ac.x, y: this.ac.y, h: this.ac.alt + ANTENNA_FT };
  }

  /** Link quality from a station to you, for map rings and the coach. */
  stationLink(st) {
    return link(st.site, this.antenna(), st.txW, st.channel / 1000);
  }

  // ---------------------------------------------------------------- main loop
  update(dtReal, warp = 1) {
    this.t += dtReal;
    const dt = dtReal * warp;
    this.simT += dt;
    this._updateAircraft(dt);
    this._updateTraffic(dt);
    this._finishTxs();
    this._runTimers();
    this._checkEvents();
    this._scheduleChatter();
    this._runQueues();
    this._updateRx();
  }

  /** You press the transmit button. */
  transmit(text) {
    text = String(text).trim();
    if (!text || this.transmitting) return null;
    const key = carrierKey(this.radio.active);
    // You only "step on" transmissions you could have heard. A station beyond your
    // radio horizon can be on the same frequency without you ever knowing.
    const me = this.antenna();
    const overlapping = this.txs.filter(x => x.key === key && !x.done
      && link(x.pos, me, x.txW, x.channel / 1000).rb >= 1);
    const tx = this._startTx({
      speaker: 'you', who: this.callsign, text, channel: this.radio.active,
      pos: this.antenna(), txW: AIRCRAFT_TX_WATTS,
    });
    if (overlapping.length) {
      tx.blocked = true;
      tx.blockedWith = overlapping;
      for (const o of overlapping) o.blocked = true;
    }
    this.lastUserTx = this.t;
    this._log({ kind: 'you', who: this.callsign, channel: tx.channel, text });
    return tx;
  }

  // ---------------------------------------------------------------- transmissions
  _startTx({ station = null, speaker, who, text, channel, pos, txW }) {
    const speech = toSpeech(text);
    const tx = {
      id: ++this._id, station: station?.id ?? null, speaker, who, text, speech, channel,
      key: carrierKey(channel), start: this.t, end: this.t + speechSeconds(speech),
      pos, txW, blocked: false, done: false,
    };
    this.txs.push(tx);
    this.emit('tx', tx);
    return tx;
  }

  _finishTxs() {
    for (const tx of this.txs) {
      if (tx.done || tx.end > this.t) continue;
      tx.done = true;
      this.lastEnd.set(tx.key, this.t);
      if (tx.speaker === 'you') this._onPilotTxEnd(tx);
      tx.onEnd?.();
    }
    this.txs = this.txs.filter(x => !x.done || this.t - x.end < 2);
  }

  _runQueues() {
    for (const st of this.stations) {
      if (st.facility === 'atis' && !st.queue.length) this._queueAtis(st);
      const next = st.queue[0];
      if (!next || next.readyAt > this.t || this.isBusy(st.key)) continue;
      if (this.t - (this.lastEnd.get(st.key) ?? -99) < next.gap) continue;
      st.queue.shift();
      const atc = next.speaker === 'atc';
      const tx = this._startTx({
        station: st, speaker: next.speaker, who: atc ? st.name : next.who, text: next.text,
        channel: st.channel, pos: atc ? st.site : next.pos, txW: atc ? st.txW : 10,
      });
      tx.onEnd = next.onEnd;
      next.onStart?.(tx);
    }
  }

  _say(st, text, { delay = 1.3, onEnd, onStart } = {}) {
    st.queue.push({ speaker: 'atc', text, readyAt: this.t + delay, gap: 0.5, onEnd, onStart });
  }

  /** ATC hands you to another frequency. You should read it back, but only if you heard it. */
  _handoff(st, text, readItem, readback) {
    this._setPending(st, 'frequency change', [readItem], readback, { soft: true });
    const pending = this.pending;
    this._say(st, text, { delay: 0.5, onStart: tx => { pending.tx = tx; } });
  }

  _queueAtis(st) {
    const w = this.wx;
    const segments = [
      `${AIRPORT.name} information ${w.letterWord}, ${w.time} Zulu.`,
      `Wind ${pad3(w.windDir)} at ${w.windKt}. Visibility 10 kilometers. Few clouds ${w.clouds}.`,
      `Temperature ${w.temp}, dew point ${w.dew}. Altimeter ${w.altimeter}.`,
      `Departures and arrivals runway 27. IFR departures, contact Kestrel Delivery on ${displayFreq(121730)} for clearance.`,
      `Advise on initial contact you have information ${w.letterWord}.`,
    ];
    segments.forEach((text, i) => st.queue.push({
      speaker: 'atc', text, readyAt: 0, gap: i === 0 ? 3 : 0.7,
    }));
  }

  _scheduleChatter() {
    for (const st of this.stations) {
      const scripts = CHATTER[st.facility];
      if (!scripts || this.t < st.aiNext) continue;
      if (st.queue.length || this.isBusy(st.key) || this.pending?.station === st.id
          || this.t - this.lastUserTx < 8) {
        st.aiNext = this.t + 4;
        continue;
      }
      const script = scripts[Math.floor(this.rng() * scripts.length)];
      const pos = this._chatterPosition(st.facility);
      for (const [speaker, line] of script) {
        const who = speaker === 'p' ? aiCallsign(line) : st.name;
        const text = line.replace('{atis}', `information ${this.wx.letterWord}`)
          .replace('{alt}', String(this.wx.altimeter));
        st.queue.push({
          speaker: speaker === 'c' ? 'atc' : 'ai', who, text, pos,
          readyAt: this.t, gap: 0.6 + this.rng() * 0.9,
        });
      }
      st.aiNext = this.t + 25 + this.rng() * 35;
    }
  }

  _chatterPosition(facility) {
    const r = this.rng;
    if (facility === 'ground' || facility === 'delivery') return { x: -0.4 + r() * 0.9, y: 0.3 + r() * 0.2, h: 8 };
    if (facility === 'departure') {
      const a = r() * Math.PI * 2;
      const d = 6 + r() * 14;
      return { x: Math.sin(a) * d, y: Math.cos(a) * d, h: 3000 + r() * 4000 };
    }
    return { x: 80 + r() * 30, y: 20 + r() * 25, h: 6000 + r() * 4000 };
  }

  _updateRx() {
    const key = carrierKey(this.radio.active);
    const me = this.antenna();
    const heard = [];
    if (!this.transmitting) {
      for (const tx of this.txs) {
        if (tx.done || tx.key !== key || tx.speaker === 'you') continue;
        const q = link(tx.pos, me, tx.txW, tx.channel / 1000);
        if (q.rb >= 1) heard.push({ tx, ...q });
      }
    }
    heard.sort((a, b) => b.dbm - a.dbm);
    const top = heard[0];
    const prev = this.rx.tx;
    this.rx = {
      tx: top?.tx ?? null, rb: top?.rb ?? 0, dbm: top?.dbm ?? -Infinity,
      hetero: heard.length > 1,
    };
    if (prev && prev !== this.rx.tx) this.emit('rx-end', prev);
    if (top && prev !== top.tx) {
      top.tx.heard = true;
      const elapsed = (this.t - top.tx.start) / (top.tx.end - top.tx.start);
      if (!top.tx.logged) { // re-tuning to a transmission already heard must not log it twice
        top.tx.logged = true;
        this._log({
          kind: top.tx.speaker, who: top.tx.who, channel: top.tx.channel,
          text: garble(top.tx.text, top.rb, this.rng), rb: top.rb,
        });
      }
      this.emit('rx-start', top.tx, top.rb, elapsed);
    }
  }

  // ---------------------------------------------------------------- your transmissions -> ATC
  _onPilotTxEnd(tx) {
    const stations = this.stations.filter(s => s.key === tx.key);
    if (!stations.length) {
      this._note('No reply. Nobody seems to be listening on this frequency.', 5);
      return;
    }
    for (const st of stations) {
      if (st.facility === 'atis') {
        this._note('ATIS is a recorded broadcast; nobody answers on that frequency.', 1);
        continue;
      }
      const q = link(tx.pos, st.site, AIRCRAFT_TX_WATTS, st.channel / 1000);
      if (tx.blocked) {
        this._mistake('Transmitted while someone else was talking (blocked)');
        const stationWasTalking = tx.blockedWith.some(o => o.station === st.id && o.speaker === 'atc');
        if (!stationWasTalking && q.rb >= 2) this._say(st, `Blocked. Station calling ${st.name}, say again.`, { delay: 1.5 });
        continue;
      }
      if (q.rb <= 1) {
        this._note(`No reply. You may be beyond radio line-of-sight of ${st.name}.`, 6);
        continue;
      }
      if (q.rb === 2) {
        this._say(st, `Station calling ${st.name}, you are readability 2, say again.`);
        continue;
      }
      this._handle(st, tx.text, q.rb);
    }
  }

  _handle(st, text, rb) {
    const s = normalize(text);
    const squashed = s.replace(/\s+/g, '');
    const CS = this.callsign;
    if (!/7kl/.test(squashed)) {
      this._mistake('Transmission without your callsign');
      this._say(st, `Station calling ${st.name}, say again your callsign.`);
      return;
    }
    const readingBack = this.pending?.station === st.id;
    const fac = readingBack ? null : detectFacility(s);
    let prefix = '';
    if (fac && fac !== st.facility) {
      this._mistake(`Called the wrong facility on the ${st.name} frequency`);
      prefix = `This is ${st.name}. `;
    }
    if (/radio check/.test(s)) {
      this._say(st, `${CS}, ${st.name}, read you ${rb}.`);
      return;
    }
    const p = this.pending;
    if (p && p.station !== st.id && p.soft) {
      if (p.tx?.heard) this._mistake('Changed frequency without reading back the handoff');
      this.pending = null;
    }
    if (this.pending && this.pending.station === st.id) {
      this._checkReadback(st, s);
      return;
    }
    const handler = { delivery: this._delivery, ground: this._ground, tower: this._tower,
      departure: this._departure, center: this._center }[st.facility];
    handler.call(this, st, s, prefix);
  }

  _setPending(st, what, items, readback, { ok, confirm, soft = false } = {}) {
    this.pending = { station: st.id, what, items, readback, ok, confirm, soft, since: this.t, prompted: false };
  }

  _checkReadback(st, s) {
    const p = this.pending;
    const missing = p.items.filter(it => !it.test(s));
    if (!missing.length) {
      this.pending = null;
      p.ok?.();
      if (p.confirm) this._say(st, p.confirm);
      return;
    }
    this._mistake(`Incomplete readback (missing ${missing.map(m => m.label).join(', ')})`);
    this._say(st, `${this.callsign}, negative. ${missing.map(m => m.say).join('. ')}.`);
    p.since = this.t;
    p.prompted = false;
  }

  _delivery(st, s, prefix) {
    const CS = this.callsign;
    if (this.flags.clearanceIssued) {
      this._say(st, `${prefix}${CS}, you are already cleared. Contact Ground on 121.9.`);
      return;
    }
    if (!/clearance|ifr|request|copy/.test(s)) {
      this._say(st, `${prefix}${CS}, ${st.name}, say request.`);
      return;
    }
    const L = this.wx.letter;
    let atis = '';
    if (new RegExp(`\\b(information|info|with|have)\\s+${L}\\b`).test(s)) this._objective('atis');
    else {
      this._mistake('Did not report the ATIS information letter');
      atis = `Information ${this.wx.letterWord} is current. `;
    }
    const sq = this.squawk;
    this.flags.clearanceIssued = true;
    this._say(st, `${prefix}${CS}, ${atis}cleared to Harbor City via the Kestrel One departure, then as filed. `
      + 'Climb and maintain 4000, expect 8000 five minutes after departure. '
      + `Departure frequency 124.35, squawk ${sq}.`);
    this._setPending(st, 'IFR clearance', [
      { label: 'clearance limit', say: 'Cleared to Harbor City', test: x => /harbou?r/.test(x) },
      { label: 'altitude', say: 'Climb and maintain 4000', test: x => x.includes('4000') },
      { label: 'departure frequency', say: 'Departure frequency 124.35', test: x => x.includes('124.35') },
      { label: 'squawk', say: `Squawk ${sq}`, test: x => x.includes(sq) },
    ], `Cleared to Harbor City via the Kestrel One departure, then as filed, climb and maintain 4000, departure 124.35, squawk ${sq}, ${CS}.`, {
      ok: () => {
        this.ac.phase = 'cleared';
        this._objective('clearance');
      },
      confirm: `${CS}, readback correct. Contact Ground on 121.9 when ready to taxi.`,
    });
  }

  _ground(st, s, prefix) {
    const CS = this.callsign;
    const ph = this.ac.phase;
    if (ph === 'parked') {
      this._say(st, `${prefix}${CS}, ${st.name}, get your IFR clearance from Delivery on ${displayFreq(121730)} first.`);
    } else if (ph === 'cleared' && /taxi|request|ready/.test(s)) {
      this._say(st, `${prefix}${CS}, ${st.name}, runway 27, taxi via Bravo, Alpha, Charlie. Hold short runway 27.`);
      this._setPending(st, 'taxi instructions', [
        { label: 'runway', say: 'Runway 27', test: x => /\b27\b/.test(x) },
        { label: 'hold short', say: 'Hold short runway 27', test: x => /hold(ing)? short/.test(x) },
      ], `Runway 27, taxi via Bravo, Alpha, Charlie, hold short runway 27, ${CS}.`, {
        ok: () => {
          this.ac.phase = 'taxi';
          this.ac.leg = 0;
          this._objective('taxi');
        },
      });
    } else if (ph === 'taxi') {
      this._say(st, `${prefix}${CS}, continue taxi, hold short runway 27.`);
    } else if (ph === 'holding') {
      this._say(st, `${prefix}${CS}, contact Tower on 118.3.`);
    } else {
      this._say(st, `${prefix}${CS}, ${st.name}, say request.`);
    }
  }

  _tower(st, s, prefix) {
    const CS = this.callsign;
    const ph = this.ac.phase;
    this.flags.groundHandoff = true; // already talking to Tower: Ground has nothing to hand over
    if (ph === 'holding' && !this.flags.takeoffIssued) {
      if (this.flags.waitArrival) {
        this._say(st, `${prefix}${CS}, continue holding short, I will call you.`);
        return;
      }
      const arr = this._conflictingArrival();
      if (arr) {
        const miles = Math.max(1, Math.round(arr.x - AIRPORT.runway.east.x));
        const where = arr.phase === 'final' ? `traffic on ${miles} mile final` : 'landing traffic on the runway';
        this._say(st, `${prefix}${CS}, ${st.name}, hold short runway 27, ${where}.`);
        this.flags.waitArrival = arr.id;
        this._setPending(st, 'hold short instruction', [
          { label: 'hold short', say: 'Hold short runway 27', test: x => /hold(ing)? short/.test(x) },
        ], `Holding short runway 27, ${CS}.`);
        return;
      }
      this._clearTakeoff(st, prefix);
    } else if (ph === 'taxi') {
      this._say(st, `${prefix}${CS}, ${st.name}, continue to the holding point runway 27 and report ready.`);
    } else if (ph === 'parked' || ph === 'cleared') {
      this._say(st, `${prefix}${CS}, ${st.name}, contact Ground on 121.9 for taxi.`);
    } else {
      this._say(st, `${prefix}${CS}, roger.`);
    }
  }

  _clearTakeoff(st, prefix = '') {
    const CS = this.callsign;
    this.flags.takeoffIssued = true;
    this._say(st, `${prefix}${CS}, wind ${pad3(this.wx.windDir)} at ${this.wx.windKt}, runway 27, cleared for takeoff.`);
    this._setPending(st, 'takeoff clearance', [
      { label: 'runway', say: 'Runway 27', test: x => /\b27\b/.test(x) },
      { label: 'takeoff clearance', say: 'Runway 27, cleared for takeoff', test: x => /cleared (for )?take ?off/.test(x) },
    ], `Cleared for takeoff runway 27, ${CS}.`, {
      ok: () => {
        this.ac.phase = 'lineup';
        this._objective('takeoff');
      },
    });
  }

  _departure(st, s, prefix) {
    const CS = this.callsign;
    const airborne = this.ac.phase === 'climb';
    if (!airborne) {
      this._say(st, `${prefix}${CS}, ${st.name}, call me once you are airborne.`);
      return;
    }
    if (this.flags.depContact) {
      this._say(st, `${prefix}${CS}, roger.`);
      return;
    }
    const nums = (s.match(/\b\d{3,5}\b/g) || []).map(Number);
    if (nums.some(n => n >= 300 && n <= 9000 && n !== Number(this.squawk))) this._objective('departure');
    else this._mistake('Checked in with Departure without stating your altitude');
    this.flags.depContact = true;
    this.flags.towerHandoff = true;
    this._say(st, `${prefix}${CS}, ${st.name}, radar contact. Climb and maintain 8000.`);
    this._setPending(st, 'climb clearance', [
      { label: 'altitude', say: 'Climb and maintain 8000', test: x => x.includes('8000') },
    ], `Climb and maintain 8000, ${CS}.`, {
      ok: () => {
        this.ac.targetAlt = 8000;
        this._objective('climb');
      },
    });
  }

  _center(st, s, prefix) {
    const CS = this.callsign;
    if (!this.flags.depHandoff) {
      this._say(st, `${prefix}${CS}, ${st.name}, remain with Kestrel Departure on 124.35.`);
      return;
    }
    if (this.flags.centerContact) {
      this._say(st, `${prefix}${CS}, roger.`);
      return;
    }
    this.flags.centerContact = true;
    this._say(st, `${prefix}${CS}, ${st.name}, roger. Maintain 8000, Harbor altimeter ${this.wx.altimeter}.`, {
      onEnd: () => {
        this._objective('center');
        this.timers.push({ at: this.t + 1.5, fn: () => this._complete() });
      },
    });
  }

  _complete() {
    if (this.completed) return;
    this.completed = true;
    this.emit('complete', {
      objectives: this.objectives, mistakes: this.mistakes, seconds: this.t, simSeconds: this.simT,
    });
  }

  // ---------------------------------------------------------------- automatic ATC calls
  _checkEvents() {
    const CS = this.callsign;
    const ac = this.ac;
    const quiet = st => !this.pending && !st.queue.length && !this.isBusy(st.key);

    const ground = this.station('ground');
    if (ac.phase === 'holding' && !this.flags.groundHandoff && quiet(ground)) {
      this.flags.groundHandoff = true;
      this._handoff(ground, `${CS}, holding short runway 27, contact Tower on 118.3.`,
        { label: 'frequency', say: 'Tower 118.3', test: x => x.includes('118.3') }, `Tower 118.3, ${CS}.`);
    }

    const tower = this.station('tower');
    if (this.flags.waitArrival && !this.pending && quiet(tower)) {
      const arr = this.traffic.find(a => a.id === this.flags.waitArrival);
      if (!arr || arr.phase === 'vacated') {
        this.flags.waitArrival = null;
        this._clearTakeoff(tower);
      }
    }
    if (ac.phase === 'climb' && ac.alt >= 1200 && !this.flags.towerHandoff && quiet(tower)) {
      this.flags.towerHandoff = true;
      this._handoff(tower, `${CS}, contact Departure on 124.35. Good day.`,
        { label: 'frequency', say: 'Departure 124.35', test: x => x.includes('124.35') }, `Departure 124.35, ${CS}.`);
    }

    const dep = this.station('departure');
    if (this.flags.depContact && ac.targetAlt === 8000 && ac.alt >= 6000 && !this.flags.depHandoff && quiet(dep)) {
      this.flags.depHandoff = true;
      this._handoff(dep, `${CS}, contact Harbor Center on 132.605.`,
        { label: 'frequency', say: 'Harbor Center 132.605', test: x => x.includes('132.605') }, `Harbor Center 132.605, ${CS}.`);
    }

    const p = this.pending;
    if (p && !p.soft && !p.prompted && this.t - p.since > 25) {
      const st = this.station(p.station);
      if (!st.queue.length && !this.isBusy(st.key)) {
        p.prompted = true;
        this._say(st, `${CS}, ${st.name}, read back the ${p.what}.`, { delay: 0 });
      }
    }
  }

  // ---------------------------------------------------------------- flying
  _updateAircraft(dt) {
    const ac = this.ac;
    const kt = nm => nm / 3600;
    const turnTo = (target, rate) => {
      const d = ((target - ac.hdg + 540) % 360) - 180;
      ac.hdg = (ac.hdg + Math.max(-rate * dt, Math.min(rate * dt, d)) + 360) % 360;
    };
    const moveTo = (p, speed) => {
      const dx = p.x - ac.x;
      const dy = p.y - ac.y;
      const d = Math.hypot(dx, dy);
      const step = kt(speed) * dt;
      ac.gs = speed;
      if (d > 1e-6) ac.hdg = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
      if (d <= step) {
        ac.x = p.x;
        ac.y = p.y;
        return true;
      }
      ac.x += dx / d * step;
      ac.y += dy / d * step;
      return false;
    };
    const forward = () => {
      const r = ac.hdg * Math.PI / 180;
      ac.x += Math.sin(r) * kt(ac.gs) * dt;
      ac.y += Math.cos(r) * kt(ac.gs) * dt;
    };

    switch (ac.phase) {
      case 'taxi': {
        const route = AIRPORT.taxiRoute;
        if (moveTo(route[ac.leg], 18) && ++ac.leg >= route.length) {
          ac.phase = 'holding';
          ac.gs = 0;
          ac.hdg = 180;
        }
        break;
      }
      case 'lineup':
        if (moveTo(AIRPORT.runway.east, 8)) {
          ac.hdg = 270;
          ac.gs = 0;
          ac.phase = 'takeoff';
        }
        break;
      case 'takeoff':
        ac.gs = Math.min(70, ac.gs + 4 * dt);
        forward();
        if (ac.gs >= 60) ac.phase = 'climb';
        break;
      case 'climb': {
        ac.gs = Math.min(105, ac.gs + 1.5 * dt);
        const vs = ac.alt < ac.targetAlt ? 15 : 0; // 900 ft/min
        ac.vs = vs * 60;
        ac.alt = Math.min(ac.targetAlt, ac.alt + vs * dt);
        const h = AIRPORT.harborCity;
        const bearing = (Math.atan2(h.x - ac.x, h.y - ac.y) * 180 / Math.PI + 360) % 360;
        if (ac.alt >= 1500) turnTo(bearing, 3);
        forward();
        break;
      }
      default:
        ac.gs = 0;
    }
    if (ac.phase !== 'climb') ac.vs = 0;
    const last = this.trail.at(-1);
    if (!last || Math.hypot(last.x - ac.x, last.y - ac.y) > 0.02 + ac.alt / 20000) {
      this.trail.push({ x: ac.x, y: ac.y });
      if (this.trail.length > 600) this.trail.shift();
    }
  }

  _updateTraffic(dt) {
    const rw = AIRPORT.runway.east;
    const ph = this.ac.phase;
    const runwayBusy = ph === 'lineup' || ph === 'takeoff' || (ph === 'climb' && this.ac.alt < 600)
      || (this.flags.takeoffIssued && ph === 'holding');
    if (this.simT >= this.nextArrival && !runwayBusy && this.traffic.length < 2) {
      const free = ARRIVALS.filter(c => !this.traffic.some(a => a.cs === c));
      const cs = free[Math.floor(this.rng() * free.length)];
      this.traffic.push({ id: ++this._id, cs, x: rw.x + 7.5, y: 0, alt: 2400, gs: 120, phase: 'final', called: false, t: 0 });
      this.nextArrival = this.simT + 150 + this.rng() * 150;
    }
    const tower = this.station('tower');
    for (const a of this.traffic) {
      a.t += dt;
      if (a.phase === 'final') {
        a.x -= a.gs / 3600 * dt;
        a.alt = Math.max(0, (a.x - rw.x) * 318);
        if (a.x <= rw.x) a.phase = 'rollout';
        if (!a.called && a.x - rw.x <= 6.2) {
          a.called = true;
          const pos = { x: a.x, y: a.y, h: a.alt };
          tower.queue.push({ speaker: 'ai', who: a.cs, text: `Kestrel Tower, ${a.cs}, 6 mile final runway 27.`, pos, readyAt: this.t, gap: 0.8 });
          tower.queue.push({ speaker: 'atc', text: `${a.cs}, ${tower.name}, wind ${pad3(this.wx.windDir)} at ${this.wx.windKt}, runway 27, cleared to land.`, readyAt: this.t, gap: 0.7 });
        }
      } else if (a.phase === 'rollout') {
        a.gs = Math.max(15, a.gs - 7 * dt);
        a.x -= a.gs / 3600 * dt;
        if (a.gs <= 15) {
          a.phase = 'vacated';
          a.t = 0;
        }
      } else if (a.phase === 'vacated') {
        a.y = Math.min(0.25, a.y + 15 / 3600 * dt);
      }
    }
    this.traffic = this.traffic.filter(a => !(a.phase === 'vacated' && a.t > 25));
  }

  _conflictingArrival() {
    const rw = AIRPORT.runway.east;
    return this.traffic.find(a => (a.phase === 'final' && a.x - rw.x < 4) || a.phase === 'rollout') || null;
  }

  // ---------------------------------------------------------------- bookkeeping
  _objective(id) {
    const o = this.objectives.find(x => x.id === id);
    if (o && !o.done) {
      o.done = true;
      this.emit('objective', o);
    }
  }

  _mistake(text) {
    this.mistakes.push({ t: this.t, text });
    this.emit('mistake', text);
  }

  _note(text, delay = 0) {
    this.timers.push({ at: this.t + delay, fn: () => this._log({ kind: 'note', text }) });
  }

  _runTimers() {
    const due = this.timers.filter(x => x.at <= this.t);
    this.timers = this.timers.filter(x => x.at > this.t);
    for (const x of due) x.fn();
  }

  _log(entry) {
    this.emit('log', { t: this.t, ...entry });
  }

  // ---------------------------------------------------------------- coaching
  /** What to do next: { text, freq?, call? }. Used by the coach panel and the tests. */
  task() {
    const CS = this.callsign;
    const ac = this.ac;
    const f = this.flags;
    const p = this.pending;
    const alt = Math.round(ac.alt / 100) * 100;
    if (this.completed) return { text: 'Flight complete. Enjoy the cruise to Harbor City, or reload for a new scenario.' };
    if (p) {
      const st = this.station(p.station);
      return {
        text: p.soft
          ? `${st.name} handed you off. Read back the new frequency, then switch to it.`
          : `Read back the ${p.what} to ${st.name}.`,
        freq: st.channel, call: p.readback,
      };
    }
    switch (ac.phase) {
      case 'parked':
        return {
          text: 'Listen to the ATIS on 127.855 for the information letter, then request your IFR clearance from Kestrel Delivery on 121.730.',
          freq: 121730,
          call: `Kestrel Delivery, ${CS}, Cessna 172 at the apron with information ${this.wx.letterWord}, IFR to Harbor City, request clearance.`,
        };
      case 'cleared':
        return {
          text: 'Contact Kestrel Ground on 121.9 and request taxi.', freq: 121900,
          call: `Kestrel Ground, ${CS}, at the apron with information ${this.wx.letterWord}, request taxi.`,
        };
      case 'taxi':
        return { text: 'Taxiing to runway 27. Speed up the sim if you like. Ground will send you to Tower at the holding point.', freq: 121900 };
      case 'holding':
        if (f.takeoffIssued || f.waitArrival) return { text: 'Holding short for landing traffic. Tower will call you.', freq: 118300 };
        return {
          text: 'Contact Kestrel Tower on 118.3 and report ready for departure.', freq: 118300,
          call: `Kestrel Tower, ${CS}, holding short runway 27, ready for departure.`,
        };
      case 'lineup':
      case 'takeoff':
        return { text: 'Lining up and rolling. Stay on Tower.', freq: 118300 };
      default:
        if (!f.towerHandoff) return { text: 'Climbing out. Tower will hand you to Departure passing 1,200 ft.', freq: 118300 };
        if (!f.depContact) {
          return {
            text: 'Check in with Kestrel Departure on 124.35. Include your altitude.', freq: 124350,
            call: `Kestrel Departure, ${CS}, ${alt >= ac.targetAlt - 50 ? `level ${ac.targetAlt}` : `${alt} climbing ${ac.targetAlt}`}.`,
          };
        }
        if (f.centerContact) return { text: 'Harbor Center has you. Listen for their reply.', freq: 132605 };
        if (!f.depHandoff) {
          return { text: `Climbing to ${ac.targetAlt}. Harbor Center is 100 nm away: Departure hands you over once you are high enough to reach it by radio.`, freq: 124350 };
        }
        return {
          text: 'Check in with Harbor Center on 132.605.', freq: 132605,
          call: `Harbor Center, ${CS}, ${alt >= 7950 ? 'level 8000' : `${alt} climbing 8000`}.`,
        };
    }
  }
}
