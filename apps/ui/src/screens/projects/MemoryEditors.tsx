// Ô nhập riêng của tab Memory (T-12-33): chiến lược `retrieval` (active + shadow, gửi nguyên khối) và holdout 0–100 (F15 R52).
import type { MemoryRetrievalConfig } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { Draft } from '../../shell/drafts.ts';
import { STRATEGY_OPTIONS, withCurrent } from './memory-config-model.ts';
import type { MemoryForm } from './useMemoryForm.ts';

export function RetrievalEditor({ draft, saved }: { draft: Draft<MemoryRetrievalConfig>; saved: MemoryRetrievalConfig }) {
  const { t } = useTranslation('f12');
  const { active, shadow } = draft.value;
  const all = [...new Set([...withCurrent(STRATEGY_OPTIONS, saved.active), ...saved.shadow])];
  const pick = (next: string) => draft.set((d) => ({ active: next, shadow: d.shadow.filter((x) => x !== next) }));
  // Giữ thứ tự đang lưu: bỏ chọn rồi chọn lại thì hết "chưa lưu".
  const order = [...new Set([...saved.shadow, ...all])];
  const toggle = (id: string, on: boolean) => draft.set((d) => ({ ...d, shadow: order.filter((x) => (x === id ? on : d.shadow.includes(x))) }));
  return (
    <>
      <select className="sh-input" aria-label={t('projects.memory.active')} value={active} onChange={(e) => pick(e.target.value)}>
        {all.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <div className="pj-edit">
        <span>{t('projects.memory.shadow')}</span>
        {all
          .filter((o) => o !== active)
          .map((o) => (
            <label key={o}>
              <input type="checkbox" checked={shadow.includes(o)} onChange={(e) => toggle(o, e.target.checked)} /> {o}
            </label>
          ))}
      </div>
    </>
  );
}

/** Holdout: số nguyên; ngoài 0–100 do engine báo theo ô. Bật (> 0) → cảnh báo các session đó không có memory (R52). */
export function HoldoutEditor({ form }: { form: MemoryForm }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const draft = form.fields.holdout;
  const n = form.percent;
  const bad = form.showHoldoutBad;
  return (
    <>
      <input
        type="text"
        inputMode="numeric"
        className="sh-input sh-input-number"
        aria-label={t('projects.memory.holdoutInput')}
        value={draft.value}
        aria-invalid={bad || form.invalid('holdout') || undefined}
        aria-describedby={bad ? `${id}-bad` : undefined}
        onChange={(e) => draft.set(e.target.value)}
      />{' '}
      %
      {bad && (
        <p id={`${id}-bad`} className="pj-error" role="alert">
          {t('projects.memory.holdoutNotNumber')}
        </p>
      )}
      {n !== null && n > 0 && (
        <p className="pj-warn" role="status">
          {t('projects.memory.holdoutWarn', { n })}
        </p>
      )}
    </>
  );
}
