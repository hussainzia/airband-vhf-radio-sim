// VHF is line-of-sight: if the two antennas can't "see" each other over the
// curve of the earth, there is (almost) no signal, however much power you use.
//
// Radio horizon (4/3 earth model):  d[nm] = 1.23 * sqrt(h[ft])
// Two stations can talk while their distance < horizon(h1) + horizon(h2).
// Inside that range the signal falls off with free-space path loss, and close
// to the horizon it fades quickly (diffraction), which is where you hear
// "readability 2" before a station vanishes.

export const NM_KM = 1.852;
export const NOISE_FLOOR_DBM = -116;

export function radioHorizonNm(heightFt) {
  return 1.23 * Math.sqrt(Math.max(0, heightFt));
}

export function lineOfSightNm(h1Ft, h2Ft) {
  return radioHorizonNm(h1Ft) + radioHorizonNm(h2Ft);
}

/** Free-space path loss in dB. */
export function fsplDb(distNm, mhz) {
  const km = Math.max(distNm * NM_KM, 0.01);
  return 20 * Math.log10(km) + 20 * Math.log10(mhz) + 32.44;
}

/** Received power in dBm, or -Infinity when beyond the horizon. */
export function receivedDbm({ txWatts, distNm, mhz, h1, h2 }) {
  const edge = distNm / lineOfSightNm(h1, h2);
  if (!(edge <= 1.08)) return -Infinity;
  let p = 10 * Math.log10(txWatts * 1000) - fsplDb(distNm, mhz) - 4; // 4 dB cables/antennas
  if (edge > 0.85) p -= ((edge - 0.85) / 0.23) * 60; // fade over the last stretch
  return p;
}

/** ICAO readability scale 0..5 from signal level. */
export function readability(dbm) {
  const snr = dbm - NOISE_FLOOR_DBM;
  if (!(snr > 0)) return 0;
  if (snr >= 30) return 5;
  if (snr >= 20) return 4;
  if (snr >= 12) return 3;
  if (snr >= 6) return 2;
  return 1;
}

/** 0..10 bars for the signal meter. */
export function signalBars(dbm) {
  if (!Number.isFinite(dbm)) return 0;
  return Math.max(0, Math.min(10, Math.round((dbm - NOISE_FLOOR_DBM) / 6)));
}

export function link(from, to, txWatts, mhz) {
  const distNm = Math.hypot(from.x - to.x, from.y - to.y);
  const dbm = receivedDbm({ txWatts, distNm, mhz, h1: from.h, h2: to.h });
  return { distNm, dbm, rb: readability(dbm) };
}
