// "Thử guard" (F12 R17, AC-12-12; T-12-38): một lần gọi tool mẫu → `guard.test` → quyết định và thời gian từng tầng. Engine
// chạy lệnh guard thật trên máy (đúng cấu hình đã lưu), không tạo session. Đổi ô nhập, project hay danh sách guard → bỏ kết quả cũ.
import { type AppGuard, GUARD_SLOW_MS, type GuardTestOutput, slowGuardLayers } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleCommand } from '../sessions/common/visibleText.ts';
import { MoreCard } from './MoreCard.tsx';
import { SAMPLE_INPUTS, parseInput, sampleText } from './guard-model.ts';

type Layer = GuardTestOutput['layers'][number];

function LayerItem({ layer, slow }: { layer: Layer; slow: boolean }) {
  const { t } = useTranslation('f12');
  const name = layer.layer.startsWith('guard:') ? t('security.guards.test.layer.guard', { name: layer.layer.slice(6) }) : t(`security.guards.test.layer.${layer.layer as 'profile' | 'sensitive' | 'read_scope'}`);
  const tone = layer.decision === 'deny' ? 'st-error' : layer.decision === 'allow' ? 'st-ok' : 'st-hint';
  return (
    <li>
      <span>{name}</span>: <strong className={tone}>{t(`security.guards.test.decision.${layer.decision}`)}</strong>
      {layer.decision !== 'skipped' && <span className="st-hint"> {t('security.guards.test.ms', { ms: layer.ms })}</span>}
      {layer.reason !== undefined && (
        <p className="st-hint">
          {t('security.guards.test.reason')} <bdi>{visibleCommand(layer.reason)}</bdi>
        </p>
      )}
      {slow && <p className="st-warn">{t('security.guards.test.slow', { ms: GUARD_SLOW_MS })}</p>}
    </li>
  );
}

function Result({ out }: { out: GuardTestOutput }) {
  const { t } = useTranslation('f12');
  const slow = slowGuardLayers(out);
  const denied = out.layers.some((l) => l.decision === 'deny');
  return (
    <section aria-label={t('security.guards.test.result')}>
      <p role="status">
        <strong className={denied ? 'st-error' : 'st-ok'}>{t(denied ? 'security.guards.test.blocked' : 'security.guards.test.passed')}</strong>{' '}
        <span className="st-hint">{t('security.guards.test.total', { ms: out.totalMs })}</span>
      </p>
      <ol className="st-patterns">
        {out.layers.map((l, i) => (
          <LayerItem key={i} layer={l} slow={slow.includes(l.layer)} />
        ))}
      </ol>
    </section>
  );
}

export function GuardTester({ projectId, guards }: { projectId: string | null; guards: readonly AppGuard[] }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const engine = useEngine();
  const [tool, setTool] = useState('Read');
  const [text, setText] = useState(() => sampleText('Read'));
  const input = parseInput(text);
  const test = useMutation({ mutationFn: (req: { tool: string; input: Record<string, unknown> }) => engine.call('guard.test', { ...req, ...(projectId ? { projectId } : {}) }) });
  const shown = JSON.stringify([tool, text, projectId, guards]);
  useEffect(() => void test.reset(), [shown]);

  const pickTool = (next: string) => {
    // Người dùng chưa sửa input mẫu → đổi theo tool mới.
    if (text === sampleText(tool)) setText(sampleText(next));
    setTool(next);
  };
  return (
    <MoreCard id={`${id}-title`} level={4} title={t('security.guards.test.title')} summary={t('security.guards.test.summary')}>
      <p className="st-hint">{t('security.guards.test.hint')}</p>
      <div className="st-number">
        <label htmlFor={`${id}-tool`}>{t('security.guards.test.tool')}</label>
        <select className="sh-input" id={`${id}-tool`} value={tool} onChange={(e) => pickTool(e.target.value)}>
          {Object.keys(SAMPLE_INPUTS).map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
      <div className="st-number">
        <label htmlFor={`${id}-input`}>{t('security.guards.test.input')}</label>
        <textarea id={`${id}-input`} className="sh-input st-guard-wide" rows={4} value={text} spellCheck={false} aria-invalid={input === null} onChange={(e) => setText(e.target.value)} />
        {input === null && (
          <p className="st-error" role="alert">
            {t('security.guards.test.badInput')}
          </p>
        )}
      </div>
      <div className="st-actions">
        <button type="button" className="sh-btn" disabled={input === null || test.isPending} onClick={() => input && test.mutate({ tool, input })}>
          {t(test.isPending ? 'security.guards.test.running' : 'security.guards.test.run')}
        </button>
      </div>
      {test.isError && (
        <p className="st-error" role="alert">
          {t('security.guards.test.failed', { code: toApiError(test.error).reason ?? toApiError(test.error).code })}
        </p>
      )}
      {test.isSuccess && <Result out={test.data} />}
    </MoreCard>
  );
}
