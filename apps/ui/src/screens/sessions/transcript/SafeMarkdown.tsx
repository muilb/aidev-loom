// Markdown an toàn cho text của agent (F03 R4, AC-03-08). `react-markdown` không bật HTML thô (không dùng
// rehype-raw): `<script>`, `<img onerror>` hiện dạng chữ. Link chỉ giữ `https:` (bỏ `javascript:`, `data:`, `file:`…),
// mở ngoài app; ảnh không tải (tránh gọi mạng từ nội dung agent) mà hiện chữ thay thế.
import { isValidElement, memo, useMemo, type ComponentProps, type ReactNode } from 'react';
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

/** Khối mã có tên trong `fences` (cách nhau bằng dấu cách) thay bằng `instead`; khối khác hiện như thường. */
const replaceFences = (fences: string, instead: ReactNode): Components => ({
  ...components,
  pre: (p) => {
    const name = isValidElement<{ className?: string }>(p.children) ? p.children.props.className?.replace('language-', '') : undefined;
    return name !== undefined && fences.split(' ').includes(name) ? instead : <CodeBlock {...p} />;
  },
});

const components: Components = { a: SafeLink, img: NoImage, pre: CodeBlock };
const plugins = [remarkGfm];

export interface WritingBlock {
  fence: string;
  writing: ReactNode;
}

export interface SafeMarkdownProps {
  text: string;
  /** Tên các khối mã đã hiện ở chỗ khác nên bỏ khỏi chữ, cách nhau bằng dấu cách. Là một chuỗi để không vẽ lại khi danh sách không đổi. */
  hideFences?: string | undefined;
  /** Khối đang viết dở: hiện `writing` thay cho chữ thô. */
  writing?: WritingBlock | undefined;
}

export const SafeMarkdown = memo(function SafeMarkdown({ text, hideFences, writing }: SafeMarkdownProps) {
  const parts = useMemo(() => {
    if (hideFences !== undefined) return replaceFences(hideFences, null);
    return writing === undefined ? components : replaceFences(writing.fence, writing.writing);
  }, [hideFences, writing]);
  return (
    <div className="md">
      <Markdown remarkPlugins={plugins} components={parts} urlTransform={safeUrl} skipHtml={false}>
        {text}
      </Markdown>
    </div>
  );
});
