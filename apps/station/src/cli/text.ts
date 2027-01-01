// Mọi chữ của dòng lệnh, gom một chỗ để sau này thêm tiếng Nhật.
import { groupFingerprint } from '@aidev/contracts';
import type { InviteRefusal } from '@aidev/station-board';
import type { SetupProblem } from '../setup/home.ts';

const USAGE = `Cách dùng: station <lệnh> [--data <thư mục>]

  init [--name <tên trạm>] [--host <địa chỉ IP>] [--port <cổng>] [--allow-public-address]
       [--backup-dir <thư mục>]
  start [--log <file>]      chạy trạm; --log ghi thêm mọi dòng vào file
  status                    xem trạm có đang chạy không, địa chỉ, dấu nhận dạng
  invite <tên thành viên>   tạo mã mời dùng một lần, hết hạn sau 24 giờ
  devices                   danh sách máy đã vào trạm
  revoke <mã máy>           thu hồi khoá của một máy
  cert show | cert renew    xem dấu nhận dạng, hoặc tạo lại chứng chỉ
  backup now                chụp một bản sao lưu ngay; trạm đang chạy thì mỗi ngày tự chụp một bản
  restore [<bản>]           khôi phục một bản sao lưu; không ghi tên bản thì in danh sách

Không có --data thì dùng biến AIDEV_STATION_DIR, rồi tới thư mục .aidev-station trong thư mục người dùng.
Chạy từ repo thì thay "station" bằng: pnpm --filter @aidev/station station`;

