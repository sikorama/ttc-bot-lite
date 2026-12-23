import type { Random } from '../features/random.ts';
import { MODELS, type Generate, type Model } from './claude.ts';
import { promptInput, systemPrompt, type BotState } from './prompt.ts';

const PROPOSALS_PER_INTERPELLATION = 2;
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
  log(message: string): void;
  /** Called when proposals have changed. */
  onChange(): void;
}

/** Keeps the proposals of the pending interpellations, asking for them one at a time. */
export class Proposer {
  readonly #options: ProposerOptions;
  readonly #proposals = new Map<number, Proposals>();
  #state: BotState | undefined;
  #model: Model = MODELS[0];
  #busy = false;

  constructor(options: ProposerOptions) {
    this.#options = options;
  }

  /** Takes a new state of the bot: asks for what is missing, forgets what no longer waits. */
  update(state: BotState): void {
    this.#state = state;
    const pending = new Set(state.pending.map((i) => i.id));
    for (const id of this.#proposals.keys()) if (!pending.has(id)) this.#proposals.delete(id);
    for (const id of pending) if (!this.#proposals.has(id)) this.#proposals.set(id, { status: 'waiting', texts: [] });
    void this.#work();
  }

  /** Asks again for the proposals of an interpellation; false when it is not pending. */
  retry(id: unknown): boolean {
    if (typeof id !== 'number' || !this.#proposals.has(id)) return false;
    this.#proposals.set(id, { status: 'waiting', texts: [] });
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
    return { proposals: Object.fromEntries(this.#proposals), model: this.#model, models: MODELS };
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    for (let next = this.#next(); next; next = this.#next()) {
      const [id, asked] = next;
      const result = await this.#ask(id);
      // Dropped when it no longer waits, or was asked again meanwhile.
      if (this.#proposals.get(id) !== asked) continue;
      this.#proposals.set(id, result);
      this.#options.onChange();
    }
    this.#busy = false;
  }

  #next(): [number, Proposals] | undefined {
    return [...this.#proposals].find(([, p]) => p.status === 'waiting');
  }

  async #ask(id: number): Promise<Proposals> {
    const { generate, contextDir, timeoutMs = TIMEOUT_MS, random = Math.random, log } = this.#options;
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
      const state = this.#state!;
      const interpellation = state.pending.find((i) => i.id === id)!;
      const request = {
        model: this.#model,
        system: systemPrompt(contextDir),
        input: promptInput(state, interpellation, random() < RUNNING_JOKE_SHARE),
        signal: abort.signal,
      };
      const texts = await Promise.race([generate(request), timeout]);
      const usable = texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t !== '');
      if (usable.length === 0) throw new Error('no proposal');
      return { status: 'ready', texts: usable.slice(0, PROPOSALS_PER_INTERPELLATION) };
    } catch (error) {
      log(`Proposals failed: ${(error as Error).message}`);
      return { status: 'failed', texts: [] };
    } finally {
      clearTimeout(timer);
    }
  }
}
