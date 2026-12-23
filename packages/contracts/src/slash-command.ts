// Prompt của bước `agent` gọi trực tiếp slash command nào của repo (F06 R2b, F12 R2d; T-05-14). Một luật cho cả lúc tin cậy, lúc tạo
// session và lúc chạy: xét chữ GỐC (`prompt`, hoặc nội dung `prompt_file`) trước khi thay template, nên giá trị lúc chạy không đổi
// được lệnh đã xét.

/** Lệnh ở đầu prompt. `token`: nguyên văn sau `/` (có thể kèm tiền tố plugin); `dynamic`: tên có template, không biết trước là lệnh nào. */
export interface SlashCall {
  token: string;
  dynamic: boolean;
}

/** null = không gọi lệnh: không bắt đầu bằng `/` (bỏ khoảng trắng đầu), hoặc là đường dẫn như `/etc/hosts`. */
export function slashCommandOf(text: string): SlashCall | null {
  const m = /^\s*\/([^\s/]+)(\/?)/.exec(text);
  const token = m?.[1];
  if (token === undefined) return null;
  const dynamic = token.includes('{{');
  // Có template thì phần sau `/` cũng do giá trị quyết định: coi là gọi lệnh.
  return dynamic || m?.[2] === '' ? { token, dynamic } : null;
}
