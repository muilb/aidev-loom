// Base và cấu hình nhóm trong Xem trước (F02 R6, R7, T-02-09): dòng `origin/main @ <sha> (fetch N phút trước)`, chọn
// base local, nhãn "cấu hình khác bản nhóm", ràng buộc nhóm đang áp, cảnh báo không chặn. Chưa có query liệt kê branch
// local → ô nhập tên; branch không có thì `workflow.preview` trả `not_found` và lỗi hiện tại ô (Q2-F02-1 phương án b).
import type { ApiError, PreviewBase, Project, SessionBase, TeamRestrict, WorkflowPreview } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useDebounced } from '../../screens/sessions/tree/useSessionTree.ts';
import { relativeAgo } from '../../shell/status/format.ts';
import { useDraftState, type Draft } from './draft.ts';

/** Chờ người dùng ngừng gõ tên branch trước khi hỏi Xem trước (ms). */
export const BASE_DEBOUNCE_MS = 300;

export type BaseError = 'required' | 'notFound' | 'invalid';

/** Tên base mặc định của project: `origin/<branch base>`, repo không có remote → branch base ở máy. */
export function defaultBaseRef(project: Pick<Project, 'remote' | 'baseBranch'>): string | null {
  if (project.baseBranch === null) return null;
  return project.remote === null ? project.baseBranch : `origin/${project.baseBranch}`;
}

interface BaseDraft {
  local: boolean;
  branch?: string;
}

/**
 * Lựa chọn base theo từng project. `project` null (không có project, hoặc workflow không có worktree) → không có base.
 * `applied` = giá trị gửi engine (vắng = mặc định); `settling` = tên branch vừa gõ chưa tới Xem trước.
 */
export function useBaseDraft(project: Project | null, store: Draft) {
  const [byProject, setByProject] = useDraftState<Record<string, BaseDraft>>(store, 'base', {});
  const id = project?.id ?? '';
  const draft = byProject[id] ?? { local: false };
  const text = draft.branch ?? project?.baseBranch ?? '';
  const local = project !== null && draft.local;
  const key = local ? text.trim() : '';
  const settled = useDebounced(`${id}|${key}`, BASE_DEBOUNCE_MS);
  const known = settled.startsWith(`${id}|`) ? settled.slice(id.length + 1) : '';
  const applied: SessionBase | undefined = key === '' || known === '' ? undefined : { kind: 'local', branch: known };
  return {
    local,
    text,
    applied,
    settling: key !== '' && known !== key,
    set: (patch: Partial<BaseDraft>) => setByProject((s) => ({ ...s, [id]: { ...draft, ...patch } })),
  };
}
export type BaseChoice = ReturnType<typeof useBaseDraft>;

/** Lỗi của ô branch local: để trống, không có branch, tên sai (hai lỗi sau do `workflow.preview` trả). */
export function baseError(choice: Pick<BaseChoice, 'local' | 'text' | 'settling'>, error: ApiError | null): BaseError | undefined {
  if (!choice.local) return undefined;
  if (choice.text.trim() === '') return 'required';
  if (choice.settling || !error) return undefined;
  if (error.reason === 'branch_not_found') return 'notFound';
  return error.fieldErrors?.['base.branch'] === undefined ? undefined : 'invalid';
}

/** Xem trước đang hiện (dữ liệu giữ tạm lúc nạp lại) có phải của base đang chọn không. */
export function showsBase(preview: Pick<WorkflowPreview, 'base'>, project: Project, applied: SessionBase | undefined): boolean {
  return (preview.base?.ref ?? null) === (applied ? applied.branch : defaultBaseRef(project));
}

function BaseLine({ base, fallback }: { base: PreviewBase | null; fallback: string | null }) {
  const { t, i18n } = useTranslation('f02');
  if (base === null) return <p className="ns-hint">{fallback === null ? t('base.none') : t('base.notFetched', { ref: fallback })}</p>;
  const sha = base.sha.slice(0, 7);
  return (
    <p>
      <code>
        {base.ref} @ {sha}
      </code>
      {base.fetchedAt !== null && <span className="ns-hint"> {t('base.fetched', { ago: relativeAgo(base.fetchedAt, Date.now(), i18n.language) })}</span>}
      {base.configDiffersFromTeam && <span className="ns-badge">{t('base.differs')}</span>}
    </p>
  );
}

export interface BaseFieldProps {
  id: string;
  project: Project;
  choice: BaseChoice;
  error: BaseError | undefined;
  /** null = đang nạp Xem trước của base này. */
  preview: WorkflowPreview | null;
}

/** Chọn base: mặc định (bản nhóm) hoặc branch local. Ở ngoài phần dữ liệu để vẫn sửa được khi Xem trước báo lỗi. */
export function BaseField({ id, project, choice, error, preview }: BaseFieldProps) {
  const { t } = useTranslation('f02');
  const ref = defaultBaseRef(project);
  return (
    <fieldset className="ns-base">
      <legend>{t('base.label')}</legend>
      <label>
        <input type="radio" name={`${id}-kind`} checked={!choice.local} onChange={() => choice.set({ local: false })} /> {ref === null ? t('base.default') : t('base.defaultRef', { ref })}
      </label>
      <label>
        <input type="radio" name={`${id}-kind`} checked={choice.local} onChange={() => choice.set({ local: true })} /> {t('base.local')}
      </label>
      {choice.local && (
        <span className="ns-field">
          <input
            className="sh-input"
            type="text"
            aria-label={t('base.branch')}
            value={choice.text}
            maxLength={255}
            spellCheck={false}
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : `${id}-error`}
            onChange={(e) => choice.set({ branch: e.target.value })}
          />
          {error !== undefined && (
            <span id={`${id}-error`} className="ns-error">
              {t(`base.error.${error}`, { branch: choice.text.trim() })}
            </span>
          )}
        </span>
      )}
      {error === undefined && (preview === null ? <p role="status">{t('common:status.loading')}</p> : <BaseLine base={preview.base} fallback={ref} />)}
    </fieldset>
  );
}

/** Cảnh báo về base (R7); lưu ý kèm chi tiết của engine (`WorkflowPreview.notices`) ở `PreviewPanel`. */
export type BaseNotice = 'stale' | 'aidevUncommitted';

/** Cảnh báo không chặn (R7). */
export function previewNotices(p: Pick<WorkflowPreview, 'base' | 'warnings'>): BaseNotice[] {
  return [...(p.base?.stale ? (['stale'] as const) : []), ...(p.warnings.includes('aidev_uncommitted') ? (['aidevUncommitted'] as const) : [])];
}

/** Ràng buộc nhóm đang áp (02 §12.1); không mục nào → "không có". */
export function TeamRules({ restrict }: { restrict: TeamRestrict }) {
  const { t } = useTranslation('f02');
  const rules: string[] = [];
  if (restrict.decisions === 'deny') rules.push(t('team.decisions'));
  if (restrict.providers) rules.push(restrict.providers.length === 0 ? t('team.noProviders') : t('team.providers', { list: restrict.providers.join(', ') }));
  if (restrict.minReadScope === 'worktree') rules.push(t('team.minReadScope'));
  if (restrict.allowUnscopedProviders === false) rules.push(t('team.allowUnscopedProviders'));
  if (restrict.memoryProposals === 'deny') rules.push(t('team.memoryProposals'));
  if (rules.length === 0) return <>{t('team.none')}</>;
  return (
    <ul>
      {rules.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}
