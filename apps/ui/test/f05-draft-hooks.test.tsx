// @vitest-environment jsdom
// Bản nháp và lần lưu của workflow "của tôi" ở mức hook (F05 R4, R8): các chỗ mà nút bấm đã che nên test màn hình không thấy.
import type { ApiInput } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { toApiError } from '../src/engine/transport.ts';
import { myDraftKey } from '../src/screens/workflows/editor/my-drafts.ts';
import { useSaveWorkflow } from '../src/screens/workflows/editor/useSaveWorkflow.ts';
import { useWorkflowDraft } from '../src/screens/workflows/editor/useWorkflowDraft.ts';
import { createFakeWorkflows } from '../src/screens/workflows/fake.ts';
import { createDraftStore, DraftContext } from '../src/shell/drafts.ts';
import { fail, TWO } from './f05-editor-fixture.tsx';

const ID = 'cua-toi';

async function open(over: FakeHandlers = {}) {
  const store = createDraftStore();
  const engine = createFakeEngine({ handlers: { ...createFakeWorkflows({ mine: [TWO] }).handlers, ...over } });
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EngineProvider transport={engine}>
        <DraftContext.Provider value={store}>{children}</DraftContext.Provider>
      </EngineProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => {
    const draft = useWorkflowDraft(ID, true);
    return { draft, save: useSaveWorkflow(draft, () => undefined) };
  }, { wrapper });
  await waitFor(() => expect(result.current.draft.text).not.toBeNull());
  const sent = () => engine.calls.filter((c) => c.name === 'workflow.save').map((c) => (c.input as ApiInput<'workflow.save'>).prompts.map((p) => p.path));
  return { result, store, sent, edit: (yaml: string) => act(() => result.current.draft.edit({ yaml })) };
}

it('F05 R8: gõ trở về đúng bản đã lưu → bản nháp mất ngay trong lần gõ đó, không đợi màn vẽ lại', async () => {
  const t = await open();
  t.edit(`${TWO.yaml}# thêm\n`);
  expect(t.store.get(myDraftKey(ID))).toBeDefined();
  act(() => {
    t.result.current.draft.edit({ yaml: TWO.yaml });
    expect(t.store.get(myDraftKey(ID))).toBeUndefined();
  });
  expect(t.result.current.draft.dirty).toBe(false);
});

it('F05 R6, R8: engine báo vừa thiếu vừa thừa file prompt, file thiếu thì app không có → không tự gửi lại', async () => {
  const t = await open({ 'workflow.save': fail('validation_failed', { reason: 'prompts_mismatch', details: { missing: 'prompts/la.md', extra: 'prompts/sua.md' } }) });
  t.edit(`${TWO.yaml}# thêm\n`);
  act(() => t.result.current.save.save());
  await waitFor(() => expect(t.result.current.save.error).not.toBeNull());
  expect(toApiError(t.result.current.save.error).reason).toBe('prompts_mismatch');
  expect(t.sent()).toEqual([TWO.prompts.map((p) => p.path)]);
  expect(t.result.current.draft.text?.yaml).toContain('# thêm');
});

it('F05 R4: `id` đã đổi khác bản đã lưu → `save()` không gửi, dù được gọi từ đâu', async () => {
  const t = await open();
  t.edit(TWO.yaml.replace(`id: ${ID}`, 'id: ten-khac'));
  expect(t.result.current.draft).toMatchObject({ dirty: true, idChanged: true });
  act(() => t.result.current.save.save());
  expect(t.result.current.save.saving).toBe(false);
  expect(t.sent()).toEqual([]);
});
