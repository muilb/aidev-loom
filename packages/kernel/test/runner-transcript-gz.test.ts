// T-13-02: tệp lượt đã nén `.jsonl.gz` (dọn dữ liệu F13 R9) vẫn đọc được qua `listTurnFiles` / `readTurn`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { listTurnFiles, readTurn, readTurnText } from '../src/runner/index.ts';
import { openTranscript } from '../src/runner/transcript.ts';

const SID = '01JF0000000000000000000000';
const SR1 = '01JF0000000000000000000001';
const SR2 = '01JF0000000000000000000002';

let home = '';
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function write(stepRunId: string, turn: number, texts: string[]): string {
  const w = openTranscript(home, SID, stepRunId, turn);
  texts.forEach((text, i) => w.append({ type: 'text', text }, 1000 + i));
  return w.file;
}

const gzip = (file: string, keepPlain = false) => {
  fs.writeFileSync(`${file}.gz`, zlib.gzipSync(fs.readFileSync(file)));
  if (!keepPlain) fs.rmSync(file);
};

describe('kernel/runner — transcript đã nén (T-13-02, F13 R9)', () => {
  it('F13 R9: listTurnFiles gồm cả .jsonl.gz, đúng thứ tự; readTurn đọc như tệp chưa nén (id mục không đổi)', () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-gz-'));
    const f1 = write(SR1, 1, ['một', 'hai']);
    write(SR1, 2, ['ba']);
    const f3 = write(SR2, 1, ['bốn']);
    const before = listTurnFiles(home, SID).flatMap(readTurn);
    gzip(f1);
    gzip(f3);
    const files = listTurnFiles(home, SID);
    expect(files.map((f) => [f.stepRunId, f.turn, path.extname(f.file)])).toEqual([[SR1, 1, '.gz'], [SR1, 2, '.jsonl'], [SR2, 1, '.gz']]);
    expect(files.flatMap(readTurn)).toEqual(before);
  });

  it('F13 R9: đang nén dở (cả .jsonl và .jsonl.gz) → một tệp, lấy .jsonl; tệp nén cụt → phần đọc được', () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-gz-'));
    const f1 = write(SR1, 1, ['một']);
    gzip(f1, true);
    expect(listTurnFiles(home, SID).map((f) => f.file)).toEqual([f1]);
    const f2 = write(SR2, 1, ['a'.repeat(4000), 'b'.repeat(4000)]);
    const gz = zlib.gzipSync(fs.readFileSync(f2));
    fs.rmSync(f2);
    fs.writeFileSync(`${f2}.gz`, gz.subarray(0, gz.length - 12)); // mất CRC + kích thước ở đuôi
    expect(readTurnText(`${f2}.gz`)).toContain('a'.repeat(4000));
    expect(readTurn(listTurnFiles(home, SID)[1] ?? { stepRunId: '', turn: 0, file: '' }).length).toBeGreaterThanOrEqual(1);
  });
});
