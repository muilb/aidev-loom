// CSS của renderer gộp thành một file theo màn: thiếu một dấu `}` là mọi rule sau đó bị lồng vào rule đang mở và mất tác
// dụng mà build không báo lỗi (`chat.css` từng làm mất CSS của dải bước, tab, hộp tăng budget; T-12-36).
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(fileURLToPath(import.meta.url), '../../src');
const files = globSync('**/*.css', { cwd: SRC });
const read = (f: string) => readFileSync(resolve(SRC, f), 'utf8').replace(/\/\*[^]*?\*\//g, '');

describe('CSS của apps/ui', () => {
  it('có file CSS để kiểm', () => expect(files.length).toBeGreaterThan(5));

  it.each(files)('%s: ngoặc cân bằng, không rule nào lồng ngoài @media / @keyframes', (f) => {
    const stack: string[] = [];
    for (const m of read(f).matchAll(/([^{};]*)\{|\}/g)) {
      if (m[0] === '}') expect(stack.pop()).toBeDefined();
      else {
        const selector = (m[1] ?? '').trim();
        expect([selector, stack.filter((s) => !s.startsWith('@'))]).toEqual([selector, []]);
        stack.push(selector);
      }
    }
    expect(stack).toEqual([]);
  });
});
