// Markdown an toàn cho text của agent (F03 R4, AC-03-08). `react-markdown` không bật HTML thô (không dùng
// rehype-raw): `<script>`, `<img onerror>` hiện dạng chữ. Link chỉ giữ `https:` (bỏ `javascript:`, `data:`, `file:`…),
// mở ngoài app; ảnh không tải (tránh gọi mạng từ nội dung agent) mà hiện chữ thay thế.
import { DRAFT_FENCE } from '@aidev/contracts';
import { isValidElement, memo, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Chỉ link `https:` được giữ; mọi giao thức khác (kể cả `javascript:`) → bỏ href. */
export function safeUrl(url: string): string {
  try {
    return new URL(url).protocol === 'https:' ? url : '';
  } catch {
    return '';
  }
}

function SafeLink({ href, children }: ComponentProps<'a'>) {
  if (!href) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function NoImage({ alt }: ComponentProps<'img'>) {
  return <span className="md-image-alt">{alt ? `[${alt}]` : ''}</span>;
}

/** Khối code dài hơn khung cuộn ngang; focus được để cuộn bằng phím mũi tên (F03 R15). */
function CodeBlock({ children }: ComponentProps<'pre'>) {
  const { t } = useTranslation('f03');
  return (
    <pre tabIndex={0} role="group" aria-label={t('transcript.codeBlock')}>
      {children}
    </pre>
  );
}

/** Khối thẻ nháp (F04 R11): hiện thành dòng riêng nên bỏ khỏi chữ; đang viết thì chỉ báo là đang viết. */
const isCards = (children: ReactNode) => isValidElement<{ className?: string }>(children) && children.props.className === `language-${DRAFT_FENCE}`;
const NoCards = (p: ComponentProps<'pre'>) => (isCards(p.children) ? null : <CodeBlock {...p} />);
function WritingCards(p: ComponentProps<'pre'>) {
  const { t } = useTranslation('f03');
  return isCards(p.children) ? <p className="tr-note">{t('transcript.draftWriting')}</p> : <CodeBlock {...p} />;
}

const components: Components = { a: SafeLink, img: NoImage, pre: CodeBlock };
const byCards = { hidden: { ...components, pre: NoCards }, writing: { ...components, pre: WritingCards } };
const plugins = [remarkGfm];

export const SafeMarkdown = memo(function SafeMarkdown({ text, cards }: { text: string; cards?: 'hidden' | 'writing' | undefined }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={plugins} components={cards ? byCards[cards] : components} urlTransform={safeUrl} skipHtml={false}>
        {text}
      </Markdown>
    </div>
  );
});
