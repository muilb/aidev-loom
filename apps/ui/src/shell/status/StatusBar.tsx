// Thanh trạng thái Phase 1 (F16 R7, R8): Slot · Provider · Giới hạn tốc độ (khi có) · Jev · Mức cô lập · Project
// đang chọn. Mỗi mục là nút mở đúng nơi. Slot theo topic `slots` (gộp ≤ 10 lần/s); còn lại là query, làm mới
// theo event (không poll).
import type { SlotsTopicEvent } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useShell } from '../context.tsx';
import { hasRateLimit, rateLimited, relativeAgo } from './format.ts';
import { useCoalescedTopic, useNow } from './useCoalescedTopic.ts';

/** Lệnh màn Sessions đăng ký (`useShortcutCommand`) để lọc "Đang chạy" khi bấm Slot. */
export const CMD_SESSIONS_SHOW_RUNNING = 'sessions.showRunning';

const keepLatest = (_s: SlotsTopicEvent | null, e: SlotsTopicEvent): SlotsTopicEvent => e;

function StatusItem({ label, onClick, title, children }: { label?: string; title?: string; onClick(): void; children: ReactNode }) {
  return (
    <li className="statusbar-item">
      <button type="button" className="statusbar-button" aria-label={label} title={title} onClick={onClick}>
        {children}
      </button>
    </li>
  );
}

export function StatusBar() {
  const { t, i18n } = useTranslation('f16');
  const engine = useEngine();
  const shell = useShell();
  const slots = useCoalescedTopic('slots', null, keepLatest);
  const providers = useQuery({ queryKey: ['providers.status'], queryFn: () => engine.call('providers.status', {}) });
  const isolation = useQuery({ queryKey: ['isolation.status'], queryFn: () => engine.call('isolation.status', {}) });
  const projects = useQuery({ queryKey: ['projects.list'], queryFn: () => engine.call('projects.list', {}) });

  const providerItems = providers.data?.items ?? [];
  // Đồng hồ chỉ chạy khi có gì cần đếm (429, "x phút trước").
  const now = useNow(1000, hasRateLimit(slots, providerItems) || shell.selectedProjectId !== null);
  const limitedNow = rateLimited(slots, providerItems, now);
  const project = projects.data?.items.find((p) => p.project.id === shell.selectedProjectId)?.project;
  const warn = project ? Object.values(project.health).some(Boolean) : false;

  const openSettings = (category: string) => () => shell.navigate('settings', category);

  return (
    <ul className="statusbar-list">
      <StatusItem
        title={t('statusBar.slotsTitle')}
        onClick={() => {
          shell.navigate('sessions');
          shell.runCommand(CMD_SESSIONS_SHOW_RUNNING);
        }}
      >
        {slots ? t('statusBar.slots', { running: slots.running, max: slots.maxParallel, queued: slots.queued }) : t('statusBar.slotsUnknown')}
      </StatusItem>
      {providers.data && providers.data.items.length > 0 ? (
        <StatusItem title={t('statusBar.providersTitle')} onClick={openSettings('agent')}>
          {providers.data.items.map((p) => t(`statusBar.auth.${p.auth.state}`, { id: p.manifest.id })).join(' · ')}
        </StatusItem>
      ) : null}
      {limitedNow.length > 0 ? (
        <StatusItem title={t('statusBar.rateLimitTitle')} onClick={openSettings('limits')}>
          {limitedNow.map((r) => t('statusBar.rateLimited', { id: r.provider, seconds: r.seconds })).join(' · ')}
        </StatusItem>
      ) : null}
      <StatusItem title={t('statusBar.jevTitle')} onClick={openSettings('jev')}>
        {t('statusBar.jevOff')}
      </StatusItem>
      {isolation.data ? (
        <StatusItem title={t('statusBar.isolationTitle')} onClick={openSettings('security')}>
          {t('statusBar.isolation', { level: isolation.data.level })}
        </StatusItem>
      ) : null}
      <StatusItem
        title={t('statusBar.projectTitle')}
        onClick={() => shell.navigate('projects', project ? project.id : undefined)}
      >
        {project ? (
          <>
            {project.name}
            {project.baseBranch ? ` · ${project.baseBranch} ` : ' · '}
            {project.lastFetchAt ? relativeAgo(project.lastFetchAt, now, i18n.language) : t('statusBar.neverFetched')}
            {warn ? (
              <span className="statusbar-warn" role="img" aria-label={t('statusBar.projectWarning')}>
                {' ⚠'}
              </span>
            ) : null}
          </>
        ) : (
          t('statusBar.noProject')
        )}
      </StatusItem>
    </ul>
  );
}
