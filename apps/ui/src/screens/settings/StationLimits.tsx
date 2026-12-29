// Settings › Trạm › Máy này (F12 R26, F17 R12, R13; T-17-22): năm giá trị chỉ của máy này. Trạm và người khác không đổi được.
import type { BoardSettings } from '@aidev/contracts';
import { useId, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { editField, useDraft } from '../../shell/drafts.ts';
import { useUsageFormats } from '../audit/useUsageFormats.ts';
import { useUpdateSettings } from './hooks.ts';
import { NumberField } from './NumberField.tsx';
import { checkStation, stationForm, type StationDraft, type StationForm } from './station-model.ts';

const NO_EDITS: StationDraft = {};
const LEVELS = [0, 1] as const;

function useStationForm(board: BoardSettings) {
  const update = useUpdateSettings();
  const edits = useDraft<StationDraft>('settings/station/machine', NO_EDITS);
  const draft = edits.value;
  const saved = stationForm(board);
  const { invalid, patch } = checkStation(draft, board);
  const blocked = invalid.size > 0 || Object.keys(patch).length === 0 || update.isPending;
  return {
    update, draft, invalid, blocked,
    form: { ...saved, ...draft },
    edit<K extends keyof StationForm>(key: K, value: StationForm[K]) {
      update.reset();
      edits.set((d) => {
        const next = editField<StationDraft, K>(d, key, value, saved[key]);
        if (key !== 'allDay' || value === false) return next;
        // Chọn "Cả ngày" thì hai ô giờ ẩn đi, không tính là thay đổi.
        const { from: _from, to: _to, ...rest } = next;
        return rest;
      });
    },
    undo() {
      update.reset();
      edits.reset();
    },
    save(e: FormEvent) {
      e.preventDefault();
      // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
      if (!blocked) update.mutateAsync({ board: patch }).then(() => edits.saved(draft), () => undefined);
    },
  };
}
type Form = ReturnType<typeof useStationForm>;

function LevelChoice({ f }: { f: Form }) {
  const { t } = useTranslation('f17');
  const id = useId();
  return (
    <div className="st-steps" role="radiogroup" aria-labelledby={id}>
      <span id={id}>{t('machine.level')}</span>
      {LEVELS.map((level) => (
        <label key={level} className="st-option">
          <input type="radio" name={id} checked={f.form.level === level} onChange={() => f.edit('level', level)} />
          {t(`machine.levels.${level}`)}
        </label>
      ))}
    </div>
  );
}

function HoursFields({ f }: { f: Form }) {
  const { t } = useTranslation('f17');
  const id = useId();
  const bad = f.invalid.has('hours');
  return (
    <div className="st-steps" role="group" aria-labelledby={id}>
      <span id={id}>{t('machine.hours')}</span>
      <label className="st-option">
        <input type="checkbox" checked={f.form.allDay} onChange={(e) => f.edit('allDay', e.target.checked)} />
        {t('machine.allDay')}
      </label>
      {!f.form.allDay && (
        <>
          <div className="st-buttons">
            {(['from', 'to'] as const).map((key) => (
              <label key={key} className="st-option">
                {t(`machine.${key}`)}
                <input type="time" className="sh-input" value={f.form[key]} aria-invalid={bad} aria-describedby={`${id}-hint`} onChange={(e) => f.edit(key, e.target.value)} />
              </label>
            ))}
          </div>
          <span id={`${id}-hint`} className={bad ? 'st-error' : 'st-hint'}>
            {t(bad ? 'machine.hoursInvalid' : 'machine.hoursHint')}
          </span>
        </>
      )}
    </div>
  );
}

export function StationLimits({ board }: { board: BoardSettings }) {
  const { t } = useTranslation('f17');
  const id = useId();
  const { count } = useUsageFormats();
  const f = useStationForm(board);
  const number = (key: 'maxSessions' | 'dailyTokens', min: number, max: number) => {
    const range = { min: count(min), max: count(max) };
    return (
      <NumberField
        id={`${id}-${key}`}
        label={t(`machine.${key}`)}
        value={f.form[key]}
        hint={t('machine.range', range)}
        error={f.invalid.has(key) ? t('machine.rangeInvalid', range) : undefined}
        onChange={(v) => f.edit(key, v)}
      />
    );
  };
  return (
    <form className="st-group" noValidate aria-labelledby={`${id}-title`} onSubmit={f.save}>
      <h3 id={`${id}-title`}>{t('machine.title')}</h3>
      <p className="st-hint">{t('machine.hint')}</p>
      <DialogField label={t('station.address')} hint={t('machine.addressHint')} error={f.invalid.has('address') ? t('station.addressInvalid') : undefined}>
        {(control) => <input {...control} type="url" autoComplete="off" spellCheck={false} value={f.form.address} onChange={(e) => f.edit('address', e.target.value)} />}
      </DialogField>
      <LevelChoice f={f} />
      <HoursFields f={f} />
      {number('maxSessions', 1, 8)}
      {number('dailyTokens', 100_000, 1_000_000_000)}
      <SaveBar changes={Object.keys(f.draft).length} saving={f.update.isPending} valid={!f.blocked} onUndo={f.undo}>
        {f.update.isError ? <span className="st-error">{t('f12:settings.saveError', { code: toApiError(f.update.error).code })}</span> : f.update.isSuccess && <span className="st-hint">{t('f12:settings.saved')}</span>}
      </SaveBar>
    </form>
  );
}
