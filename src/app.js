import { World, STATIONS } from './engine.js';
import { formatChannel, displayFreq, stepKhz, stepMhz } from './channels.js';
import { signalBars } from './propagation.js';
import { RadioAudio } from './audio.js';
import { MapView } from './map.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || (Math.random() * 2 ** 32) >>> 0;
const startUtc = new Date();

const world = new World({ seed, utc: startUtc });
const audio = new RadioAudio();
const map = new MapView($('map'), world);

let powered = false;
let warp = 1;
let squelchOpen = false;

// ---------------------------------------------------------------- static UI
$('sSquawk').textContent = world.squawk;

const freqRows = [...STATIONS.map(s => ({ id: s.id, name: s.name.replace('Kestrel ', ''), channel: s.channel })),
  { id: 'guard', name: 'Guard (emergency)', channel: 121500 }];
$('freqs').innerHTML = freqRows.map(r => `<tr data-ch="${r.channel}"><td><b class="dot" data-dot="${r.id}"></b></td><td>${r.name.toUpperCase()}</td><td class="f">${formatChannel(r.channel)}</td></tr>`).join('');
$('freqs').addEventListener('click', e => {
  const tr = e.target.closest('tr');
  if (tr) world.setStandby(Number(tr.dataset.ch));
});

$('objectives').innerHTML = world.objectives.map(o => `<li data-obj="${o.id}">${o.label}</li>`).join('');
$('bars').innerHTML = '<i></i>'.repeat(10);
const bars = [...$('bars').children];

// ---------------------------------------------------------------- radio controls
$('flipBtn').onclick = () => world.flip();
document.querySelectorAll('[data-step]').forEach(b => {
  b.onclick = () => {
    const [which, dir] = b.dataset.step.split(':');
    world.stepStandby(which, Number(dir));
  };
});

const knob = $('knob');
let outerAngle = 0;
let innerAngle = 0;
function turnKnob(e, dir) {
  const r = knob.getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);
  const inner = Math.hypot(dx, dy) < r.width / 2 - 18;
  world.stepStandby(inner ? 'khz' : 'mhz', dir);
  if (inner) innerAngle += dir * 15;
  else outerAngle += dir * 10;
  knob.querySelector('.inner').style.transform = `rotate(${innerAngle}deg)`;
  knob.querySelector('.outer').style.transform = `rotate(${outerAngle}deg)`;
}
knob.addEventListener('wheel', e => {
  e.preventDefault();
  turnKnob(e, e.deltaY < 0 ? 1 : -1);
}, { passive: false });
knob.addEventListener('click', e => {
  const r = knob.getBoundingClientRect();
  turnKnob(e, e.clientX > r.left + r.width / 2 ? 1 : -1);
});

$('vol').oninput = e => audio.setVolume(Number(e.target.value));
$('sqBtn').onclick = () => {
  squelchOpen = !squelchOpen;
  $('sqBtn').classList.toggle('on', squelchOpen);
};
$('modeBtn').onclick = () => {
  const mode = world.radio.mode === '8.33' ? '25' : '8.33';
  world.setMode(mode);
  $('modeBtn').textContent = mode;
  $('modeBtn').classList.toggle('on', mode === '8.33');
};
$('soundBtn').onclick = () => {
  audio.setMuted(!audio.muted);
  $('soundBtn').textContent = audio.muted ? '🔇 Muted' : '🔊 Sound';
};
document.querySelectorAll('[data-warp]').forEach(b => {
  b.onclick = () => {
    warp = Number(b.dataset.warp);
    document.querySelectorAll('[data-warp]').forEach(x => x.classList.toggle('on', x === b));
  };
});

window.addEventListener('keydown', e => {
  const typing = e.target === $('callText');
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    transmit();
  } else if (!typing && (e.key === 'x' || e.key === 'X')) {
    world.flip();
  }
});

// ---------------------------------------------------------------- coach + PTT
$('suggestBtn').onclick = () => {
  const task = world.task();
  if (task.call) $('callText').value = task.call;
  $('callText').focus();
};
$('loadFreqBtn').onclick = () => {
  const task = world.task();
  if (task.freq) world.setStandby(task.freq);
};
$('pttBtn').onclick = () => transmit();

function transmit() {
  if (!powered) return;
  const tx = world.transmit($('callText').value);
  if (!tx) return;
  audio.click();
  window.speechSynthesis?.cancel();
  $('callText').value = '';
}

// ---------------------------------------------------------------- world events -> log, audio
const logEl = $('log');
function simUtc() {
  return new Date(startUtc.getTime() + world.simT * 1000).toISOString().slice(11, 19);
}
function addLog(e) {
  const li = document.createElement('li');
  li.className = e.kind;
  if (e.kind === 'note') {
    li.textContent = e.text;
  } else {
    const weak = e.rb && e.rb < 4 ? `<span class="weak">R${e.rb}</span>` : '';
    li.innerHTML = `<div class="meta"><span>${simUtc()}</span><span>${formatChannel(e.channel)}</span>${weak}<span class="who"></span></div><div class="text"></div>`;
    li.querySelector('.who').textContent = e.who;
    li.querySelector('.text').textContent = e.text;
  }
  logEl.appendChild(li);
  while (logEl.children.length > 120) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}
