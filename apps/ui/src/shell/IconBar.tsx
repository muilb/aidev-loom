// Thanh icon (F16 R2): 5 màn trên, Cần bạn + Settings dưới đáy; tooltip VI/JA; dấu màn đang mở (`aria-current` +
// vạch bên trái — không chỉ dựa vào màu, NFR-09). Bấm icon màn đang mở = ẩn / hiện sidebar của màn đó (R3, R15).
// Badge số việc Cần bạn trên icon (R6, AC-16-04) từ topic `approvals`, gộp như thanh trạng thái (≤ 1 s).
import type { ApprovalsTopicEvent } from '@aidev/contracts';
import { Tooltip } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { SCREENS, type ScreenDef } from '../screens/registry.ts';
import { useShell } from './context.tsx';
import { MainWindowIcon, ScreenIcon } from './icons.tsx';
import { windowNavBridge } from './window-bridge.ts';
import { useCoalescedTopic } from './status/useCoalescedTopic.ts';

const pendingCount = (_s: number, e: ApprovalsTopicEvent): number => e.pending;
/** Badge hiện tối đa 2 chữ số; số thật vẫn có trong tên đọc và tooltip. */
const BADGE_MAX = 99;

export interface IconBarProps {
  /** "Hiện nhãn dưới icon" (F16 R2, F12 R13). */
  showLabels?: boolean;
}

export function IconBar({ showLabels = false }: IconBarProps) {
  const { t } = useTranslation('f16');
  const { windowKind } = useShell();
  const pending = useCoalescedTopic('approvals', 0, pendingCount);
  return (
    <nav className="shell-iconbar" aria-label={t('iconBar.label')} data-region="iconbar">
      {(['top', 'bottom'] as const).map((placement) => (
        <ul key={placement} className={`shell-iconbar-group shell-iconbar-${placement}`}>
          {SCREENS.filter((s) => s.placement === placement).map((s) => (
            <li key={s.id}>
              <IconButton screen={s} showLabel={showLabels} badge={s.id === 'needsYou' ? pending : 0} />
            </li>
          ))}
          {placement === 'bottom' && windowKind === 'project' ? (
            <li>
              <MainWindowButton showLabel={showLabels} />
            </li>
          ) : null}
        </ul>
      ))}
    </nav>
  );
}

/**
 * "Cửa sổ chính" ở cửa sổ project (R27): hiện lại cửa sổ chính, kể cả khi nó đang ẩn. Nhãn dưới icon có chuỗi riêng: bản JA
 * dài hơn thanh icon nên mang điểm ngắt ẩn; tên đọc và tooltip dùng chuỗi không có ký tự ẩn (T-16-55).
 */
function MainWindowButton({ showLabel }: { showLabel: boolean }) {
  const { t } = useTranslation('f16');
  const name = t('iconBar.mainWindow');
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" className="shell-iconbar-button" aria-label={name} onClick={() => windowNavBridge()?.focusMain()}>
          <MainWindowIcon />
          {showLabel ? (
            <span className="shell-iconbar-label" aria-hidden="true">
              {t('iconBar.mainWindowLabel')}
            </span>
          ) : null}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="shell-tooltip" side="right" sideOffset={6}>
          {name}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function IconButton({ screen, showLabel, badge }: { screen: ScreenDef; showLabel: boolean; badge: number }) {
  const { t } = useTranslation();
  const shell = useShell();
  const active = shell.activeScreen === screen.id;
  const name = t(screen.labelKey);
  // Số 0 → không có badge; tên đọc cho trình đọc màn hình kèm số (NFR-09).
  const label = badge > 0 ? t('f16:iconBar.needsYouBadge', { name, count: badge }) : name;
  const onClick = (): void => {
    if (active) {
      shell.toggleSidebar();
      return;
    }
    shell.navigate(screen.id);
    // Settings của cửa sổ project mở ở cửa sổ chính (R24): khung này không đổi màn.
    if (screen.id === 'settings' && shell.windowKind === 'project') return;
    // Cửa sổ hẹp: icon màn mở luôn sidebar lớp phủ của màn đó (R15).
    if (shell.layout !== 'wide' && screen.hasSidebar) shell.toggleSidebar(false);
  };
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className="shell-iconbar-button"
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          aria-expanded={active && screen.hasSidebar ? shell.sidebarShown : undefined}
          data-screen={screen.id}
          data-region-focus={active ? '' : undefined}
          onClick={onClick}
        >
          <ScreenIcon screen={screen.id} />
          {badge > 0 ? (
            <span className="shell-iconbar-badge" aria-hidden="true" data-testid="needs-you-badge">
              {badge > BADGE_MAX ? `${BADGE_MAX}+` : badge}
            </span>
          ) : null}
          {showLabel ? (
            <span className="shell-iconbar-label" aria-hidden="true">
              {name}
            </span>
          ) : null}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="shell-tooltip" side="right" sideOffset={6}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
