// Dữ liệu của phần "Đề xuất từ repo" (F08 R12–R14; T-08-31): bản đề xuất, bản nháp đang sửa, lần kiểm bản nháp.
import { CHECKS_DRAFT_LIMITS, utf8Bytes, type ApiOutput } from '@aidev/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useDraft } from '../../../shell/drafts.ts';
import { useDebounced } from '../../sessions/tree/useSessionTree.ts';

/** Bản nháp giữ kèm bản đề xuất gốc: nguồn của từng lệnh và "Hoàn tác" cần tới nó. */
export interface ChecksDraftValue {
  proposal: ApiOutput<'project.proposeChecks'>;
  yaml: string;
}
type CommandRef = Pick<ApiOutput<'project.checkDraft'>['commands'][number], 'check' | 'field'>;
const same = (a: CommandRef, b: CommandRef) => a.check === b.check && a.field === b.field;

/** Chỉ hỏi engine khi người dùng bấm (`propose`). Chưa sửa gì thì không tính là bản nháp chưa lưu. */
export function useChecksDraft(projectId: string, configSha: string | null) {
  const engine = useEngine();
  const queryFn = () => engine.call('project.proposeChecks', { projectId });
  const q = useQuery({ queryKey: ['project.proposeChecks', { projectId }, configSha], queryFn, enabled: false, gcTime: Infinity });
  const edited = useDraft<ChecksDraftValue | null>(`projects/${projectId}/checks/draft`, null);
  const value = edited.value ?? (q.data ? { proposal: q.data, yaml: q.data.yaml } : null);
  return {
    value,
    dirty: edited.dirty,
    reading: q.isFetching,
    errorCode: q.isError && !q.isFetching ? toApiError(q.error).code : null,
    propose: () => void q.refetch(),
    setYaml: (yaml: string) => value && edited.set(yaml === value.proposal.yaml ? null : { ...value, yaml }),
    undo: edited.reset,
  };
}

/** Engine kiểm bản nháp sau khi ngừng gõ 300 ms; trong lúc chờ vẫn trả kết quả trước. */
export function useDraftCheck(projectId: string, { proposal, yaml }: ChecksDraftValue, configSha: string) {
  const engine = useEngine();
  const check = (text: string) => ({
    queryKey: ['project.checkDraft', { projectId, yaml: text }, configSha],
    queryFn: () => engine.call('project.checkDraft', { projectId, yaml: text }),
  });
  const settled = useDebounced(yaml, 300);
  const tooLarge = utf8Bytes(settled) > CHECKS_DRAFT_LIMITS.maxBytes;
  const now = useQuery({ ...check(settled), placeholderData: keepPreviousData, enabled: !tooLarge });
  const original = useQuery(check(proposal.yaml)).data?.commands;
  const data = tooLarge ? undefined : now.data;
  const commands = data?.commands.map((c) => {
    const kept = original?.find((o) => same(o, c))?.command === c.command;
    return { ...c, edited: original !== undefined && !kept, source: kept ? proposal.sources.find((s) => same(s, c)) : undefined };
  });
  return { commands, file: data?.file, draftHash: data?.draftHash, errors: data?.errors ?? [], tooLarge, busy: now.isFetching || settled !== yaml, retry: () => void now.refetch(), errorCode: now.isError ? toApiError(now.error).code : null };
}
