// Ô chọn người phụ trách và ô chọn cỡ của màn Lập sprint (F17 R36; T-17-79), dùng cho từng thẻ và cho nhiều thẻ một lần.
import type { BoardSnapshot, CardSize } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useCardOptions, type Option } from '../useCardOptions.ts';

/** Để nguyên mục này của các thẻ đang chọn; chỉ có ở ô gán nhiều thẻ. */
export const KEEP = 'keep';
export type Keep = typeof KEEP;

interface ChoiceProps<V> {
  label: string;
  className?: string;
  value: V;
  onChange(value: V): void;
}

function Select({ label, className = '', value, options, onChange }: ChoiceProps<string> & { options: readonly Option[] }) {
  return (
    <select className={`sh-input ${className}`} aria-label={label} title={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

export function AssigneeSelect<V extends string | null>({ members, keep, value, onChange, ...rest }: ChoiceProps<V> & { members: BoardSnapshot['members']; keep?: string }) {
  const { t } = useTranslation('f17');
  const { assigneeId } = useCardOptions(members);
  const known = keep === undefined ? assigneeId : [[KEEP, keep] as const, ...assigneeId];
  // Người đã rời trạm vẫn đang ghi trên thẻ.
  const options = known.some(([v]) => v === (value ?? '')) ? known : [...known, [value ?? '', t('log.formerMember')] as const];
  return <Select {...rest} options={options} value={value ?? ''} onChange={(v) => onChange((v || null) as V)} />;
}

export function SizeSelect<V extends CardSize | Keep | null>({ keep, value, onChange, ...rest }: ChoiceProps<V> & { keep?: string }) {
  const { size } = useCardOptions([]);
  return <Select {...rest} options={keep === undefined ? size : [[KEEP, keep], ...size]} value={value ?? ''} onChange={(v) => onChange((v || null) as V)} />;
}
