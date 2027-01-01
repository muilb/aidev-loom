// Lưu lần nữa một workflow soạn từ danh sách của kit (F05 R14, AC-05-32; T-05-56).
import { ApiFailure, apiError, type WorkflowKitState } from '@aidev/contracts';
import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeId } from '../../sessions/fake/transcript.ts';
import { createFakeKitStates } from '../fake-kit-state.ts';
import { kitStatesKey, markKitSaved } from './kit-saved.ts';

const sessionId = fakeId(1, '01C');
const list = (turn: number, items: WorkflowKitState['items']): WorkflowKitState => ({ ref: { sessionId, stepRunId: fakeId(1, '01S'), turn }, items, changed: [] });

function setup(first: WorkflowKitState[]) {
  const kits = createFakeKitStates(first);
  const engine = createFakeEngine();
  engine.handle('workflow.kitStates', kits.handlers['workflow.kitStates']);
  engine.handle('workflow.kitMark', kits.handlers['workflow.kitMark']);
  const qc = new QueryClient();
  return { kits, engine, save: (savedAs: string) => markKitSaved(engine, qc, { sessionId, id: 'kho' }, savedAs), qc };
}

it('lưu lần hai → mục vẫn là đã lưu, theo tên của lần lưu mới nhất; mục khác giữ nguyên, màn đọc lại', async () => {
  const { kits, save, qc } = setup([list(1, [{ id: 'kho', state: 'draft' }, { id: 'khac', state: 'skipped' }])]);
  await save('kho');
  expect(kits.kits()[0]?.items).toEqual([{ id: 'kho', state: 'saved', savedAs: 'kho' }, { id: 'khac', state: 'skipped' }]);
  qc.setQueryData(kitStatesKey(sessionId), {});
  await save('kho-2');
  expect(kits.kits()[0]?.items).toEqual([{ id: 'kho', state: 'saved', savedAs: 'kho-2' }, { id: 'khac', state: 'skipped' }]);
  expect(qc.getQueryState(kitStatesKey(sessionId))?.isInvalidated).toBe(true);
});

it('AI trả danh sách mới giữa hai lần lưu → lần hai ghi vào danh sách mới nhất có mục đó', async () => {
  const { kits, save } = setup([list(1, [{ id: 'kho', state: 'saved', savedAs: 'kho' }]), list(2, [{ id: 'kho', state: 'todo' }]), list(3, [{ id: 'khac', state: 'todo' }])]);
  await save('kho');
  expect(kits.kits().map((k) => k.items[0]?.state)).toEqual(['saved', 'saved', 'todo']);
});

it('lần hai không nhớ được → không báo lỗi lưu, dấu của lần đầu còn nguyên', async () => {
  const { kits, engine, save } = setup([list(1, [{ id: 'kho', state: 'draft' }])]);
  await save('kho');
  engine.handle('workflow.kitMark', () => {
    throw new ApiFailure(apiError('internal', 'x'));
  });
  await expect(save('kho')).resolves.toBeUndefined();
  expect(kits.kits()[0]?.items).toEqual([{ id: 'kho', state: 'saved', savedAs: 'kho' }]);
});
