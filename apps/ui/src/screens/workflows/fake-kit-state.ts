// Trạng thái kit đi qua AI ở engine giả (F05 R14; T-05-56). Luật thật có test ở `engine-host/test/kit-state.test.ts`.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type WorkflowKitRef, type WorkflowKitState } from '@aidev/contracts';

export function createFakeKitStates(first: readonly WorkflowKitState[] = []) {
  let kits = [...first];
  const find = (ref: WorkflowKitRef): WorkflowKitState | undefined => kits.find((k) => k.ref.sessionId === ref.sessionId && k.ref.stepRunId === ref.stepRunId && k.ref.turn === ref.turn);
  const put = (ref: WorkflowKitRef, over: Partial<WorkflowKitState>): { kit: WorkflowKitState } => {
    const was = find(ref);
    if (!was) throw new ApiFailure(apiError('not_found', 'fake: chưa nhớ danh sách này'));
    const kit = { ...was, ...over };
    kits = kits.map((k) => (k === was ? kit : k));
    return { kit };
  };
  return {
    kits: () => kits,
    /** File của kit đổi ở repo. */
    change: (changed: WorkflowKitState['changed']) => void (kits = kits.map((k) => ({ ...k, changed }))),
    handlers: {
      'workflow.kitStates': ({ sessionId }: ApiParsedInput<'workflow.kitStates'>): ApiOutput<'workflow.kitStates'> => ({ kits: kits.filter((k) => k.ref.sessionId === sessionId) }),
      'workflow.kitStart': ({ files: _files, items, ...ref }: ApiParsedInput<'workflow.kitStart'>): ApiOutput<'workflow.kitStart'> => {
        const kit = find(ref) ?? { ref, items: items.map((id) => ({ id, state: 'todo' as const })), changed: [] };
        if (!find(ref)) kits.push(kit);
        return { kit };
      },
      'workflow.kitMark': ({ item, ...ref }: ApiParsedInput<'workflow.kitMark'>): ApiOutput<'workflow.kitMark'> =>
        put(ref, { items: (find(ref)?.items ?? []).map((i) => (i.id === item.id && (i.state !== 'saved' || item.state === 'saved') ? item : i)) }),
      'workflow.kitContinue': (ref: ApiParsedInput<'workflow.kitContinue'>): ApiOutput<'workflow.kitContinue'> => put(ref, { changed: [] }),
    },
  };
}
