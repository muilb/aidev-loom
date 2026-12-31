/** Đoạn mã một dòng của Markdown. Chữ có dấu ` thì dùng hàng rào dài hơn mọi dãy dấu mã trong chữ. */
export function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest === 0 ? `\`${text}\`` : `${fence} ${text} ${fence}`;
}
