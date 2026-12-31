// T-10-43 (F10 R8b): đọc và ghi mô tả PR qua `gh api`.
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import type { GhClient } from '../src/index.ts';
import { prBodyPort } from '../src/pr-body.ts';

const URL_PR = 'https://github.example.com/team/app/pull/7';
function setup(over: Partial<ProcessResult> = {}) {
  const calls: { cwd: string; args: readonly string[]; stdin?: string | undefined }[] = [];
  const gh: GhClient = {
    run: (cwd, args, o) => (calls.push({ cwd, args, stdin: o?.stdin }), Promise.resolve({
      outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...over,
    })),
  };
  return { port: prBodyPort(gh), calls };
}

describe('adapters/git — mô tả PR (T-10-43)', () => {
  it('đọc đúng host và PR, giữ nguyên chữ; PR không có mô tả → chuỗi rỗng', async () => {
    const body = 'dòng 1\r\n  "dòng" 2\t\n😀';
    const k = setup({ stdout: `${JSON.stringify({ body })}\n` });
    expect(await k.port.read('/r', URL_PR)).toBe(body);
    expect(k.calls).toEqual([{ cwd: '/r', args: ['api', 'repos/team/app/pulls/7', '--hostname=github.example.com', '--jq={body}'], stdin: undefined }]);
    expect(await setup({ stdout: '{"body":null}' }).port.read('/r', URL_PR)).toBe('');
  });

  it('ghi bằng PATCH, nội dung đi qua stdin', async () => {
    const k = setup();
    await k.port.write('/r', URL_PR, 'a\r\n--x "y"');
    expect(k.calls[0]?.args).toEqual(['api', 'repos/team/app/pulls/7', '--hostname=github.example.com', '--method=PATCH', '--input=-', '--silent']);
    expect(JSON.parse(k.calls[0]?.stdin ?? '')).toEqual({ body: 'a\r\n--x "y"' });
  });

  it('gh lỗi, output bị cắt, trả sai dạng, link lạ, không có gh → ném lỗi, không coi là mô tả trống', async () => {
    for (const over of [{ exitCode: 1 }, { stdout: '{"body":"a"}', truncated: true }, { stdout: '{}' }, { stdout: '' }]) await expect(setup(over).port.read('/r', URL_PR)).rejects.toThrow();
    await expect(setup({ exitCode: 1 }).port.write('/r', URL_PR, 'x')).rejects.toThrow();
    const k = setup();
    await expect(k.port.read('/r', 'https://gitlab.com/a/b/-/merge_requests/1')).rejects.toThrow();
    expect(k.calls).toEqual([]);
    await expect(prBodyPort(undefined).read('/r', URL_PR)).rejects.toThrow();
  });
});
