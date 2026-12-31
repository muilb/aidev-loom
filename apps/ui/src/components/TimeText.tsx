// Một mốc thời gian trong `<time>`: chữ theo ngôn ngữ đang chọn, `dateTime` là giờ UTC cho máy đọc. Giờ là số ms (epoch).
import { useTranslation } from 'react-i18next';
import { dateTimeFormat, type DateTimeText } from '../i18n/day.ts';

/** `format`: dạng riêng của màn, danh sách dài thì tạo một lần rồi truyền vào; vắng thì theo `dateTimeFormat`. */
export function TimeText({ at, format }: { at: number; format?: DateTimeText }) {
  const { i18n } = useTranslation();
  return <time dateTime={new Date(at).toISOString()}>{(format ?? dateTimeFormat(i18n.language)).format(at)}</time>;
}
