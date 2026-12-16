import { describe, expect, it } from 'vitest';
import { SessionNodeSchema, SettingsPatchSchema, UiSettingsSchema, type SessionNode } from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';

const node: SessionNode = {
  id: SID,
  seq: 1,
  title: 't',
  workflowId: 'implement',
  workflowTitle: 'Implement',
  state: 'paused',
  waitingFor: null,
  queueReason: null,
  resumable: true,
  childCount: 0,
  needsYouDescendant: false,
  pinned: false,
  archived: false,
  updatedAt: 1,
  branch: null,
  prUrl: null,
};

describe('T-16-32 contracts UI Phase 2 (F16 §6)', () => {
  it('AC-16-03: ui.workflows / memory / audit theo khuôn projectId (null = theo project đang chọn), patch từng khoá', () => {
    const shape = UiSettingsSchema.shape;
    expect(shape.memory.safeParse({ projectId: null }).success).toBe(true);
    expect(shape.audit.safeParse({ projectId: PID }).success).toBe(true);
    expect(shape.audit.safeParse({ projectId: PID, filter: 'x' }).success).toBe(false);
    expect(shape.workflows.safeParse({ projectId: null, workflow: { source: 'project', id: 'implement' } }).success).toBe(true);
    expect(shape.workflows.safeParse({ projectId: null, workflow: { id: 'implement' } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ ui: { memory: { projectId: PID } } }).success).toBe(true);
  });

  it('AC-16-13: SessionNode.pauseReason cùng giá trị SessionDetail (user | app_quit); vắng = engine chưa điền', () => {
    expect(SessionNodeSchema.safeParse(node).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: 'app_quit' }).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: null }).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: 'crash' }).success).toBe(false);
    expect(SessionNodeSchema.safeParse({ ...node, children: [{ ...node, pauseReason: 'user' }] }).success).toBe(true);
  });
});
