// Danh sách provider ở Settings › Agent (F12 R5; AC-12-41): từ registry (`providers.status`), trạng thái đăng nhập (không
// hiện giá trị key), hướng dẫn đăng nhập = câu dịch từ `manifest.auth.loginHintKey` (NFR-10) + lệnh
// `manifest.auth.loginCommand` nguyên văn có nút sao chép. UI KHÔNG BAO GIỜ chạy lệnh này — không có điều khiển nào làm vậy.
// Provider đã đăng nhập mà bị phạm vi đọc cấp app chặn → thêm dòng lý do và chỗ cho phép theo project (AC-12-44).
// Đích `provider:<id>` của khung (bấm provider trên thanh trạng thái, AC-16-05; T-12-34) → cuộn tới provider đó và focus.
import type { ProviderStatus } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreenTarget } from '../../shell/context.tsx';
import { modelsHint, scopeBlocks, type ReadScope } from './agent-model.ts';

/**
 * Chuỗi do provider khai báo (`displayName`, `loginHintKey`) là khoá i18n nguyên văn kiểu `provider.claude.loginHint`:
 * tra trong `f12` với `keySeparator: false` (khoá phẳng), để `provider.claude` và `provider.claude.loginHint` cùng tồn tại.
 */
export function useProviderText(): (key: string, fallback: string) => string {
  const { t } = useTranslation('f12');
  return (key, fallback) => t(key, { keySeparator: false, defaultValue: fallback });
}

function CopyCommand({ command }: { command: string }) {
  const { t } = useTranslation('f12');
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <p>
      <code className="st-command">{command}</code>{' '}
      <button type="button" className="sh-btn" aria-label={t('agentSettings.copyCommand', { command })} onClick={() => void copy()}>
        {t('agentSettings.copy')}
      </button>{' '}
      <span className="st-hint" role="status">
        {state === 'copied' ? t('agentSettings.copied') : state === 'failed' ? t('agentSettings.copyFailed') : ''}
      </span>
    </p>
  );
}

function LoginHelp({ auth }: { auth: ProviderStatus['manifest']['auth'] }) {
  const { t } = useTranslation('f12');
  const text = useProviderText();
  return (
    <div className="st-login">
      <p className="st-hint">
        {t('agentSettings.loginHint')} {text(auth.loginHintKey, t('agentSettings.loginHintFallback'))}
      </p>
      {auth.loginCommand !== undefined && <CopyCommand command={auth.loginCommand} />}
    </div>
  );
}

/** Danh sách model đọc lúc nào (F12 R6). Chưa đăng nhập thì đã có hướng dẫn đăng nhập, không nói thêm. */
function ModelsRead({ p }: { p: ProviderStatus }) {
  const { t, i18n } = useTranslation('f12');
  if (p.auth.state === 'missing' || p.modelsReadAt === undefined) return null;
  const hint = modelsHint(p);
  const time = p.modelsReadAt === null ? null : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(p.modelsReadAt));
  const read = time === null ? t('agentSettings.modelsFallback') : t('agentSettings.modelsReadAt', { time });
  return (
    <>
      {hint && <p className="st-hint" role="status">{t(hint)}</p>}
      {!p.modelsPending && <p className="st-hint">{read}</p>}
    </>
  );
}

function ProviderItem({ p, readScope }: { p: ProviderStatus; readScope: ReadScope }) {
  const { t } = useTranslation('f12');
  const text = useProviderText();
  const ref = useRef<HTMLLIElement>(null);
  const name = text(p.manifest.displayName, p.manifest.id);
  useScreenTarget('provider', p.manifest.id, () => {
    ref.current?.scrollIntoView?.({ block: 'nearest' });
    ref.current?.focus();
  });
  return (
    <li ref={ref} tabIndex={-1} className="st-group" aria-label={name}>
      <div className="st-head">
        <div>
          <strong>{name}</strong>
          <div className="st-hint">
            {t('agentSettings.sdk', { version: p.sdkVersion ?? '—' })} · {t('agentSettings.roles', { roles: p.manifest.roles.join(', ') })}
          </div>
        </div>
        <div className={p.auth.state === 'ok' ? 'st-ok' : 'st-error'}>{t(`agentSettings.auth.${p.auth.state}`)}</div>
      </div>
      {p.auth.state !== 'ok' && <LoginHelp auth={p.manifest.auth} />}
      {p.auth.state === 'ok' && scopeBlocks(p, readScope) && <p className="st-warn">{t('agentSettings.scopeBlocked')}</p>}
      <ModelsRead p={p} />
      {p.modelsError !== null && p.models.length === 0 && <p className="st-hint">{t('agentSettings.modelsError')}</p>}
    </li>
  );
}

export function ProviderList({ items, readScope }: { items: readonly ProviderStatus[]; readScope: ReadScope }) {
  return (
    <ul className="st-providers">
      {items.map((p) => (
        <ProviderItem key={p.manifest.id} p={p} readScope={readScope} />
      ))}
    </ul>
  );
}
