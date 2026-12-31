// Kiểm bản đang gõ (F05 R4, R5, R11; T-05-29): ngừng gõ thì hỏi `workflow.validate`, giữ bảng bước đọc được gần nhất, và gợi ý khi gõ.
// Giao diện không tự kiểm YAML (AC-05-06).
import type { ApiOutput, Project } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Completions, EditorIssue } from '../../../components/editor/index.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useLockedProjectId } from '../../../shell/context.tsx';
import { useProjectList } from '../../../shell/screen-project/useScreenProject.ts';
import { completionsFrom } from './completions.ts';
import { toEditorIssue } from './issue-text.ts';
import { promptOfIssue, sentPrompts } from './prompt-files.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';
import type { WorkflowText } from './yaml-text.ts';

/** Chờ ngừng gõ (F05 R4). */
export const CHECK_AFTER_MS = 300;

type Output = ApiOutput<'workflow.validate'>;
type Steps = NonNullable<Output['steps']>;
const NONE: Output['issues'] = [];
const NO_COMPLETIONS: Completions = () => [];

interface Checked {
  /** Chữ mà `issues` nói tới. */
  yaml: string;
  issues: Output['issues'];
  steps: Steps | null;
  /** Tham số và nhãn của các bước `decide`, cùng bản với `steps`. */
  params: NonNullable<Output['params']>;
  labels: NonNullable<Output['labels']>;
  /** `steps`, `params`, `labels` là của bản trước, vì bản vừa kiểm không đọc được các bước. */
  old: boolean;
  error: unknown;
}

/** Hỏi lại khi chữ, prompt hay project đổi, khi thư mục workflow đổi và khi quay lại cửa sổ (file của project có thể vừa sửa). */
function useValidate(text: WorkflowText | null, projectId: string | null): Checked & { retry(): void } {
  const engine = useEngine();
  const [state, setState] = useState<Checked>({ yaml: '', issues: NONE, steps: null, params: {}, labels: {}, old: false, error: null });
  const [round, setRound] = useState(0);
  const again = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => engine.subscribe('workflows', again), [engine, again]);
  useEffect(() => {
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [again]);

  const yaml = text?.yaml;
  const prompts = text?.prompts;
  const last = useRef({ yaml, prompts });
  useEffect(() => {
    if (yaml === undefined || prompts === undefined) return;
    let current = true;
    const ask = async () => {
      try {
        const { issues, steps, params = {}, labels = {} } = await engine.call('workflow.validate', { yaml, prompts: [...prompts], ...(projectId === null ? {} : { projectId }) });
        if (current) setState((was) => (steps === null ? { ...was, yaml, issues, old: true, error: null } : { yaml, issues, steps, params, labels, old: false, error: null }));
      } catch (error) {
        if (current) setState((was) => ({ ...was, error }));
      }
    };
    // Vừa mở, đổi project hay hỏi lại thì không phải chờ.
    const typing = last.current.yaml !== undefined && (last.current.yaml !== yaml || last.current.prompts !== prompts);
    last.current = { yaml, prompts };
    const id = setTimeout(() => void ask(), typing ? CHECK_AFTER_MS : 0);
    // Đã gõ tiếp hay đổi project: câu trả lời của lần này về muộn thì bỏ.
    return () => {
      current = false;
      clearTimeout(id);
    };
  }, [engine, yaml, prompts, projectId, round]);
  return { ...state, retry: again };
}

function useCompletions(projectId: string | null): Completions {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const input = projectId === null ? {} : { projectId };
  const schema = useQuery({ queryKey: ['workflow.schema'], queryFn: () => engine.call('workflow.schema', {}) }).data;
  const roles = useQuery({ queryKey: ['roles.list', input], queryFn: () => engine.call('roles.list', input), staleTime: 0 }).data?.items;
  const required = t('check.required');
  return useMemo(() => (schema === undefined ? NO_COMPLETIONS : completionsFrom({ schema, roles: roles ?? [], required })), [schema, roles, required]);
}

export interface DraftCheck extends Omit<Checked, 'issues' | 'yaml'> {
  /** Đúng chữ và prompt đã gửi đi kiểm, cũng là bộ sẽ gửi khi Lưu; null = chưa đọc xong bản đang soạn. */
  sent: WorkflowText | null;
  issues: readonly EditorIssue[];
  completions: Completions;
  /** Project đang kiểm theo; null = không theo project nào. */
  projectId: string | null;
  projects: readonly Pick<Project, 'id' | 'name'>[];
  setProject(id: string | null): void;
  retry(): void;
}

/** Phần của bản nháp sẽ gửi cho engine; cùng nội dung thì giữ object cũ để không hỏi lại. */
function useSent({ text, disk }: Pick<WorkflowDraftState, 'text' | 'disk'>): WorkflowText | null {
  const key = useMemo(() => (text === null ? null : JSON.stringify({ yaml: text.yaml, prompts: sentPrompts(text, disk) })), [text, disk]);
  return useMemo(() => (key === null ? null : (JSON.parse(key) as WorkflowText)), [key]);
}

/** `screenProjectId`: project của màn, dùng tới khi người dùng chọn riêng ở ô "Kiểm tra theo project". */
export function useDraftCheck(draft: Pick<WorkflowDraftState, 'text' | 'disk'>, screenProjectId: string | null): DraftCheck {
  const { i18n } = useTranslation('f05');
  const [own, setOwn] = useState<string | null | undefined>(undefined);
  const list = useProjectList();
  const locked = useLockedProjectId();
  const wanted = own === undefined ? screenProjectId : own;
  const known = list?.filter((p) => locked === null || p.id === locked);
  const projectId = known === undefined || known.some((p) => p.id === wanted) ? wanted : null;
  const sent = useSent(draft);
  const { yaml, issues, ...rest } = useValidate(sent, projectId);
  const completions = useCompletions(projectId);
  const shown = useMemo(() => issues.map((i) => ({ ...toEditorIssue(i18n, i), file: promptOfIssue(yaml, i) })), [yaml, issues, i18n, i18n.language]);
  return { ...rest, sent, issues: shown, completions, projectId, projects: known ?? (projectId === null ? [] : [{ id: projectId, name: projectId }]), setProject: setOwn };
}
