// Thanh trạng thái (F16 R7, R8): Slot · từng Provider · Giới hạn tốc độ (khi có) · Jev (theo project đang hiện,
// `jev.ts`) · Mức cô lập · Project đang chọn; ở màn Bảng việc là project của bảng (`shownProjectId`). Mỗi mục là nút mở đúng nơi. Slot / Cần bạn theo topic (gộp ≤ 10 lần/s); còn lại là query, làm mới
// theo event (không poll). Cửa sổ < 800 px: chỉ Slot, Cần bạn và ⚠ (R15).
import type { ApprovalsTopicEvent, Project, SlotsTopicEvent } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import type { ScreenId } from '../../screens/ids.ts';
import { useShell, type ScreenTarget, type ShellApi } from '../context.tsx';
import { navigateTarget, windowNavBridge } from '../window-bridge.ts';
import { shownProjectId } from '../screen-project/useScreenProject.ts';
import { hasRateLimit, rateLimited, relativeAgo } from './format.ts';
import { useJevStatus, type JevStatus } from './jev.ts';
import { SlotItem } from './SlotItem.tsx';
import { useCoalescedTopic, useNow } from './useCoalescedTopic.ts';

/** Lệnh màn Sessions đăng ký (`useShortcutCommand`) để lọc "Đang chạy" khi bấm Slot. */
export const CMD_SESSIONS_SHOW_RUNNING = 'sessions.showRunning';

const keepLatest = (_s: SlotsTopicEvent | null, e: SlotsTopicEvent): SlotsTopicEvent => e;
const pendingCount = (_s: number, e: ApprovalsTopicEvent): number => e.pending;

function StatusItem({ label, onClick, title, className = '', children }: { label?: string; title?: string; className?: string; onClick(): void; children: ReactNode }) {
  return (
    <li className={`statusbar-item ${className}`.trimEnd()}>
      <button type="button" className="statusbar-button" aria-label={label} title={title} onClick={onClick}>
        {children}
      </button>
    </li>
  );
}

function WarnMark({ label }: { label: string }) {
  return (
    <span className="statusbar-warn" role="img" aria-label={label}>
      {' ⚠'}
    </span>
  );
}

/** `web-shop · origin/main 2 phút trước ⚠` (F16 R7). */
function ProjectLabel({ project, warn, now }: { project: Project; warn: boolean; now: number }) {
  const { t, i18n } = useTranslation('f16');
  return (
    <>
      {project.name}
      {project.baseBranch ? ` · ${project.baseBranch} ` : ' · '}
      {project.lastFetchAt ? <span data-volatile>{relativeAgo(project.lastFetchAt, now, i18n.language)}</span> : t('statusBar.neverFetched')}
      {warn ? <WarnMark label={t('statusBar.projectWarning')} /> : null}
    </>
  );
}

function jevLabel(t: TFunction<'f16'>, jev: JevStatus): string {
  if (jev.mode === 'shadow') return t('statusBar.jevShadow');
  if (jev.mode === 'off') return t('statusBar.jevOff');
  return jev.callsToday === null ? t('statusBar.jevOnNoCount') : t('statusBar.jevOn', { count: jev.callsToday });
}

/**
 * Mở đúng nơi khi bấm một mục. Cửa sổ phụ (R12) có bridge → mở ở cửa sổ làm việc của project (`focusMain`), trả `true`;
 * không thì điều hướng trong khung này. Bridge chở cả `target` sang cửa sổ chính (T-16-33).
 */
function openFrom(shell: ShellApi, screen: ScreenId, location?: string, target?: ScreenTarget): boolean {
  const bridge = shell.windowKind === 'session' ? windowNavBridge() : null;
  if (bridge) bridge.focusMain(navigateTarget(screen, location, target, screen === 'settings' ? null : shell.windowProjectId));
  else shell.navigate(screen, location, target);
  return bridge !== null;
}

/**
 * Mục Jev (R7, T-16-34): project đang chọn ghi đè Jev → Projects › tab Agent của project đó; không thì Settings › Jev.
 * Cửa sổ phụ chỉ mở được project ở cửa sổ chính (đích điều hướng giữa cửa sổ không chở tab).
 */
function JevItem({ project }: { project: Project | undefined }) {
  const { t } = useTranslation('f16');
  const shell = useShell();
  const jev = useJevStatus(project);
  const open = (): void => {
    if (!project || !jev.overridden) {
      openFrom(shell, 'settings', 'jev');
      return;
    }
    if (!openFrom(shell, 'projects', project.id)) shell.setExtra({ projects: { tab: 'agent' } });
  };
  const title = jev.teamDenied
    ? t('statusBar.jevTeamDeniedTitle', { name: project?.name ?? '' })
    : project && jev.overridden
      ? t('statusBar.jevProjectTitle', { name: project.name })
      : t('statusBar.jevTitle');
  return (
    <StatusItem title={title} onClick={open}>
      {jevLabel(t, jev)}
    </StatusItem>
  );
}

