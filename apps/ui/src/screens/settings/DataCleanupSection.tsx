// Settings › Chung › Dọn dữ liệu (F12 R14b, F13 R9; T-12-41): tuỳ chọn xoá nội dung transcript theo số ngày
// (`retention.purgeTranscripts`), số ngày giữ đính kèm (`retention.attachments`, F18 R19), nút "Dọn ngay" → xem trước (`data.cleanupPreview`) → xác nhận → `data.cleanup` chạy nền, tiến
// độ và kết quả qua topic `audit` như màn Audit. Bật tuỳ chọn xoá không xoá gì ngay: chỉ "Dọn ngay" mới xoá.
import { ATTACHMENT_KEEP_DAYS, PURGE_TRANSCRIPT_DAYS, type CleanupKindResult, type RetentionSettings } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraft, type Draft } from '../../shell/drafts.ts';
import { JobStatus } from '../audit/JobStatus.tsx';
import { isBusy, useAuditJob } from '../audit/audit-jobs.ts';
import '../audit/audit.css';
import { useUsageFormats } from '../audit/useUsageFormats.ts';
import { useCleanupFormats } from '../projects/cleanup-format.ts';
import { DataCleanupDialog } from './DataCleanupDialog.tsx';
import { NumberField } from './NumberField.tsx';
import { useUpdateSettings } from './hooks.ts';
import { parseCount } from './limits-model.ts';

type Purge = RetentionSettings['purgeTranscripts'];
const keptDays = (r: RetentionSettings): number => r.attachments?.days ?? ATTACHMENT_KEEP_DAYS.default;

interface DaysFormProps {
  label: string;
  saveLabel: string;
  /** Số ngày đang lưu. */
  saved: number;
  range: { min: number; max: number };
  edits: Draft<string | null>;
  update: ReturnType<typeof useUpdateSettings>;
  onSave(days: number): void;
}

/** Ô số ngày, lưu bằng nút. `edits.value` ≠ null = số đang gõ chưa lưu (màn ngoài chặn "Dọn ngay"); giữ khi đổi danh mục (R25). */
function DaysForm({ label, saveLabel, saved, range: { min, max }, edits, update, onSave }: DaysFormProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const { count } = useUsageFormats();
  const draft = edits.value;
  const days = draft === null ? saved : parseCount(draft);
  const valid = days !== null && days >= min && days <= max;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (draft !== null && valid && !update.isPending) onSave(days);
  }
  return (
    <form noValidate onSubmit={submit}>
      <NumberField
        id={id}
        label={label}
        value={draft ?? String(saved)}
        hint={t('settings.cleanup.daysHint', { min: count(min), max: count(max) })}
        error={valid ? undefined : t('settings.cleanup.daysInvalid', { min: count(min), max: count(max) })}
        onChange={(v) => {
          update.reset();
          edits.set(v === String(saved) ? null : v);
        }}
      />
      <button type="submit" className="sh-btn" disabled={draft === null || !valid || update.isPending}>
        {saveLabel}
      </button>
    </form>
  );
}

type DaysDraft = Draft<string | null>;

/** Bật / tắt xoá transcript lưu ngay; hai số ngày lưu riêng từng ô. */
function RetentionForm({ retention, purgeDays, keepDays }: { retention: RetentionSettings; purgeDays: DaysDraft; keepDays: DaysDraft }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useUpdateSettings();
  const purge = retention.purgeTranscripts;
  // Lỗi hiện qua `update.isError`; số đang gõ giữ nguyên.
  const save = (next: Partial<RetentionSettings>, edits?: DaysDraft) => {
    const typed = edits?.value ?? null;
    void update.mutateAsync({ retention: next }).then(() => edits?.saved(typed), () => undefined);
  };
  const savePurge = (next: Partial<Purge>, edits?: DaysDraft) => save({ purgeTranscripts: { ...purge, ...next } }, edits);
  return (
    <>
      <DaysForm
        label={t('settings.cleanup.keepDays')}
        saveLabel={t('settings.cleanup.saveKeepDays')}
        saved={keptDays(retention)}
        range={ATTACHMENT_KEEP_DAYS}
        edits={keepDays}
        update={update}
        onSave={(days) => save({ attachments: { days } }, keepDays)}
      />
      <label className="st-option">
        <input type="checkbox" checked={purge.enabled} disabled={update.isPending} aria-describedby={`${id}-hint`} onChange={(e) => savePurge({ enabled: e.target.checked })} />
        {t('settings.cleanup.purge')}
      </label>
      <p id={`${id}-hint`} className="st-hint">
        {t('settings.cleanup.purgeHint')}
      </p>
      {purge.enabled && (
        <DaysForm
          label={t('settings.cleanup.days')}
          saveLabel={t('settings.cleanup.saveDays')}
          saved={purge.days}
          range={PURGE_TRANSCRIPT_DAYS}
          edits={purgeDays}
          update={update}
          onSave={(days) => savePurge({ days }, purgeDays)}
        />
      )}
      <p className="st-status" role="status">
        {update.isSuccess ? t('settings.saved') : ''}
      </p>
      {update.isError && (
        <p className="st-error" role="alert">
          {t('settings.saveError', { code: toApiError(update.error).code })}
        </p>
      )}
    </>
  );
}

