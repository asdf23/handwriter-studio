export const MIN_THICKNESS = 0.5;
export const MAX_THICKNESS = 12;
export type FontSettings = { name: string; thickness: number; version: string; description: string; copyright: string };
export const defaultFontSettings = (writer: string): FontSettings => ({ name: `${writer} Hand`.slice(0, 63), thickness: 2, version: '1.0', description: '', copyright: '' });

/** Increase the numeric font revision, retaining the user's decimal precision. */
export function nextFontVersion(version: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})$/.exec(version.trim());
  if (!match) return null;
  const precision = match[2]!.length, scale = 10 ** precision;
  const next = Number(match[1]) * scale + Number(match[2]) + 1;
  if (next >= 1000 * scale) return null;
  return `${Math.floor(next / scale)}.${String(next % scale).padStart(precision, '0')}`;
}

/** Incomplete form values are saved too, so reopening never loses a draft. */
export function restoreFontSettings(value: unknown, writer: string): FontSettings {
  if (!value || typeof value !== 'object') throw new Error('The saved font settings are invalid.');
  const font = value as Record<string, unknown>;
  if (typeof font.name !== 'string') throw new Error('The saved font name is invalid.');
  // Migrate the former translated-return-path prototype to a round pen.
  if (font.thickness === undefined && Number.isFinite(font.angle) && Number.isFinite(font.depth)) return { ...defaultFontSettings(writer), name: font.name.slice(0, 63) };
  if (typeof font.thickness !== 'number' || !Number.isFinite(font.thickness) || font.thickness < MIN_THICKNESS || font.thickness > MAX_THICKNESS ||
    typeof font.version !== 'string' || typeof font.description !== 'string' || typeof font.copyright !== 'string' || font.name.length > 63 || font.version.length > 7 || font.description.length > 1000 || font.copyright.length > 500) throw new Error('The saved font settings are invalid.');
  return { name: font.name, thickness: font.thickness, version: font.version, description: font.description, copyright: font.copyright };
}
export function fontIssues(font: FontSettings): string[] {
  const issues: string[] = [];
  if (!font.name.trim() || font.name.length > 63) issues.push('Enter a font name of 1–63 characters.');
  if (!/^\d{1,3}\.\d{1,3}$/.test(font.version.trim())) issues.push('Enter a version such as 1.0 or 1.25.');
  if (!Number.isFinite(font.thickness) || font.thickness < MIN_THICKNESS || font.thickness > MAX_THICKNESS) issues.push(`Choose a thickness between ${MIN_THICKNESS} and ${MAX_THICKNESS} units.`);
  if (font.description.length > 1000 || font.copyright.length > 500) issues.push('Shorten the description or copyright notice.');
  if ([font.name, font.description, font.copyright].some(text => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(text))) issues.push('Remove unsupported control characters from the font details.');
  return issues;
}
export const fontFilename = (name: string) => `${name.trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'Handwriting'}.ttf`;
