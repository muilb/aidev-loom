// Hộp "Dọn ngay" (F12 R14b, F13 R9; T-12-41, AC-12-34): mở ra thì gọi `data.cleanupPreview`, hiện số mục và dung lượng theo loại;
// chỉ khi bấm xác nhận mới trả `planId` cho màn gọi `data.cleanup`. Nút Huỷ nhận focus sẵn, Enter / Esc không dọn gì.
import type { CleanupPlan } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { useCleanupFormats } from '../projects/cleanup-format.ts';
import { useUsageFormats } from '../audit/useUsageFormats.ts';

/** Bảng ba loại: luôn đủ ba dòng để thấy cả loại không có gì. */
function PlanTable({ plan, days }: { plan: CleanupPlan; days: number }) {
  const { t } = useTranslation('f12');
  const { size } = useCleanupFormats();
  const { count } = useUsageFormats();
  return (
    <div className="st-table-wrap">
      <table className="st-table">
        <thead>
          <tr>
            <th scope="col">{t('settings.cleanup.col.kind')}</th>
            <th scope="col">{t('settings.cleanup.col.items')}</th>
            <th scope="col">{t('settings.cleanup.col.size')}</th>
          </tr>
        </thead>
        <tbody>
          {plan.kinds.map((k) => (
            <tr key={k.kind}>
              <th scope="row">{t(`settings.cleanup.kind.${k.kind}`, { days })}</th>
              <td>{count(k.items)}</td>
              <td>{size(k.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface DataCleanupDialogProps {
  open: boolean;
  /** Bản xem trước; `null` = đang tính. */
  plan: CleanupPlan | null;
  /** Mã lỗi khi không xem trước được. */
  error: string | null;
  /** Số ngày xoá thân transcript đang lưu. */
  days: number;
  onClose(): void;
  onConfirm(planId: string): void;
  /** Đóng hộp → trả focus về nút "Dọn ngay". */
  onReturnFocus(): void;
}

export function DataCleanupDialog({ open, plan, error, days, onClose, onConfirm, onReturnFocus }: DataCleanupDialogProps) {
  const { t } = useTranslation('f12');
  const { count } = useUsageFormats();
  const items = plan?.kinds.reduce((n, k) => n + k.items, 0) ?? 0;
  const deletes = plan?.kinds.some((k) => k.kind !== 'transcript_gzip' && k.items > 0) ?? false;
  return (
    <AlertDialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="st-overlay" />
        <AlertDialog.Content
          className="st-dialog"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            onReturnFocus();
          }}
        >
          <AlertDialog.Title>{t('settings.cleanup.previewTitle')}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div>
              {error !== null ? (
                <p className="st-error" role="alert">
                  {t('settings.cleanup.previewError', { code: error })}
                </p>
              ) : plan === null ? (
                <p role="status">{t('settings.cleanup.measuring')}</p>
              ) : items === 0 ? (
                <p role="status">{t('settings.cleanup.nothing')}</p>
              ) : (
                <>
                  <PlanTable plan={plan} days={days} />
                  <p className="st-hint">{t('settings.cleanup.gzipSize')}</p>
                  {deletes && <p className="st-warn">{t('settings.cleanup.irreversible')}</p>}
                </>
              )}
            </div>
          </AlertDialog.Description>
          <div className="st-actions">
            <AlertDialog.Cancel asChild>
              <button type="button">{t(items > 0 ? 'settings.cleanup.cancel' : 'settings.cleanup.close')}</button>
            </AlertDialog.Cancel>
            {plan !== null && items > 0 && (
              <AlertDialog.Action asChild>
                <button type="button" className="st-danger" onClick={() => onConfirm(plan.planId)}>
                  {t('settings.cleanup.confirm', { n: count(items) })}
                </button>
              </AlertDialog.Action>
            )}
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
