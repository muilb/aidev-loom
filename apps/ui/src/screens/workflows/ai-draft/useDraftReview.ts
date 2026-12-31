// Kiểm bản nháp do AI viết (F05 R12; T-05-46): `workflow.validate` theo project của chat, luật riêng cho bản AI viết, rồi `workflow.dryRun`.
// Chỉ hỏi engine, không ghi gì. Giao diện không tự đọc YAML (AC-05-06).
import type { DryRunOutput, ParamDecl, PreviewStep, WorkflowPromptDraft } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import { endText } from '../dry-run/RunResult.tsx';
import { toEditorIssue } from '../editor/issue-text.ts';
import { askedParams, fillParams, type UsedParam } from './sample-params.ts';

/** Khối AI trả về, đã đúng khuôn. */
export interface AiDraft {
  yaml: string;
  prompts: readonly WorkflowPromptDraft[];
  /** Bước → lý do, chữ của AI. */
  reasons: ReadonlyMap<string, string>;
}

/** Phần tính từ YAML mà `workflow.validate` chưa trả: đến cùng khai báo của T-05-43. */
export interface AiDraftRules {
  /** Luật riêng bị trái, đã thành câu. Có một điều là không mở được trong ô soạn. */
  problems: readonly string[];
  /** Bước có quyền sửa file; null = chưa biết. */
  writes: readonly string[] | null;
}

export interface DraftReviewState {
  checking: boolean;
  checkError: unknown;
  recheck(): void;
  steps: readonly PreviewStep[] | null;
  /** Mỗi lỗi một câu, dùng cả để hiện lẫn để nhờ AI sửa. */
  errors: readonly string[];
  warnings: readonly string[];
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

export function useDraftReview(projectId: string, draft: AiDraft, rules: AiDraftRules): DraftReviewState {
  const { t, i18n } = useTranslation('f05');
  const engine = useEngine();
  const text = { yaml: draft.yaml, prompts: [...draft.prompts] };
  const check = useQuery({ ...engineQuery(engine, 'workflow.validate', { ...text, projectId }), staleTime: 0 });
  const issues = (check.data?.issues ?? []).map((i) => ({ severity: i.severity, text: `${t('dryRun.line', { line: i.line })} ${toEditorIssue(i18n, i).message}` }));
  const found = [...rules.problems, ...issues.filter((i) => i.severity === 'error').map((i) => i.text)];
  const steps = check.data?.steps ?? null;

  const params = check.data?.params ?? {};
  const asked = askedParams(params);
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const waiting = Object.keys(asked).length > 0 && typed === null;
  const filled = fillParams(params, typed ?? {});
  const run = useQuery({
    ...engineQuery(engine, 'workflow.dryRun', { ...text, scenario: { params: filled.params } }),
    enabled: steps !== null && found.length === 0 && !waiting,
    staleTime: Infinity,
  });
  const output = run.data ?? null;
  const runError = run.isError && !run.isFetching ? run.error : null;
  // Engine đọc lại bản nháp lúc chạy thử và thấy lỗi mà lần kiểm chưa nói: vẫn là lỗi của bản nháp.
  const invalid = runError !== null && toApiError(runError).reason === 'workflow_invalid' ? [visibleCode(toApiError(runError).message)] : [];
  // Mọi bước đều được cho là đạt mà vẫn không tới cuối thì là do cách nối các bước.
  const stopped = output !== null && output.end.state !== 'succeeded' ? [t('aiDraft.run.stopped', { end: endText(t, output) })] : [];
  return {
    checking: check.isPending,
    checkError: check.isError && !check.isFetching ? check.error : null,
    recheck: () => void check.refetch(),
    steps,
    errors: [...found, ...invalid, ...stopped],
    warnings: issues.filter((i) => i.severity === 'warning').map((i) => i.text),
    canOpen: steps !== null && rules.problems.length === 0,
    run: { asked, waiting, running: run.isFetching, output, error: invalid.length > 0 ? null : runError, used: filled.used, start: setTyped, retry: () => void run.refetch() },
  };
}
