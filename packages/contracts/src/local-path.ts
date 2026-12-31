// Rút gọn đường dẫn trên máy Windows trong chữ sắp gửi ra ngoài. Hàm thuần: chỉ nhìn chữ, không đọc đĩa.
const DRIVE = String.raw`(?<![\w.\\/-])/(?:mnt/)?[a-z]|(?<![A-Za-z0-9])[A-Za-z]:`;
const NAME = String.raw`[^\\/\s:*?"<>|\x60,;()]{1,100}`;
/** Dấu ngăn thư mục, tính cả kiểu viết đôi trong JSON. */
const SEP = String.raw`[\\/]{1,2}`;
/** Tên có dấu cách chỉ nhận khi ngay sau là dấu ngăn cùng kiểu, để không nuốt chữ của câu. */
const folder = (sep: string): string => String.raw`${NAME}(?:(?: ${NAME}){1,3}(?=\k<${sep}>))?`;

/** `<AIDEV_HOME>/worktrees/<mã session>`: phần còn lại là đường dẫn trong repo. */
const WORKTREE = new RegExp(String.raw`(?:${DRIVE})(?<w>${SEP})(?:${folder('w')}\k<w>){0,20}?worktrees\k<w>[0-9A-HJKMNP-TV-Z]{26}(?![\w-])(?<rest>\k<w>)?`, 'g');
const USER_HOME = new RegExp(String.raw`(?:${DRIVE})(?<u>${SEP})Users\k<u>${folder('u')}`, 'gi');

/** Bỏ thư mục worktree của session (còn đường dẫn trong repo); thư mục người dùng thành `~`. */
export const shortenLocalPaths = (text: string): string =>
  text.replace(WORKTREE, (...args) => ((args.at(-1) as { rest?: string }).rest === undefined ? '.' : '')).replace(USER_HOME, '~');
