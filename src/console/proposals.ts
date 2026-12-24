import { raiderLineProblem } from '../features/raiderLines.ts';
import type { Random } from '../features/random.ts';
import { MODELS, type Generate, type Model } from './claude.ts';
import { RAIDER_INSTRUCTIONS, promptInput, raiderInput, systemPrompt, type BotState } from './prompt.ts';
import type { RaiderProfiles } from './raiderProfiles.ts';

const PROPOSALS_PER_INTERPELLATION = 2;
const LINES_PER_RAIDER = 3;
const TIMEOUT_MS = 20_000;
/** Share of the requests in which a running joke of the channel is welcome: each is written alone, and cannot tell « rarely ». */
const RUNNING_JOKE_SHARE = 0.25;

export interface Proposals {
  status: 'waiting' | 'ready' | 'failed';
  texts: string[];
}

export interface ProposalSource {
  generate: Generate;
  /** Folder of the owner's notes and song list. */
  contextDir: string;
  /** Time given to `generate`, 20 seconds by default. */
  timeoutMs?: number;
  random?: Random;
}

export interface ProposerOptions extends ProposalSource {
  /** Raiders get proposals once their profile is read. */
  profiles: RaiderProfiles;
  log(message: string): void;
  /** Called when proposals have changed. */
  onChange(): void;
}

/** One request to the generator. */
interface ProposalRequest {
  prompt(): { system: string; input: string };
  /** Those of the answers that can be shown, on one line each. */
  usable(texts: string[]): string[];
  /** What the log says of a failure. */
  failure(error: Error): string;
  /** Takes the outcome; false when it is no longer wanted: what it is for is gone, or was asked again meanwhile. */
  settle(outcome: Proposals): boolean;
}

const waiting = (): Proposals => ({ status: 'waiting', texts: [] });

/** Gives waiting proposals to the ids that have none, and forgets the other ids. */
function align<Id>(proposals: Map<Id, Proposals>, ids: Id[]): void {
  const wanted = new Set(ids);
  for (const id of proposals.keys()) if (!wanted.has(id)) proposals.delete(id);
  for (const id of wanted) if (!proposals.has(id)) proposals.set(id, waiting());
}

/** The first id whose proposals are waiting, with how to settle them. */
function firstWaiting<Id>(proposals: Map<Id, Proposals>): { id: Id; settle: ProposalRequest['settle'] } | undefined {
  for (const [id, asked] of proposals) {
    if (asked.status !== 'waiting') continue;
    const settle = (outcome: Proposals) => {
      if (proposals.get(id) !== asked) return false;
      proposals.set(id, outcome);
      return true;
    };
    return { id, settle };
  }
  return undefined;
}

/**
 * Keeps the proposals of the pending interpellations and of the raider cards,
 * asking for them one at a time: interpellations first, as a viewer waits.
 */
export class Proposer {
  readonly #options: ProposerOptions;
  /** By interpellation id. */
  readonly #replies = new Map<number, Proposals>();
  /** By raider id. */
  readonly #raiderLines = new Map<string, Proposals>();
  #state: BotState | undefined;
  #model: Model = MODELS[0];
  #busy = false;

  constructor(options: ProposerOptions) {
    this.#options = options;
  }

  /** Takes a new state of the bot: asks for what is missing, forgets what no longer waits. */
  update(state: BotState): void {
    this.#state = state;
    align(this.#replies, state.pending.map((i) => i.id));
    this.profilesChanged();
  }

  /** Asks for the lines of the raiders whose profile has just been read; those of a profile being read again are forgotten. */
  profilesChanged(): void {
    const raiders = this.#state?.raiders ?? [];
    align(this.#raiderLines, raiders.map((r) => r.raiderId).filter((id) => this.#options.profiles.get(id)));
    void this.#work();
  }

  /** Asks again for the proposals of an interpellation; false when it is not pending. */
  retry(id: unknown): boolean {
    if (typeof id !== 'number' || !this.#replies.has(id)) return false;
    this.#replies.set(id, waiting());
    this.#options.onChange();
    void this.#work();
    return true;
  }

  /** Chooses the model of the next proposals; false when it is not offered. */
  chooseModel(name: unknown): boolean {
    const model = MODELS.find((m) => m === name);
    if (!model) return false;
    this.#model = model;
    this.#options.onChange();
    return true;
  }

  /** What the page shows. */
  view() {
    const [proposals, raiderProposals] = [Object.fromEntries(this.#replies), Object.fromEntries(this.#raiderLines)];
    return { proposals, raiderProposals, model: this.#model, models: MODELS };
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    for (let request = this.#next(); request; request = this.#next()) {
      if (request.settle(await this.#ask(request))) this.#options.onChange();
    }
    this.#busy = false;
  }

  #next(): ProposalRequest | undefined {
    const reply = firstWaiting(this.#replies);
    if (reply) return { ...this.#replyRequest(reply.id), settle: reply.settle };
    const lines = firstWaiting(this.#raiderLines);
    return lines && { ...this.#raiderRequest(lines.id), settle: lines.settle };
  }

  #replyRequest(id: number): Omit<ProposalRequest, 'settle'> {
    const { contextDir, random = Math.random } = this.#options;
    const state = this.#state!;
    return {
      prompt: () => ({
        system: systemPrompt(contextDir),
        input: promptInput(state, state.pending.find((i) => i.id === id)!, random() < RUNNING_JOKE_SHARE),
      }),
      usable: (texts) => texts.filter((t) => t !== '').slice(0, PROPOSALS_PER_INTERPELLATION),
      failure: (error) => `Proposals failed: ${error.message}`,
    };
  }

  #raiderRequest(id: string): Omit<ProposalRequest, 'settle'> {
    const { displayName } = this.#state!.raiders!.find((r) => r.raiderId === id)!;
    const profile = this.#options.profiles.get(id)!;
    return {
      prompt: () => ({ system: RAIDER_INSTRUCTIONS, input: raiderInput(displayName, profile) }),
      usable: (texts) => [...new Set(texts)].filter((t) => !raiderLineProblem(t)).slice(0, LINES_PER_RAIDER),
      // The error can hold what Claude answered, hence the bio, which must not be logged.
      failure: () => `Proposals failed for the raider ${displayName}; the reason is not logged, as it could quote their bio.`,
    };
  }

  async #ask({ prompt, usable, failure }: ProposalRequest): Promise<Proposals> {
    const { generate, timeoutMs = TIMEOUT_MS, log } = this.#options;
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    // Settles on time whatever the generator does: a stuck one must not hold up the others.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`no answer within ${timeoutMs} ms`));
        abort.abort();
      }, timeoutMs);
    });
    try {
      const answers = await Promise.race([generate({ model: this.#model, ...prompt(), signal: abort.signal }), timeout]);
      const texts = usable(answers.map((t) => t.replace(/\s+/g, ' ').trim()));
      if (texts.length === 0) throw new Error('no proposal');
      return { status: 'ready', texts };
    } catch (error) {
      log(failure(error as Error));
      return { status: 'failed', texts: [] };
    } finally {
      clearTimeout(timer);
    }
  }
}
