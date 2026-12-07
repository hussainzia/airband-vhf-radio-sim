import test from 'node:test';
import assert from 'node:assert/strict';

import { World } from '../src/engine.js';

const DT = 0.1;

/** Fly a whole departure the way a good pilot would: follow the coach, never step on anyone. */
function flyByTheBook(seed, { warp = 8, maxSeconds = 2400 } = {}) {
  const w = new World({ seed, utc: new Date('2026-12-06T14:20:00Z') });
  const heard = [];
  w.on('log', e => heard.push(e));
  let lastCall = null;
  let waitUntil = 0;
  while (!w.completed && w.t < maxSeconds) {
    w.update(DT, warp);
    const task = w.task();
    if (!task.call || w.t < waitUntil || w.transmitting) continue;
    if (w.radio.active !== task.freq) {
      w.setStandby(task.freq);
      w.flip();
      continue;
    }
    const st = w.stations.find(s => s.channel === task.freq);
    if (w.isBusy(st.key) || st.queue.some(q => q.readyAt <= w.t + 1)) continue;
    w.transmit(task.call);
    lastCall = task.call;
    waitUntil = w.t + 12;
  }
  return { w, heard, lastCall };
}

for (const seed of [1, 2, 3, 42, 1234]) {
  test(`full departure completes cleanly (seed ${seed})`, () => {
    const { w, heard } = flyByTheBook(seed);
    assert.ok(w.completed, `stuck in phase ${w.ac.phase}; task: ${w.task().text}; pending ${w.pending?.what}`);
    assert.deepEqual(w.mistakes.map(m => m.text), []);
    assert.ok(w.objectives.every(o => o.done), JSON.stringify(w.objectives));
    assert.equal(w.ac.alt, 8000);
    assert.ok(heard.some(e => e.kind === 'atc' && /cleared for takeoff/.test(e.text)));
  });
}

test('ATIS is broadcasting with the current letter', () => {
  const w = new World({ seed: 7 });
  const log = [];
  w.on('log', e => log.push(e));
  for (let i = 0; i < 400; i++) w.update(0.1);
  assert.ok(log.some(e => e.text.includes(`information ${w.wx.letterWord}`)), JSON.stringify(log));
});

test('no callsign gets "say again your callsign"', () => {
  const w = new World({ seed: 9 });
  w.tune(121730);
  w.update(0.1);
  w.transmit('Kestrel Delivery, request IFR clearance to Harbor City');
  const replies = [];
  w.on('log', e => e.kind === 'atc' && replies.push(e.text));
  for (let i = 0; i < 200 && !replies.length; i++) w.update(0.1);
  assert.match(replies[0], /say again your callsign/);
  assert.equal(w.mistakes.length, 1);
});

test('a bad readback is corrected and stays pending', () => {
  const w = new World({ seed: 11 });
  w.tune(121730);
  const replies = [];
  w.on('log', e => e.kind === 'atc' && replies.push(e.text));
  w.update(0.1);
  w.transmit(`Kestrel Delivery, N347KL, information ${w.wx.letterWord}, request IFR clearance`);
  while (!replies.length) w.update(0.1);
  while (w.isBusy(w.station('delivery').key)) w.update(0.1);
  w.transmit('Cleared Harbor City, 4000, 124.35, N347KL');
  for (let i = 0; i < 200 && replies.length < 2; i++) w.update(0.1);
  assert.match(replies[1], new RegExp(`negative\\. Squawk ${w.squawk}`));
  assert.equal(w.pending.what, 'IFR clearance');
  assert.equal(w.ac.phase, 'parked');
});

test('calling Center from the ground gets no answer: out of range', () => {
  const w = new World({ seed: 5 });
  w.tune(132605);
  const notes = [];
  const replies = [];
  w.on('log', e => (e.kind === 'note' ? notes : e.kind === 'atc' ? replies : []).push(e.text));
  w.update(0.1);
  w.transmit('Harbor Center, N347KL, radio check');
  for (let i = 0; i < 150; i++) w.update(0.1);
  assert.equal(replies.length, 0);
  assert.match(notes.join(' '), /line-of-sight/);
});

test('transmitting over someone is blocked', () => {
  const w = new World({ seed: 3 });
  w.tune(127855); // ATIS is always talking
  for (let i = 0; i < 50; i++) w.update(0.1);
  const tx = w.transmit('Kestrel ATIS, N347KL, radio check');
  assert.ok(tx.blocked);
});

test('a station you cannot hear does not block you', () => {
  const w = new World({ seed: 4 });
  w.tune(132605); // Harbor Center: far beyond the horizon while you are on the ground
  let tx = null;
  for (let i = 0; i < 20000 && !tx; i++) {
    w.update(0.1);
    if (w.txs.some(x => !x.done && x.channel === 132605)) tx = w.transmit('Harbor Center, N347KL, radio check');
  }
  assert.ok(tx, 'Center chatter never happened');
  assert.equal(tx.blocked, false);
  for (let i = 0; i < 100; i++) w.update(0.1);
  assert.deepEqual(w.mistakes, []);
});

test('tuning away and back does not log the same transmission twice', () => {
  const w = new World({ seed: 7 });
  const logs = [];
  w.on('log', e => logs.push(e.text));
  w.update(0.1);
  w.update(0.1);
  w.tune(121900);
  w.update(0.1);
  w.tune(127855);
  w.update(0.1);
  assert.equal(logs.filter(t => t.startsWith('Kestrel International')).length, 1);
});
