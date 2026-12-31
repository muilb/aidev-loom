// Rút gọn đường dẫn trên máy Windows trong chữ sắp gửi ra ngoài. Hàm thuần: chỉ nhìn chữ, không đọc đĩa. Chỉ nhận tên thư mục không có dấu
// cách: nhìn chữ thì không biết sau dấu cách còn là tên hay đã là chữ của câu, nên thà để sót phần sau còn hơn bỏ mất chữ của người dùng.
const DRIVE = String.raw`(?<![\w.\\/-])/(?:mnt/)?[a-z]|(?<![A-Za-z0-9])[A-Za-z]:`;
/** Dấu ngăn thư mục, tính cả kiểu viết đôi trong JSON. */
const SEP = String.raw`[\\/]{1,2}`;
const FOLDER = String.raw`[^\\/\s:*?"<>|\x60]{1,100}`;
/** Tên người dùng không kết thúc bằng dấu câu hay dấu định dạng, vì các dấu đó là của câu. */
const USER = String.raw`[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}._~$+-]{0,98}[\p{L}\p{M}\p{N}$])?`;

/** `<AIDEV_HOME>/worktrees/<mã session>`: phần còn lại là đường dẫn trong repo. */
const WORKTREE = new RegExp(String.raw`(?:${DRIVE})(?<w>${SEP})(?:${FOLDER}\k<w>){0,20}?worktrees\k<w>[0-9A-HJKMNP-TV-Z]{26}(?![\w-])(?<rest>\k<w>)?`, 'g');
const USER_HOME = new RegExp(String.raw`(?:${DRIVE})(?<u>${SEP})Users\k<u>${USER}`, 'giu');

/** Bỏ thư mục worktree của session (còn đường dẫn trong repo); thư mục người dùng thành `~`. */
export const shortenLocalPaths = (text: string): string =>
  text.replace(WORKTREE, (...args) => ((args.at(-1) as { rest?: string }).rest === undefined ? '.' : '')).replace(USER_HOME, '~');
