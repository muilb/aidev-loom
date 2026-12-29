// Settings › Jev › "Thử câu hỏi" (F12 R20, F14 R21; T-12-40): state + loại câu hỏi + phương án (hoặc mẫu sẵn của điểm built-in)
// → `decision.test` sau khi xác nhận (request thật, tốn token) → xác suất từng phương án, quyết định theo ngưỡng, model thực tế,
// độ trễ, token. Engine không ghi bản ghi, không trừ ngân sách session. Sửa form → bỏ kết quả cũ (kết quả luôn khớp với form).
import type { ApiInput, ApiOutput, DecisionsStatus } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { ChoiceOptions, FieldError, NoulCriteria, RuleField, ScoreLevels, useFormat } from './JevQuestionFields.tsx';
import {
  EMPTY_DRAFT,
  QUESTION_KINDS,
  TEMPLATE_POINTS,
  appliedRule,
  buildTest,
  fromTemplate,
  sortedProbabilities,
  type PlaygroundDraft,
  type PlaygroundError,
  type TemplatePoint,
} from './jev-playground-model.ts';
import { MoreCard } from './MoreCard.tsx';

type Answered = Extract<ApiOutput<'decision.test'>, { status: 'answered' }>;

function Answer({ result, input }: { result: Answered; input: ApiInput<'decision.test'> }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const { nf, pf } = useFormat();
  const rule = appliedRule(input);
  return (
    <>
      <p>
        <strong className={result.outcome === 'accept' ? 'st-ok' : 'st-warn'}>
          {result.outcome === 'accept' ? t('jev.test.result.accept', { label: result.label ?? '' }) : t('jev.test.result.uncertain')}
        </strong>
      </p>
      <p className="st-hint">
        {rule.kind === 'minConfidence'
          ? t('jev.test.result.ruleScore', { value: pf.format(rule.value) })
          : rule.lower === null
            ? t('jev.test.result.ruleChoice', { value: pf.format(rule.value) })
            : t('jev.test.result.ruleNoul', { value: pf.format(rule.value), lower: pf.format(rule.lower) })}
      </p>
      <table className="st-table" aria-labelledby={`${id}-p`}>
        <caption id={`${id}-p`}>{t('jev.test.result.probabilities')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('jev.test.result.option')}</th>
            <th scope="col">{t('jev.test.result.probability')}</th>
          </tr>
        </thead>
        <tbody>
          {sortedProbabilities(result).map(([label, p]) => (
            <tr key={label}>
              <th scope="row">
                <code>{label}</code>
              </th>
              <td>{pf.format(p)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(result.confidence !== null || result.score !== null) && (
        <p>
          {result.score !== null && t('jev.test.result.score', { score: pf.format(result.score) })}{' '}
          {result.confidence !== null && t('jev.test.result.confidence', { value: pf.format(result.confidence) })}
        </p>
      )}
      <dl className="st-facts">
        <dt>{t('jev.test.result.model')}</dt>
        <dd>
          <code>{result.model}</code>
        </dd>
        <dt>{t('jev.test.result.latency')}</dt>
        <dd>{t('jev.test.result.ms', { ms: nf.format(result.latencyMs) })}</dd>
        <dt>{t('jev.test.result.tokens')}</dt>
        <dd>{t('jev.test.result.tokenCounts', { input: nf.format(result.usage.inputTokens), output: nf.format(result.usage.outputTokens) })}</dd>
      </dl>
      {result.truncated && <p className="st-warn">{t('jev.test.result.truncated')}</p>}
    </>
  );
}

function Result({ result, input }: { result: ApiOutput<'decision.test'>; input: ApiInput<'decision.test'> }) {
  const { t } = useTranslation('f12');
  if (result.status === 'answered') return <Answer result={result} input={input} />;
  // `message` là câu của máy chủ ngoài: chỉ hiện nghĩa của mã, HTTP status và request id để tra (như "Gửi câu hỏi thử").
  const { code, status, requestId } = result.error;
  return (
    <p className="st-error">
      {t(`jev.probe.error.${code}`)} {status !== null && `HTTP ${status}.`} {requestId !== null && t('jev.probe.requestId', { id: requestId })}
    </p>
  );
}

function SendButton({ disabled, onSend }: { disabled: boolean; onSend(): void }) {
  const { t } = useTranslation('f12');
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        <button type="button" className="sh-btn sh-btn-primary" disabled={disabled}>
          {t('jev.test.send')}
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="st-overlay" />
        <AlertDialog.Content className="st-dialog">
          <AlertDialog.Title>{t('jev.test.confirm.title')}</AlertDialog.Title>
          <AlertDialog.Description>{t('jev.test.confirm.cost')}</AlertDialog.Description>
          <div className="st-actions">
            <AlertDialog.Cancel asChild>
              <button type="button">{t('agentSettings.cancel')}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="st-primary" onClick={onSend}>
                {t('jev.probe.confirm')}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function TemplatePicker({ value, onPick }: { value: PlaygroundDraft['template']; onPick(v: string): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  return (
    <div className="st-number">
      <label htmlFor={id}>{t('jev.test.template.label')}</label>
      <select className="sh-input" id={id} value={value} onChange={(e) => onPick(e.target.value)}>
        <option value="custom">{t('jev.test.template.custom')}</option>
        {TEMPLATE_POINTS.map((p) => (
          <option key={p} value={p}>
            {t(`jev.points.name.${p}`)}
          </option>
        ))}
      </select>
      <span className="st-hint">{t('jev.test.template.hint')}</span>
    </div>
  );
}

function ModelChoice({ value, onChange }: { value: PlaygroundDraft['model']; onChange(m: PlaygroundDraft['model']): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  return (
    <fieldset className="st-group">
      <legend>{t('jev.test.model.label')}</legend>
      {(['pinned', 'latest'] as const).map((m) => (
        <label key={m} className="st-option">
          <input type="radio" name={id} checked={value === m} onChange={() => onChange(m)} />
          {t(`jev.test.model.${m}`)}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * `points` = điểm built-in từ `decisions.status` (ngưỡng hiện hành cho mẫu); `disabled` như "Gửi câu hỏi thử": cài đặt chưa
 * lưu (lần thử dùng cài đặt đang lưu) hoặc chưa có khoá. `settingsKey` đổi (lưu cài đặt mới) → bỏ kết quả cũ, giữ form.
 */
export function JevPlayground({ points, disabled, settingsKey }: { points: DecisionsStatus['points'] | undefined; disabled: 'unsaved' | 'noKey' | null; settingsKey: string }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const engine = useEngine();
  const [draft, setDraft] = useState<PlaygroundDraft>(EMPTY_DRAFT);
  const test = useMutation({ mutationFn: (input: ApiInput<'decision.test'>) => engine.call('decision.test', input) });
  useEffect(() => test.reset(), [settingsKey]);
  const { input, errors } = buildTest(draft);
  // Lỗi chỉ hiện sau khi đã gõ gì đó: form trống lúc mở không đỏ cả trang.
  const shown = draft === EMPTY_DRAFT ? new Set<PlaygroundError>() : errors;
  const edit = (next: PlaygroundDraft) => {
    test.reset();
    setDraft(next);
  };
  const set = (patch: Partial<PlaygroundDraft>) => edit({ ...draft, ...patch });
  const pickTemplate = (v: string) => {
    if (v === 'custom') return set({ template: 'custom' });
    const point = v as TemplatePoint;
    edit(fromTemplate(draft, point, points?.find((p) => p.point === point)?.threshold));
  };
  const part = { draft, errors: shown, set };
  return (
    <MoreCard id={`${id}-title`} title={t('jev.test.title')} summary={t('jev.test.summary')}>
      <p className="st-hint">{t('jev.test.hint')}</p>
      <TemplatePicker value={draft.template} onPick={pickTemplate} />
      <fieldset className="st-group">
        <legend>{t('jev.test.kind.label')}</legend>
        {QUESTION_KINDS.map((k) => (
          <label key={k} className="st-option">
            <input type="radio" name={`${id}-kind`} checked={draft.kind === k} onChange={() => set({ kind: k })} />
            {t(`jev.test.kind.${k}`)}
          </label>
        ))}
      </fieldset>
      <div className="st-number">
        <label htmlFor={`${id}-q`}>{t('jev.test.instructions.label')}</label>
        <textarea id={`${id}-q`} className="sh-input st-guard-wide" rows={2} value={draft.instructions} aria-invalid={shown.has('instructions')} onChange={(e) => set({ instructions: e.target.value })} />
        <FieldError id={`${id}-q-err`} errors={shown} codes={['instructions']} />
      </div>
      {draft.kind === 'noul' ? <NoulCriteria {...part} /> : draft.kind === 'choice' ? <ChoiceOptions {...part} /> : <ScoreLevels {...part} />}
      <div className="st-number">
        <label htmlFor={`${id}-state`}>{t('jev.test.state.label')}</label>
        <textarea id={`${id}-state`} className="sh-input st-guard-wide" rows={8} spellCheck={false} value={draft.state} aria-invalid={shown.has('state')} aria-describedby={`${id}-state-hint`} onChange={(e) => set({ state: e.target.value })} />
        <span id={`${id}-state-hint`} className={shown.has('state') ? 'st-error' : 'st-hint'}>
          {t(shown.has('state') ? 'jev.test.error.state' : 'jev.test.state.hint')}
        </span>
      </div>
      <RuleField {...part} />
      <ModelChoice value={draft.model} onChange={(model) => set({ model })} />
      <div className="st-actions">
        <SendButton disabled={disabled !== null || input === null || test.isPending} onSend={() => input && test.mutate(input)} />
      </div>
      {disabled !== null && <p className="st-hint">{t(`jev.test.disabled.${disabled}`)}</p>}
      <div role="status" aria-live="polite">
        {test.isPending ? (
          <p>{t('jev.probe.running')}</p>
        ) : test.isError ? (
          <p className="st-error">{t('jev.probe.failed', { code: toApiError(test.error).code })}</p>
        ) : (
          test.data && test.variables && <Result result={test.data} input={test.variables} />
        )}
      </div>
    </MoreCard>
  );
}
