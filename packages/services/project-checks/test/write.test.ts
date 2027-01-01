// `project.writeChecksDraft` và `inWorkdir` của `project.checks` (F08 R12, R16; T-08-30).
import { createHash } from 'node:crypto';
import type { ConfigGitPort } from '@aidev/service-config';
import { describe, expect, it } from 'vitest';
import { type ChecksFilePort, projectChecks, writeChecksDraft } from '../src/index.ts';

const YAML = 'schema: aidev/checks@1\nchecks:\n  unit: { run: x, timeout: 60 }\n';
function portOf(result: ReturnType<ChecksFilePort['create']> = 'created') {
  const calls: [string, string][] = [];
  const port: ChecksFilePort = { existing: () => (result === 'exists' ? '.aidev/checks.yaml' : null), create: (repo, text) => (calls.push([repo, text]), result) };
  return { port, calls };
}
const hashOf = (yaml: string) => createHash('sha256').update(yaml, 'utf8').digest('hex');
const save = (port: ChecksFilePort, yaml: string, draftHash = hashOf(yaml)) => writeChecksDraft(port, '/r', { yaml, draftHash });
const failure = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    const { code, reason } = (e as { error: { code: string; reason?: string } }).error;
    return [code, reason];
  }
  return null;
};

describe('project.writeChecksDraft', () => {
  it('AC-08-17: bản nháp đúng → ghi nguyên văn, trả đường dẫn cố định', () => {
    const { port, calls } = portOf();
    expect(save(port, YAML)).toEqual({ path: '.aidev/checks.yaml' });
    expect(calls).toEqual([['/r', YAML]]);
  });

  it('AC-08-17: bản nháp lỗi hoặc chưa có check → invalid_input, không gọi ghi; file đã có, .aidev là liên kết → conflict', () => {
    for (const yaml of ['schema: aidev/checks@1\n', 'schema: aidev/checks@1\nchecks: { unit: { run: x } }\n', '{']) {
      const { port, calls } = portOf();
      expect(failure(() => save(port, yaml))).toEqual(['invalid_input', 'draft_invalid']);
      expect(calls).toEqual([]);
    }
    expect(failure(() => save(portOf('exists').port, YAML))).toEqual(['conflict', 'checks_exists']);
    expect(failure(() => save(portOf('unsafe_dir').port, YAML))).toEqual(['conflict', 'checks_dir_linked']);
  });

  it('R16: chữ gửi lên khác bản đang hiện → conflict, không gọi ghi', () => {
    const { port, calls } = portOf();
    expect(failure(() => save(port, `${YAML}# thêm\n`, hashOf(YAML)))).toEqual(['conflict', 'draft_changed']);
    expect(calls).toEqual([]);
  });

  it('R12: `inWorkdir` theo file trong thư mục repo; engine chưa nối → không có trường này', async () => {
    const git: ConfigGitPort = {
      read: async () => null, lastCommit: async () => null, teamConfigDiffers: async () => false, uncommitted: async () => [], readDoc: async () => ({ sha: 'a'.repeat(40), present: false }),
    };
    const project = () => ({ path: '/r', remote: null, baseBranch: 'main', lastFetchAt: null });
    expect(await projectChecks({ git, project, file: portOf('exists').port }, 'p')).toMatchObject({ problem: 'missing', inWorkdir: true });
    expect(await projectChecks({ git, project, file: portOf().port }, 'p')).toMatchObject({ inWorkdir: false });
    expect(await projectChecks({ git, project }, 'p')).not.toHaveProperty('inWorkdir');
  });
});