world.on('log', addLog);
world.on('rx-start', (tx, rb, elapsed) => {
  if (elapsed < 0.35) audio.speak(tx, rb);
});
world.on('rx-end', tx => {
  audio.squelchTail();
  if (!tx.done) audio.stopSpeech(tx.id); // tuned away mid-transmission
});
world.on('objective', o => document.querySelector(`[data-obj="${o.id}"]`)?.classList.add('done'));
world.on('mistake', () => {
  const n = world.mistakes.length;
  $('mistakes').textContent = `${n} mistake${n === 1 ? '' : 's'}: ${world.mistakes.at(-1).text}`;
  $('mistakes').classList.add('bad');
});
world.on('complete', summary => {
  const mins = Math.floor(summary.simSeconds / 60);
  $('debriefSummary').textContent = `Handed off to Harbor Center at 8,000 ft, ${mins} simulated minutes after power-on, with ${summary.mistakes.length} radio mistake${summary.mistakes.length === 1 ? '' : 's'}.`;
  // Built with textContent, never innerHTML, so no text can turn into markup.
  const el = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  $('debriefObjectives').replaceChildren(...summary.objectives.map(o => el('li', o.label, o.done ? 'done' : '')));
  const toWorkOn = [...new Set(summary.mistakes.map(m => m.text))];
  if (toWorkOn.length) {
    const ul = document.createElement('ul');
    ul.replaceChildren(...toWorkOn.map(t => el('li', t)));
    $('debriefMistakes').replaceChildren(el('h3', 'To work on'), ul);
  } else {
    $('debriefMistakes').replaceChildren(el('p', 'Clean radio work. Controllers love you.'));
  }
  setTimeout(() => $('debrief').classList.remove('hidden'), 1200);
});
$('againBtn').onclick = () => { location.search = ''; };
$('closeDebrief').onclick = () => $('debrief').classList.add('hidden');

$('powerBtn').onclick = () => {
  audio.start();
  audio.setVolume(Number($('vol').value));
  powered = true;
  $('powerOverlay').classList.add('hidden');
  // Some browsers only allow speech after a user gesture: prime it.
  window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
};

// ---------------------------------------------------------------- frame loop
const stationByChannel = new Map(STATIONS.map(s => [s.channel, s]));
let last = performance.now();
let lastTask = '';
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (powered) world.update(dt, warp);
  render(dt);
  requestAnimationFrame(frame);
}

function setText(id, text) {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
}

function render(dt) {
  const r = world.radio;
  const ac = world.ac;
  const tx = world.transmitting;
  setText('actFreq', formatChannel(r.active));
  setText('stbyFreq', formatChannel(r.standby));
  setText('actName', stationByChannel.get(r.active)?.name.toUpperCase() ?? (r.active === 121500 ? 'GUARD' : ''));
  $('annRx').classList.toggle('lit', !!world.rx.tx || squelchOpen);
  $('annTx').classList.toggle('lit', !!tx);
  $('annMode').classList.toggle('lit', r.mode === '8.33');
  $('annSq').classList.toggle('lit', !squelchOpen);
  const nb = signalBars(world.rx.dbm);
  bars.forEach((b, i) => b.classList.toggle('on', i < nb));
  setText('rb', world.rx.tx ? `R${world.rx.rb}` : '');

  setText('sAlt', ac.alt < 50 ? 'GND' : String(Math.round(ac.alt / 10) * 10));
  setText('sGs', String(Math.round(ac.gs)));
  setText('sHdg', String(Math.round(ac.hdg) % 360).padStart(3, '0'));
  setText('sPhase', ac.phase === 'climb' && ac.alt >= ac.targetAlt ? 'CRUISE' : ac.phase.toUpperCase());
  setText('sVs', ac.vs ? `+${ac.vs}` : '0');
  setText('utc', simUtc());

  const task = world.task();
  if (powered && task.text !== lastTask) {
    lastTask = task.text;
    setText('taskText', task.text);
  }
  $('suggestBtn').disabled = !task.call;
  $('loadFreqBtn').disabled = !task.freq || task.freq === r.active;
  setText('loadFreqBtn', task.freq ? `Load ${displayFreq(task.freq)} into STBY` : 'Load the frequency into STBY');

  $('pttBtn').classList.toggle('live', !!tx);
  $('pttFill').style.width = tx ? `${Math.min(100, (world.t - tx.start) / (tx.end - tx.start) * 100)}%` : '0';

  for (const st of world.stations) {
    const dot = document.querySelector(`[data-dot="${st.id}"]`);
    dot?.classList.toggle('on', world.stationLink(st).rb >= 3);
  }

  audio.update({
    receiving: !!world.rx.tx, rb: world.rx.rb, hetero: world.rx.hetero,
    squelchOpen, transmitting: !!tx,
  });
  map.draw(dt);
}

requestAnimationFrame(frame);

// Exposed for tinkering in the browser console.
window.airband = { world, stepKhz, stepMhz };
