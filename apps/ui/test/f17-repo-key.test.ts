// So địa chỉ repo khi ghép project (F17 R3; T-17-22).
import { expect, it } from 'vitest';
import { compareRepo } from '../src/screens/projects/repo-key.ts';

it.each([
  ['https://example.test/a/b.git', 'git@example.test:a/b', 'same'], ['ssh://git@example.test:22/a/b', 'https://u:p@Example.test/A/b/', 'same'],
  ['https://example.test/a/b', 'https://example.test/a/c', 'different'], ['https://example.test/a/b', 'https://other.test/a/b', 'different'],
  [null, 'https://example.test/a/b', 'unknown'], ['https://example.test/a/b', null, 'unknown'], ['D:\\repos\\a', 'https://example.test/a/b', 'unknown'],
] as const)('%s và %s → %s', (local, station, result) => {
  expect(compareRepo(local, station)).toBe(result);
});
