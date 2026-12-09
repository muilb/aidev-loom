// Đọc dataset có nhãn `evals/decisions/<point>.jsonl` (02 §17).
import fs from 'node:fs';
import path from 'node:path';
import type { Example, PointId } from './points.ts';

export const ROOT = path.resolve(import.meta.dirname, '../../..');

export function loadDataset(point: PointId): Example[] {
  const file = path.join(ROOT, 'evals/decisions', `${point}.jsonl`);
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Example);
}