/** `Mức A` (R7), kèm ⚠ khi engine đang dừng tiến trình bằng cách dự phòng (F12 R10, T-08-21). Vắng `level` = cửa sổ hẹp, chỉ còn ⚠. */
function IsolationItem({ level, fallbackKill, onClick }: { level?: 'A' | 'B' | 'C'; fallbackKill: boolean; onClick(): void }) {
  const { t } = useTranslation('f16');
  return (
    <StatusItem title={t(fallbackKill ? 'statusBar.treeKillTitle' : 'statusBar.isolationTitle')} onClick={onClick}>
      {level ? t('statusBar.isolation', { level }) : null}
      {fallbackKill ? <WarnMark label={t('statusBar.treeKillWarning')} /> : null}
    </StatusItem>
  );
}

export function StatusBar() {
  const { t } = useTranslation('f16');
  const engine = useEngine();
  const shell = useShell();
  const slots = useCoalescedTopic('slots', null, keepLatest);
  const pending = useCoalescedTopic('approvals', 0, pendingCount);
  const providers = useQuery({ queryKey: ['providers.status'], queryFn: () => engine.call('providers.status', {}) });
  const isolation = useQuery({ queryKey: ['isolation.status'], queryFn: () => engine.call('isolation.status', {}) });
  const projects = useQuery({ queryKey: ['projects.list'], queryFn: () => engine.call('projects.list', {}) });

  const shownId = shownProjectId(shell, projects.data?.items.map((i) => i.project));
  const compact = shell.layout === 'compact';
  const providerItems = providers.data?.items ?? [];
  // Đồng hồ chỉ chạy khi có gì cần đếm (429, "x phút trước").
  const now = useNow(1000, !compact && (hasRateLimit(slots, providerItems) || shownId !== null));
  const limited = rateLimited(slots, providerItems, now);
  const project = projects.data?.items.find((p) => p.project.id === shownId)?.project;
  const warn = project ? Object.values(project.health).some(Boolean) : false;

  const fallbackKill = isolation.data?.treeKill === 'taskkill';
  const openSettings = (category: string) => () => openFrom(shell, 'settings', category);
  const openProject = (): void => {
    openFrom(shell, 'projects', project ? project.id : undefined);
  };
  const slotItem = (
    <SlotItem
      slots={slots}
      onClick={() => {
        // Lọc "Đang chạy" là lệnh của màn trong khung này; sang cửa sổ chính thì chỉ mở màn Sessions.
        if (!openFrom(shell, 'sessions')) shell.runCommand(CMD_SESSIONS_SHOW_RUNNING);
      }}
    />
  );

  if (compact) {
    return (
      <ul className="statusbar-list" data-compact="">
        {slotItem}
        <StatusItem title={t('statusBar.needsYouTitle')} onClick={() => openFrom(shell, 'needsYou')}>
          {t('statusBar.needsYou', { count: pending })}
        </StatusItem>
        {fallbackKill ? <IsolationItem fallbackKill onClick={openSettings('security')} /> : null}
        {warn ? (
          <StatusItem title={t('statusBar.projectTitle')} onClick={openProject}>
            <WarnMark label={t('statusBar.projectWarning')} />
          </StatusItem>
        ) : null}
      </ul>
    );
  }

  return (
    <ul className="statusbar-list">
      {slotItem}
      {providerItems.map(({ manifest: { id }, auth }) => (
        // Đích `provider`: Settings › Agent cuộn tới provider này (AC-16-05; phía màn là T-12-34).
        <StatusItem key={id} className="statusbar-provider" title={t('statusBar.providersTitle')} onClick={() => openFrom(shell, 'settings', 'agent', { kind: 'provider', id })}>
          {t(`statusBar.auth.${auth.state}`, { id })}
        </StatusItem>
      ))}
      {limited.length > 0 ? (
        <StatusItem title={t('statusBar.rateLimitTitle')} onClick={openSettings('limits')}>
          {limited.map((r) => t('statusBar.rateLimited', { id: r.provider, seconds: r.seconds })).join(' · ')}
        </StatusItem>
      ) : null}
      <JevItem project={project} />
      {isolation.data ? <IsolationItem level={isolation.data.level} fallbackKill={fallbackKill} onClick={openSettings('security')} /> : null}
      <StatusItem title={t('statusBar.projectTitle')} onClick={openProject}>
        {project ? <ProjectLabel project={project} warn={warn} now={now} /> : t('statusBar.noProject')}
      </StatusItem>
    </ul>
  );
}
