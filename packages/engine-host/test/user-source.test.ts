// T-05-19 (F05 R1): đọc YAML của thư mục người dùng, file hỏng bị bỏ qua kèm lý do, nội dung chưa đổi thì không parse lại.
import { describe, expect, it } from 'vitest';
import { parseWorkflowText } from '@aidev/service-workflow-library';
import { type UserWorkflowText, userWorkflowSource } from '../src/user-source.ts';

describe('engine-host: nguồn user (T-05-19)', () => {
  it('YAML lỗi → bỏ qua kèm số dòng, không trích nội dung file', () => {
    expect(parseWorkflowText('workflows/a.yaml', 'id: a\ntitle: [bi-mat\nx: 1\n')).toEqual({
      file: 'workflows/a.yaml', reason: 'invalid', message: expect.stringMatching(/^YAML không đọc được \(dòng \d+\)$/) as string,
    });
    expect(parseWorkflowText('workflows/a.yaml', 'id: a\n')).toEqual({ file: 'workflows/a.yaml', data: { id: 'a' } });
  });

  it('tách file đọc được và file bị bỏ qua; cùng nội dung → đúng object cũ, đổi một chữ → object mới', async () => {
    let files: UserWorkflowText[] = [{ file: 'workflows/a.yaml', text: 'id: a\n' }, { file: 'workflows/b.yaml', reason: 'too_large', message: 'lớn' }];
    const src = userWorkflowSource({ read: () => files });
    const first = await src.read();
    expect(first).toEqual({ files: [{ file: 'workflows/a.yaml', data: { id: 'a' } }], skipped: [{ file: 'workflows/b.yaml', reason: 'too_large', message: 'lớn' }] });
    files = files.map((f) => ({ ...f }));
    expect(await src.read()).toBe(first);
    files = [{ file: 'workflows/a.yaml', text: 'id: a2\n' }];
    expect(await src.read()).toEqual({ files: [{ file: 'workflows/a.yaml', data: { id: 'a2' } }], skipped: [] });
  });
});
