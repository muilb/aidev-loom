// Settings › Jev: kết nối và lượng dùng (F12 R18, AC-12-14; T-12-39). `decisions.status` không tốn token và chỉ trả tên biến +
// trạng thái khoá. "Gửi câu hỏi thử" gọi `decision.test`: request thật, tốn lượt gọi → chỉ chạy sau khi người dùng xác nhận.
// Dưới lượng dùng: "Thử câu hỏi" và danh sách điểm built-in (F12 R20, R21; T-12-40), dùng chung kết quả `decisions.status`.
import type { ApiOutput, DecisionsAppSettings, DecisionsStatus } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { dateTimeFormat } from '../../i18n/day.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { Columns } from './Columns.tsx';
import { useJevConnection } from './hooks.ts';
import { JevPlayground } from './JevPlayground.tsx';
import { JevPoints } from './JevPoints.tsx';
import { PROBE } from './jev-model.ts';

function useNumber() {
  const { i18n } = useTranslation();
  return new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
}

function KeyState({ status }: { status: DecisionsStatus }) {
  const { t } = useTranslation('f12');
  return (
    <>
      <p className={status.key === 'ok' ? 'st-ok' : 'st-warn'}>
        <strong>{t(`jev.key.${status.key}.title`)}</strong>
      </p>
      <p>
        {t('jev.key.env')} <code>{status.keyEnv}</code>
      </p>
      {status.key !== 'ok' && <p>{t(`jev.key.${status.key}.help`, { name: status.keyEnv })}</p>}
    </>
  );
}

function ProbeResult({ result }: { result: ApiOutput<'decision.test'> }) {
  const { t } = useTranslation('f12');
  const nf = useNumber();
  if (result.status === 'answered') {
    return <span className="st-ok">{t('jev.probe.ok', { model: result.model, ms: nf.format(result.latencyMs), tokens: nf.format(result.usage.inputTokens) })}</span>;
  }
  // `message` là câu của máy chủ ngoài: chỉ hiện nghĩa của mã, HTTP status và request id để tra.
  const { code, status, requestId } = result.error;
  return (
    <span className="st-error">
      {t(`jev.probe.error.${code}`)} {status !== null && `HTTP ${status}.`} {requestId !== null && t('jev.probe.requestId', { id: requestId })}
    </span>
  );
}

function Probe({ disabled }: { disabled: 'unsaved' | 'noKey' | null }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const test = useMutation({ mutationFn: () => engine.call('decision.test', PROBE) });
  return (
    <>
      <p className="st-hint">{t('jev.probe.hint')}</p>
      <AlertDialog.Root>
        <div>
          <AlertDialog.Trigger asChild>
            <button type="button" className="sh-btn" disabled={disabled !== null || test.isPending}>
              {t('jev.probe.action')}
            </button>
          </AlertDialog.Trigger>
        </div>
        <DialogFrame
          confirm
          title={t('jev.probe.title')}
          description={t('jev.probe.cost')}
          cancel={t('agentSettings.cancel')}
          submit={t('jev.probe.confirm')}
          onSubmit={() => test.mutate()}
        />
      </AlertDialog.Root>
      {disabled !== null && <p className="st-hint">{t(`jev.probe.disabled.${disabled}`)}</p>}
      <p className="st-status" role="status">
        {test.isPending ? (
          t('jev.probe.running')
        ) : test.isError ? (
          <span className="st-error">{t('jev.probe.failed', { code: toApiError(test.error).code })}</span>
        ) : (
          test.data && <ProbeResult result={test.data} />
        )}
      </p>
    </>
  );
}

function Usage({ status }: { status: DecisionsStatus }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const nf = useNumber();
  return (
    <section className="st-group" aria-labelledby={id}>
      <h3 id={id}>{t('jev.usage.title')}</h3>
      <table className="st-table" aria-labelledby={id}>
        <thead>
          <tr>
            {(['period', 'calls', 'input'] as const).map((c) => (
              <th key={c} scope="col">
                {t(`jev.usage.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(['usageDay', 'usageMonth'] as const).map((k) => (
            <tr key={k}>
              <th scope="row">{t(`jev.usage.${k}`)}</th>
              <td>{nf.format(status[k].calls)}</td>
              <td>{nf.format(status[k].inputTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="st-hint">{t('jev.usage.hint')}</p>
    </section>
  );
}

/** `settings` = cài đặt đang lưu; đổi cài đặt thì kết quả thử cũ bị bỏ (`key`). */
/** Hai cột của nhóm Jev; `children` là form cài đặt, nằm dưới thẻ kết nối. */
export function JevStatus({ settings, unsaved, children }: { settings: DecisionsAppSettings; unsaved: boolean; children: ReactNode }) {
  const { t, i18n } = useTranslation('f12');
  const id = useId();
  const { q, shown } = useJevConnection();
  const disabled = unsaved ? 'unsaved' : q.data?.key === 'missing' ? 'noKey' : null;
  return (
    <Columns
      left={
        <>
          <section className="st-group" aria-labelledby={id}>
            <h3 id={id}>{t('jev.connection.title')}</h3>
            <div role="status">
              {shown && <KeyState status={shown} />}
              {shown ? (
                <p className="st-hint">
                  {t('jev.connection.checkedAt')} <time dateTime={new Date(q.dataUpdatedAt).toISOString()}>{dateTimeFormat(i18n.language).format(q.dataUpdatedAt)}</time>.
                  {q.isFetching && ` ${t('jev.connection.rechecking')}`}
                </p>
              ) : (
                q.isFetching && <p>{t('jev.connection.checking')}</p>
              )}
            </div>
            {q.isError && !q.isFetching && (
              <p className="st-error" role="alert">
                {t('jev.connection.loadError', { code: toApiError(q.error).code })}
              </p>
            )}
            <div>
              <button type="button" className="sh-btn" disabled={q.isFetching} onClick={() => void q.refetch()}>
                {t('jev.connection.recheck')}
              </button>
            </div>
            <p className="st-hint">{t('jev.connection.free')}</p>
            <Probe key={JSON.stringify(settings)} disabled={disabled} />
          </section>
          {children}
        </>
      }
      right={
        <>
          {q.data && <Usage status={q.data} />}
          <JevPlayground points={q.data?.points} disabled={disabled} settingsKey={JSON.stringify(settings)} />
          {q.data && <JevPoints points={q.data.points} />}
        </>
      }
    />
  );
}
