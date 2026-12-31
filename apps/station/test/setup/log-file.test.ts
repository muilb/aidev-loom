// T-17-75: file log của trạm không lớn mãi khi trạm lỗi và Windows gọi lại liên tục.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { LOG_MAX_BYTES, appendLog } from '../../src/setup/log-file.ts';
import { tempPath } from './temp.ts';

function logFile(): string {
  const dir = tempPath();
  fs.mkdirSync(dir);
  return path.join(dir, 'station.log');
}
const read = (file: string): string => fs.readFileSync(file, 'utf8');

it('chưa đầy thì ghi nối; đầy thì sang file mới, giữ đúng một bản trước', () => {
  const file = logFile();
  appendLog(file, 'một', 0);
  appendLog(file, 'hai', 0);
  expect(read(file)).toMatch(/^\S+ \S+ một\n\S+ \S+ hai\n$/);
  for (const [old, line] of [['a', 'ba'], ['b', 'bốn']] as const) {
    fs.writeFileSync(file, old.repeat(LOG_MAX_BYTES));
    appendLog(file, line, 0);
    expect(read(file)).toMatch(new RegExp(`^\\S+ \\S+ ${line}\\n$`));
    expect(read(`${file}.1`)).toBe(old.repeat(LOG_MAX_BYTES));
  }
  expect(fs.readdirSync(path.dirname(file)).sort()).toEqual(['station.log', 'station.log.1']);
});

it('không đổi tên được (file đang mở ở chương trình khác) → vẫn ghi tiếp, không mất dòng', () => {
  const file = logFile();
  fs.writeFileSync(file, 'a'.repeat(LOG_MAX_BYTES));
  const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    throw Object.assign(new Error('bận'), { code: 'EBUSY' });
  });
  appendLog(file, 'còn đây', 0);
  expect(rename).toHaveBeenCalledOnce();
  expect(read(file)).toContain('còn đây');
});
