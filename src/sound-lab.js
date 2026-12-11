// Zvuková zkušebna (zvuky.html): poslech a výběr nahrávek.
import { AmbienceVoice, ambienceMix, dopplerFactor, SampleLoopVoice, TunnelEcho } from './game/ambience.js';
import { CarSamples, SampleCarVoice } from './game/car-sound.js';
import { DESTRUCTION_LOOPS, effectPack, pickEffect } from './game/effect-sound.js';
import { SampleTransitVoice } from './game/transit-sound.js';
import {
  effectTrim,
  ENGINE_CLIP_GAIN,
  GROUP_BASE,
  GROUPS,
  loopGroup,
  SIREN_GAIN,
  VOICE_TRIM,
} from './game/sound-mix.js';
import { DRIVE_DEMO, driveDemoAt, labSummary, PASS_DEMO, passByAt } from './game/sound-lab-plan.js';

const $ = (id) => document.getElementById(id);
const STORE = 'plzen-naplno-zkusebna-v1';
const FIELD = { pan: 0, lowpass: 15_000, gain: 0.86 };
const status = $('status');
const state = { rpm: 900, power: 0, speed: 0, surface: 'asfalt', skid: 0, engine: true, gear: 1 };
let ctx,
  master,
  groups,
  ui,
  samples,
  candidates,
  effects,
  transit,
  ambience,
  destruction,
  envVoice = null,
  envMode = 'off',
  echo = null,
  pass = null,
  transitVoice = null,
  transitMode = 'off',
  effectCount = 0,
  siren = null,
  voice,
  mode = 'off',
  timer,
  demoStart = null;

function readChoices() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) ?? {};
  } catch {
    return {};
  }
}
const choices = readChoices();
function saveChoices() {
  try {
    localStorage.setItem(STORE, JSON.stringify(choices));
  } catch {
    // Výběr zůstane jen v textovém poli.
  }
  $('summary').value = labSummary(choices);
}

function makeVoice() {
  voice?.dispose();
  voice = null;
  if (mode === 'on' && samples.data) {
    const typeId = $('car-type').value;
    voice = new SampleCarVoice(ctx, groups.vozidla, samples, {
      typeId,
      own: true,
      view: $('view').value,
      maxRpm: typeId === 'sport' ? 7200 : 6200,
    });
  }
  for (const button of document.querySelectorAll('[data-voice]'))
    button.setAttribute('aria-pressed', String(button.dataset.voice === mode));
}

function showValues() {
  $('rpm-value').textContent = `${Math.round(state.rpm)} ot./min`;
  $('load-value').textContent = `${Math.round(state.power * 100)} %`;
  $('speed-value').textContent = `${Math.round(state.speed * 3.6)} km/h`;
  $('skid-value').textContent = `${Math.round(state.skid * 100)} %`;
}

function tick() {
  if (demoStart !== null) {
    const t = ctx.currentTime - demoStart;
    if (t > DRIVE_DEMO.seconds) demoStart = null;
    else {
      Object.assign(state, driveDemoAt(t));
      $('rpm').value = state.rpm;
      $('load').value = state.power;
      $('speed').value = state.speed;
      $('skid').value = state.skid;
    }
  }
  showValues();
  tickTransit();
  tickAmbience();
  const road = state.surface === 'asfalt' || state.surface === 'dlazba' ? 'road' : 'loose';
  voice?.update({ ...state, road, siren: false }, FIELD, ctx);
}

function playClip(name) {
  const clip = samples.clip(name);
  if (!clip) {
    status.textContent = 'Tahle nahrávka v balíku není.';
    return;
  }
  const source = ctx.createBufferSource();
  source.buffer = clip.buffer;
  // Start a vypnutí motoru patří do skupiny Vozidla, stejně jako ve hře.
  const gain = ctx.createGain();
  gain.gain.value = ENGINE_CLIP_GAIN;
  source.connect(gain).connect(groups.vozidla);
  source.start(0, clip.offset, clip.duration);
}

let preview = null;
function playLayer(name, entry, set) {
  preview?.stop();
  const source = ctx.createBufferSource();
  source.buffer = set.data.buffer;
  source.connect(master);
  const start = entry.zacatek + set.data.offset;
  if (entry.loop) {
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = entry.konec + set.data.offset;
    source.start(0, start);
    source.stop(ctx.currentTime + 6);
  } else source.start(0, start, entry.konec - entry.zacatek);
  preview = source;
  status.textContent = `Hraje: ${name}`;
}

