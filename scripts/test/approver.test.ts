import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { acExcerpt, fillTemplate, findTask, promptHash } from '../approver/input.ts';
import { agrees, formatRow, graduation, parseRows, type LogRow } from '../approver/log.ts';
import { checkVerdict, extractJson, parseVerdict, type ApproverVerdict } from '../approver/verdict.ts';
import { loadConfig } from '../approver/index.ts';
import { spawnSpec } from '../approver/spawn.ts';
import { taskIdFromTitle } from '../lib/task-id.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-approver-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const v = (over: Partial<ApproverVerdict> = {}): ApproverVerdict => ({
  verdict: 'approve',
  acEvidence: [{ ac: 'AC-06-01', test: "it('AC-06-01: …')", location: 'packages/steps/test/a.test.ts:10' }],
  concerns: [],
  ...over,
});

describe('Approver verdict — 03 §11.3', () => {
  it('approve hợp lệ khi mọi AC có bằng chứng', () => {
    expect(checkVerdict(v(), ['AC-06-01']).effective).toBe('approve');
  });

  it('thiếu bằng chứng cho một AC → không được approve', () => {
    const r = checkVerdict(v(), ['AC-06-01', 'AC-06-02']);
    expect(r.effective).toBe('request_changes');
    expect(r.problems[0]).toContain('AC-06-02');
  });

  it('không xác định được AC hoặc có concern major → escalate', () => {
    expect(checkVerdict(v(), []).effective).toBe('escalate');
    expect(checkVerdict(v({ concerns: [{ severity: 'major', message: 'x' }] }), ['AC-06-01']).effective).toBe('escalate');
  });

  it('request_changes / escalate giữ nguyên', () => {
    expect(checkVerdict(v({ verdict: 'request_changes' }), ['AC-06-01']).effective).toBe('request_changes');
  });

  it('lấy JSON cuối trong stdout và từ chối dạng sai', () => {
    const out = `log line\n${JSON.stringify(v())}\n`;
    expect(parseVerdict(extractJson(out)).verdict).toBe('approve');
    expect(() => extractJson('no json')).toThrow();
    expect(() => parseVerdict({ verdict: 'merge', acEvidence: [], concerns: [] })).toThrow();
    expect(() => parseVerdict({ verdict: 'approve', acEvidence: [{ ac: 'X', test: '', location: '' }], concerns: [] })).toThrow();
    expect(() => parseVerdict({ verdict: 'approve', acEvidence: [], concerns: [{ severity: 'huge', message: '' }] })).toThrow();
  });
});

describe('Approver log + điều kiện uỷ quyền — 03 §11.4/11.5', () => {
  const row = (over: Partial<LogRow>): LogRow => ({
    date: '2026-12-09', pr: '#1', level: 0, model: 'codex/x', promptHash: 'a'.repeat(64),
    verdict: 'approve', evidence: 1, concerns: 0, owner: 'approve', ...over,
  });

  it('ghi và đọc lại dòng log', () => {
    const md = ['| h |', formatRow(row({ pr: 'a|b' })), formatRow(row({ owner: '' }))].join('\n');
    const rows = parseRows(md);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.pr).toBe('a\\|b');
    expect(rows[1]?.owner).toBe('');
  });

  it('trùng: approve↔approve, request_changes/escalate↔block', () => {
    expect(agrees(row({}))).toBe(true);
    expect(agrees(row({ verdict: 'escalate', owner: 'block' }))).toBe(true);
    expect(agrees(row({ verdict: 'approve', owner: 'block' }))).toBe(false);
  });

  it('đủ điều kiện khi N PR liên tiếp trùng và không approve cái Owner chặn', () => {
    const rows = Array.from({ length: 30 }, () => row({}));
    expect(graduation(rows, 0, 30).eligible).toBe(true);
    expect(graduation([row({ verdict: 'approve', owner: 'block' }), ...rows], 0, 30).eligible).toBe(false);
    expect(graduation([...rows.slice(1), row({ verdict: 'escalate', owner: 'approve' })], 0, 30).consecutiveAgree).toBe(0);
    expect(graduation(rows, 1, 50).eligible).toBe(false);
  });
});