function CleanupResultList({ kinds }: { kinds: readonly CleanupKindResult[] }) {
  const { t } = useTranslation('f12');
  const { size } = useCleanupFormats();
  const { count } = useUsageFormats();
  const cleaned = kinds.filter((k) => k.items > 0);
  const failed = kinds.reduce((n, k) => n + (k.failed ?? 0), 0);
  const skipped = kinds.reduce((n, k) => n + k.skipped, 0) - failed;
  return (
    <>
      {cleaned.length === 0 && <p>{t('settings.cleanup.doneNothing')}</p>}
      {cleaned.map((k) => (
        <p key={k.kind} className="st-ok">
          <span aria-hidden="true">✓ </span>
          {t(`settings.cleanup.done.${k.kind}`, { n: count(k.items), size: size(k.bytes) })}
        </p>
      ))}
      {failed > 0 && <p className="st-warn">{t('settings.cleanup.unfinished', { n: count(failed) })}</p>}
      {skipped > 0 && <p>{t('settings.cleanup.skipped', { n: count(skipped) })}</p>}
    </>
  );
}

export function DataCleanupSection({ retention }: { retention: RetentionSettings }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const engine = useEngine();
  const button = useRef<HTMLButtonElement>(null);
  const days = useDraft<string | null>('settings/general/purge-days', null);
  const keepDays = useDraft<string | null>('settings/general/attachment-days', null);
  const [open, setOpen] = useState(false);
  const preview = useMutation({ mutationFn: () => engine.call('data.cleanupPreview', {}) });
  const { job, view } = useAuditJob('cleanup');
  const busy = isBusy(view);
  const unsaved = days.value !== null || keepDays.value !== null;

  function ask() {
    if (busy || unsaved) return;
    setOpen(true);
    preview.mutate();
  }
  function confirm(planId: string) {
    setOpen(false);
    void job.start(() => engine.call('data.cleanup', { planId }));
  }
  const failure = (code: string, reason: string | undefined) =>
    reason === 'plan_expired' ? t('settings.cleanup.expired') : code === 'audit_unavailable' ? t('settings.cleanup.noKey') : t('settings.cleanup.failed', { code });

  return (
    <fieldset className="st-group">
      <legend>{t('settings.cleanup.title')}</legend>
      <p className="st-hint">{t('settings.cleanup.hint')}</p>
      <RetentionForm retention={retention} purgeDays={days} keepDays={keepDays} />
      <div>
        <button ref={button} type="button" className="sh-btn" aria-disabled={busy || unsaved} aria-describedby={unsaved ? `${id}-unsaved` : undefined} onClick={ask}>
          {t('settings.cleanup.action')}
        </button>
      </div>
      {unsaved && (
        <p id={`${id}-unsaved`} className="st-hint">
          {t('settings.cleanup.unsaved')}
        </p>
      )}
      <JobStatus kind="cleanup" job={job} view={view} back={button} result={(r) => <CleanupResultList kinds={r.kinds} />} failure={failure} />
      <p className="st-hint">{t('settings.cleanup.elsewhere')}</p>
      <p className="st-hint">{t('settings.cleanup.copies')}</p>
      <DataCleanupDialog
        open={open}
        plan={preview.data ?? null}
        error={preview.isError ? toApiError(preview.error).code : null}
        days={{ transcript_purge: retention.purgeTranscripts.days, attachments: keptDays(retention) }}
        onClose={() => setOpen(false)}
        onConfirm={confirm}
        onReturnFocus={() => button.current?.focus()}
      />
    </fieldset>
  );
}