function candidateRows() {
  // Nahrávky ve hře a náhradní kandidáti, kteří se stahují jen do zkušebny.
  const rows = [];
  for (const set of [samples, effects, transit, ambience, ui, destruction, candidates]) {
    if (!set?.data) continue;
    const { index } = set.data;
    for (const [name, entry] of Object.entries(index.vrstvy)) rows.push([name, { ...entry, loop: true }, set]);
    for (const [name, entry] of Object.entries(index.jednorazove)) rows.push([name, { ...entry, loop: false }, set]);
  }
  const sources = samples.data.sources;
  const body = $('candidate-rows');
  body.replaceChildren();
  for (const [name, entry, set] of rows) {
    const row = document.createElement('tr');
    const source = sources?.[entry.zdroj];
    const play = document.createElement('button');
    play.type = 'button';
    play.textContent = `▶ ${name}`;
    play.addEventListener('click', () => playLayer(name, entry, set));
    const origin = document.createElement('td');
    if (source) {
      const link = document.createElement('a');
      link.href = source.odkaz;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = `${source.autor} (${source.licence})`;
      origin.append(link);
      if (entry.otacky) origin.append(` · ${entry.otacky} ot./min`);
    }
    const choice = document.createElement('td');
    choice.className = 'choice';
    for (const [value, label] of [
      ['ponechat', 'ponechat'],
      ['vyradit', 'vyřadit'],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', String(choices[name] === value));
      button.addEventListener('click', () => {
        choices[name] = choices[name] === value ? undefined : value;
        for (const other of choice.querySelectorAll('button'))
          other.setAttribute('aria-pressed', String(other === button && choices[name] === value));
        saveChoices();
      });
      choice.append(button);
    }
    const first = document.createElement('td');
    first.append(play);
    row.append(first, origin, choice);
    body.append(row);
  }
}

$('unlock').addEventListener('click', async () => {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  ctx ??= new AudioContext();
  await ctx.resume();
  if (!master) {
    master = ctx.createGain();
    master.gain.value = 0.64;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.ratio.value = 4;
    master.connect(compressor).connect(ctx.destination);
    // Skupiny hlasitosti se základním vyvážením ze hry (E100).
    groups = Object.fromEntries(
      GROUPS.map((group) => {
        const node = ctx.createGain();
        node.gain.value = GROUP_BASE[group] * (Number($(`lab-volume-${group}`).value) / 100);
        node.connect(master);
        return [group, node];
      }),
    );
    samples = new CarSamples(ctx, './audio/auta/');
    status.textContent = 'Načítám nahrávky…';
    candidates = new CarSamples(ctx, './audio/auta/', 'kandidati');
    effects = new CarSamples(ctx, './audio/auta/', 'efekty');
    transit = new CarSamples(ctx, './audio/auta/', 'mhd');
    ambience = new CarSamples(ctx, './audio/auta/', 'prostredi');
    ui = new CarSamples(ctx, './audio/auta/', 'rozhrani');
    destruction = new CarSamples(ctx, './audio/auta/', 'niceni');
    await Promise.all([samples, candidates, effects, transit, ambience, ui, destruction].map((pack) => pack.load()));
    echo = new TunnelEcho(ctx, master, compressor);
    $('effects').hidden = false;
    $('transit').hidden = false;
    $('ambience').hidden = false;
    $('mix').hidden = false;
    status.textContent = samples.data ? 'Nahrávky jsou připravené.' : 'Nahrávky se nepodařilo načíst.';
    $('engine').hidden = false;
    if (samples.data) {
      $('candidates').hidden = false;
      // Balík kandidátů se do nasazené hry nekopíruje (vite.config.js), jen do vývojové verze.
      $('candidates-missing').hidden = Boolean(candidates.data);
      candidateRows();
    }
    saveChoices();
    timer = setInterval(tick, 50);
  }
  $('unlock').hidden = true;
});

for (const button of document.querySelectorAll('[data-voice]'))
  button.addEventListener('click', () => {
    mode = button.dataset.voice;
    makeVoice();
  });
for (const id of ['car-type', 'view']) $(id).addEventListener('change', () => mode === 'on' && makeVoice());
for (const [id, key] of [
  ['rpm', 'rpm'],
  ['load', 'power'],
  ['speed', 'speed'],
  ['skid', 'skid'],
])
  $(id).addEventListener('input', () => {
    demoStart = null;
    state[key] = Number($(id).value);
    showValues();
  });
$('surface').addEventListener('change', () => (state.surface = $('surface').value));
$('drive').addEventListener('click', () => {
  if (mode === 'off') {
    mode = 'on';
    makeVoice();
  }
  demoStart = ctx.currentTime;
});
$('start-clip').addEventListener('click', () => playClip(`${profileOf()}-start`));
$('stop-clip').addEventListener('click', () => playClip(`${profileOf()}-vypnuti`));
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('summary').value);
    status.textContent = 'Výběr je zkopírovaný. Vlož ho do chatu.';
  } catch {
    $('summary').select();
    status.textContent = 'Označ text v poli a zkopíruj ho ručně.';
  }
});

