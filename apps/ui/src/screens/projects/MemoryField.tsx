// Một ô cấu hình memory của project (F12 R3b, F15 R14; T-12-33): giá trị hiệu lực + nguồn, ô đặt ghi đè trên máy, nút bỏ ghi
// đè của ô. Ghi bằng merge-patch `project.update({settings: {memory: {<khoá>: giá trị | null}}})`; lỗi `invalid_input` có
// `fieldErrors` ở `settings.memory.<khoá>` hiện ngay tại ô. Lưu xong `useProjectCommand` làm mới `memory.config`.
import type { ProjectMemorySettings } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useDraft, useDraftStore } from '../../shell/drafts.ts';
import { useProjectCommand } from './hooks.ts';
import { memoryFieldError, type MemoryKey, type MemorySource } from './memory-config-model.ts';

/** Lỗi lưu hiện ở ô (`MemoryField`); nơi gọi chỉ cần biết để giữ bản nháp. */
export type SaveMemory<K extends MemoryKey> = (value: NonNullable<ProjectMemorySettings[K]>) => Promise<unknown>;
/** Khoá bản nháp của một ô (R25). */
export const memoryDraftKey = (projectId: string, field: MemoryKey) => `projects/${projectId}/memory/${field}`;

interface FieldProps<K extends MemoryKey> {
  projectId: string;
  field: K;
  label: string;
  /** Giá trị hiệu lực đã định dạng. */
  shown: string;
  source: MemorySource;
  /** Bỏ ghi đè thì về giá trị trong `.aidev/memory.yaml` (thay vì mặc định). */
  fromFile: boolean;
  editor: (save: SaveMemory<K>, pending: boolean, draftKey: string) => ReactNode;
  children?: ReactNode;
}

export function MemoryField<K extends MemoryKey>({ projectId, field, label, shown, source, fromFile, editor, children }: FieldProps<K>) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const drafts = useDraftStore();
  const draftKey = memoryDraftKey(projectId, field);
  const send = (value: ProjectMemorySettings[K] | null) => update.mutateAsync({ projectId, settings: { memory: { [field]: value } } });
  const err = update.isError ? toApiError(update.error) : null;
  const atField = memoryFieldError(err, field);
  return (
    <div className="pj-mem-field" role="group" aria-labelledby={`${id}-l`}>
      <span id={`${id}-l`} className="pj-mem-label">
        {label}
      </span>
      <span className="pj-mem-value">{shown}</span>
      <span className="pj-hint">{t(`projects.memory.source.${source}`)}</span>
      <div className="pj-edit">
        {editor((v) => send(v), update.isPending, draftKey)}
        {source === 'local' && (
          <button type="button" disabled={update.isPending} onClick={() => void send(null).then(() => drafts.clear(draftKey), () => undefined)}>
            {t(fromFile ? 'projects.memory.resetToFile' : 'projects.memory.resetToDefault')}
          </button>
        )}
      </div>
      {children}
      {err && (
        <p className="pj-error pj-line" role="alert">
          {atField ? t('projects.memory.invalid') : t('projects.saveError', { code: err.code })}
        </p>
      )}
    </div>
  );
}

/** Chọn một giá trị rồi bấm Lưu; chưa sửa thì hiện giá trị hiệu lực. */
export function SelectEditor({ draftKey, value, options, label, format, onSave, pending }: {
  draftKey: string;
  value: string;
  options: readonly string[];
  label: string;
  format?: (v: string) => string;
  onSave: (v: string) => Promise<unknown>;
  pending: boolean;
}) {
  const { t } = useTranslation('f12');
  const draft = useDraft(draftKey, value);
  return (
    <>
      <select aria-label={label} value={draft.value} onChange={(e) => draft.set(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {format ? format(o) : o}
          </option>
        ))}
      </select>
      <button type="button" disabled={pending} onClick={() => void onSave(draft.value).then(() => draft.saved(draft.value), () => undefined)}>
        {t('projects.save')}
      </button>
    </>
  );
}
