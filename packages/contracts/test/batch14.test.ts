// Contract đợt 14 (spec #88): 02 §5 `session_not_found`, F12 R2 / R2b `project.trustInfo`, 01 §11 `diagnostics.export`.
import { describe, expect, it } from 'vitest';
import {
  AGENT_ERROR_CODES, agentError, ENGINE_COMMANDS, ENGINE_QUERIES, RETRYABLE_ERROR_CODES, classifyErrorText, TRUST_STATES,
} from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const SHA = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const cmd = { kind: 'check.run', name: 'test', run: 'pnpm test', file: '.aidev/checks.yaml' } as const;

describe('contracts đợt 14', () => {
  it('AC-06-36: session_not_found là mã lỗi agent, không retryable; phân loại văn bản không bao giờ ra mã này', () => {
    expect(AGENT_ERROR_CODES).toContain('session_not_found');
    expect(RETRYABLE_ERROR_CODES).not.toContain('session_not_found');
    expect(agentError('session_not_found', 'không có phiên')).toMatchObject({ type: 'error', code: 'session_not_found', retryable: false });
    for (const msg of ['session not found', 'No conversation found with session ID x', 'HTTP 500', 'ECONNRESET']) {
      expect(classifyErrorText(msg), msg).not.toBe('session_not_found');
    }
  });

  it('AC-12-37: project.trustInfo trả trạng thái untrusted / trusted / needs_retrust, configSha + commandsHash; diff tuỳ chọn', () => {
    expect(TRUST_STATES).toEqual(['untrusted', 'trusted', 'needs_retrust']);
    const q = ENGINE_QUERIES['project.trustInfo'];
    expect(q.input.safeParse({ projectId: PID }).success).toBe(true);
    const info = { state: 'untrusted', configSha: SHA, commandsHash: HASH, files: ['.aidev/checks.yaml'], commands: [cmd] };
    expect(q.output.safeParse(info).success).toBe(true);
    expect(q.output.safeParse({ ...info, configSha: null, commands: [] }).success).toBe(true);
    expect(q.output.safeParse({ ...info, state: 'ready' }).success).toBe(false);
    const lastCommit = { sha: SHA, author: 'Nguyễn Văn A <a@example.invalid>' };
    const diff = { added: [{ ...cmd, lastCommit }], changed: [{ before: cmd, after: { ...cmd, run: 'pnpm t' }, lastCommit }], removed: [] };
    expect(q.output.safeParse({ ...info, state: 'needs_retrust', diff }).success).toBe(true);
    expect(q.output.safeParse({ ...info, diff: { ...diff, added: [cmd] } }).success).toBe(false);
  });

  it('AC-12-39: diagnostics.export({targetDir, includeTranscripts?: false}) → {path, bytes}', () => {
    const c = ENGINE_COMMANDS['diagnostics.export'];
    const dir = String.raw`C:\Users\Nguyễn Văn\Tài liệu`;
    expect(c.input.parse({ targetDir: dir })).toEqual({ targetDir: dir, includeTranscripts: false });
    expect(c.input.safeParse({ targetDir: '' }).success).toBe(false);
    expect(c.input.safeParse({ targetDir: dir, extra: 1 }).success).toBe(false);
    expect(c.output.safeParse({ path: `${dir}\\aidev-diagnostics-20261210T101500.zip`, bytes: 1024 }).success).toBe(true);
    expect(c.output.safeParse({ path: `${dir}\\a.zip`, bytes: -1 }).success).toBe(false);
  });
});
