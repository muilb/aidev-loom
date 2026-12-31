// Kiểm bản nháp do AI viết (F05 R12; T-05-46): `workflow.validate` theo project của chat, kể cả luật riêng cho bản AI viết, rồi `workflow.dryRun`.
// Chỉ hỏi engine, không ghi gì. Giao diện không tự đọc YAML (AC-05-06).
import { AI_DRAFT_PROBLEMS, dryRunScenarios, LOST_GUARDS, type DryRunOutput, type ParamDecl, type PreviewStep, type WorkflowDraftBlock, type WorkflowGrants, type WorkflowPromptDraft } from '@aidev/contracts';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { endText } from '../dry-run/RunResult.tsx';
import { toEditorIssue } from '../editor/issue-text.ts';
import { askedParams, fillParams, type UsedParam } from './sample-params.ts';
import type { DraftRef } from './draft-ref.ts';
import { type MappingState, useMapping } from './useMapping.ts';

/** Khối AI trả về, đã đúng khuôn. */
export interface AiDraft {
  /** Chỗ của khối trong chat. */
  from?: DraftRef;
  yaml: string;
  prompts: readonly WorkflowPromptDraft[];
  /** Bước → lý do, chữ của AI. */
  reasons: ReadonlyMap<string, string>;
  /** Điều người dùng cần mà AI nói app chưa làm được. */
  missing: readonly string[];
  /** Đối chiếu với quy trình cũ; không có quy trình cũ thì bảng rỗng (R13). */
  mapping: Pick<WorkflowDraftBlock, 'map' | 'added' | 'fit'>;
}

const AI_ONLY: ReadonlySet<string> = new Set(AI_DRAFT_PROBLEMS);
const LOST: ReadonlySet<string> = new Set(LOST_GUARDS);

export interface DraftReviewState {
  checking: boolean;
  checkError: unknown;
  recheck(): Promise<unknown>;
  steps: readonly PreviewStep[] | null;
  /** Workflow được làm gì; null = chưa đọc được YAML. */
  grants: WorkflowGrants | null;
  /** Mỗi lỗi một câu, dùng cả để hiện lẫn để nhờ AI sửa. */
  errors: readonly string[];
  warnings: readonly string[];
  /** Phần của `warnings` nói về bước chắn bị bỏ hay bớt chạy: màn so sánh nhắc lại. */
  lost: readonly string[];
  mapping: MappingState;
  /** Đọc được YAML và không trái luật riêng; lỗi khác thì sửa tay trong ô soạn được. */
  canOpen: boolean;
  run: {
    asked: Record<string, ParamDecl>;
    /** Còn thiếu giá trị người dùng phải nhập. */
    waiting: boolean;
    running: boolean;
    output: DryRunOutput | null;
    error: unknown;
    used: readonly UsedParam[];
    start(typed: Record<string, string>): void;
    retry(): void;
  };
}

export function useDraftReview(projectId: string, draft: AiDraft): DraftReviewState {
  const { t, i18n } = useTranslation('f05');
  const engine = useEngine();
  const text = { yaml: draft.yaml, prompts: [...draft.prompts] };
  const check = useQuery({ ...engineQuery(engine, 'workflow.validate', { ...text, projectId, author: 'ai' }), staleTime: 0 });
  const issues = (check.data?.issues ?? []).map((i) => ({ code: i.code, severity: i.severity, text: `${LOST.has(i.code) ? '' : `${t('dryRun.line', { line: i.line })} `}${toEditorIssue(i18n, i).message}` }));
  const found = issues.filter((i) => i.severity === 'error');
  const steps = check.data?.steps ?? null;
  const mapping = useMapping(projectId, draft, steps);

  const params = check.data?.params ?? {};
  const asked = askedParams(params);
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const waiting = Object.keys(asked).length > 0 && typed === null;
  const filled = fillParams(params, typed ?? {});
  const scenarios = steps === null ? [] : dryRunScenarios(steps, filled.params);
  const enabled = found.length === 0 && !waiting;
  const runs = useQueries({ queries: scenarios.map((scenario) => ({ ...engineQuery(engine, 'workflow.dryRun', { ...text, scenario }), enabled, staleTime: Infinity })) });
  const output = runs[0]?.data ?? null;
  const runError = runs.find((r) => r.isError && !r.isFetching)?.error ?? null;
  // Engine đọc lại bản nháp lúc chạy thử và thấy lỗi mà lần kiểm chưa nói: vẫn là lỗi của bản nháp.
  const invalid = runError !== null && toApiError(runError).reason === 'workflow_invalid' ? [visibleCode(toApiError(runError).message)] : [];
  // Mọi bước đều được cho là đạt, hoặc chỉ một bước trượt một lần, mà vẫn không tới cuối thì là do cách nối các bước.
  const stopped = runs.flatMap(({ data }, i) => {
    if (data === undefined || data.end.state === 'succeeded') return [];
    const [step] = Object.keys(scenarios[i]?.fail ?? {});
    return [step === undefined ? t('aiDraft.run.stopped', { end: endText(t, data) }) : t('aiDraft.run.stoppedAfter', { step: visibleName(step), end: endText(t, data) })];
  });
  return {
    checking: check.isPending,
    checkError: check.isError && !check.isFetching ? check.error : null,
    recheck: () => check.refetch(),
    steps,
    grants: check.data?.grants ?? null,
    errors: [...found.map((i) => i.text), ...invalid, ...stopped, ...mapping.errors],
    mapping,
    warnings: issues.filter((i) => i.severity === 'warning').map((i) => i.text),
    lost: issues.filter((i) => LOST.has(i.code)).map((i) => i.text),
    canOpen: steps !== null && !found.some((i) => AI_ONLY.has(i.code)),
    run: { asked, waiting, running: runs.some((r) => r.isFetching), output, error: invalid.length > 0 ? null : runError, used: filled.used, start: setTyped, retry: () => void Promise.all(runs.map((r) => r.isError && r.refetch())) },
  };
}
