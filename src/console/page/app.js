// The console page. Everything that comes from the chat or from Twitch is set as text
// (textContent, value), never as HTML.

import { ALERT_TYPES, createAlerts } from './alerts.js';
import { createSounds } from './sounds.js';

const MAX_LENGTH = 200;
const STATUS_LABELS = { answered: 'répondu', ignored: 'ignoré', unanswered: 'sans réponse' };

const FAILURES = {
  token: 'Jeton refusé par le bot : MCP_TOKEN du .env doit être celui du bot',
  refused: 'Le bot ne connaît pas la console : il faut le mettre à jour',
  unreachable: 'Bot injoignable : vérifie le tunnel SSH',
};

const byId = (id) => document.getElementById(id);

/** Creates an element with properties and children. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** What this browser remembers under a key. */
function recall(key, byDefault) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? byDefault;
  } catch {
    return byDefault;
  }
}

const remember = (key, value) => localStorage.setItem(key, JSON.stringify(value));

/** Difference between the bot's clock and this machine's, in ms. */
let clockOffset = 0;
let lastNow = '';
let themes = [];
let themesKey = '';
/** What is being typed, by interpellation id: it outlives the card, which is rebuilt when the wait ends. */
const drafts = new Map();

async function send(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json()).error);
}

/** Runs an action of a card: its buttons are disabled meanwhile, an error is shown in it. */
async function act(card, path, body) {
  const buttons = [...card.querySelectorAll('button')];
  const error = card.querySelector('.error');
  error.hidden = true;
  for (const button of buttons) button.disabled = true;
  try {
    await send(path, body);
    return true;
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
    return false;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function fillThemes(select) {
  const chosen = select.value;
  const groups = new Map();
  for (const theme of themes) {
    if (!groups.has(theme.scenario)) groups.set(theme.scenario, el('optgroup', { label: theme.scenario }));
    groups.get(theme.scenario).append(el('option', { value: theme.id, textContent: theme.name }));
  }
  select.replaceChildren(el('option', { value: '', textContent: 'Garder dans…' }), ...groups.values());
  select.value = chosen;
  if (select.selectedIndex < 0) select.value = '';
}

/** The fields to write a reply to an interpellation. */
function composer(card, interpellation) {
  const input = el('textarea', { value: drafts.get(interpellation.id) ?? '', placeholder: `Répondre à ${interpellation.displayName} (en anglais)` });
  input.setAttribute('aria-label', `Réponse à ${interpellation.displayName}`);
  const count = el('span', { className: 'count' });
  const select = el('select', { className: 'themes' });
  select.setAttribute('aria-label', 'Thème où garder la réponse');
  fillThemes(select);
  const submit = el('button', { type: 'button', className: 'primary' });

  const refresh = () => {
    const length = input.value.trim().length;
    count.textContent = `${length}/${MAX_LENGTH}`;
    count.classList.toggle('bad', length > MAX_LENGTH);
    submit.textContent = select.value ? 'Envoyer et garder' : 'Envoyer';
  };
  const reply = () => {
    const text = input.value.trim();
    if (!text) return input.focus();
    const keep = select.value ? { keepInThemeId: Number(select.value) } : {};
    return act(card, '/api/reply', { id: interpellation.id, text, ...keep });
  };
  input.addEventListener('input', () => {
    drafts.set(interpellation.id, input.value);
    refresh();
  });
  select.addEventListener('change', refresh);
  submit.addEventListener('click', reply);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!submit.disabled) reply();
    }
  });
  refresh();

  const actions = el('div', { className: 'actions' }, submit, select);
  const write = (text) => {
    input.focus();
    input.select();
    // Deprecated, but the only way to let Ctrl+Z bring back what was typed.
    document.execCommand('insertText', false, text);
  };
  return { node: el('div', {}, input, actions), actions, count, write };
}

function pendingCard(interpellation) {
  const card = el('article', { className: 'card waiting' });
  const { node, actions, count, write } = composer(card, interpellation);
  const proposals = el('div', { className: 'proposals' });
  card.showProposals = (entry) => showProposals(proposals, card, interpellation.id, entry, write);
  const ignore = el('button', { type: 'button', textContent: 'Ignorer' });
  ignore.addEventListener('click', () => act(card, '/api/ignore', { id: interpellation.id }));
  actions.append(ignore, count);
  const countdown = el('span', { className: 'countdown' });
  countdown.dataset.expiresAt = interpellation.expiresAt;
  card.append(
    el('div', { className: 'meta' }, el('strong', { textContent: interpellation.displayName }), countdown),
    el('p', { className: 'message', textContent: interpellation.text }),
    ...interpellation.personalLines.map((line) => el('p', { className: 'about', textContent: line })),
    proposals,
    node,
    el('p', { className: 'error', role: 'alert', hidden: true }),
  );
  return card;
}

