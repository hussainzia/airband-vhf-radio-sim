// VHF airband channel logic (118.000 - 136.990 MHz).
//
// Channels are handled as integer "names" in kHz, e.g. 121.900 -> 121900.
// In 8.33 kHz mode every 25 kHz block holds four selectable names:
//   .x00  25 kHz channel           carrier = block
//   .x05  8.33 kHz channel         carrier = block
//   .x10  8.33 kHz channel         carrier = block + 8.333 kHz
//   .x15  8.33 kHz channel         carrier = block + 16.667 kHz
// Names ending in .x20 do not exist. That is why the display can read 127.855
// while the radio is actually on 127.850 MHz.

export const MIN_NAME = 118000;
export const MAX_NAME = 136990;
const OFFSETS_833 = [0, 5, 10, 15];

const KHZ_25 = [];
const KHZ_833 = [];
for (let b = 0; b < 1000; b += 25) {
  KHZ_25.push(b);
  for (const o of OFFSETS_833) KHZ_833.push(b + o);
}

export function isValidChannel(name, mode = '8.33') {
  if (!Number.isInteger(name) || name < MIN_NAME || name > MAX_NAME) return false;
  const off = name % 25;
  return mode === '25' ? off === 0 : OFFSETS_833.includes(off);
}

/** Whether a name is a 25 kHz channel (as opposed to an 8.33 kHz one). */
export function is25kHz(name) {
  return name % 25 === 0;
}

/** Carrier frequency in Hz for a channel name. */
export function carrierHz(name) {
  const off = name % 25;
  const block = name - off;
  const extra = off === 10 ? 25000 / 3 : off === 15 ? 50000 / 3 : 0;
  return block * 1000 + extra;
}

/** Two names share a carrier (e.g. 118.000 and 118.005 do). */
export function sameCarrier(a, b) {
  return Math.abs(carrierHz(a) - carrierHz(b)) < 1000;
}

/** Integer key that is equal for names sharing a carrier. */
export function carrierKey(name) {
  return Math.round(carrierHz(name) / 100);
}

/** Inner knob: step the kHz part, wrapping inside the MHz like a real radio. */
export function stepKhz(name, dir, mode = '8.33') {
  const list = mode === '25' ? KHZ_25 : KHZ_833;
  const mhz = Math.floor(name / 1000);
  const k = name % 1000;
  let idx = list.indexOf(k);
  if (idx < 0) {
    // Off-grid value: step to the nearest valid neighbour in that direction.
    let above = list.findIndex(v => v > k);
    if (above < 0) above = list.length;
    idx = dir > 0 ? above - 1 : above;
  }
  const next = list[(idx + dir + list.length) % list.length];
  return mhz * 1000 + next;
}

/** Outer knob: step the MHz part, wrapping 118 <-> 136. */
export function stepMhz(name, dir) {
  const span = 136 - 118 + 1;
  const mhz = ((Math.floor(name / 1000) - 118 + dir) % span + span) % span + 118;
  return mhz * 1000 + (name % 1000);
}

/** Snap a name to something valid in the given mode. */
export function coerce(name, mode) {
  if (isValidChannel(name, mode)) return name;
  const off = name % 25;
  return name - off;
}

/** "121.900" */
export function formatChannel(name) {
  return `${Math.floor(name / 1000)}.${String(name % 1000).padStart(3, '0')}`;
}

/** How ATC writes it: 25 kHz channels drop trailing zeros (121.9), 8.33 keep all digits (132.605). */
export function displayFreq(name) {
  const s = formatChannel(name);
  if (!is25kHz(name)) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '.0');
}

/** "124.35" -> 124350 */
export function parseFreq(text) {
  const m = String(text).match(/(1[1-3]\d)\.(\d{1,3})/);
  if (!m) return null;
  return Number(m[1]) * 1000 + Number(m[2].padEnd(3, '0'));
}
