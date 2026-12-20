import type { Feature } from '../core/feature.ts';
import { currentStream } from './streams.ts';

/** Counts a viewer present at a stream from their first message in it; text is not kept. */
export const presences: Feature = {
  name: 'presences',
  migrations: [
    {
      id: 'presences-001',
      sql: `CREATE TABLE presences (
        stream_id INTEGER NOT NULL REFERENCES streams (id),
        viewer_id TEXT NOT NULL,
        first_message_at TEXT NOT NULL,
        message_count INTEGER NOT NULL,
        PRIMARY KEY (stream_id, viewer_id)
      );
      CREATE INDEX presences_first_message_at ON presences (first_message_at);`,
    },
  ],
  on: {
    chatMessage(event, ctx) {
      const stream = currentStream(ctx.db);
      if (!stream) return;
      ctx.db
        .prepare(
          `INSERT INTO presences (stream_id, viewer_id, first_message_at, message_count)
           VALUES (?, ?, ?, 1)
           ON CONFLICT (stream_id, viewer_id) DO UPDATE SET message_count = message_count + 1`,
        )
        .run(stream.id, event.viewer.id, ctx.nowIso());
    },
  },
};