/** Shows the proposals of Claude; choosing one writes it in the reply field, to be edited or sent. */
function showProposals(node, card, id, entry, write) {
  const key = JSON.stringify(entry);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  if (!entry) return node.replaceChildren();
  if (entry.status === 'waiting') return node.replaceChildren(el('p', { className: 'note', textContent: 'Claude réfléchit…' }));
  const again = el('button', { type: 'button', className: 'again', textContent: 'Autres propositions' });
  again.addEventListener('click', () => act(card, '/api/propose', { id }));
  const choices = entry.texts.map((text) => {
    const choice = el('button', { type: 'button', className: 'proposal', textContent: text });
    choice.addEventListener('click', () => write(text));
    return choice;
  });
  if (entry.status === 'failed') choices.push(el('p', { className: 'note', textContent: "Claude n'a pas répondu." }));
  node.replaceChildren(...choices, again);
}

/** Shows which model writes the proposals, when the console makes any. */
function showModel({ model, models }) {
  byId('model').hidden = !models;
  if (!models) return;
  const select = byId('model').querySelector('select');
  if (select.options.length === 0) {
    select.append(...models.map((name) => el('option', { value: name, textContent: name })));
    select.addEventListener('change', () => send('/api/model', { model: select.value }).catch(() => {}));
  }
  if (document.activeElement !== select) select.value = model;
}

function historyCard(interpellation) {
  const card = el('article', { className: 'card' });
  const time = new Date(interpellation.receivedAt).toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' });
  const by = interpellation.repliedBy === 'owner' ? ' par toi' : interpellation.repliedBy === 'bot' ? ' par le bot' : '';
  const theme = interpellation.theme ? ` · ${interpellation.theme}` : '';
  const review = el('button', { type: 'button', textContent: 'À revoir' });
  review.setAttribute('aria-pressed', String(interpellation.toReview));
  review.addEventListener('click', () =>
    act(card, '/api/review', { id: interpellation.id, toReview: !interpellation.toReview }),
  );
  card.append(
    el(
      'div',
      { className: 'meta' },
      el('strong', { textContent: interpellation.displayName }),
      el('span', { textContent: `${time} · ${STATUS_LABELS[interpellation.status]}${by}${theme}` }),
    ),
    el('p', { className: 'message', textContent: interpellation.text }),
  );
  if (interpellation.reply) card.append(el('p', { className: 'answer', textContent: interpellation.reply }));
  else {
    const { node, actions, count } = composer(card, interpellation);
    actions.append(count);
    card.append(el('details', { open: Boolean(drafts.get(interpellation.id)) }, el('summary', { textContent: 'Répondre maintenant' }), node));
  }
  card.append(
    el('div', { className: 'actions' }, review),
    el('p', { className: 'error', role: 'alert', hidden: true }),
  );
  return card;
}

const PROFILE_NOTES = {
  reading: 'Lecture du profil Twitch…',
  gone: "Cette chaîne n'existe plus.",
};

/** What Twitch says of a raider, or why it is not known. */
function showProfile(node, entry = { status: 'reading' }) {
  const key = JSON.stringify(entry);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  const about = (textContent) => el('p', { className: 'about', textContent });
  if (entry.status === 'failed') {
    return node.replaceChildren(el('p', { className: 'about bad', textContent: `Profil illisible (${entry.error})` }));
  }
  if (entry.status !== 'ready') return node.replaceChildren(about(PROFILE_NOTES[entry.status]));
  const { bio, category, title, tags } = entry.profile;
  const stream = [category, title].filter(Boolean).join(' · ');
  node.replaceChildren(
    el('p', { className: 'message', textContent: bio || '(pas de bio)' }),
    ...(stream ? [about(`Dernier stream : ${stream}`)] : []),
    ...(tags.length > 0 ? [about(`Tags : ${tags.join(', ')}`)] : []),
  );
}

/** A line proposed for a raider: ticked to be saved, which editing it does too. */
function proposedLine(text) {
  const tick = el('input', { type: 'checkbox' });
  tick.setAttribute('aria-label', 'Enregistrer cette ligne');
  const input = el('textarea', { value: text });
  input.setAttribute('aria-label', 'Ligne proposée');
  input.addEventListener('input', () => (tick.checked = true));
  return el('div', { className: 'line' }, tick, input);
}

const isTicked = (line) => line.querySelector('input').checked;

