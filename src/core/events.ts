/**
 * Normalized events. Adapters (tmi.js, Helix poller) translate what they
 * receive into the first group; features emit the second group through
 * Context.emit so other features can react.
 */

export interface ViewerIdentity {
  /** Twitch user id: the stable identity of a viewer. */
  id: string;
  login: string;
  displayName: string;
}

// ---- Events from adapters ----

/** A message in the channel's chat. */
export interface ChatMessage {
  type: 'chatMessage';
  viewer: ViewerIdentity;
  /** Badge names from the IRC tags, e.g. 'moderator', 'broadcaster'. */
  badges: string[];
  text: string;
}

/** The Helix poller saw the channel online or offline at `at` (epoch ms). */
export interface StreamObservation {
  type: 'streamObservation';
  online: boolean;
  at: number;
}

export interface Sub {
  type: 'sub';
  viewer: ViewerIdentity;
  tier: string;
}

export interface Resub {
  type: 'resub';
  viewer: ViewerIdentity;
  tier: string;
  cumulativeMonths: number;
}

/** Gifted subs, credited to the gifter (null when anonymous). */
export interface Gift {
  type: 'gift';
  gifter: ViewerIdentity | null;
  count: number;
  tier: string;
  /** True for one gift of a batch already announced as a whole. */
  partOfBatch: boolean;
  /** IRC tags that tell gifts and batches apart, kept to check that rule on real gifts. */
  rawTags?: Record<string, string>;
}

export interface Bits {
  type: 'bits';
  viewer: ViewerIdentity;
  amount: number;
}

export interface Raid {
  type: 'raid';
  raider: ViewerIdentity;
  viewerCount: number;
}

export type InputEvent = ChatMessage | StreamObservation | Sub | Resub | Gift | Bits | Raid;

// ---- Events emitted by features ----

/**
 * A chat message from a login on the ignored-bots list. It is dispatched
 * instead of chatMessage, so bots get no salutation, presence or command.
 */
export interface IgnoredBotMessage extends Omit<ChatMessage, 'type'> {
  type: 'ignoredBotMessage';
}

export interface StreamOpened {
  type: 'streamOpened';
  streamId: number;
}

export interface StreamClosed {
  type: 'streamClosed';
  streamId: number;
}

export type DomainEvent = IgnoredBotMessage | StreamOpened | StreamClosed;

export type BotEvent = InputEvent | DomainEvent;
export type BotEventType = BotEvent['type'];
export type EventOf<T extends BotEventType> = Extract<BotEvent, { type: T }>;
