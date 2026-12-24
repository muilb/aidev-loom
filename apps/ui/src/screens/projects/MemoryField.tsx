// Một ô cấu hình memory của project (F12 R3b, F15 R14; T-12-33): giá trị hiệu lực + nguồn, ô đặt ghi đè trên máy, nút bỏ ghi
// đè của ô. Ghi bằng merge-patch `project.update({settings: {memory: {<khoá>: giá trị | null}}})`; lỗi `invalid_input` có
// `fieldErrors` ở `settings.memory.<khoá>` hiện ngay tại ô. Lưu xong `useProjectCommand` làm mới `memory.config`.
import type { ProjectMemorySettings } from '@aidev/contracts';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand } from './hooks.ts';
import { memoryFieldError, type MemoryKey, type MemorySource } from './memory-config-model.ts';

export type SaveMemory<K extends MemoryKey> = (value: NonNullable<ProjectMemorySettings[K]>) => void;

interface FieldProps<K extends MemoryKey> {
  projectId: string;
  field: K;
  label: string;
  /** Giá trị hiệu lực đã định dạng. */
  shown: string;
  source: MemorySource;
  /** Bỏ ghi đè thì về giá trị trong `.aidev/memory.yaml` (thay vì mặc định). */
  fromFile: boolean;
  editor: (save: SaveMemory<K>, pending: boolean) => ReactNode;
  children?: ReactNode;
}

export function MemoryField<K extends MemoryKey>({ projectId, field, label, shown, source, fromFile, editor, children }: FieldProps<K>) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const send = (value: ProjectMemorySettings[K] | null) => update.mutate({ projectId, settings: { memory: { [field]: value } } });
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
        {editor((v) => send(v), update.isPending)}
        {source === 'local' && (
          <button type="button" disabled={update.isPending} onClick={() => send(null)}>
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

/** Chọn một giá trị rồi bấm Lưu; nháp khởi tạo từ giá trị hiệu lực (ô được dựng lại khi giá trị đọc lại đổi). */
export function SelectEditor({ value, options, label, format, onSave, pending }: {
  value: string;
  options: readonly string[];
  label: string;
  format?: (v: string) => string;
  onSave: (v: string) => void;
  pending: boolean;
}) {
  const { t } = useTranslation('f12');
  const [draft, setDraft] = useState(value);
  return (
    <>
      <select aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {format ? format(o) : o}
          </option>
        ))}
      </select>
      <button type="button" disabled={pending} onClick={() => onSave(draft)}>
        {t('projects.save')}
      </button>
    </>
  );
}
