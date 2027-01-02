// Settings › Chung (F12 R13, R14; T-12-07): ngôn ngữ đổi ngay (AC-12-09), theme, thông báo, nhãn dưới icon (F16 R2),
// hành vi khi đóng cửa sổ (F16 R17), dọn dữ liệu (R14b, `DataCleanupSection`). Mỗi thay đổi lưu ngay qua `settings.update`; ngôn ngữ / theme áp trước khi lưu
// để giao diện đổi tức thì.
import { DEFAULT_RETENTION_SETTINGS, LOCALES, type AppSettings } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { THEME_MODES } from '../../theme/tokens.ts';
import { Columns } from './Columns.tsx';
import { DataCleanupSection } from './DataCleanupSection.tsx';
import { LicensesSection } from './LicensesSection.tsx';
import { applyGeneralSettings, applyThemeMode } from './apply.ts';
import { useUpdateSettings } from './hooks.ts';

type General = AppSettings['general'];

/** Một dòng: tên và giải thích bên trái, hàng lựa chọn (`.sh-seg`) bên phải; khung hẹp thì xuống dòng. */
function ChoiceRow<V extends string>({ label, value, options, onChange, hint, error }: { label: string; value: V; options: ReadonlyArray<{ value: V; label: string; lang?: string }>; onChange(v: V): void; hint?: string; error?: string | false }) {
  const id = useId();
  return (
    <div className="st-choice">
      <div>
        <div id={`${id}-label`}>{label}</div>
        {hint && (
          <p id={`${id}-hint`} className="st-hint">
            {hint}
          </p>
        )}
        {error && (
          <p className="st-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="sh-seg" role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined}>
        {options.map((o) => (
          <label key={o.value} lang={o.lang}>
            <input type="radio" name={id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="st-option st-choice">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function GeneralSettings({ general, retention }: Pick<AppSettings, 'general' | 'retention'>) {
  const { t, i18n } = useTranslation('f12');
  const update = useUpdateSettings();
  const ids = useId();
  const [languageFailed, setLanguageFailed] = useState(false);

  function save(patch: Partial<General>) {
    // Lưu lỗi → trả ngôn ngữ / theme về giá trị engine đang giữ (UI không khác cài đặt thật).
    update.mutate({ general: patch }, { onError: () => void applyGeneralSettings(i18n, general) });
  }

  return (
    <Columns
      left={
        <>
          <section className="st-group" aria-labelledby={`${ids}-look`}>
            <h3 id={`${ids}-look`}>{t('settings.general.display')}</h3>
            <ChoiceRow
              label={t('settings.general.language')}
              value={general.language}
              // Tên ngôn ngữ luôn viết bằng chính ngôn ngữ đó (người không đọc được ngôn ngữ hiện tại vẫn tìm ra).
              options={LOCALES.map((l) => ({ value: l, label: t(`settings.general.languageName.${l}`), lang: l }))}
              onChange={async (language) => {
                setLanguageFailed(false);
                await applyGeneralSettings(i18n, { language, theme: general.theme });
                // Không nạp được chữ thì ô chọn ở lại ngôn ngữ đang hiện, kèm câu báo.
                if (i18n.language === language) save({ language });
                else setLanguageFailed(true);
              }}
              hint={t('settings.general.languageHint')}
              error={languageFailed && t('settings.general.languageError')}
            />
            <ChoiceRow
              label={t('settings.general.theme')}
              value={general.theme}
              options={THEME_MODES.map((m) => ({ value: m, label: t(`settings.general.themeMode.${m}`) }))}
              onChange={(theme) => {
                applyThemeMode(theme);
                save({ theme });
              }}
            />
            <CheckRow label={t('settings.general.iconLabels')} checked={general.iconLabels} onChange={(iconLabels) => save({ iconLabels })} />
          </section>
          <section className="st-group" aria-labelledby={`${ids}-window`}>
            <h3 id={`${ids}-window`}>{t('settings.general.window')}</h3>
            <ChoiceRow
              label={t('settings.general.closeAction')}
              value={general.closeAction}
              options={(['tray', 'quit'] as const).map((v) => ({ value: v, label: t(`settings.general.closeActionValue.${v}`) }))}
              onChange={(closeAction) => save({ closeAction })}
            />
            <CheckRow label={t('settings.general.notifications')} checked={general.notifications} onChange={(notifications) => save({ notifications })} />
          </section>
          <p className="st-status" role="status" aria-live="polite">
            {update.isError
              ? t('settings.saveError', { code: toApiError(update.error).code })
              : update.isSuccess
                ? t('settings.saved')
                : ''}
          </p>
        </>
      }
      right={
        <>
          <DataCleanupSection retention={retention ?? DEFAULT_RETENTION_SETTINGS} />
          <LicensesSection />
        </>
      }
    />
  );
}
