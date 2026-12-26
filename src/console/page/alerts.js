// Which sound an event of the console calls for. No access to the page nor to the audio.

/** The types of sound, the most urgent first. */
export const ALERT_TYPES = ['interpellation', 'owner', 'raider', 'outage'];

/** How long without a state of the bot makes an outage. */
const OUTAGE_MS = 15_000;

/** True when nothing more is expected for a raider card: Claude proposed lines, or never will. */
function isReady({ raiderProfiles, raiderProposals }, raiderId) {
  const profile = raiderProfiles[raiderId]?.status;
  if (profile === 'gone' || profile === 'failed') return true;
  // Without raiderProposals, the console makes none.
  return profile === 'ready' && (!raiderProposals || ['ready', 'failed'].includes(raiderProposals[raiderId]?.status));
}

/**
 * Decides the sounds of a page. The first state received after its opening is
 * the reference: nothing it holds ever gives a sound. `isOn` tells whether a
 * type is switched on. What gives no sound at once never gives any.
 */
export function createAlerts(isOn = (_type) => true) {
  /** Ids of the interpellations waiting; undefined until the first state. */
  let pending;
  let lastOwnerMessage = 0;
  /** Ids of the raiders whose card has had its sound, or must not have any. */
  let knownRaiders = new Set();
  /** When the last state came; undefined until the first, and once its outage is told. */
  let lastStateAt;
  /** Date the bot gave to that state: the console sends the same one again when only the proposals have changed. */
  let lastStateDate;

  /** The outage sound if the bot has been out of reach for long enough at `now` (ms), or null. */
  function elapse(now) {
    if (lastStateAt === undefined || now - lastStateAt < OUTAGE_MS) return null;
    lastStateAt = undefined;
    return isOn('outage') ? 'outage' : null;
  }

  return {
    /** To call as time passes, and when the console itself is lost. */
    elapse,
    /** The sound for an event of the console received at `now` (ms), or null. */
    receive(event, now) {
      if (!event.connected) return elapse(now);
      const { state } = event;
      if (state.now !== lastStateDate) lastStateAt = now;
      lastStateDate = state.now;
      const isFirst = pending === undefined;
      const due = new Set();
      if (state.pending.some(({ id }) => !pending?.has(id))) due.add('interpellation');
      pending = new Set(state.pending.map(({ id }) => id));
      const newest = state.owner?.messages[0]?.id ?? 0;
      if (newest > lastOwnerMessage) due.add('owner');
      lastOwnerMessage = Math.max(lastOwnerMessage, newest);
      // A card taken off is forgotten: the next one of that raider is new.
      const raiders = (state.raiders ?? []).map(({ raiderId }) => raiderId);
      const known = raiders.filter((id) => isFirst || knownRaiders.has(id) || isReady(event, id));
      if (known.some((id) => !knownRaiders.has(id))) due.add('raider');
      knownRaiders = new Set(known);
      return isFirst ? null : (ALERT_TYPES.find((type) => due.has(type) && isOn(type)) ?? null);
    },
  };
}
