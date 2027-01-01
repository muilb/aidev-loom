// Settings › Giới hạn (F12 R8, R9; T-12-36): số session / lượt agent chạy song song kèm số liệu từng provider, budget
// (`BudgetLimits`), token đã dùng theo loại (`TokenUsage`). Số lượt đang chạy / đang chờ theo topic `slots`, không poll.
import { SCHEDULER_LIMITS, type ProviderStatus, type SettingsView, type SlotsTopicEvent } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveBar } from '../../components/SaveBar.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';
import { toApiError } from '../../engine/transport.ts';
import { whileOpen } from '../../engine/while-open.ts';
import { editField, useDraft } from '../../shell/drafts.ts';
import { useCoalescedTopic } from '../../shell/status/useCoalescedTopic.ts';
import { Columns } from './Columns.tsx';
import { BudgetLimits } from './BudgetLimits.tsx';
import { useUpdateSettings } from './hooks.ts';
import { checkSlots, slotValue, type SlotDraft, type SlotKey } from './limits-model.ts';
import { NumberField } from './NumberField.tsx';
import { useProviderText } from './ProviderList.tsx';
import { TokenUsage } from './TokenUsage.tsx';

const NO_EDITS: SlotDraft = {};
const keepLatest = (_s: SlotsTopicEvent | null, e: SlotsTopicEvent): SlotsTopicEvent => e;

/** `providers.status` + số lượt mới nhất từ topic `slots`. Provider vừa bị 429 → đọc lại để có số lần trong 24 giờ. */
function useProviderLoad() {
  const engine = useEngine();
  const qc = useQueryClient();
  const live = useCoalescedTopic('slots', null, keepLatest);
  const status = useQuery({ queryKey: ['providers.status', {}], ...whileOpen(() => engine.call('providers.status', {})) });
  const limitedAt = (live?.providers ?? []).map((p) => p.rateLimitedUntil ?? '').join();
  useEffect(() => {
    if (/\d/.test(limitedAt)) void reread(qc, ['providers.status']);
  }, [qc, limitedAt]);
  const turns = (p: ProviderStatus) => live?.providers.find((x) => x.provider === p.manifest.id) ?? p.turns;
  return { status, turns };
}

function ParallelLimits({ limits }: { limits: SettingsView['limits'] }) {
  const { t } = useTranslation('f12');
  const ids = useId();
  const text = useProviderText();
  const qc = useQueryClient();
  const update = useUpdateSettings();
  const { status, turns } = useProviderLoad();
  const edits = useDraft<SlotDraft>('settings/limits/parallel', NO_EDITS);
  const draft = edits.value;
  const { invalid, patch } = checkSlots(draft, limits);
  const { min, max } = SCHEDULER_LIMITS;
  const blocked = invalid.size > 0 || !patch || update.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    const done = () => {
      edits.saved(draft);
      void qc.invalidateQueries({ queryKey: ['providers.status'] });
    };
    // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
    update.mutateAsync({ limits: patch }).then(done, () => undefined);
  }
  const field = (key: SlotKey, label: string) => (
    <NumberField
      id={`${ids}-${key}`}
      label={label}
      value={draft[key] ?? String(slotValue(limits, key))}
      hint={t('limits.parallel.range', { min, max })}
      error={invalid.has(key) ? t('limits.parallel.rangeError', { min, max }) : undefined}
      onChange={(v) => {
        update.reset();
        edits.set((d) => editField(d, key, v, String(slotValue(limits, key))));
      }}
    />
  );
  return (
    <form className="st-group" noValidate aria-labelledby={`${ids}-title`} onSubmit={submit}>
      <h3 id={`${ids}-title`}>{t('limits.parallel.title')}</h3>
      {field('maxParallel', t('limits.parallel.maxParallel'))}
      {field('maxPerProject', t('limits.parallel.maxPerProject'))}
      {status.isPending && <p role="status">{t('common:status.loading')}</p>}
      {status.isError && <p className="st-error">{t('limits.parallel.providersError', { code: toApiError(status.error).code })}</p>}
      {status.data?.items.map((p) => (
        <div key={p.manifest.id}>
          {field(`provider:${p.manifest.id}`, t('limits.parallel.maxConcurrent', { provider: text(p.manifest.displayName, p.manifest.id) }))}
          <p className="st-hint">{t('limits.parallel.stats', { running: turns(p).running, waiting: turns(p).waiting, limited: p.rateLimited24h })}</p>
        </div>
      ))}
      <SaveBar
        changes={Object.keys(draft).length}
        saving={update.isPending}
        valid={!blocked}
        onUndo={() => {
          update.reset();
          edits.reset();
        }}
      >
        {update.isError ? <span className="st-error">{t('settings.saveError', { code: toApiError(update.error).code })}</span> : update.isSuccess && <span className="st-hint">{t('settings.saved')}</span>}
      </SaveBar>
    </form>
  );
}

export function LimitsSettings({ view }: { view: Pick<SettingsView, 'limits' | 'budget'> }) {
  return (
    <Columns
      left={
        <>
          <ParallelLimits limits={view.limits} />
          <TokenUsage />
        </>
      }
      right={<BudgetLimits budget={view.budget} />}
    />
  );
}