describe('Approver input', () => {
  it('tìm task, AC và dựng prompt', () => {
    fs.mkdirSync(path.join(tmp, 'features/F06-agent'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'features/F06-agent/tasks.md'), '| T-06-02 | map tool_result | AC-06-01, AC-06-03 | — | ready |\n');
    fs.writeFileSync(path.join(tmp, 'features/F06-agent/spec.md'), '- AC-06-01: Given a\n- AC-06-02: Given b\n- AC-06-03: Given c\n');
    expect(taskIdFromTitle('T-06-02: map tool_result')).toBe('T-06-02');
    expect(taskIdFromTitle('fix')).toBeUndefined();
    const t = findTask(tmp, 'T-06-02');
    expect(t?.acs).toEqual(['AC-06-01', 'AC-06-03']);
    expect(findTask(tmp, 'T-06-09')).toBeUndefined();
    expect(acExcerpt(tmp, t?.acs ?? [])).toBe('- AC-06-01: Given a\n- AC-06-03: Given c');
    expect(fillTemplate('<t>{{task}}</t>{{missing}}', { task: 'X' })).toBe('<t>X</t>');
    expect(promptHash('a')).toHaveLength(64);
  });

  it('mã task có ba chữ số cuối: tìm đúng dòng của nó, không nhầm với mã hai chữ số gần giống', () => {
    const dir = path.join(tmp, 'ba-so');
    fs.mkdirSync(path.join(dir, 'features/F17-board'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'features/F17-board/tasks.md'), '| T-17-10 | mười | AC-17-10 | — | ready |\n| T-17-100 | một trăm | AC-17-20 | — | ready |\n');
    const acs = (title: string) => findTask(dir, taskIdFromTitle(title) ?? '')?.acs;
    expect(acs('T-17-100: một trăm')).toEqual(['AC-17-20']);
    expect(acs('Gom T-17-10 và việc khác')).toEqual(['AC-17-10']);
    expect(['T-17-1000: x', 'T-17-1: x', 'T-17-10a: x'].map(taskIdFromTitle)).toEqual([undefined, undefined, undefined]);
  });

  it('config của repo ở mode shadow, chưa uỷ quyền mức nào', () => {
    const cfg = loadConfig(process.cwd()) as unknown as { mode: string; delegated_levels: number[] };
    expect(cfg.mode).toBe('shadow');
    expect(cfg.delegated_levels).toEqual([]);
  });
});

describe('Approver gọi lệnh trên Windows — shim npm .cmd', () => {
  const cmd = ['codex', 'exec', '--sandbox', 'read-only', '--output-schema', '.approver/verdict.schema.json', '-'];

  it('ngoài Windows gọi thẳng lệnh', () => {
    expect(spawnSpec(cmd, 'linux')).toEqual({ file: 'codex', args: cmd.slice(1) });
  });

  it('Windows: lệnh tên trần chạy qua cmd.exe /d /s /c, đối số có khoảng trắng được bọc ngoặc kép', () => {
    const s = spawnSpec(['codex', 'exec', 'a b', '-'], 'win32', 'C:\\Windows\\system32\\cmd.exe');
    expect(s).toEqual({
      file: 'C:\\Windows\\system32\\cmd.exe',
      args: ['/d', '/s', '/c', '"codex exec "a b" -"'],
      windowsVerbatimArguments: true,
    });
  });

  it('Windows: lệnh có đường dẫn hoặc .exe gọi thẳng', () => {
    expect(spawnSpec(['C:\\tools\\codex.cmd', 'exec'], 'win32').file).toBe('C:\\tools\\codex.cmd');
    expect(spawnSpec(['codex.exe', 'exec'], 'win32')).toEqual({ file: 'codex.exe', args: ['exec'] });
  });

  it('Windows: từ chối đối số cmd vẫn diễn giải trong ngoặc kép; lệnh rỗng báo lỗi', () => {
    expect(() => spawnSpec(['codex', '%PATH%'], 'win32')).toThrow();
    expect(() => spawnSpec(['codex', 'a"b'], 'win32')).toThrow();
    expect(() => spawnSpec([], 'linux')).toThrow();
  });

  it('cấu hình thật dùng được trên Windows', () => {
    const real = loadConfig(process.cwd()).approver.command;
    expect(spawnSpec(real, 'win32').args.at(-1)).toBe(`"${real.join(' ')}"`);
  });
});
