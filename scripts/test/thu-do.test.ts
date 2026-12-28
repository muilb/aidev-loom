// THỬ CHO ĐỎ (T-16-45), hoàn lại ngay ở commit sau: test cố ý để lại thư mục ở gốc ổ đĩa.
import fs from 'node:fs';
import { expect, it } from 'vitest';

it('để lại C:\\aidev-thu-do', () => {
  fs.mkdirSync('C:\\aidev-thu-do', { recursive: true });
  expect(fs.existsSync('C:\\aidev-thu-do')).toBe(true);
});
