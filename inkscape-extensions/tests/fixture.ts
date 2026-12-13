import { writeFileSync } from 'node:fs';
import { fontFixture } from '../../character-modder/tests/fixtures/font-alphabet';
import { sourceFingerprint } from '../../character-modder/src/core/alphabet';
import { createState } from '../../character-modder/src/core/session';
import { buildFont } from '../../character-modder/src/core/font';
import { handwritingFile } from '../../character-modder/src/core/handwriting';

async function main() {
  const input=fontFixture(true); input.font={...input.font,name:'Handwriter Extension Fixture'};
  const state=createState(input.source,await sourceFingerprint(input.source.project));
  state.settings=input.settings;state.font=input.font;
  const build=buildFont(input);
  writeFileSync(process.argv[2]!,JSON.stringify(await handwritingFile(input,state,build)));
}
void main();
