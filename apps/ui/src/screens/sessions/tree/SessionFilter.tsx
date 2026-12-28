// Bộ lọc của sidebar Sessions trên một dòng (F01 R1, R7, T-01-17): ba mục hay dùng là nút, "Lỗi" và "Đã lưu trữ" ở menu "⋯".
// Đang lọc theo mục trong menu thì nút hiện tên mục đó thay cho "⋯", để không có bộ lọc nào đang bật mà không nhìn thấy.
import { TreeFilterSchema, type TreeFilter } from '@aidev/contracts';
import { DropdownMenu, ToggleGroup } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';

const FILTER_LABEL: Record<TreeFilter, string> = {
  all: tKey('f01:filter.all'),
  needs_me: tKey('f01:filter.needsMe'),
  running: tKey('f01:filter.running'),
  failed: tKey('f01:filter.failed'),
  archived: tKey('f01:filter.archived'),
};

const IN_MENU: readonly TreeFilter[] = ['failed', 'archived'];
const ON_ROW = TreeFilterSchema.options.filter((f) => !IN_MENU.includes(f));

export function SessionFilter({ value, onChange }: { value: TreeFilter; onChange: (f: TreeFilter) => void }) {
  const { t } = useTranslation('f01');
  const current = IN_MENU.includes(value) ? t(FILTER_LABEL[value]) : null;
  return (
    <div className="ss-filters">
      <ToggleGroup.Root
        type="single"
        className="ss-filter-row"
        aria-label={t('filter.label')}
        value={current === null ? value : ''}
        onValueChange={(v) => v && onChange(v as TreeFilter)}
      >
        {ON_ROW.map((f) => (
          <ToggleGroup.Item key={f} value={f} className="ss-filter">
            {t(FILTER_LABEL[f])}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          className="ss-filter ss-filter-more"
          data-active={current !== null || undefined}
          aria-label={current === null ? t('filter.more') : t('filter.moreActive', { filter: current })}
          title={t('filter.more')}
        >
          {current ?? <span aria-hidden="true">⋯</span>}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="st-menu" align="end">
            <DropdownMenu.RadioGroup value={value} onValueChange={(v) => onChange(v as TreeFilter)}>
              {IN_MENU.map((f) => (
                <DropdownMenu.RadioItem key={f} value={f} className="st-menu-item">
                  {t(FILTER_LABEL[f])}
                  <DropdownMenu.ItemIndicator>
                    <span aria-hidden="true"> ✓</span>
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
