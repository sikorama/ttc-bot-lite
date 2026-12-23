import tzLookup from '@photostructure/tz-lookup';

/**
 * The hour (0 to 23) it is at these coordinates at the instant `at`, daylight
 * saving time included; undefined when their time zone cannot be determined.
 */
export function localHour(latitude: number, longitude: number, at: number): number | undefined {
  try {
    const hour = new Intl.DateTimeFormat('en-US', {
      timeZone: tzLookup(latitude, longitude),
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(at);
    return Number(hour);
  } catch {
    // Invalid coordinates, or a time zone this Node does not know.
    return undefined;
  }
}
