// Màn tin cậy (F12 R2, R2b; AC-12-25, AC-12-37, AC-12-38; INV-21) — dùng lúc thêm project và từ tab Tổng quan: đọc
// `project.trustInfo` (commit cấu hình, toàn bộ lệnh, diff khi cần tin cậy lại), bấm Tin cậy → `project.trust` gửi lại
// đúng `configSha` + `commandsHash` đang hiện. Lệnh đổi trong lúc xem → engine trả `conflict` → tải lại, báo người dùng.
// Tin cậy lại, hoặc bản hiện vừa bị thay trong lúc xem → phải đánh dấu "đã đọc" cho đúng bản đó mới bấm được, nên một cú
// bấm nhắm vào bản cũ không tin cậy bản mới. Không có `<form>`, không `autoFocus`: Enter không tin cậy hộ.
import type { TrustInfo, TrustState } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand, useProjectConfig } from './hooks.ts';
import { TrustCommands } from './TrustCommands.tsx';
import { isTruncated, teamUnreadable, trustVersion } from './trust-model.ts';

const trustInfoKey = (projectId: string) => ['project.trustInfo', { projectId }] as const;

export interface TrustPanelProps {
  projectId: string;
  /** Tin cậy xong. */
  onDone(): void;
  /** Nút phụ: "Để sau" (lúc thêm) hoặc "Đóng" (tab Tổng quan). */
  secondary: { label: string; onClick(): void };
  /** Trạng thái engine vừa tính lại khi đọc `trustInfo` (có thể khác bản trong danh sách project). */
  onState?(state: TrustState): void;
}

/** Bản đang hiện và "đã đọc": đổi bản trong lúc xem → `changed`, dấu "đã đọc" của bản cũ mất hiệu lực. */
function useReviewed(info: TrustInfo | undefined) {
  const version = info ? trustVersion(info) : null;
  const [shown, setShown] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [read, setRead] = useState<string | null>(null);
  if (version !== null && version !== shown) {
    setShown(version);
    if (shown !== null) setChanged(true);
  }
  return { changed, isRead: version !== null && read === version, setRead: (on: boolean) => setRead(on ? version : null) };
}

/** `trustInfo` của project: mỗi lần mở đọc lại từ engine, không dùng bản nhớ từ lần xem trước. */
function useTrustInfo(projectId: string, onState: TrustPanelProps['onState']) {
  const engine = useEngine();
  const info = useQuery({ queryKey: trustInfoKey(projectId), queryFn: () => engine.call('project.trustInfo', { projectId }), staleTime: 0, gcTime: 0 });
  const state = info.data?.state;
  useEffect(() => {
    // Chỉ chạy khi engine trả trạng thái khác, không phải mỗi lần render có `onState` mới.
    if (state !== undefined) onState?.(state);
  }, [state]);
  return info;
}

function Alert({ children }: { children: string }) {
  return (
    <p className="pj-error" role="alert">
      {children}
    </p>
  );
}

/** Lỗi đọc / tin cậy: bản nhóm không đọc được thì nói cách xử lý thay cho mã lỗi. */
function TrustError({ error, fallback }: { error: unknown; fallback: 'projects.loadError' | 'projects.review.failed' }) {
  const { t } = useTranslation('f12');
  const e = toApiError(error);
  const reason = teamUnreadable(e);
  return <Alert>{reason ? t(`projects.review.teamUnreadable.${reason}`) : t(fallback, { code: e.code })}</Alert>;
}

export function TrustPanel({ projectId, onDone, secondary, onState }: TrustPanelProps) {
  const { t } = useTranslation('f12');
  const qc = useQueryClient();
  const info = useTrustInfo(projectId, onState);
  const config = useProjectConfig(projectId);
  const trust = useProjectCommand('project.trust');
  const reviewed = useReviewed(info.data);
  const trustError = trust.isError ? toApiError(trust.error) : null;
  const conflict = trustError?.code === 'conflict' && teamUnreadable(trustError) === null;
  const mustRead = info.data?.state === 'needs_retrust' || reviewed.changed;
  const ready = info.isSuccess && !info.isFetching && !trust.isPending && !isTruncated(info.data) && (!mustRead || reviewed.isRead);

  function submit() {
    if (!info.data || !ready) return;
    const { configSha, commandsHash } = info.data;
    trust.mutate(
      { projectId, configSha, commandsHash },
      {
        onSuccess: onDone,
        // AC-12-38: lệnh vừa đổi → đọc lại danh sách lệnh mới; người dùng xem lại rồi bấm lần nữa.
        onError: (err) => {
          if (toApiError(err).code === 'conflict') void qc.invalidateQueries({ queryKey: trustInfoKey(projectId) });
        },
      },
    );
  }

  return (
    <div className="pj-trust">
      {info.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : info.isError ? (
        <TrustError error={info.error} fallback="projects.loadError" />
      ) : (
        <TrustCommands info={info.data} config={config.data} />
      )}
      {(conflict || reviewed.changed) && <Alert>{t('projects.review.conflict')}</Alert>}
      {trust.isError && !conflict && !info.isError && <TrustError error={trust.error} fallback="projects.review.failed" />}
      {info.isSuccess && mustRead && (
        <label className="pj-check">
          <input type="checkbox" checked={reviewed.isRead} onChange={(e) => reviewed.setRead(e.target.checked)} /> {t('projects.review.read')}
        </label>
      )}
      <div className="pj-row">
        <button type="button" className="sh-btn sh-btn-primary" disabled={!ready} onClick={submit}>
          {t(trust.isPending ? 'projects.review.trusting' : 'projects.review.trust')}
        </button>
        <button type="button" className="sh-btn" onClick={secondary.onClick}>
          {secondary.label}
        </button>
      </div>
    </div>
  );
}
