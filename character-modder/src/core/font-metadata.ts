import { createFont, type TTF } from 'fonteditor-core';
import { fontIssues, type FontSettings } from './font-settings';

export function setFontDetails(data: TTF.TTFObject, font: FontSettings): void {
  const issues = fontIssues(font);
  if (issues.length) throw new Error(issues.join(' '));
  const name = font.name.trim(), version = font.version.trim();
  const id = `HW-${Array.from(name).map(c => c.codePointAt(0)!.toString(16)).join('').slice(0, 45)}`;
  data.name = { fontFamily: name, fontSubFamily: 'Regular', fullName: name, uniqueSubFamily: `${id};${version}`, postScriptName: id, version: `Version ${version}`, description: font.description.trim(), copyright: font.copyright.trim() };
  data.head.fontRevision = Number(version);
}

/** Apply the current form only when downloading. Reuse the preview's compiled
 * contours and metrics; do not repeat stroke expansion or whole-glyph union.
 */
export function updateFontDetails(bytes: ArrayBuffer, font: FontSettings): ArrayBuffer {
  const compiler = createFont(bytes, { type: 'ttf' });
  setFontDetails(compiler.get(), font);
  const output = compiler.write({ type: 'ttf', toBuffer: false });
  if (!(output instanceof ArrayBuffer)) throw new Error('The font compiler returned an unsupported format.');
  return output;
}
