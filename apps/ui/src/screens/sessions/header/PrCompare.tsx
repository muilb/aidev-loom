// Kết quả `compare` (F10 R6, R6d, §5; T-10-29): branch đã đẩy nhưng app không tạo PR. Có link thì bấm mở trang tạo PR, không có
// thì nhắc tự mở trang của host; hai nút chép tiêu đề và nội dung app đã soạn; một dòng lý do khi đã thử cách khác mà không được,
// kèm phần cuối stderr của lệnh tạo PR (engine đã che secret; chữ do lệnh in ra nên chỉ hiện như dữ liệu).
import type { Id, PrContent, PrCreatedPayload } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../../../components/PrLink.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { tKey } from '../../../i18n/keys.ts';
import { visibleCode } from '../common/visibleText.ts';

const REASON: Record<NonNullable<PrCreatedPayload['fallbackReason']>, string> = {
  gh_failed: tKey('f03:header.git.fallback.gh_failed'),
  command_failed: tKey('f03:header.git.fallback.command_failed'),
  command_no_url: tKey('f03:header.git.fallback.command_no_url'),
  command_timeout: tKey('f03:header.git.fallback.command_timeout'),
  untrusted_command: tKey('f03:header.git.fallback.untrusted_command'),
  remote_changed: tKey('f03:header.git.fallback.remote_changed'),
  machine_remote: tKey('f03:header.git.fallback.machine_remote'),
};

function CopyContent({ content }: { content: PrContent }) {
  const { t } = useTranslation('f03');
  const [done, setDone] = useState<'copiedTitle' | 'copiedBody' | 'copyContentFailed' | null>(null);
  const copy = async (text: string, ok: 'copiedTitle' | 'copiedBody') => {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(text);
      setDone(ok);
    } catch {
      setDone('copyContentFailed');
    }
  };
  return (
    <>
      <button type="button" className="sh-btn" onClick={() => void copy(content.title, 'copiedTitle')}>
        {t('header.git.copyTitle')}
      </button>
      <button type="button" className="sh-btn" onClick={() => void copy(content.body, 'copiedBody')}>
        {t('header.git.copyBody')}
      </button>
      <span role="status" className="sh-meta">
        {done && t(`header.git.${done}`)}
      </span>
    </>
  );
}

/** `eventId` của `pr_created`: chạy lại bước `git.pr` thì có event mới, nên nội dung cũng đọc lại. */
export function PrCompare({ sessionId, eventId, pr }: { sessionId: Id; eventId: number; pr: PrCreatedPayload }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const content = useQuery({
    queryKey: ['session.prContent', sessionId, eventId],
    queryFn: () => engine.call('session.prContent', { sessionId }),
  }).data;
  return (
    <>
      <span className="sh-meta">
        {pr.url === undefined ? (
          t('header.git.openHostPage')
        ) : (
          <>
            {t('header.git.compareText')}{' '}
            <bdi>{pr.url.startsWith('https://') ? <PrLink url={pr.url} /> : <code>{visibleCode(pr.url)}</code>}</bdi>
          </>
        )}
      </span>
      {content && <CopyContent key={eventId} content={content} />}
      {pr.fallbackReason && <span className="sh-git-warn sh-git-reason">{t(REASON[pr.fallbackReason])}</span>}
      {pr.missingEnv && <span className="sh-git-warn sh-git-reason">{t('header.git.missingEnv', { names: pr.missingEnv.map(visibleCode).join(', ') })}</span>}
      {content?.commandStderrTail && (
        <details className="sh-git-reason">
          <summary>{t('header.git.stderr')}</summary>
          <pre className="sh-git-stderr" tabIndex={0} role="group" aria-label={t('header.git.stderr')} dir="ltr">
            {visibleCode(content.commandStderrTail)}
          </pre>
        </details>
      )}
    </>
  );
}
