/** Shared look of the images: dark background, one blue for the data, text in the text inks. */
export const COLORS = {
  background: '#191919',
  land: '#2e2e2e',
  data: '#338ced',
  text: '#efefef',
  mutedText: '#9c9c9c',
};

/** The only font the PNG renderer loads (assets/fonts). */
export const FONT_FAMILY = 'DejaVu Sans';

/** Logical width of an image, in SVG units. */
export const IMAGE_WIDTH = 1600;
export const MARGIN = 24;
/** Height of the band holding the title and the subtitle. */
export const HEADER_HEIGHT = 84;

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function fixed(n: number): string {
  return n.toFixed(1);
}

interface TextOptions {
  size: number;
  color?: string;
  bold?: boolean;
  anchor?: 'start' | 'middle' | 'end';
}

export function text(x: number, y: number, content: string, options: TextOptions): string {
  const { size, color = COLORS.text, bold = false, anchor = 'start' } = options;
  return (
    `<text x="${fixed(x)}" y="${fixed(y)}" font-size="${size}" fill="${color}"` +
    `${bold ? ' font-weight="bold"' : ''}${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}>` +
    `${escapeXml(content)}</text>`
  );
}

/** Title and subtitle at the top of every image. */
export function header(title: string, subtitle: string): string[] {
  return [
    text(MARGIN, 42, title, { size: 28, bold: true }),
    text(MARGIN, 70, subtitle, { size: 17, color: COLORS.mutedText }),
  ];
}

/** A whole SVG document on the image background. */
export function svgDocument(width: number, height: number, body: string[]): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.ceil(height)}" ` +
      `viewBox="0 0 ${width} ${Math.ceil(height)}" font-family="${FONT_FAMILY}">`,
    `<rect width="100%" height="100%" fill="${COLORS.background}"/>`,
    ...body,
    '</svg>',
  ].join('\n');
}

/** The subtitle, opened by the period the image is limited to, if any. */
export function withPeriod(periodLabel: string | undefined, subtitle: string): string {
  return periodLabel === undefined ? subtitle : `${periodLabel} · ${subtitle}`;
}

export function plural(n: number, word: string, words = `${word}s`): string {
  return `${n} ${n === 1 ? word : words}`;
}
