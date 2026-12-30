// "Kiểm tra model" (F12 R6, AC-12-33): gọi thử thật, tốn token → luôn hỏi xác nhận; huỷ thì không gọi.
import { AlertDialog } from 'radix-ui';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

export function TestModelButton({ provider, model }: { provider: string; model: string }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const test = useMutation({ mutationFn: () => engine.call('agent.testModel', { provider, model }) });
  const r = test.data;
  return (
    <>
      <AlertDialog.Root>
        <AlertDialog.Trigger asChild>
          <button type="button" className="sh-btn" disabled={model.trim() === '' || test.isPending}>
            {t('agentSettings.test.action')}
          </button>
        </AlertDialog.Trigger>
        <DialogFrame
          confirm
          title={t('agentSettings.test.title', { provider, model })}
          description={t('agentSettings.test.costWarning')}
          cancel={t('agentSettings.cancel')}
          submit={t('agentSettings.test.confirm')}
          onSubmit={() => test.mutate()}
        />
      </AlertDialog.Root>
      <span className="st-hint" role="status">
        {test.isPending
          ? t('common:status.loading')
          : test.isError
            ? t('agentSettings.test.failed', { code: toApiError(test.error).code })
            : r
              ? r.ok
                ? t('agentSettings.test.ok', { model: r.model ?? model, ms: r.latencyMs })
                : t('agentSettings.test.error', { code: r.error?.code ?? 'internal' })
              : ''}
      </span>
    </>
  );
}
