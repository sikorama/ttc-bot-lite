import type { Feature } from '../core/feature.ts';
import { fillings } from './fillings.ts';
import { geocoding } from './geocoding.ts';
import { ignoredBots } from './ignoredBots.ts';
import { interpellations } from './interpellations.ts';
import { localisationImages } from './localisationImages/index.ts';
import { localisations } from './localisations.ts';
import { monthlyRanking } from './monthlyRanking.ts';
import { ownerMessages } from './ownerMessages.ts';
import { presences } from './presences.ts';
import { productions } from './productions.ts';
import { raiders } from './raiders.ts';
import { salutations } from './salutations.ts';
import { scenarios } from './scenarios.ts';
import { shoutouts } from './shoutouts.ts';
import { sqlQuery } from './sqlQuery.ts';
import { streamSummaries } from './streamSummaries.ts';
import { streams } from './streams.ts';
import { supports } from './supports.ts';
import { switches } from './switches.ts';
import { thanks } from './thanks.ts';
import { viewers } from './viewers.ts';
import { youtubeSupports } from './youtubeSupports.ts';

/** Every feature of the bot, in dispatch order. Add one line per feature. */
export const features: Feature[] = [
  ignoredBots,
  viewers,
  streams,
  presences,
  sqlQuery,
  supports,
  productions,
  thanks,
  geocoding,
  localisations,
  localisationImages,
  monthlyRanking,
  switches,
  fillings,
  scenarios,
  ownerMessages,
  interpellations,
  salutations,
  shoutouts,
  raiders,
  // Before the stream summary, whose failure would keep the stream's end from it; it posts later.
  youtubeSupports,
  streamSummaries,
];