export const TEXT = {
  usage: USAGE,
  problems: {
    exists: 'Thư mục này đã có trạm. Chạy "start" để mở trạm đó.',
    not_empty: 'Thư mục này đang có file khác. Hãy chọn một thư mục trống.',
    dir_exists: 'Thư mục này đã có sẵn. Hãy chọn một thư mục chưa có, trạm sẽ tự tạo.',
    missing: 'Thư mục này chưa có trạm. Chạy "init" trước.',
    config_invalid: 'Cấu hình không hợp lệ: cần tên trạm một dòng, địa chỉ IP (không phải tên máy) và cổng.',
    cert_invalid: 'Không đọc được chứng chỉ của trạm. Chạy "cert renew" để tạo lại, rồi từng người xác nhận dấu mới.',
    backup_dir_invalid: 'Thư mục sao lưu phải là đường dẫn đầy đủ và nằm ngoài thư mục dữ liệu.',
    inside_program: 'Thư mục dữ liệu và thư mục sao lưu phải nằm ngoài thư mục chương trình, vì lên bản mới là xoá cả thư mục đó. Đang nằm trong đó thì chuyển ra ngoài rồi chạy lại.',
    db_missing: 'Thư mục này mất file dữ liệu station.db. Khôi phục từ bản sao lưu bằng "restore".',
    public_address: 'Địa chỉ này nằm ngoài mạng nội bộ nên trạm không chạy. Nếu chủ ý, chạy "init" với --allow-public-address.',
  } satisfies Record<SetupProblem, string>,
  inviteRefused: {
    name_invalid: 'Tên thành viên phải có chữ, trên một dòng, tối đa 100 ký tự.',
    members_full: 'Trạm đã đủ số thành viên.',
    devices_full: 'Thành viên này đã đủ số máy. Thu hồi một máy cũ trước.',
  } satisfies Record<InviteRefusal, string>,
  defaultName: 'Trạm của nhóm',
  noLocalAddress: 'Không tìm thấy địa chỉ mạng nội bộ của máy này. Hãy ghi rõ bằng --host.',
  created: (dir: string) => `Đã tạo trạm ở ${dir}. Chạy "start" để mở.`,
  started: (name: string) => `Trạm "${name}" đang chạy.`,
  running: (name: string, yes: boolean) => `Trạm "${name}": ${yes ? 'đang chạy' : 'không chạy, hoặc đang chạy với chứng chỉ cũ'}.`,
  launched: (at: string) => `Lần tự chạy gần nhất (${at}): Windows đã gọi được trạm. Lý do trạm dừng nằm trong station.log.`,
  launchFailed: (at: string, code: string) => `Lần tự chạy gần nhất (${at}): Windows không gọi được trạm, mã lỗi ${code}. Hay gặp nhất là máy chưa liên lạc được máy chủ miền công ty. Xem mục "Trạm không tự chạy" trong HUONG-DAN.md.`,
  address: (url: string) => `Địa chỉ: ${url}`,
  fingerprint: (value: string) => `Dấu nhận dạng: ${groupFingerprint(value)}`,
  newFingerprint: (value: string) => `Dấu nhận dạng mới: ${groupFingerprint(value)}`,
  renewNote: 'Khởi động lại trạm để dùng. Từng người phải xác nhận dấu mới ở Settings › Trạm; khoá của máy giữ nguyên.',
  invite: (name: string, code: string) => `Mã mời cho ${name}: ${code}`,
  inviteNote: (until: string) => `Dùng một lần, tới ${until}. Gửi kèm hai dòng dưới để người đó so dấu:`,
  noDevices: 'Chưa có máy nào vào trạm.',
  lastSeen: (at: string | null) => `nối lần cuối ${at ?? 'chưa có'}`,
  revokedAt: (at: string) => `đã thu hồi ${at}`,
  counts: (members: number, devices: number) => `Thành viên: ${members} · Máy: ${devices}`,
  revoked: 'Đã thu hồi. Máy đó không đọc hay ghi được nữa.',
  revokeFailed: 'Không có máy này, hoặc máy đã bị thu hồi. Xem mã máy bằng "devices".',
  alreadyRunning: 'Trạm này đang chạy. Hãy dừng nó trước.',
  backupSaved: (file: string) => `Đã sao lưu vào ${file}`,
  backupFailed: (detail: string) => `Chưa sao lưu được, sẽ thử lại sau một giờ: ${detail}`,
  upgradeCopied: (file: string) => `Dữ liệu vừa được nâng cho bản trạm này. Bản chụp trước lúc nâng: ${file}`,
  upgradeNotCopied: (detail: string) => `Không chụp được dữ liệu trước lúc nâng, nên không có bản để quay lại bản trạm cũ: ${detail}`,
  lastBackup: (name: string | undefined, dir: string) => `Bản sao lưu mới nhất: ${name ?? 'chưa có'} (${dir})`,
  noBackups: (dir: string) => `Chưa có bản sao lưu nào ở ${dir}.`,
  backups: (dir: string) => `Các bản sao lưu ở ${dir}, mới nhất trước:`,
  notABackup: (file: string) => `${file} không phải bản sao lưu của trạm, hoặc đã hỏng. Dữ liệu đang có không đổi.`,
  restored: 'Đã khôi phục. Chạy "start"; các app sẽ tự tải lại cả bảng.',
  previousKept: (file: string) => `Dữ liệu trước khi khôi phục nằm ở ${file}. Xoá khi không cần nữa.`,
  inviteAgain: (device: string) => `Phải mời lại: ${device}`,
  accessUnknown: 'Không có dữ liệu cũ để so, nên khoá đã thu hồi sau lúc chụp có thể dùng lại được. Hãy xem "devices" và thu hồi lại.',
  portInUse: 'Cổng này đang có chương trình khác dùng. Có thể trạm đã chạy rồi.',
  requestFailed: (detail: string) => `Lỗi khi trả lời một yêu cầu: ${detail}`,
  failed: (detail: string) => `Không làm được: ${detail}`,
  notPrivate: (target: string, windows: boolean) => {
    const fix = windows
      ? 'Mở Properties › Security của mục đó, chỉ để lại tài khoản của bạn, SYSTEM và Administrators.'
      : `Chạy: chmod go= "${target}" (và chown về tài khoản chạy trạm nếu cần).`;
    return `Tài khoản khác đọc được ${target}. Trạm không dùng thư mục hay file mở cho người khác.\n${fix}`;
  },
};
