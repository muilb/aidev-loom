// T-08-02: đọc kết quả hiển thị của check (02 §6.2) — JSON dòng cuối hoặc 200 dòng cuối; giới hạn finding; che secret (INV-12).
import { CHECK_FINDING_LIMITS, CheckFindingSchema, REDACTED } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { SUMMARY_MAX_CHARS, TAIL_LINES, parseCheckOutput, tailUtf8, truncateUtf8 } from '../src/index.ts';

/** Token giả dựng lúc chạy (không để chuỗi giống secret trong mã nguồn). */
const FAKE_KEY = ['sk', 'test'.repeat(5)].join('-');

describe('parseCheckOutput — JSON dòng cuối (02 §6.2)', () => {
  it('lấy summary + findings từ dòng JSON cuối, bỏ qua dòng trống ở cuối', () => {
    const json = JSON.stringify({
      summary: '3 failed',
      findings: [
        { file: 'src/a.ts', line: 12, severity: 'minor', message: 'expected 1' },
        { file: null, line: null, message: 'no severity → major' },
      ],
    });
    const r = parseCheckOutput(`log 1\nlog 2\n${json}\r\n\n`, 'warn', false);
    expect(r.summary).toBe('3 failed');
    expect(r.findings).toEqual([
      { file: 'src/a.ts', line: 12, severity: 'minor', message: 'expected 1' },
      { file: null, line: null, severity: 'major', message: 'no severity → major' },
    ]);
  });

  it('bỏ finding sai dạng; line không phải số nguyên dương → null; severity lạ → major', () => {
    const json = JSON.stringify({ findings: [{ file: 'x' }, 'str', { message: '  ' }, { message: 'ok', line: -1, severity: 'blocker', file: '' }] });
    const r = parseCheckOutput(json, '', false);
    expect(r.summary).toBeNull();
    expect(r.findings).toEqual([{ file: null, line: null, severity: 'major', message: 'ok' }]);
  });

  it('≤ 200 finding, message ≤ 20 KB UTF-8, summary ≤ 2000 ký tự; mọi finding hợp schema', () => {
    const big = 'ế'.repeat(CHECK_FINDING_LIMITS.maxMessageBytes);
    const findings = Array.from({ length: 250 }, (_, i) => ({ message: i === 0 ? big : `m${i}` }));
    const r = parseCheckOutput(JSON.stringify({ summary: 's'.repeat(5000), findings }), '', false);
    expect(r.findings).toHaveLength(CHECK_FINDING_LIMITS.maxFindings);
    expect(Buffer.byteLength(r.findings[0]?.message ?? '', 'utf8')).toBeLessThanOrEqual(CHECK_FINDING_LIMITS.maxMessageBytes);
    expect(r.summary).toHaveLength(SUMMARY_MAX_CHARS);
    for (const f of r.findings) expect(CheckFindingSchema.safeParse(f).success).toBe(true);
  });

  it('pass vẫn giữ findings của JSON (cảnh báo của tool)', () => {
    const r = parseCheckOutput(JSON.stringify({ summary: '412 passed', findings: [{ message: 'slow test', severity: 'info' }] }), '', true);
    expect(r).toEqual({ summary: '412 passed', findings: [{ file: null, line: null, severity: 'info', message: 'slow test' }] });
  });

  it('INV-12: summary, file và message đã che secret', () => {
    const json = JSON.stringify({ summary: `key ${FAKE_KEY}`, findings: [{ file: `${FAKE_KEY}.ts`, message: `token=${FAKE_KEY}` }] });
    const r = parseCheckOutput(json, '', false);
    const text = JSON.stringify(r);
    expect(text).not.toContain(FAKE_KEY);
    expect(text).toContain(REDACTED);
  });
});

describe('parseCheckOutput — không có JSON (02 §6.2: 200 dòng cuối thành một finding)', () => {
  it('fail: 200 dòng cuối của stdout + stderr thành một finding major', () => {
    const out = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
    const r = parseCheckOutput(out, 'E: boom', false);
    expect(r.summary).toBeNull();
    expect(r.findings).toHaveLength(1);
    const lines = r.findings[0]?.message.split('\n') ?? [];
    expect(lines).toHaveLength(TAIL_LINES);
    expect(lines.at(-1)).toBe('E: boom');
    expect(lines[0]).toBe('line 101');
    expect(r.findings[0]?.severity).toBe('major');
  });

  it('dòng cuối không phải JSON object (mảng, JSON hỏng) → coi như không có JSON', () => {
    expect(parseCheckOutput('{"summary": "x"\nnot json', '', false).findings[0]?.message).toContain('not json');
    expect(parseCheckOutput('[1,2]', '', false).summary).toBeNull();
    expect(parseCheckOutput('{oops', '', false).findings[0]?.message).toBe('{oops');
  });

  it('pass không có JSON → không có finding; output rỗng → không có finding', () => {
    expect(parseCheckOutput('ok', '', true)).toEqual({ summary: null, findings: [] });
    expect(parseCheckOutput('  \n', '', false)).toEqual({ summary: null, findings: [] });
  });

  it('dòng dài: finding giữ 20 KB cuối; secret bị che', () => {
    const r = parseCheckOutput(`${'a'.repeat(30_000)}\npassword=${FAKE_KEY}`, '', false);
    const m = r.findings[0]?.message ?? '';
    expect(Buffer.byteLength(m, 'utf8')).toBeLessThanOrEqual(CHECK_FINDING_LIMITS.maxMessageBytes);
    expect(m.endsWith(`password=${REDACTED}`)).toBe(true);
  });
});

describe('cắt UTF-8 theo byte', () => {
  it('không cắt giữa ký tự nhiều byte', () => {
    expect(truncateUtf8('ếếế', 4)).toBe('ế');
    expect(tailUtf8('ếếế', 7)).toBe('ếế');
    expect(truncateUtf8('abc', 10)).toBe('abc');
    expect(tailUtf8('abc', 2)).toBe('bc');
  });
});
