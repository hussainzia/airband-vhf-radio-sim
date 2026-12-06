// Turning text into radio speech, and radio speech back into something a
// controller can check.

import { parseFreq, is25kHz } from './channels.js';

export const PHONETIC = {
  a: 'Alfa', b: 'Bravo', c: 'Charlie', d: 'Delta', e: 'Echo', f: 'Foxtrot', g: 'Golf',
  h: 'Hotel', i: 'India', j: 'Juliett', k: 'Kilo', l: 'Lima', m: 'Mike', n: 'November',
  o: 'Oscar', p: 'Papa', q: 'Quebec', r: 'Romeo', s: 'Sierra', t: 'Tango', u: 'Uniform',
  v: 'Victor', w: 'Whiskey', x: 'X-ray', y: 'Yankee', z: 'Zulu',
};
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];

const PHONETIC_REV = Object.fromEntries(
  Object.entries(PHONETIC).map(([k, v]) => [v.toLowerCase().replace('-', ''), k]));
Object.assign(PHONETIC_REV, { alpha: 'a', juliet: 'j' });

const WORD_DIGITS = {
  zero: '0', one: '1', two: '2', three: '3', tree: '3', four: '4', fower: '4', five: '5',
  fife: '5', six: '6', seven: '7', eight: '8', nine: '9', niner: '9',
};

/** "N347KL" -> "November three four seven Kilo Lima" */
export function spell(text) {
  return [...String(text)].map(c => (/\d/.test(c) ? DIGITS[c] : PHONETIC[c.toLowerCase()] ?? c))
    .join(' ');
}

export const speakDigits = spell;

/** 124350 -> "one two four decimal three five"; 8.33 channels keep all six digits. */
export function speakFrequency(name) {
  const mhz = String(Math.floor(name / 1000));
  let khz = String(name % 1000).padStart(3, '0');
  if (is25kHz(name)) khz = khz.replace(/0+$/, '') || '0';
  return `${spell(mhz)} decimal ${spell(khz)}`;
}

/** 2300 -> "two thousand three hundred", 10000 -> "one zero thousand" */
export function speakAltitude(ft) {
  const th = Math.floor(ft / 1000);
  const hu = Math.round((ft % 1000) / 100);
  const parts = [];
  if (th) parts.push(`${spell(String(th))} thousand`);
  if (hu) parts.push(`${DIGITS[hu]} hundred`);
  return parts.join(' ') || 'zero';
}

const SPEECH_RE = new RegExp([
  /\b(1[1-3]\d\.\d{1,3})\b/.source,        // 1 frequency
  /\b(N\d{1,5}[A-Z]{0,2})\b/.source,       // 2 N-number callsign
  /\b(?:squawk) (\d{4})\b/.source,         // 3 squawk code
  /\b(\d{4})(?= Zulu)\b/.source,           // 4 time
  /\b(\d{1,2},?\d00)\b/.source,            // 5 altitude in hundreds/thousands
  /\b(\d+)\b/.source,                      // 6 any other number: digit by digit
].join('|'), 'g');

/** Written phraseology -> what a controller actually says. */
export function toSpeech(text) {
  return text.replace(SPEECH_RE, (m, freq, cs, sq, time, alt, num) => {
    if (freq) return speakFrequency(parseFreq(freq));
    if (cs) return spell(cs);
    if (sq) return `squawk ${spell(sq)}`;
    if (time) return spell(time);
    if (alt) return speakAltitude(Number(alt.replace(',', '')));
    return spell(num);
  });
}

/** Rough on-air duration of a spoken line, seconds. */
export function speechSeconds(speech) {
  const words = speech.split(/\s+/).filter(Boolean).length;
  return Math.max(1.2, 0.36 * words + 0.4);
}

function cleanNumber(str) {
  let s = str.replace(/^\.+|\.+$/g, '');
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/**
 * Normalise a pilot transmission, typed or "spoken", into a compact form:
 *   "Kestrel Ground, November three four seven Kilo Lima, two thousand three hundred"
 *   -> "kestrel ground n347kl 2300"
 * Spoken digits and phonetic letters next to each other are glued together,
 * so callsigns, frequencies and squawk codes can be checked with substring tests.
 */
export function normalize(input) {
  const raw = String(input).toLowerCase()
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/x-ray/g, 'xray')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .split(/\s+/)
    .map(t => t.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);

  const sym = raw.map(t => {
    if (t in WORD_DIGITS) return { s: WORD_DIGITS[t] };
    if (t === 'decimal' || t === 'point') return { s: '.' };
    if (t === 'thousand') return { th: true };
    if (t === 'hundred') return { hu: true };
    if (t in PHONETIC_REV) return { s: PHONETIC_REV[t], letter: true };
    if (/^\d+(\.\d+)?$/.test(t)) return { s: t, typed: true };
    return { w: t };
  });

  const out = [];
  for (let i = 0; i < sym.length;) {
    const t = sym[i];
    if (t.s !== undefined) {
      let j = i;
      let str = '';
      let letters = false;
      // Glue spoken digits/letters together; a typed number stands on its own.
      while (j < sym.length && sym[j].s !== undefined && !(j > i && sym[j].typed)) {
        letters ||= !!sym[j].letter;
        str += sym[j].s;
        j++;
        if (sym[j - 1].typed) break;
      }
      if (!letters && sym[j]?.th) {
        let v = parseFloat(str) * 1000;
        j++;
        if (sym[j]?.s !== undefined && /^\d$/.test(sym[j].s) && sym[j + 1]?.hu) {
          v += Number(sym[j].s) * 100;
          j += 2;
        }
        str = String(v);
      } else if (!letters && sym[j]?.hu) {
        str = String(parseFloat(str) * 100);
        j++;
      }
      out.push(letters ? str.replace(/\./g, '') : cleanNumber(str));
      i = j;
    } else {
      if (t.w) out.push(t.w);
      i++;
    }
  }
  return out.join(' ');
}

const FACILITY_WORDS = {
  delivery: 'delivery', clearance: 'delivery', ground: 'ground', tower: 'tower',
  departure: 'departure', approach: 'departure', center: 'center', centre: 'center',
  radio: null, atis: 'atis',
};

/**
 * Which facility the pilot addressed. Only the start of the call counts
 * ("Kestrel Tower, N347KL, ..." or "Tower, N347KL, ..."), so readbacks such as
 * "Tower 118.3, N347KL" are not mistaken for calling Tower.
 */
export function detectFacility(normalized) {
  const words = normalized.split(' ');
  if (/^(kestrel|harbou?r)$/.test(words[0]) && FACILITY_WORDS[words[1]] !== undefined) {
    return FACILITY_WORDS[words[1]];
  }
  if (FACILITY_WORDS[words[0]] && /7kl$/.test(words[1] || '')) return FACILITY_WORDS[words[0]];
  return null;
}

/** Simulate a weak signal by dropping words. */
export function garble(text, rb, rng = Math.random) {
  if (rb >= 4) return text;
  if (rb <= 0) return '…';
  const p = { 3: 0.15, 2: 0.45, 1: 0.8 }[rb];
  const words = text.split(' ').map(w => (rng() < p ? '…' : w));
  return words.join(' ').replace(/(… )+…/g, '…');
}
