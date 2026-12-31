// Every recording, all from the original game. tools/compress-sounds.mjs makes the files.

/** These repeat, some from a point partway in. Kept as WAV so that they join up cleanly. */
export const LOOPS: Record<string, { from: number }> = {
  idle: { from: 0 },
  'full-throttle': { from: 0 },
  'over-rev': { from: 0 },
  reverse: { from: 2.724 },
};

const ONCE = [
  'gear-1', 'gear-2', 'gear-3', 'gear-4', 'gear-5', 'wheel-spin', 'slow-down', 'brake', 'skid',
  'crash', 'explosion', 'stall', 'kerb-up', 'kerb-down', 'fuel', 'repair', 'train', 'truck',
];

export const FILES = [...Object.keys(LOOPS).map((name) => `${name}.wav`), ...ONCE.map((name) => `${name}.m4a`)];
