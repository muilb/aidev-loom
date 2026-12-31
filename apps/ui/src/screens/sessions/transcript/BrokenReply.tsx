// Khối trong câu trả lời sai khuôn: sai ở đâu và nút "Nhờ AI sửa lỗi". Dùng chung cho thẻ nháp (F17 R43) và workflow nháp (F05 R12).
import { FixButton } from './FixButton.tsx';
import './reply-block.css';

export interface BrokenReplyProps {
  /** Chữ đã dịch của từng loại khối. */
  text: { title: string; fix: string; failed(code: string): string };
  /** Rỗng = lỗi đã ghi ở chỗ khác trên màn. */
  lines: readonly string[];
  /** Khối mới nhất mới có nút sửa. */
  latest: boolean;
  canSend: boolean;
  /** Gửi các lỗi cho agent; ném lỗi engine khi không gửi được. */
  onFix(): Promise<void>;
}

export function BrokenReply({ text, lines, latest, canSend, onFix }: BrokenReplyProps) {
  return (
    <div className="dr-block dr-block-broken" role="group" aria-label={text.title}>
      <p>{text.title}</p>
      {lines.length > 0 && (
        <ul>
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {latest && <FixButton label={text.fix} failedText={text.failed} canSend={canSend} onFix={onFix} />}
    </div>
  );
}
