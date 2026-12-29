// Settings › Jev (F12 R18, AC-12-14; T-12-39): profile, tên biến môi trường chứa khoá, model ghim, thời gian chờ, trần lượt
// gọi; phần kết nối và lượng dùng ở `JevStatus`. App chỉ giữ TÊN biến. Lỡ dán khoá vào ô tên: thứ không giống tên biến bị
// chặn ngay lúc dán; tên trông giống khoá thì hỏi lại trước khi lưu; engine nhận ra giá trị khoá thì từ chối, ô trở về tên đang lưu, lỗi không nhắc lại nội dung đã dán.
import { DECISION_CALLS_PER_SESSION, DECISION_PROFILES, DEFAULT_DECISIONS_APP_SETTINGS, type DecisionsAppSettings, type SettingsView } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { editField, useDraft } from '../../shell/drafts.ts';
import { SecurityConfirm } from '../projects/SecurityConfirm.tsx';
import { JevStatus } from './JevStatus.tsx';
import { More } from './MoreCard.tsx';
import { NumberField } from './NumberField.tsx';
import { useUpdateSettings } from './hooks.ts';
import { PINNED_MODELS, TIMEOUT_SECONDS, checkJev, isKeyEnvName, keyEnvReason, looksLikeKey, usesOtherKeyEnv, withProfile, type JevDraft, type JevField, type KeyEnvReason } from './jev-model.ts';

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  hint: string;
  error?: string | undefined;
  onChange(v: string): void;
  onPaste?(e: ClipboardEvent<HTMLInputElement>): void;
}

function TextField({ id, label, value, hint, error, onChange, onPaste }: TextFieldProps) {
  return (
    <div className="st-number">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        className="sh-input st-guard-wide"
        autoComplete="off"
        spellCheck={false}
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.value)}
        onPaste={onPaste}
      />
      <span id={`${id}-hint`} className={error === undefined ? 'st-hint' : 'st-error'} role={error === undefined ? undefined : 'alert'}>
        {error ?? hint}
      </span>
    </div>
  );
}

const savedText = (s: DecisionsAppSettings, key: JevField): string => (key === 'timeout' ? String(s.timeoutMs / 1000) : key === 'calls' ? String(s.callsPerSession) : s[key]);
const NO_EDITS: JevDraft = {};

/** Nháp của form (giữ khi đổi danh mục, R25) + lưu: chỉ gửi khoá đã đổi; engine từ chối tên biến → bỏ nội dung đã gõ, giữ lỗi. */
function useJevForm(saved: DecisionsAppSettings) {
  const qc = useQueryClient();
  const update = useUpdateSettings();
  const edits = useDraft<JevDraft>('settings/jev/config', NO_EDITS);
  const draft = edits.value;
  const [keyError, setKeyError] = useState<KeyEnvReason | 'pasted' | null>(null);
  const [asking, setAsking] = useState(false);
  const confirmed = useRef(false);
  const { invalid, patch } = checkJev(draft, saved);
  const blocked = invalid.size > 0 || patch === null || update.isPending;

  const edit = (next: JevDraft) => {
    update.reset();
    edits.set(next);
  };
  const undo = () => {
    setKeyError(null);
    edit(NO_EDITS);
  };
  const dropKeyEnv = () => edits.set(({ keyEnv: _dropped, ...rest }) => rest);
  function send() {
    if (blocked) return;
    setKeyError(null);
    const done = () => {
      edits.saved(draft);
      void qc.invalidateQueries({ queryKey: ['decisions.status'] });
    };
    const failed = (err: unknown) => {
      const reason = keyEnvReason(toApiError(err).reason);
      if (reason === null) return;
      dropKeyEnv();
      setKeyError(reason);
      update.reset(); // bỏ cả nội dung vừa gửi khỏi trạng thái của form
    };
    update.mutateAsync({ decisions: patch }).then(done, failed);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    if (patch.keyEnv === undefined || !looksLikeKey(patch.keyEnv)) return send();
    confirmed.current = false;
    setAsking(true);
  }
  const confirm = () => {
    confirmed.current = true;
    send();
  };
  /** Đóng hộp xác nhận mà không đồng ý (Huỷ, Enter, Esc) → bỏ tên vừa nhập, các ô khác giữ nguyên. */
  const onAskingChange = (open: boolean) => {
    setAsking(open);
    if (!open && !confirmed.current) dropKeyEnv();
  };
  function pasteKeyEnv(e: ClipboardEvent<HTMLInputElement>) {
    if (isKeyEnvName(e.clipboardData.getData('text'))) return;
    e.preventDefault();
    setKeyError('pasted');
  }
  const setField = (key: JevField, v: string) => {
    if (key === 'keyEnv') setKeyError(null);
    // Đang đổi profile thì giữ cả model trùng bản đã lưu: model phải kiểm theo profile mới.
    edit(key === 'model' && draft.profile !== undefined ? { ...draft, model: v } : editField(draft, key, v, savedText(saved, key)));
  };
  return { draft, invalid, patch, blocked, update, keyError, asking, onAskingChange, confirm, submit, pasteKeyEnv, setField, edit, undo };
}
type JevFormState = ReturnType<typeof useJevForm>;

