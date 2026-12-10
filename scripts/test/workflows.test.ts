// Workflow built-in trong `workflows/` (01 §3) phải đúng schema DSL của contracts (02 §3.8 quy tắc 1, 02 §3.9b).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { CHAT_WORKFLOW_ID, WorkflowSchema } from '../../packages/contracts/src/index.ts';

const DIR = fileURLToPath(new URL('../../workflows/', import.meta.url));
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.yaml'));

describe('workflows/ built-in', () => {
  it.each(files)('%s đúng WorkflowSchema, id trùng tên tệp', (file) => {
    const wf = WorkflowSchema.parse(parse(fs.readFileSync(path.join(DIR, file), 'utf8')));
    expect(`${wf.id}.yaml`).toBe(file);
  });

  it('F04 R1: chat = một bước agent, role assistant, profile chat, loop input, yêu cầu bắt buộc', () => {
    const wf = WorkflowSchema.parse(parse(fs.readFileSync(path.join(DIR, `${CHAT_WORKFLOW_ID}.yaml`), 'utf8')));
    expect(wf.input?.request).toBe('required');
    expect(wf.steps).toEqual([{ id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{ session.request }}' } }]);
  });
});
