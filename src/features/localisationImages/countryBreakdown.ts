import { COLORS, HEADER_HEIGHT, IMAGE_WIDTH, MARGIN, fixed, header, plural, svgDocument, text, withPeriod } from './svg.ts';
import type { CountedLocalisation, RenderedView } from './views.ts';

/** One bar of the breakdown: a country and its viewers. */
export interface CountryBar {
  country: string;
  viewers: number;
}

export interface CountryBreakdownSummary {
  title: string;
  subtitle: string;
  /** Viewers whose country is known (ISO code and name). */
  viewers: number;
  countries: number;
  /** The first countries, most viewers first, then by name. */
  top: CountryBar[];
  /** The countries after the top, grouped in one grey bar; null when there are none. */
  others: { countries: number; viewers: number } | null;
}

const TITLE = 'Viewers by country';
const TOP = 20;
const OTHERS_COLOR = '#5c5c5c';
/** Right edge of the country names, where the bars start. */
const BARS_LEFT = MARGIN + 260;
/** Room kept right of the longest bar for its value. */
const VALUE_ROOM = 80;
const BAR_HEIGHT = 30;
const BAR_GAP = 10;
const FONT_SIZE = 18;
const BARS_TOP = HEADER_HEIGHT + 16;

/** The name most localisations give the country, the first in alphabetical order on a tie. */
function mainName(names: Map<string, number>): string {
  return [...names].sort(([a, m], [b, n]) => n - m || a.localeCompare(b, 'en'))[0]![0];
}

/**
 * The countries, counted by ISO code as on the maps, each under its most
 * frequent name, most viewers first then by name; and the viewers counted.
 */
function ranking(localisations: CountedLocalisation[]): { ranked: CountryBar[]; viewers: number } {
  const byIso = new Map<string, Map<string, number>>();
  let viewers = 0;
  for (const { iso2, country } of localisations) {
    if (iso2 === null || country === null) continue;
    viewers++;
    const names = byIso.get(iso2) ?? new Map<string, number>();
    names.set(country, (names.get(country) ?? 0) + 1);
    byIso.set(iso2, names);
  }
  const ranked = [...byIso.values()]
    .map((names) => ({ country: mainName(names), viewers: [...names.values()].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.viewers - a.viewers || a.country.localeCompare(b.country, 'en'));
  return { ranked, viewers };
}

/** A horizontal bar with rounded right corners; width is at least the corner radius. */
function bar(y: number, width: number, color: string): string {
  const r = 4;
  return (
    `<path d="M${BARS_LEFT},${fixed(y)}h${fixed(width - r)}q${r},0 ${r},${r}v${BAR_HEIGHT - 2 * r}` +
    `q0,${r} -${r},${r}h-${fixed(width - r)}z" fill="${color}"/>`
  );
}

/** The breakdown by country: the first countries in bars, the others in one grey bar. */
export function renderCountryBreakdown(
  localisations: CountedLocalisation[],
  periodLabel?: string,
): RenderedView<CountryBreakdownSummary> {
  const { ranked, viewers } = ranking(localisations);
  const top = ranked.slice(0, TOP);
  const rest = ranked.slice(TOP);
  const others = rest.length > 0 ? { countries: rest.length, viewers: rest.reduce((n, c) => n + c.viewers, 0) } : null;
  const subtitle = withPeriod(
    periodLabel,
    `${plural(viewers, 'viewer')} in ${plural(ranked.length, 'country', 'countries')}` + (others ? ` · top ${TOP}` : ''),
  );

  const rows = [
    ...top.map((c) => ({ label: c.country, viewers: c.viewers, color: COLORS.data })),
    ...(others
      ? [
          {
            label: plural(others.countries, 'other country', 'other countries'),
            viewers: others.viewers,
            color: OTHERS_COLOR,
          },
        ]
      : []),
  ];
  const max = Math.max(1, ...rows.map((r) => r.viewers));
  const scale = (IMAGE_WIDTH - BARS_LEFT - VALUE_ROOM) / max;
  const body = rows.flatMap((row, i) => {
    const y = BARS_TOP + i * (BAR_HEIGHT + BAR_GAP);
    const baseline = y + BAR_HEIGHT / 2 + FONT_SIZE * 0.35;
    const width = Math.max(4, row.viewers * scale);
    return [
      text(BARS_LEFT - 12, baseline, row.label, { size: FONT_SIZE, anchor: 'end' }),
      bar(y, width, row.color),
      text(BARS_LEFT + width + 10, baseline, String(row.viewers), { size: FONT_SIZE }),
    ];
  });
  const height = BARS_TOP + rows.length * (BAR_HEIGHT + BAR_GAP) + MARGIN;

  return {
    summary: { title: TITLE, subtitle, viewers, countries: ranked.length, top, others },
    svg: svgDocument(IMAGE_WIDTH, height, [...header(TITLE, subtitle), ...body]),
  };
}
