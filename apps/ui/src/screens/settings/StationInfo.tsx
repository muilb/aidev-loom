// Settings › Trạm khi đã nối (F12 R26, F17 R2b, R33; T-17-22): trạng thái nối, địa chỉ, dấu, phiên bản; xác nhận dấu mới; ngắt.
import type { BoardSettings, BoardStatus } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { dateTimeFormat } from '../../i18n/day.ts';
import { useDraftStore } from '../../shell/drafts.ts';
import { StationAddress } from './StationAddress.tsx';
import { Fingerprint, StationCert } from './StationCert.tsx';
import { HeldWarning } from '../board/HeldWarning.tsx';
import { useProjects } from '../projects/hooks.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useStationCommand, useStationError } from './useStation.ts';

/** Trạm đổi chứng chỉ: chưa nối lại cho tới khi người dùng đọc và xác nhận dấu mới. Khoá máy giữ nguyên nên không cần mã mời. */
function CertChanged({ address, previous }: { address: string; previous: string | null }) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const errorText = useStationError();
  const button = useRef<HTMLButtonElement>(null);
  const probe = useMutation({ mutationFn: () => engine.call('board.probe', { address }) });
  return (
    <>
      <p className="st-warn" role="alert">
        {t('station.certChanged')}
      </p>
      <div className="st-buttons">
        <button ref={button} type="button" className="sh-btn" disabled={probe.isPending} onClick={() => probe.mutate()}>
          {t('station.readCert')}
        </button>
      </div>
      {probe.isError && (
        <p className="st-error" role="alert">
          {errorText(probe.error)}
        </p>
      )}
      {probe.data && (
        <StationCert
          key={probe.data.fingerprint}
          address={address}
          fingerprint={probe.data.fingerprint}
          previous={probe.data.known === 'different' ? previous : null}
          onConfirmed={() => {
            probe.reset();
            button.current?.focus();
          }}
          onReject={() => {
            probe.reset();
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function LeaveButton({ station, unsent }: { station: string; unsent: number }) {
  const { t } = useTranslation('f17');
  const [open, setOpen] = useState(false);
  const leave = useStationCommand('board.leave');
  const drafts = useDraftStore();
  const projects = useProjects();
  const errorText = useStationError();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        leave.reset();
        setOpen(next);
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn">
          {t('station.leave.action')}
        </button>
      </Dialog.Trigger>
      <DialogFrame
        title={t('station.leave.title', { station })}
        description={t('station.leave.text')}
        cancel={t('station.leave.cancel')}
        submit={t('station.leave.action')}
        blocked={leave.isPending}
        error={leave.isError ? errorText(leave.error) : undefined}
        onSubmit={() =>
          void leave.mutateAsync({ confirmed: true }).then(
            () => {
              // Phần đang sửa của trạm cũ không còn chỗ hiện.
              drafts.clear('settings/station');
              setOpen(false);
            },
            () => undefined,
          )
        }
      >
        <p>{t('station.leave.removes')}</p>
        {unsent > 0 && <p className="st-warn">{t('station.leave.unsent', { count: unsent })}</p>}
        {projects.data ? (
          <HeldWarning projectIds={projects.data.items.map((p) => p.project.id)} action="leave" className="st-warn" />
        ) : (
          <p role="status">{t(projects.isError ? 'held.unknown' : 'held.counting')}</p>
        )}
        <p>{t('station.leave.keep')}</p>
      </DialogFrame>
    </Dialog.Root>
  );
}

/** `volatile`: đổi theo lần chạy, E2E che khi so ảnh. */
function Fact({ label, volatile, children }: { label: string; volatile?: boolean; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-volatile={volatile}>{children}</dd>
    </>
  );
}

export function StationInfo({ board, joined, status }: { board: BoardSettings; joined: NonNullable<BoardSettings['joined']>; status: BoardStatus | undefined }) {
  const { t, i18n } = useTranslation('f17');
  const id = useId();
  const time = dateTimeFormat(i18n.language);
  const none = t('station.none');
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>
        <bdi>{visibleName(joined.stationName)}</bdi>
      </h3>
      <StationAddress board={board} />
      <dl className="st-facts">
        <Fact label={t('station.state')}>
          <span role="status">{status ? t(`station.connection.${status.connection}`) : t('common:status.loading')}</span>
        </Fact>
        <Fact label={t('station.fingerprint')} volatile>{board.cert ? <Fingerprint value={board.cert.fingerprint} /> : none}</Fact>
        <Fact label={t('station.version')} volatile>{status?.stationVersion ?? none}</Fact>
        <Fact label={t('station.member')}><bdi>{visibleName(joined.memberName)}</bdi></Fact>
        <Fact label={t('station.synced')} volatile>{status?.syncedAt ? time.format(status.syncedAt) : none}</Fact>
      </dl>
      {status?.connection === 'version_mismatch' && <p className="st-warn">{t(status.outdated === 'station' ? 'station.outdated.station' : 'station.outdated.app')}</p>}
      {status?.connection === 'revoked' && <p className="st-warn">{t('station.revoked')}</p>}
      {status?.connection === 'cert_changed' && board.address !== null && <CertChanged key={board.address} address={board.address} previous={board.cert?.fingerprint ?? null} />}
      <div className="st-buttons">
        <LeaveButton station={visibleName(joined.stationName)} unsent={status?.unsent ?? 0} />
      </div>
    </section>
  );
}
