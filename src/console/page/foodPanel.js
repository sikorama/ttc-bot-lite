// The weights of the fillings in #food, kept by the bot.

import { byId, el } from './page.js';

/**
 * Creates the panel. save(weights) gives them to the bot, shows its refusal
 * and tells whether it took them. Returns show(fillings), to call with each
 * state of the bot; a bot older than the fillings gives none.
 */
export function createFoodPanel(save) {
  /** Filling name → its slider and the percentage next to it. */
  const rows = new Map();
  let fromBot = [];
  /** The slider being moved or saved: what comes from the bot must not move it. */
  let held;

  function showShares() {
    const total = [...rows.values()].reduce((sum, { slider }) => sum + Number(slider.value), 0);
    for (const { slider, share } of rows.values()) {
      const percent = total === 0 ? 0 : Math.round((100 * Number(slider.value)) / total);
      share.textContent = `${percent} %`;
      slider.setAttribute('aria-valuetext', `${slider.value} sur 10, soit ${percent} %`);
    }
  }

  function showWeights() {
    for (const { name, weight } of fromBot) {
      const { slider } = rows.get(name);
      // Moved and brought back: the browser sends no change event to release it.
      if (slider === held && Number(slider.value) === weight) held = undefined;
      if (slider !== held) slider.value = weight;
    }
    showShares();
  }

  function addRow(name) {
    const slider = el('input', { type: 'range', min: 0, max: 10, step: 1 });
    const share = el('span', { className: 'share' });
    slider.addEventListener('input', () => {
      held = slider;
      showShares();
    });
    slider.addEventListener('change', async () => {
      held = slider;
      const weight = Number(slider.value);
      if (await save({ [name]: weight })) fromBot = fromBot.map((f) => (f.name === name ? { name, weight } : f));
      // Moved again meanwhile, by hand: that change will be saved too.
      if (held === slider && Number(slider.value) === weight) held = undefined;
      showWeights();
    });
    rows.set(name, { slider, share });
    return el('label', {}, el('span', { className: 'food-name' }, `#${name}`, share), slider);
  }

  return (fillings) => {
    byId('food-settings').hidden = !fillings;
    if (!fillings) return;
    fromBot = fillings.map(({ name, weight }) => ({ name, weight }));
    if (fromBot.length !== rows.size || !fromBot.every(({ name }) => rows.has(name))) {
      rows.clear();
      held = undefined;
      byId('food-weights').replaceChildren(...fromBot.map(({ name }) => addRow(name)));
    }
    showWeights();
  };
}
