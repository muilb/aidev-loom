// Một hàng cấu hình memory của project (F12 R3b, F15 R14; T-12-33, T-12-56): ô nhập, nguồn của giá trị đang dùng, nút bỏ ghi
// đè của ô. Lỗi `invalid_input` có `fieldErrors` ở `settings.memory.<khoá>` hiện ngay tại hàng.
import type { MemoryConfigOutput } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Draft } from '../../shell/drafts.ts';
import { fileHas, memorySource, type MemoryKey } from './memory-config-model.ts';
import type { MemoryForm } from './useMemoryForm.ts';

interface FieldProps {
  form: MemoryForm;
  cfg: MemoryConfigOutput;
  field: MemoryKey;
  label: string;
  children: ReactNode;
}

export function MemoryField({ form, cfg, field, label, children }: FieldProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const source = memorySource(cfg, field);
  return (
    <div className="pj-field" role="group" aria-labelledby={id}>
      <span id={id}>{label}</span>
      <div>
        {children}
        {form.invalid(field) && (
          <p className="pj-error" role="alert">
            {t('projects.memory.invalid')}
          </p>
        )}
        <p className="sh-hint">
          <span className="pj-mem-source">{t(`projects.memory.source.${source}`)}</span>{' '}
          {source === 'local' && (
            <button type="button" className="sh-btn" disabled={form.pending} onClick={() => form.resetKey(field)}>
              {t(fileHas(cfg, field) ? 'projects.memory.resetToFile' : 'projects.memory.resetToDefault')}
            </button>
          )}
        </p>
      </div>
    </div>
  );
}

/** Chọn một giá trị; chưa sửa thì hiện giá trị đang dùng. */
export function SelectEditor({ draft, options, label, format }: { draft: Draft<string>; options: readonly string[]; label: string; format?: (v: string) => string }) {
  return (
    <select className="sh-input" aria-label={label} value={draft.value} onChange={(e) => draft.set(e.target.value)}>
      {options.map((o) => (
        <option key={o} value={o}>
          {format ? format(o) : o}
        </option>
      ))}
    </select>
  );
}
