// Tuỳ chọn riêng của reviewer ở Settings › Agent (F12 R6b; T-12-34): `diversity` (`model` mặc định | `provider` | `none`) và
// `onUnavailable` (`fail` mặc định | `next`). Đặt `none` phải xác nhận: reviewer có thể trùng model với implementer.
// Đổi là lưu ngay (merge-patch vai trò reviewer, giữ chuỗi đang dùng); huỷ hộp xác nhận thì không gửi gì.
// Vai trò tuỳ chỉnh (R6c; T-12-35), `implementer` và `planner` (T-12-51) dùng lại: `diversity` chỉ hiện khi base là `reviewer`
// (`showDiversity`), `onUnavailable` luôn có.
import type { RoleAssignment } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

type Diversity = NonNullable<RoleAssignment['diversity']>;
type OnUnavailable = NonNullable<RoleAssignment['onUnavailable']>;
export type ReviewerPatch = Pick<RoleAssignment, 'diversity' | 'onUnavailable'>;

const DIVERSITY: readonly Diversity[] = ['model', 'provider', 'none'];
const ON_UNAVAILABLE: readonly OnUnavailable[] = ['fail', 'next'];

export function ReviewerOptions({ assignment, saving, onSave, showDiversity = true }: { assignment: Pick<RoleAssignment, 'diversity' | 'onUnavailable'>; saving: boolean; onSave(patch: ReviewerPatch): void; showDiversity?: boolean }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const diversity = assignment.diversity ?? 'model';
  const onUnavailable = assignment.onUnavailable ?? 'fail';
  const [confirming, setConfirming] = useState(false);
  const pickDiversity = (value: Diversity) => (value === 'none' ? setConfirming(true) : onSave({ diversity: value }));
  return (
    <div className="st-reviewer">
      {showDiversity && (
        <>
          <p>
            <label htmlFor={`${id}-diversity`}>{t('agentSettings.reviewer.diversity')}</label>{' '}
            <select className="sh-input" id={`${id}-diversity`} value={diversity} disabled={saving} onChange={(e) => pickDiversity(e.target.value as Diversity)}>
              {DIVERSITY.map((d) => (
                <option key={d} value={d}>
                  {t(`agentSettings.reviewer.diversityValue.${d}`)}
                </option>
              ))}
            </select>
          </p>
          {diversity === 'none' && <p className="st-warn">{t('agentSettings.reviewer.noneActive')}</p>}
        </>
      )}
      <p>
        <label htmlFor={`${id}-unavailable`}>{t('agentSettings.reviewer.onUnavailable')}</label>{' '}
        <select className="sh-input" id={`${id}-unavailable`} value={onUnavailable} disabled={saving} onChange={(e) => onSave({ onUnavailable: e.target.value as OnUnavailable })}>
          {ON_UNAVAILABLE.map((o) => (
            <option key={o} value={o}>
              {t(`agentSettings.reviewer.onUnavailableValue.${o}`)}
            </option>
          ))}
        </select>
      </p>
      <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="st-overlay" />
          <AlertDialog.Content className="st-dialog">
            <AlertDialog.Title>{t('agentSettings.reviewer.noneTitle')}</AlertDialog.Title>
            <AlertDialog.Description>{t('agentSettings.reviewer.noneWarning')}</AlertDialog.Description>
            <div className="st-actions">
              <AlertDialog.Cancel asChild>
                <button type="button">{t('agentSettings.cancel')}</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button type="button" className="st-primary" onClick={() => onSave({ diversity: 'none' })}>
                  {t('agentSettings.reviewer.noneConfirm')}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
