import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { acExcerpt, fillTemplate, findTask, promptHash, taskIdFromTitle } from '../approver/input.ts';
import { agrees, formatRow, graduation, parseRows, type LogRow } from '../approver/log.ts';
import { checkVerdict, extractJson, parseVerdict, type ApproverVerdict } from '../approver/verdict.ts';
import { loadConfig } from '../approver/index.ts';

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

  it('config của repo ở mode shadow, chưa uỷ quyền mức nào', () => {
    const cfg = loadConfig(process.cwd()) as unknown as { mode: string; delegated_levels: number[] };
    expect(cfg.mode).toBe('shadow');
    expect(cfg.delegated_levels).toEqual([]);
  });
});
