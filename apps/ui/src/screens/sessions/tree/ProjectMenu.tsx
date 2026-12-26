// Menu chuột phải của thư mục project trong cây (F01 R3b, F16 R23): mở project trong cửa sổ mới. Mở bằng chuột phải hoặc
// `Shift+F10` / phím Menu như menu session.
import type { Id, ProjectBrief } from '@aidev/contracts';
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';

export interface ProjectMenuProps {
  project: ProjectBrief;
  /** Toạ độ màn hình neo menu. */
  at: { x: number; y: number };
  onOpenWindow(projectId: Id): void;
  onClose(): void;
}

export function ProjectMenu({ project, at, onOpenWindow, onClose }: ProjectMenuProps) {
  const { t } = useTranslation('f01');
  return (
    <DropdownMenu.Root open onOpenChange={(open) => !open && onClose()} modal>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" className="st-menu-anchor" style={{ left: at.x, top: at.y }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="st-menu" align="start" onCloseAutoFocus={(e) => e.preventDefault()} aria-label={t('menu.projectLabel', { name: project.name })}>
          <DropdownMenu.Item className="st-menu-item" onSelect={() => onOpenWindow(project.id)}>
            {t('menu.openProjectWindow')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
