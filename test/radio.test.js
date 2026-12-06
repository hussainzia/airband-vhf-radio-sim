import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isValidChannel, carrierHz, sameCarrier, stepKhz, stepMhz, displayFreq, parseFreq, coerce,
} from '../src/channels.js';
import { radioHorizonNm, lineOfSightNm, receivedDbm, readability, link } from '../src/propagation.js';
import { toSpeech, normalize, detectFacility, speakFrequency, garble } from '../src/phraseology.js';

test('8.33 kHz channel names', () => {
  assert.ok(isValidChannel(127855));
  assert.ok(isValidChannel(121900));
  assert.ok(!isValidChannel(127870), '.x20 names do not exist');
  assert.ok(!isValidChannel(117975) && !isValidChannel(137000));
  assert.ok(isValidChannel(136990));
  assert.ok(!isValidChannel(127855, '25'));
  assert.ok(isValidChannel(127850, '25'));
});

test('8.33 names map to the right carrier', () => {
  assert.equal(carrierHz(118000), 118000000);
  assert.equal(carrierHz(118005), 118000000);
  assert.ok(Math.abs(carrierHz(118010) - 118008333.33) < 0.01);
  assert.ok(Math.abs(carrierHz(118015) - 118016666.67) < 0.01);
  assert.ok(sameCarrier(118000, 118005), '25 kHz and its 8.33 twin share a carrier');
  assert.ok(!sameCarrier(118005, 118010));
});

test('tuning knobs step and wrap like a real radio', () => {
  assert.equal(stepKhz(121900, 1), 121905);
  assert.equal(stepKhz(121915, 1), 121925);
  assert.equal(stepKhz(121990, 1), 121000, 'inner knob wraps without carrying into MHz');
  assert.equal(stepKhz(121000, -1), 121990);
  assert.equal(stepKhz(121900, 1, '25'), 121925);
  assert.equal(stepMhz(136500, 1), 118500);
  assert.equal(stepMhz(118500, -1), 136500);
  assert.equal(coerce(127855, '25'), 127850);
});

test('frequency formatting and parsing', () => {
  assert.equal(displayFreq(121900), '121.9');
  assert.equal(displayFreq(124350), '124.35');
  assert.equal(displayFreq(132605), '132.605');
  assert.equal(displayFreq(118000), '118.0');
  assert.equal(parseFreq('contact 124.35'), 124350);
  assert.equal(parseFreq('127.855'), 127855);
});

test('radio horizon', () => {
  assert.ok(Math.abs(radioHorizonNm(10000) - 123) < 0.01);
  assert.ok(Math.abs(lineOfSightNm(100, 100) - 24.6) < 0.01);
});

test('VHF is line-of-sight: on the ground you cannot hear a station 100 nm away', () => {
  const center = { x: 98, y: 34, h: 420 };
  const onGround = link(center, { x: 0, y: 0, h: 6 }, 50, 132.6);
  const at8000 = link(center, { x: 0, y: 0, h: 8006 }, 50, 132.6);
  assert.equal(onGround.rb, 0);
  assert.ok(at8000.rb >= 4, `readability ${at8000.rb} at 8000 ft`);
});

test('signal fades near the horizon before it disappears', () => {
  const los = lineOfSightNm(5000, 400);
  const rbs = [0.5, 0.9, 0.97, 1.03, 1.1].map(f => readability(receivedDbm({
    txWatts: 50, distNm: los * f, mhz: 132.6, h1: 5000, h2: 400,
  })));
  assert.deepEqual(rbs, [...rbs].sort((a, b) => b - a), `monotonic: ${rbs}`);
  assert.equal(rbs[0], 5);
  assert.equal(rbs.at(-1), 0);
});

test('written phraseology becomes spoken phraseology', () => {
  assert.equal(speakFrequency(124350), 'one two four decimal three five');
  assert.equal(speakFrequency(132605), 'one three two decimal six zero five');
  assert.equal(toSpeech('N347KL, climb and maintain 8000.'),
    'November three four seven Kilo Lima, climb and maintain eight thousand.');
  assert.equal(toSpeech('Few clouds 3500, altimeter 2992, wind 270 at 8.'),
    'Few clouds three thousand five hundred, altimeter two niner niner two, wind two seven zero at eight.');
  assert.equal(toSpeech('squawk 4271'), 'squawk four two seven one');
  assert.equal(toSpeech('1450 Zulu'), 'one four five zero Zulu');
  assert.equal(toSpeech('climb and maintain 10000'), 'climb and maintain one zero thousand');
});

test('pilot transmissions normalise for checking', () => {
  assert.equal(normalize('Kestrel Ground, November Three Four Seven Kilo Lima, request taxi'),
    'kestrel ground n347kl request taxi');
  assert.equal(normalize('Departure one two four decimal three five, squawk four two seven one'),
    'departure 124.35 squawk 4271');
  assert.equal(normalize('two thousand three hundred climbing four thousand'), '2300 climbing 4000');
  assert.equal(normalize('Contact 124.350, 4,000'), 'contact 124.35 4000');
  assert.equal(normalize('with information golf'), 'with information g');
});

test('facility detection', () => {
  assert.equal(detectFacility(normalize('Kestrel Tower, N347KL, ready for departure')), 'tower');
  assert.equal(detectFacility(normalize('Harbor Center, N347KL, level 8000')), 'center');
  assert.equal(detectFacility(normalize('Ground, N347KL, request taxi')), 'ground');
  assert.equal(detectFacility(normalize('N347KL request taxi')), null);
});

test('garbled text keeps its length but loses words', () => {
  const text = 'one two three four five six seven eight nine ten';
  assert.equal(garble(text, 5), text);
  assert.equal(garble(text, 0), '…');
  assert.ok(garble(text, 1, () => 0).includes('…'));
});
