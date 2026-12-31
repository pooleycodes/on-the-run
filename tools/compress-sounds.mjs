// Shrinks the original recordings for the web. Needs macOS, for its afconvert command.
//
//   node tools/compress-sounds.mjs <ffx_runner/original_files/SFX>

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) {
  console.error('usage: node tools/compress-sounds.mjs <folder with the original .wav files>');
  process.exit(1);
}

/** Copied as they are: AAC adds a sliver of silence, which would be heard on every loop. */
const LOOPS = { idle: 'minimo', 'full-throttle': 'manetta', 'over-rev': 'fuorigiri', reverse: 'retro+loop' };

const ONCE = {
  'gear-1': '1', 'gear-2': '2', 'gear-3': '3', 'gear-4': '4', 'gear-5': '5',
  'wheel-spin': 'sgommata', 'slow-down': 'scalata', brake: 'freno', skid: 'screech',
  crash: 'CRASH3', explosion: 'EXPLODE', stall: 'gatewhine',
  'kerb-up': 'impactMarc', 'kerb-down': 'impactMarcDiscesa',
  fuel: 'Benz', repair: 'Mecc', train: 'Treno', truck: 'SFXCamion',
};

const folder = fileURLToPath(new URL('../public/assets/sounds/', import.meta.url));
mkdirSync(folder, { recursive: true });
let total = 0;
for (const [name, original] of Object.entries(LOOPS)) {
  const to = join(folder, `${name}.wav`);
  copyFileSync(join(source, `${original}.wav`), to);
  total += statSync(to).size;
}
for (const [name, original] of Object.entries(ONCE)) {
  const to = join(folder, `${name}.m4a`);
  execFileSync('afconvert', [join(source, `${original}.wav`), to, '-f', 'm4af', '-d', 'aac@22050', '-c', '1', '-b', '48000']);
  total += statSync(to).size;
}
console.log(`${Object.keys(LOOPS).length + Object.keys(ONCE).length} sounds, ${Math.round(total / 1000)} KB`);
