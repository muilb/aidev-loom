import { describe, expect, it } from 'vitest';
import { applyUiPatch, SessionNodeSchema, SettingsPatchSchema, UiSettingsPatchSchema, UiSettingsSchema, type SessionNode } from '../src/index.ts';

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

  it('F17 §5: ui.board nhớ project đang chọn; cài đặt cũ chưa có thì vẫn đọc được và giữ nguyên là vắng', () => {
    const { board } = UiSettingsSchema.shape;
    expect([undefined, { projectId: null }, { projectId: PID }].map((v) => board.parse(v))).toEqual([undefined, { projectId: null }, { projectId: PID }]);
    expect([{}, { projectId: 'x' }, { projectId: PID, filter: 'x' }].some((v) => board.safeParse(v).success)).toBe(false);
    const ui = UiSettingsSchema.parse({
      lastScreen: 'sessions', selectedProjectId: null, sidebar: {}, collapsedProjects: [], sessions: { view: 'empty', openSessionId: null }, projects: { projectId: null, tab: 'overview' },
      settings: { category: 'general' }, lastWorkflow: {}, workflows: { projectId: null, workflow: null }, memory: { projectId: null }, audit: { projectId: null },
    });
    expect('board' in ui).toBe(false);
    const saved = applyUiPatch(ui, UiSettingsPatchSchema.parse({ board: { projectId: PID } }));
    expect(UiSettingsSchema.parse(applyUiPatch(saved, { memory: { projectId: null } })).board).toEqual({ projectId: PID });
  });

  it('AC-17-41: cột ẩn nhớ theo project và theo cửa sổ; không nhận đủ năm cột, cột trùng, cột lạ', () => {
    const { board, projectWindows } = UiSettingsSchema.shape;
    const saved = { projectId: PID, hiddenColumns: { [PID]: ['backlog', 'done'], [SID]: [] } };
    expect(board.parse(saved)).toEqual(saved);
    const bad = [['backlog', 'ready', 'doing', 'review', 'done'], ['done', 'done'], ['cancelled']];
    expect(bad.some((columns) => board.safeParse({ projectId: PID, hiddenColumns: { [PID]: columns } }).success)).toBe(false);
    expect(bad.some((columns) => projectWindows.safeParse({ [PID]: { open: true, board: { hiddenColumns: columns } } }).success)).toBe(false);
    const patch = UiSettingsPatchSchema.parse({ projectWindows: { [PID]: { board: { hiddenColumns: ['done'] } } } });
    expect(patch.projectWindows).toEqual({ [PID]: { board: { hiddenColumns: ['done'] } } });
  });

  it('AC-16-13: SessionNode.pauseReason cùng giá trị SessionDetail (user | app_quit); vắng = engine chưa điền', () => {
    expect(SessionNodeSchema.safeParse(node).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: 'app_quit' }).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: null }).success).toBe(true);
    expect(SessionNodeSchema.safeParse({ ...node, pauseReason: 'crash' }).success).toBe(false);
    expect(SessionNodeSchema.safeParse({ ...node, children: [{ ...node, pauseReason: 'user' }] }).success).toBe(true);
  });
});
