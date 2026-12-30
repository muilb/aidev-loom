// Bảng mẫu tiếng Việt và Nhật cho T-17-92, T-17-93. Dữ liệu giả.

const row = (n: number): string => `${n}\tViệc số ${n}\tMô tả ${n}\t"Có nút ${n}\nCó test"\t${n === 2 ? '3 ngày' : 'S'}\tLan\t${n}/1`;
/** AC-17-59: 30 hàng chép từ Excel, hàng 11 là tiêu đề nhóm; cột "Hạn" không có ô tương ứng; hàng 3 của bảng có cỡ "3 ngày". */
export const EXCEL_VI = ['STT\tViệc\tMô tả\tĐiều kiện xong\tCỡ\tNgười phụ trách\tHạn', ...Array.from({ length: 30 }, (_v, i) => (i === 9 ? 'Phần đăng nhập\t\t\t\t\t\t' : row(i + 1))), ''].join('\r\n');

/** File CSV Shift-JIS lưu từ Excel tiếng Nhật: ô nhiều dòng, dấu nháy kép trong ô. */
const SJIS_HEX = `8c8f96bc2c93e097652c8aae97b98ff08c8f2c925393968ed22c8afa8cc00d0a838d834f8343839389e696ca82cc8f4390b32c228381815b838b83418368838c835882f095db91b682b782e9
0d0a8dc4838d834f8343839382cd95739776222c22814595db91b682c582ab82e90d0a814583658358836782aa92ca82e9222c8db293a12089d48e712c312f31350d0a88ea979782f043535682c58f6f97
cd2c2295b68e9a8352815b836882cd222253686966742d4a49532222222c835f83458393838d815b836882c582ab82e92c936392862091be98592c0d0a`;
export const SJIS_CSV = Uint8Array.from(SJIS_HEX.match(/[0-9a-f]{2}/g) ?? [], (h) => Number.parseInt(h, 16));

export const CSV_VI = '\uFEFFTiêu đề;Mô tả;Cỡ (S/M/L)\nXuất báo cáo;"Theo tháng; theo quý";M\nSửa trang chủ;Đổi ảnh, đổi chữ;\n';

export const MARKDOWN_TABLES = `# Sprint 3

## Đăng nhập
| Việc | 詳細 |
|:-----|------|
| Quên mật khẩu | Gửi thư<br>Hết hạn sau 1 giờ |
| Lọc a \\| b | |

## Báo cáo
| Việc | 詳細 |
|---|---|
| Xuất CSV | Có dấu tiếng Việt |

| Người | Vai |
|---|---|
| Lan | QA |
`;

export const MARKDOWN_LIST = `Việc tuần này:

- [ ] Sửa trang đăng nhập
  - Nhớ email
    - chỉ trên máy này

  Không đổi API.
- [x] Đổi logo
  theo mẫu mới
1. Xuất CSV
tiếng Nhật

Hết.
`;