/** Shows the lines proposed for a raider; those ticked stay when others come, and do not move, to keep the focus. */
function showRaiderLines(node, entry) {
  const key = JSON.stringify(entry ?? null); // dataset holds strings: undefined would never match
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  for (const child of [...node.children]) if (!child.matches('.line') || !isTicked(child)) child.remove();
  if (!entry) return;
  node.append(...entry.texts.map(proposedLine));
  if (entry.status === 'waiting') node.append(el('p', { className: 'note', textContent: 'Claude réfléchit…' }));
  if (entry.status === 'failed') node.append(el('p', { className: 'note', textContent: "Claude n'a rien proposé d'utilisable." }));
}

function raiderCard({ raiderId }) {
  const card = el('article', { className: 'card' });
  const name = el('strong');
  const link = el('a', { target: '_blank', rel: 'noreferrer' }, name);
  const raid = el('span');
  const profile = el('div');
  const lines = el('div', { className: 'proposals' });
  const own = el('textarea', { placeholder: 'Ta propre ligne (en anglais), avec #twitch pour le lien ; #name, #atname, #follow, #icon' });
  own.setAttribute('aria-label', 'Ta propre ligne');
  const error = el('p', { className: 'error', role: 'alert', hidden: true });

  const save = el('button', { type: 'button', className: 'primary', textContent: 'Enregistrer' });
  save.addEventListener('click', () => {
    const texts = [...lines.querySelectorAll('.line')].filter(isTicked).map((line) => line.querySelector('textarea').value);
    if (own.value.trim()) texts.push(own.value);
    if (texts.length > 0) return act(card, '/api/raider/save', { raiderId, lines: texts });
    error.textContent = 'Coche une ligne ou écris la tienne.';
    error.hidden = false;
  });
  const ignore = el('button', { type: 'button', textContent: 'Ignorer' });
  ignore.addEventListener('click', () => act(card, '/api/raider/ignore', { raiderId }));
  const again = el('button', { type: 'button', textContent: 'Autres propositions' });
  again.addEventListener('click', () => act(card, '/api/raider/propose', { raiderId }));

  /** The card is kept from a raid to the next, for what is being typed not to be lost. */
  card.showRaid = ({ login, displayName, raidedAt, viewerCount }) => {
    name.textContent = displayName;
    link.href = `https://twitch.tv/${encodeURIComponent(login)}`;
    const date = new Date(raidedAt).toLocaleString('fr', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    raid.textContent = `raid du ${date} · ${viewerCount} viewer${viewerCount > 1 ? 's' : ''}`;
  };
  card.showTwitch = (event) => {
    showProfile(profile, event.raiderProfiles[raiderId]);
    showRaiderLines(lines, event.raiderProposals?.[raiderId]);
    again.textContent = event.raiderProposals ? 'Autres propositions' : 'Relire le profil';
  };
  card.append(el('div', { className: 'meta' }, link, raid), profile, lines, own);
  card.append(el('div', { className: 'actions' }, save, ignore, again), error);
  return card;
}

function showRaiders(raiders = []) {
  showCards(byId('raiders'), raiders, (raider) => raider.raiderId, raiderCard);
  raiders.forEach((raider, i) => byId('raiders').children[i].showRaid(raider));
  byId('raiders-section').hidden = raiders.length === 0;
}

const SEEN_KEY = 'ownerMessageSeen';

/** The last state received, to show it again when the owner has seen their messages. */
let lastState;
/** True while the owner's names are being changed: what comes from the bot must not replace them. */
let isEditingNames = false;

const isUnseen = ({ id }) => id > recall(SEEN_KEY, 0);

function ownerCard(message) {
  const received = new Date(message.receivedAt);
  const day = received.toDateString() === new Date().toDateString() ? {} : { weekday: 'long' };
  const time = el('span', { textContent: received.toLocaleString('fr', { ...day, hour: '2-digit', minute: '2-digit' }) });
  if (isUnseen(message)) time.prepend(el('span', { className: 'new', textContent: 'nouveau' }), ' · ');
  return el(
    'article',
    { className: isUnseen(message) ? 'card unseen' : 'card' },
    el('div', { className: 'meta' }, el('strong', { textContent: message.displayName }), time),
    el('p', { className: 'message', textContent: message.text }),
  );
}

/** Shows the messages to the owner and their names; a bot older than these gives neither. */
function showOwner(owner) {
  byId('owner-section').hidden = !owner;
  byId('owner-settings').hidden = !owner;
  if (!owner) return;
  const { login, nicknames, messages } = owner;
  showCards(byId('owner-messages'), messages, (message) => JSON.stringify([message.id, isUnseen(message)]), ownerCard);
  byId('no-owner-login').hidden = login !== '';
  byId('no-owner-message').hidden = login === '' || messages.length > 0;
  byId('all-seen').hidden = !messages.some(isUnseen);
  if (isEditingNames) return;
  byId('owner-login').value = login;
  byId('owner-nicknames').value = nicknames.join(', ');
}

byId('all-seen').addEventListener('click', () => {
  remember(SEEN_KEY, lastState.owner.messages[0].id);
  showOwner(lastState.owner);
  showTitle(lastState);
});
byId('give-login').addEventListener('click', () => {
  byId('settings').open = true;
  byId('owner-login').focus();
});
byId('owner-settings').addEventListener('input', () => (isEditingNames = true));
byId('owner-settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  const nicknames = byId('owner-nicknames').value.split(',').map((name) => name.trim()).filter(Boolean);
  if (await act(event.currentTarget, '/api/owner', { login: byId('owner-login').value, nicknames })) isEditingNames = false;
});