function ProfileField({ saved, form }: { saved: DecisionsAppSettings; form: JevFormState }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const profile = form.draft.profile ?? saved.profile;
  return (
    <fieldset className="st-group">
      <legend>{t('jev.profile.label')}</legend>
      {DECISION_PROFILES.map((p) => (
        <label key={p} className="st-option">
          <input type="radio" name={`${id}-profile`} checked={profile === p} onChange={() => form.edit(withProfile(form.draft, p, saved))} />
          {t(`jev.profile.${p}`)}
        </label>
      ))}
      {profile === 'aimlapi' && <p className="st-warn">{t('jev.profile.unverified')}</p>}
      {profile !== saved.profile && (
        <p className="st-warn" role="note">
          {t('jev.profile.changes', { profile: t(`jev.profile.${profile}`) })}
        </p>
      )}
    </fieldset>
  );
}

/** Tiêu đề của các ô ít dùng: giá trị đang có, hoặc báo có ô sai để người dùng mở ra sửa (ô sai làm nút Lưu tắt). */
function RareSummary({ draft, saved, invalid }: { draft: JevDraft; saved: DecisionsAppSettings; invalid: ReadonlySet<JevField> }) {
  const { t } = useTranslation('f12');
  const value = (key: JevField) => draft[key] ?? savedText(saved, key);
  const wrong = (['model', 'timeout', 'calls'] as const).some((k) => invalid.has(k));
  return (
    <>
      <strong>{t('jev.config.rare')}</strong>
      {wrong ? <span className="st-error">{t('jev.config.rareError')}</span> : <span className="st-hint">{t('jev.config.rareValues', { model: value('model'), timeout: value('timeout'), calls: value('calls') })}</span>}
    </>
  );
}

function JevForm({ saved, form }: { saved: DecisionsAppSettings; form: JevFormState }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const { draft, invalid, update, keyError } = form;
  const profile = draft.profile ?? saved.profile;
  const keyEnv = draft.keyEnv ?? saved.keyEnv;
  const keyEnvError = keyError ?? (invalid.has('keyEnv') ? 'format' : null);
  const calls = { min: DECISION_CALLS_PER_SESSION.min, max: DECISION_CALLS_PER_SESSION.max };
  return (
    <form className="st-group" noValidate aria-labelledby={`${id}-title`} onSubmit={form.submit}>
      <h3 id={`${id}-title`}>{t('jev.config.title')}</h3>
      <ProfileField saved={saved} form={form} />
      <TextField
        id={`${id}-keyEnv`}
        label={t('jev.keyEnv.label')}
        value={keyEnv}
        hint={t(usesOtherKeyEnv(profile, keyEnv) ? 'jev.keyEnv.replaced' : 'jev.keyEnv.hint')}
        error={keyEnvError ? t(`jev.keyEnv.error.${keyEnvError}`) : undefined}
        onChange={(v) => form.setField('keyEnv', v)}
        onPaste={form.pasteKeyEnv}
      />
      <More summary={<RareSummary draft={draft} saved={saved} invalid={invalid} />}>
        <TextField
          id={`${id}-model`}
          label={t('jev.model.label')}
          value={draft.model ?? saved.model}
          hint={t('jev.model.hint', { model: PINNED_MODELS[profile] })}
          error={invalid.has('model') ? t('jev.model.error', { model: PINNED_MODELS[profile] }) : undefined}
          onChange={(v) => form.setField('model', v)}
        />
        <NumberField
          id={`${id}-timeout`}
          label={t('jev.timeout.label')}
          value={draft.timeout ?? savedText(saved, 'timeout')}
          hint={t('jev.timeout.hint', TIMEOUT_SECONDS)}
          error={invalid.has('timeout') ? t('limits.parallel.rangeError', TIMEOUT_SECONDS) : undefined}
          onChange={(v) => form.setField('timeout', v)}
        />
        <NumberField
          id={`${id}-calls`}
          label={t('jev.calls.label')}
          value={draft.calls ?? savedText(saved, 'calls')}
          hint={t('jev.calls.hint', calls)}
          error={invalid.has('calls') ? t('limits.parallel.rangeError', calls) : undefined}
          onChange={(v) => form.setField('calls', v)}
        />
      </More>
      <SaveBar changes={Object.keys(draft).length} saving={update.isPending} valid={!form.blocked} onUndo={form.undo}>
        {update.isError ? <span className="st-error">{t('settings.saveError', { code: toApiError(update.error).code })}</span> : update.isSuccess && <span className="st-hint">{t('settings.saved')}</span>}
      </SaveBar>
      <SecurityConfirm
        open={form.asking}
        onOpenChange={form.onAskingChange}
        onConfirm={form.confirm}
        title={t('jev.keyEnv.confirm.title')}
        body={t('jev.keyEnv.confirm.body')}
        risks={[t('jev.keyEnv.confirm.stored'), t('jev.keyEnv.confirm.ifKey')]}
        cancel={t('jev.keyEnv.confirm.cancel')}
        yes={t('jev.keyEnv.confirm.yes')}
      />
    </form>
  );
}

export function JevSettings({ view }: { view: Pick<SettingsView, 'decisions'> }) {
  const { t } = useTranslation('f12');
  const saved = view.decisions ?? DEFAULT_DECISIONS_APP_SETTINGS;
  const form = useJevForm(saved);
  return (
    <div className="st-form">
      <p className="st-hint">{t('jev.intro')}</p>
      <JevStatus settings={saved} unsaved={form.patch !== null || form.invalid.size > 0}>
        <JevForm saved={saved} form={form} />
      </JevStatus>
    </div>
  );
}