function profileOf() {
  const type = $('car-type').value;
  const profile = { suv: 'suv', van: 'diesel', sport: 'sport' }[type] ?? 'bezny';
  return samples.clip(`${profile}-start`) ? profile : 'bezny';
}

window.addEventListener('pagehide', () => clearInterval(timer));

// Nárazy a efekty: nahrávka podle síly a pořadí,.
function showStrength() {
  $('strength-value').textContent = `${Math.round(Number($('strength').value) * 18)} m/s`;
}
showStrength();
$('strength').addEventListener('input', showStrength);
for (const button of document.querySelectorAll('[data-effect]'))
  button.addEventListener('click', () => {
    const kind = button.dataset.effect;
    const strength = Number($('strength').value);
    // Zvuky ničení (E142) jsou ve vlastním balíku.
    const pack = effectPack(kind) === 'niceni' ? destruction : effects;
    const pick = pack?.data ? pickEffect(pack.data.index, kind, strength, effectCount++) : null;
    if (pick) {
      const source = ctx.createBufferSource();
      source.buffer = pack.data.buffer;
      source.playbackRate.value = pick.rate;
      const gain = ctx.createGain();
      gain.gain.value = pick.gain * 0.9 * effectTrim(kind);
      source.connect(gain).connect(groups.efekty);
      source.start(0, pick.zacatek + pack.data.offset, pick.konec - pick.zacatek);
      status.textContent = `Hraje: ${pick.name}`;
    } else {
      status.textContent = 'Nahrávka není dostupná.';
    }
  });

function toggleSiren() {
  if (siren) {
    siren.stop();
    siren = null;
  } else if (effects?.data) {
    const entry = Object.values(effects.data.index.vrstvy).find((layer) => layer.druh === 'sirena');
    if (entry) {
      const source = ctx.createBufferSource();
      source.buffer = effects.data.buffer;
      source.loop = true;
      source.loopStart = entry.zacatek + effects.data.offset;
      source.loopEnd = entry.konec + effects.data.offset;
      const gain = ctx.createGain();
      gain.gain.value = SIREN_GAIN;
      source.connect(gain).connect(groups.efekty);
      source.start(0, source.loopStart);
      siren = source;
    }
  }
  $('siren').setAttribute('aria-pressed', String(Boolean(siren)));
}
$('siren').addEventListener('click', toggleSiren);

// MHD: smyčky jízdy podle rychlosti a rozjezdu, jednorázové zvuky podle typu vozu.
function makeTransitVoice() {
  transitVoice?.dispose();
  transitVoice = null;
  const [type, model] = $('transit-type').value.split(':');
  if (transitMode === 'on' && transit?.data)
    transitVoice = new SampleTransitVoice(ctx, groups.vozidla, transit, type, model);
  for (const button of document.querySelectorAll('[data-transit-mode]'))
    button.setAttribute('aria-pressed', String(button.dataset.transitMode === transitMode));
}
function tickTransit() {
  const speed = Number($('transit-speed').value),
    push = Number($('transit-push').value);
  $('transit-speed-value').textContent = `${Math.round(speed * 3.6)} km/h`;
  $('transit-push-value').textContent = `${Math.round(push * 100)} %`;
  transitVoice?.update({ speed, power: push, engine: true, road: 'road', siren: false }, FIELD, ctx);
}
for (const button of document.querySelectorAll('[data-transit-mode]'))
  button.addEventListener('click', () => {
    transitMode = button.dataset.transitMode;
    makeTransitVoice();
  });
$('transit-type').addEventListener('change', makeTransitVoice);
for (const button of document.querySelectorAll('[data-transit-effect]'))
  button.addEventListener('click', () => {
    const kind = button.dataset.transitEffect;
    const [type] = $('transit-type').value.split(':');
    const pick = transit?.data ? pickEffect(transit.data.index, kind, 0.5, effectCount++, type) : null;
    if (pick) {
      const source = ctx.createBufferSource();
      source.buffer = transit.data.buffer;
      source.playbackRate.value = pick.rate;
      const gain = ctx.createGain();
      gain.gain.value = pick.gain * 0.9 * effectTrim(kind);
      source.connect(gain).connect(groups.efekty);
      source.start(0, pick.zacatek + transit.data.offset, pick.konec - pick.zacatek);
      status.textContent = `Hraje: ${pick.name}`;
    } else {
      status.textContent = 'Nahrávka není dostupná.';
    }
  });

