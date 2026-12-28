// Settings › Chung (F12 R13, R14; T-12-07): ngôn ngữ đổi ngay (AC-12-09), theme, thông báo, nhãn dưới icon (F16 R2),
// hành vi khi đóng cửa sổ (F16 R17), dọn dữ liệu (R14b, `DataCleanupSection`). Mỗi thay đổi lưu ngay qua `settings.update`; ngôn ngữ / theme áp trước khi lưu
// để giao diện đổi tức thì.
import { DEFAULT_RETENTION_SETTINGS, LOCALES, type AppSettings } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { THEME_MODES } from '../../theme/tokens.ts';
import { Columns } from './Columns.tsx';
import { DataCleanupSection } from './DataCleanupSection.tsx';
import { applyGeneralSettings, applyThemeMode } from './apply.ts';
import { useUpdateSettings } from './hooks.ts';

type General = AppSettings['general'];

function RadioGroup<V extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  hint,
}: {
  legend: string;
  name: string;
  value: V;
  options: ReadonlyArray<{ value: V; label: string; lang?: string }>;
  onChange(v: V): void;
  hint?: ReactNode;
}) {
  const hintId = `${name}-hint`;
  return (
    <fieldset className="st-group" aria-describedby={hint ? hintId : undefined}>
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="st-option" lang={o.lang}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
      {hint && (
        <p id={hintId} className="st-hint">
          {hint}
        </p>
      )}
    </fieldset>
  );
}

export function GeneralSettings({ general, retention }: Pick<AppSettings, 'general' | 'retention'>) {
  const { t, i18n } = useTranslation('f12');
  const update = useUpdateSettings();
  const ids = useId();

  function save(patch: Partial<General>) {
    // Lưu lỗi → trả ngôn ngữ / theme về giá trị engine đang giữ (UI không khác cài đặt thật).
    update.mutate({ general: patch }, { onError: () => void applyGeneralSettings(i18n, general) });
  }

  return (
    <Columns
      left={
        <>
          <RadioGroup
            legend={t('settings.general.language')}
            name={`${ids}-language`}
            value={general.language}
            // Tên ngôn ngữ luôn viết bằng chính ngôn ngữ đó (người không đọc được ngôn ngữ hiện tại vẫn tìm ra).
            options={LOCALES.map((l) => ({ value: l, label: t(`settings.general.languageName.${l}`), lang: l }))}
            onChange={(language) => {
              void applyGeneralSettings(i18n, { language, theme: general.theme });
              save({ language });
            }}
            hint={t('settings.general.languageHint')}
          />
          <RadioGroup
            legend={t('settings.general.theme')}
            name={`${ids}-theme`}
            value={general.theme}
            options={THEME_MODES.map((m) => ({ value: m, label: t(`settings.general.themeMode.${m}`) }))}
            onChange={(theme) => {
              applyThemeMode(theme);
              save({ theme });
            }}
          />
          <fieldset className="st-group">
            <legend>{t('settings.general.window')}</legend>
            <label className="st-option">
              <input type="checkbox" checked={general.notifications} onChange={(e) => save({ notifications: e.target.checked })} />
              {t('settings.general.notifications')}
            </label>
            <label className="st-option">
              <input type="checkbox" checked={general.iconLabels} onChange={(e) => save({ iconLabels: e.target.checked })} />
              {t('settings.general.iconLabels')}
            </label>
          </fieldset>
          <RadioGroup
            legend={t('settings.general.closeAction')}
            name={`${ids}-close`}
            value={general.closeAction}
            options={(['tray', 'quit'] as const).map((v) => ({ value: v, label: t(`settings.general.closeActionValue.${v}`) }))}
            onChange={(closeAction) => save({ closeAction })}
          />
          <p className="st-status" role="status" aria-live="polite">
            {update.isError
              ? t('settings.saveError', { code: toApiError(update.error).code })
              : update.isSuccess
                ? t('settings.saved')
                : ''}
          </p>
        </>
      }
      right={<DataCleanupSection retention={retention ?? DEFAULT_RETENTION_SETTINGS} />}
    />
  );
}
