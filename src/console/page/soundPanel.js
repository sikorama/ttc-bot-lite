// The sound settings, kept by the browser, and the sound button of the header.

import { ALERT_TYPES } from './alerts.js';
import { byId, el, recall, remember } from './page.js';
import { createSounds } from './sounds.js';

const SOUND_KEY = 'sound';
const SOUND_LABELS = {
  interpellation: 'Interpellation en attente',
  owner: 'Message pour toi',
  raider: 'Fiche de raideur prête',
  outage: 'Bot injoignable',
};

/** Sounds are off until the owner turns them on; `off` holds the types they switched off. */
const soundSettings = { on: false, volume: 50, off: [], ...recall(SOUND_KEY, {}) };
const sounds = createSounds(showSound);

/** Whether the owner wants to hear a type of sound. */
export const isSoundOn = (type) => soundSettings.on && !soundSettings.off.includes(type);

const isSoundBlocked = () => soundSettings.on && !sounds.isRunning();

/** Plays the sound decided for an event, if any. */
export function ring(type) {
  if (type) sounds.play(type, soundSettings.volume / 100);
}

/** Lets the owner hear a type of sound; only during a click, for the browser to allow it. */
async function sample(type) {
  await sounds.start();
  ring(type);
}

function changeSound(changes) {
  remember(SOUND_KEY, Object.assign(soundSettings, changes));
  showSound();
}

function turnSound(on) {
  changeSound({ on });
  if (on) sample('interpellation');
}

function showSound() {
  const button = byId('sound');
  button.textContent = isSoundBlocked() ? 'Son bloqué par le navigateur : clique' : soundSettings.on ? 'Son activé' : 'Son coupé';
  button.classList.toggle('bad', isSoundBlocked());
  byId('sound-on').checked = soundSettings.on;
}

function soundTypeRow(type) {
  const tick = el('input', { type: 'checkbox', checked: !soundSettings.off.includes(type) });
  tick.addEventListener('change', () => {
    const off = soundSettings.off.filter((t) => t !== type);
    changeSound({ off: tick.checked ? off : [...off, type] });
  });
  const listen = el('button', { type: 'button', textContent: 'Écouter' });
  listen.setAttribute('aria-label', `Écouter : ${SOUND_LABELS[type]}`);
  listen.addEventListener('click', () => sample(type));
  return el('div', { className: 'sound-type' }, el('label', {}, tick, ` ${SOUND_LABELS[type]}`), listen);
}

byId('sound-types').append(...ALERT_TYPES.map(soundTypeRow));
byId('sound-volume').value = soundSettings.volume;
byId('sound-volume').addEventListener('input', (event) => changeSound({ volume: Number(event.target.value) }));
byId('sound-on').addEventListener('change', (event) => turnSound(event.target.checked));
// While the browser blocks the sounds, a click on the button only unblocks them, as one anywhere does.
byId('sound').addEventListener('click', () => {
  if (!isSoundBlocked()) turnSound(!soundSettings.on);
});
document.addEventListener('click', () => {
  if (isSoundBlocked()) sounds.start();
});
if (soundSettings.on) sounds.start();
showSound();
