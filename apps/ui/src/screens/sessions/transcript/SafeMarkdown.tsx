// Markdown an toàn cho text của agent (F03 R4, AC-03-08). `react-markdown` không bật HTML thô (không dùng
// rehype-raw): `<script>`, `<img onerror>` hiện dạng chữ. Link chỉ giữ `https:` (bỏ `javascript:`, `data:`, `file:`…),
// mở ngoài app; ảnh không tải (tránh gọi mạng từ nội dung agent) mà hiện chữ thay thế.
import { memo, type ComponentProps } from 'react';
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

const components: Components = { a: SafeLink, img: NoImage };
const plugins = [remarkGfm];

export const SafeMarkdown = memo(function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={plugins} components={components} urlTransform={safeUrl} skipHtml={false}>
        {text}
      </Markdown>
    </div>
  );
});
