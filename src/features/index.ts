import type { Feature } from '../core/feature.ts';
import { ignoredBots } from './ignoredBots.ts';
import { presences } from './presences.ts';
import { sqlQuery } from './sqlQuery.ts';
import { streams } from './streams.ts';
import { supports } from './supports.ts';
import { viewers } from './viewers.ts';

/** Every feature of the bot, in dispatch order. Add one line per feature. */
export const features: Feature[] = [
  ignoredBots,
  viewers,
  streams,
  presences,
  sqlQuery,
  supports,
];
