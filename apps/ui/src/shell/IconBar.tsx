// Thanh icon (F16 R2): 5 màn trên, Cần bạn + Settings dưới đáy; tooltip VI/JA; dấu màn đang mở (`aria-current` +
// vạch bên trái — không chỉ dựa vào màu, NFR-09). Bấm icon màn đang mở = ẩn / hiện sidebar của màn đó (R3, R15).
import { Tooltip } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { SCREENS, type ScreenDef } from '../screens/registry.ts';
import { useShell } from './context.tsx';
import { ScreenIcon } from './icons.tsx';

export interface IconBarProps {
  /** "Hiện nhãn dưới icon" (F16 R2, F12 R13). */
  showLabels?: boolean;
}

export function IconBar({ showLabels = false }: IconBarProps) {
  const { t } = useTranslation('f16');
  return (
    <nav className="shell-iconbar" aria-label={t('iconBar.label')} data-region="iconbar">
      {(['top', 'bottom'] as const).map((placement) => (
        <ul key={placement} className={`shell-iconbar-group shell-iconbar-${placement}`}>
          {SCREENS.filter((s) => s.placement === placement).map((s) => (
            <li key={s.id}>
              <IconButton screen={s} showLabel={showLabels} />
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}

function IconButton({ screen, showLabel }: { screen: ScreenDef; showLabel: boolean }) {
  const { t } = useTranslation();
  const shell = useShell();
  const active = shell.activeScreen === screen.id;
  const label = t(screen.labelKey);
  const onClick = (): void => {
    if (active) {
      shell.toggleSidebar();
      return;
    }
    shell.navigate(screen.id);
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
          {showLabel ? (
            <span className="shell-iconbar-label" aria-hidden="true">
              {label}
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