// Prostředí: město s nocí a deštěm, nebo zvuk místa (řeka, jez, vrtulník, hamr).
function stopAmbience() {
  envVoice?.dispose();
  envVoice = null;
}
function makeAmbience() {
  stopAmbience();
  const place = $('env-place').value;
  // Oheň vraku (E142), skřípění a drhnutí plechu (E143) jsou v balíku zvuků ničení.
  const pack = DESTRUCTION_LOOPS.has(place) ? destruction : ambience;
  if (envMode === 'on' && pack?.data)
    envVoice =
      place === 'mesto'
        ? new AmbienceVoice(ctx, groups.prostredi, ambience)
        : new SampleLoopVoice(ctx, groups[loopGroup(place)], pack, place);
  for (const button of document.querySelectorAll('[data-env-mode]'))
    button.setAttribute('aria-pressed', String(button.dataset.envMode === envMode));
}
function tickAmbience() {
  const night = Number($('env-night').value),
    rain = Number($('env-rain').value),
    power = Number($('env-power').value);
  $('env-night-value').textContent = `${Math.round(night * 100)} %`;
  $('env-rain-value').textContent = `${Math.round(rain * 100)} %`;
  $('env-power-value').textContent = `${Math.round(power * 100)} %`;
  const t = ctx.currentTime;
  if (envVoice instanceof AmbienceVoice) envVoice.update(ambienceMix({ night, rain }), t);
  else envVoice?.update({ power, speed: 0, engine: true, road: 'road', siren: false }, FIELD, ctx);
  if (pass) {
    const time = t - pass.start;
    if (time > PASS_DEMO.seconds) {
      pass.voice.dispose();
      pass = null;
    } else {
      const at = passByAt(time);
      const pitch = pass.doppler ? dopplerFactor(at.radial) : 1;
      const field = { pan: at.pan, lowpass: 15_000, gain: at.gain };
      pass.voice.update(
        { rpm: 2600, power: 0.4, speed: PASS_DEMO.speed, gear: 3, engine: true, road: 'road', siren: false, pitch },
        field,
        ctx,
      );
    }
  }
}
for (const button of document.querySelectorAll('[data-env-mode]'))
  button.addEventListener('click', () => {
    envMode = button.dataset.envMode;
    makeAmbience();
  });
$('env-place').addEventListener('change', makeAmbience);
$('echo').addEventListener('click', () => {
  const on = $('echo').getAttribute('aria-pressed') !== 'true';
  $('echo').setAttribute('aria-pressed', String(on));
  echo?.update(on ? 0.3 : 0, ctx.currentTime);
});
for (const button of document.querySelectorAll('[data-pass]'))
  button.addEventListener('click', () => {
    pass?.voice.dispose();
    if (!samples?.data) return;
    const voice = new SampleCarVoice(ctx, groups.vozidla, samples, {
      typeId: 'hatch',
      own: false,
      maxRpm: 6200,
      trim: VOICE_TRIM.ciziAuto,
    });
    pass = { voice, doppler: button.dataset.pass === 'doppler', start: ctx.currentTime };
    status.textContent = pass.doppler ? 'Hraje: průjezd se změnou tónu' : 'Hraje: průjezd bez změny tónu';
  });

// Rozhraní a vyvážení (E100): odměna, neúspěch, objevení místa a posuvníky skupin.
for (const button of document.querySelectorAll('[data-ui]'))
  button.addEventListener('click', () => {
    const kind = button.dataset.ui;
    const entry = ui?.data && Object.entries(ui.data.index.jednorazove).find(([, clip]) => clip.druh === kind);
    if (entry) {
      const [name, clip] = entry;
      const source = ctx.createBufferSource();
      source.buffer = ui.data.buffer;
      source.connect(groups.rozhrani);
      source.start(0, clip.zacatek + ui.data.offset, clip.konec - clip.zacatek);
      status.textContent = `Hraje: ${name}`;
    } else status.textContent = 'Nahrávka není dostupná.';
  });
for (const group of GROUPS) {
  const slider = $(`lab-volume-${group}`);
  const show = () => ($(`lab-volume-${group}-value`).textContent = `${slider.value} %`);
  show();
  slider.addEventListener('input', () => {
    show();
    groups?.[group].gain.setTargetAtTime(GROUP_BASE[group] * (slider.valueAsNumber / 100), ctx.currentTime, 0.03);
  });
}
