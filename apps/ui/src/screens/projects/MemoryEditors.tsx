// Ô nhập riêng của tab Memory (T-12-33): chiến lược `retrieval` (active + shadow, gửi nguyên khối) và holdout 0–100 (F15 R52).
import type { MemoryRetrievalConfig } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseHoldout, STRATEGY_OPTIONS, withCurrent } from './memory-config-model.ts';

export function RetrievalEditor({ value, onSave, pending }: { value: MemoryRetrievalConfig; onSave: (v: MemoryRetrievalConfig) => void; pending: boolean }) {
  const { t } = useTranslation('f12');
  const [active, setActive] = useState(value.active);
  const [shadow, setShadow] = useState(value.shadow);
  const all = [...new Set([...withCurrent(STRATEGY_OPTIONS, value.active), ...value.shadow])];
  const pick = (next: string) => {
    setActive(next);
    setShadow((s) => s.filter((x) => x !== next));
  };
  const toggle = (id: string, on: boolean) => setShadow((s) => (on ? [...s, id] : s.filter((x) => x !== id)));
  return (
    <>
      <select aria-label={t('projects.memory.active')} value={active} onChange={(e) => pick(e.target.value)}>
        {all.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <span>{t('projects.memory.shadow')}</span>
      {all
        .filter((o) => o !== active)
        .map((o) => (
          <label key={o}>
            <input type="checkbox" checked={shadow.includes(o)} onChange={(e) => toggle(o, e.target.checked)} /> {o}
          </label>
        ))}
      <button type="button" disabled={pending} onClick={() => onSave({ active, shadow })}>
        {t('projects.save')}
      </button>
    </>
  );
}

/** Holdout: số nguyên; ngoài 0–100 do engine báo theo ô. Bật (> 0) → cảnh báo các session đó không có memory (R52). */
export function HoldoutEditor({ value, onSave, pending }: { value: number; onSave: (v: number) => void; pending: boolean }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);
  const n = parseHoldout(text);
  return (
    <>
      <input
        id={`${id}-h`}
        type="text"
        inputMode="numeric"
        aria-label={t('projects.memory.holdoutInput')}
        value={text}
        size={4}
        aria-invalid={bad || undefined}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
      />
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (n === null) setBad(true);
          else onSave(n);
        }}
      >
        {t('projects.save')}
      </button>
      {bad && (
        <span className="pj-error" role="alert">
          {t('projects.memory.holdoutNotNumber')}
        </span>
      )}
      {n !== null && n > 0 && (
        <span className="pj-warn" role="status">
          {t('projects.memory.holdoutWarn', { n })}
        </span>
      )}
    </>
  );
}