const interpellationKey = ({ id, status, toReview, reply }) => JSON.stringify([id, status, toReview, reply]);

/**
 * Shows items in a list, in order. A card is kept as long as the key of its
 * item has not changed, so what is being typed is not lost.
 */
function showCards(list, items, keyOf, build) {
  const known = new Map([...list.children].map((card) => [card.dataset.key, card]));
  const cards = items.map((item) => {
    const key = keyOf(item);
    const card = known.get(key) ?? build(item);
    card.dataset.key = key;
    return card;
  });
  const wanted = new Set(cards);
  for (const card of [...list.children]) if (!wanted.has(card)) card.remove();
  // Only what is out of place moves: moving a card takes the focus away from it.
  cards.forEach((card, i) => {
    if (list.children[i] !== card) list.insertBefore(card, list.children[i] ?? null);
  });
}

function setStatus(text, bad) {
  document.body.classList.toggle('stale', bad);
  byId('status').textContent = text;
  byId('status').classList.toggle('bad', bad);
}

/** The title counts what waits for the owner: interpellations and messages not seen. */
function showTitle({ pending, owner }) {
  const waiting = pending.length + (owner?.messages.filter(isUnseen).length ?? 0);
  document.title = `${waiting > 0 ? `(${waiting}) ` : ''}Console TTC Bot`;
}

function showState(state) {
  lastState = state;
  // The same state comes again when only the proposals have changed: its date is then a past one.
  if (state.now !== lastNow) clockOffset = Date.parse(state.now) - Date.now();
  lastNow = state.now;
  const stream = state.live ? 'Stream en cours' : 'Hors stream';
  setStatus(`${stream} · scénario « ${state.scenario} »${state.replies ? '' : ' · réponses automatiques coupées'}`, false);

  themes = state.scenarios.flatMap((scenario) =>
    scenario.themes.filter((t) => t.name !== 'salutations').map(({ id, name }) => ({ id, name, scenario: scenario.name })),
  );
  const key = JSON.stringify(themes);
  if (key !== themesKey) {
    themesKey = key;
    for (const select of document.querySelectorAll('select.themes')) fillThemes(select);
  }

  showCards(byId('pending'), state.pending, interpellationKey, pendingCard);
  showCards(byId('history'), state.history, interpellationKey, historyCard);
  showRaiders(state.raiders);
  showOwner(state.owner);
  byId('no-pending').hidden = state.pending.length > 0;
  byId('no-history').hidden = state.history.length > 0;
  showTitle(state);
  showCountdowns();
}

function showCountdowns() {
  for (const node of document.querySelectorAll('.countdown')) {
    const seconds = Math.max(0, Math.ceil((Date.parse(node.dataset.expiresAt) - Date.now() - clockOffset) / 1000));
    node.textContent = `réponse automatique dans ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}
setInterval(showCountdowns, 1000);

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
const alerts = createAlerts((type) => soundSettings.on && !soundSettings.off.includes(type));

const isSoundBlocked = () => soundSettings.on && !sounds.isRunning();

/** Plays the sound decided for an event, if any. */
function ring(type) {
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

/** Time for the alerts: unlike Date.now(), it does not jump when the clock is set. */
const elapsed = () => performance.now();
setInterval(() => ring(alerts.elapse(elapsed())), 1000);

const events = new EventSource('/api/events');
events.onmessage = (message) => {
  const event = JSON.parse(message.data);
  ring(alerts.receive(event, elapsed()));
  if (event.connected) showState(event.state);
  for (const card of byId('pending').children) card.showProposals(event.proposals?.[JSON.parse(card.dataset.key)[0]]);
  for (const card of byId('raiders').children) card.showTwitch(event);
  showModel(event);
  if (!event.connected) setStatus(`${FAILURES[event.reason]} (${event.error})`, true);
};
events.onerror = () => {
  ring(alerts.elapse(elapsed()));
  setStatus('Console arrêtée : relance « npm run console »', true);
};
