// Settings › Trạm khi chưa nối (F12 R26, F17 R1, R2; T-17-22): địa chỉ → đọc dấu và xác nhận → mã mời. Ô mã mời chỉ hiện khi
// dấu của đúng địa chỉ đang nhập đã được xác nhận; sửa địa chỉ thì làm lại từ đầu.
import { InviteCodeSchema, StationNameSchema, type BoardSettings } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useUpdateSettings } from './hooks.ts';
import { StationCert } from './StationCert.tsx';
import { parseAddress } from './station-model.ts';
import { useStationCommand, useStationError } from './useStation.ts';

/**
 * `board.join` nối tới địa chỉ trong cài đặt. `board.confirmCert` đã lưu địa chỉ cùng chứng chỉ; chỉ khi trạm đổi địa chỉ mà chứng
 * chỉ như cũ (không phải xác nhận lại) thì mới lưu địa chỉ mới ở đây.
 */
function JoinForm({ address, moved }: { address: string; moved: boolean }) {
  const { t } = useTranslation('f17');
  const [code, setCode] = useState('');
  const [device, setDevice] = useState('');
  const [tried, setTried] = useState(false);
  const update = useUpdateSettings();
  const join = useStationCommand('board.join');
  const errorText = useStationError();
  const invite = InviteCodeSchema.safeParse(code);
  const name = StationNameSchema.safeParse(device.trim());
  const busy = update.isPending || join.isPending;
  const error = update.error ?? join.error;
  async function send(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (busy || !invite.success || !name.success) return;
    try {
      if (moved) await update.mutateAsync({ board: { address } });
      await join.mutateAsync({ code: invite.data, deviceName: name.data });
    } catch {
      // Lỗi hiện qua `error`; chữ đã nhập giữ nguyên.
    }
  }
  return (
    <form className="st-steps" noValidate onSubmit={(e) => void send(e)}>
      <p className="st-ok" role="status">
        {t('station.connect.trusted')}
      </p>
      <DialogField label={t('station.connect.code')} hint={t('station.connect.codeHint')} error={tried && !invite.success ? t('station.connect.codeInvalid') : undefined}>
        {(control) => <input {...control} type="text" autoFocus autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />}
      </DialogField>
      <DialogField label={t('station.connect.device')} hint={t('station.connect.deviceHint')} error={tried && !name.success ? t('station.connect.deviceInvalid') : undefined}>
        {(control) => <input {...control} type="text" autoComplete="off" value={device} onChange={(e) => setDevice(e.target.value)} />}
      </DialogField>
      {error && !busy && (
        <p className="st-error" role="alert">
          {errorText(error)}
        </p>
      )}
      <div className="st-buttons">
        <button type="submit" className="sh-btn sh-btn-primary" disabled={busy}>
          {t(busy ? 'station.connect.joining' : 'station.connect.join')}
        </button>
      </div>
    </form>
  );
}

export function StationConnect({ board }: { board: BoardSettings }) {
  const { t } = useTranslation('f17');
  const id = useId();
  const engine = useEngine();
  const errorText = useStationError();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(board.address ?? '');
  const [tried, setTried] = useState(false);
  const [step, setStep] = useState<'address' | 'rejected' | 'trusted'>('address');
  const probe = useMutation({ mutationFn: (address: string) => engine.call('board.probe', { address }) });
  const address = parseAddress(text);
  const trusted = address !== null && (step === 'trusted' || probe.data?.known === 'same');

  function restart(next: 'address' | 'rejected') {
    probe.reset();
    setStep(next);
  }
  function check(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (address === null || probe.isPending) return;
    setStep('address');
    probe.mutate(address);
  }
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('station.connect.title')}</h3>
      <p className="st-hint">{t('guide.ask')}</p>
      <form className="st-steps" noValidate onSubmit={check}>
        <DialogField label={t('station.address')} hint={t('station.addressHint')} error={tried && address === null ? t('station.addressInvalid') : undefined}>
          {(control) => (
            <input
              {...control}
              ref={input}
              type="url"
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                restart('address');
              }}
            />
          )}
        </DialogField>
        <div className="st-buttons">
          <button type="submit" className="sh-btn" disabled={probe.isPending}>
            {t(probe.isPending ? 'station.connect.checking' : 'station.connect.check')}
          </button>
        </div>
      </form>
      {probe.isError && (
        <p className="st-error" role="alert">
          {errorText(probe.error)}
        </p>
      )}
      {step === 'rejected' && <p role="status">{t('station.cert.rejected')}</p>}
      {address !== null && probe.data && !trusted && (
        <StationCert
          address={address}
          fingerprint={probe.data.fingerprint}
          previous={probe.data.known === 'different' ? (board.cert?.fingerprint ?? null) : null}
          onConfirmed={() => setStep('trusted')}
          onReject={() => {
            restart('rejected');
            input.current?.focus();
          }}
        />
      )}
      {trusted && <JoinForm address={address} moved={step !== 'trusted' && address !== board.address} />}
    </section>
  );
}
