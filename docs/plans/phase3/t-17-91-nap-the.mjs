// T-17-91: nạp 30 thẻ vào Backlog của một trạm thử trên chính máy này. Hướng dẫn: t-17-86-91-thu-ai.md. Chỉ gọi 127.0.0.1, không gọi AI.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { randomInt } from 'node:crypto';
import https from 'node:https';
import process from 'node:process';
import tls from 'node:tls';

const HOST = '127.0.0.1';
const port = Number(process.argv[2] ?? 7443);
const code = process.env.MA_MOI_THU;
const wanted = (process.env.DAU_TRAM_THU ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase();
if (!code || wanted.length !== 64) throw new Error('Đặt MA_MOI_THU (mã mời) và DAU_TRAM_THU (dấu nhận dạng) trước khi chạy.');

/** Chứng chỉ trạm đang đưa ra; dấu khác dấu đã đặt thì dừng, chưa gửi gì. */
const cert = await new Promise((resolve, reject) => {
  // Trạm dùng chứng chỉ tự ký: lần này chỉ lấy chứng chỉ để so dấu, chưa gửi mã mời.
  const socket = tls.connect({ host: HOST, port, rejectUnauthorized: false }, () => {
    const peer = socket.getPeerX509Certificate();
    socket.destroy();
    if (peer?.fingerprint256.replaceAll(':', '').toLowerCase() === wanted) resolve(peer.toString());
    else reject(new Error('Dấu nhận dạng không khớp với trạm đang chạy.'));
  });
  socket.once('error', reject);
});

let key = null;
async function call(path, body) {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const reply = await new Promise((resolve, reject) => {
    const headers = {
      'x-aidev-station-protocol': '1', ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}),
    };
    const options = { host: HOST, port, path, method: text ? 'POST' : 'GET', headers, ca: cert, agent: false, checkServerIdentity: () => undefined };
    https.request(options, (res) => {
      let all = '';
      res.setEncoding('utf8').on('data', (part) => (all += part)).on('end', () => resolve(JSON.parse(all)));
    }).once('error', reject).end(text);
  });
  if (reply.ok === false) throw new Error(`Trạm từ chối (${reply.error.code}).`);
  return reply;
}
/** Mã lệnh dạng ULID như trạm đòi: 10 ký tự giờ, 16 ký tự ngẫu nhiên. */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulid = () => {
  let time = '';
  for (let n = Date.now(); time.length < 10; n = Math.floor(n / 32)) time = B32[n % 32] + time;
  return time + Array.from({ length: 16 }, () => B32[randomInt(32)]).join('');
};
const send = (name, input) => call('/v1/commands', { commandId: ulid(), name, input });

// Có chủ ý: vài việc phụ thuộc nhau (1 → 2 → 3), hai thẻ quá to (29, 30), hai thẻ gần trùng (9, 10), nhiều thẻ thiếu điều kiện xong.
const CARDS = [
  ['Lưu sản phẩm vào file JSON', 'Đọc và ghi danh sách sản phẩm vào data/san-pham.json.', ['Tắt mở lại vẫn còn sản phẩm'], 'M'],
  ['Thêm sản phẩm', 'Cần có phần lưu sản phẩm trước. Lệnh thêm sản phẩm có tên và giá.', ['Thêm xong thì có trong file', 'Giá âm thì báo lỗi'], 'S'],
  ['Sửa giá sản phẩm', 'Cần có phần thêm sản phẩm trước.', ['Giá mới được lưu'], 'S'],
  ['Tính tổng giỏ hàng', 'Cộng giá theo số lượng.', ['Giỏ trống thì tổng là 0'], 'S'],
  ['Giảm giá theo phần trăm', 'Áp dụng trên tổng giỏ hàng.', ['Ngoài khoảng 0 tới 100 thì báo lỗi'], 'S'],
  ['Mã giảm giá có hạn dùng', 'Mã hết hạn thì không áp dụng.', [], 'S'],
  ['Tính thuế 10%', 'Tính sau khi giảm giá.', ['Làm tròn tới đồng'], 'S'],
  ['In hoá đơn dạng chữ', 'Có tên hàng, số lượng, giá, tổng.', [], 'S'],
  ['Tìm sản phẩm theo tên', 'Không phân biệt hoa thường.', ['Tìm "ao" ra "Áo"'], 'S'],
  ['Ô tìm kiếm sản phẩm', 'Gõ tên thì ra danh sách sản phẩm.', [], 'S'],
  ['Lọc sản phẩm theo khoảng giá', 'Từ giá, tới giá.', [], 'S'],
  ['Sắp xếp theo giá', 'Tăng và giảm.', ['Giá bằng nhau thì giữ thứ tự cũ'], 'S'],
  ['Xuất danh sách ra CSV', 'Tên, giá, số lượng.', [], 'S'],
  ['Nhập sản phẩm từ CSV', 'Dòng sai thì báo số dòng.', ['Một dòng sai không làm mất các dòng đúng'], 'M'],
  ['Đếm hàng tồn', 'Trừ tồn khi bán.', ['Không bán quá số tồn'], 'M'],
  ['Báo sắp hết hàng', 'Còn dưới 5 thì báo. Cần đếm hàng tồn trước.', [], 'S'],
  ['Lưu lịch sử bán hàng', 'Mỗi lần bán một dòng.', [], 'M'],
  ['Báo cáo doanh thu theo ngày', 'Cần lịch sử bán hàng trước.', [], 'M'],
  ['Sản phẩm bán chạy', 'Mười sản phẩm bán nhiều nhất.', [], 'S'],
  ['Viết README', 'Cách cài, cách chạy, ví dụ.', ['Người mới làm theo được'], 'S'],
  ['Thêm test cho phần tính giá', 'Tổng, giảm giá, thuế.', [], 'S'],
  ['Chạy test tự động trên GitHub', 'Chạy khi mở PR.', [], 'S'],
  ['Đổi tên hàm tong thành tongTien', 'Tên hiện tại khó hiểu.', [], 'S'],
  ['Báo lỗi bằng tiếng Việt', 'Mọi câu lỗi người dùng thấy.', [], 'S'],
  ['Hiện giá có dấu chấm ngăn nghìn', '12000 thành 12.000.', ['1000000 thành 1.000.000'], 'S'],
  ['Hỗ trợ tiền yên', 'Yên không có số lẻ.', [], 'M'],
  ['Xoá sản phẩm', 'Hỏi lại trước khi xoá.', [], 'S'],
  ['Ghi log khi có lỗi', 'Ghi giờ và câu lỗi.', [], 'S'],
  ['Làm trang web bán hàng đầy đủ', 'Đăng nhập, giỏ hàng, thanh toán, trang quản trị.', [], 'L'],
  ['Chuyển dữ liệu sang SQLite và làm đồng bộ nhiều máy', 'Thay file JSON, thêm máy chủ, xử lý xung đột.', [], 'L'],
];

const joined = await call('/v1/join', { code: code.trim(), deviceName: 'Nap the thu' });
key = joined.deviceKey;
const { createdId: projectId } = await send('project.create', { key: 'BH', name: 'Bán hàng thử', repoUrl: null });
for (const [title, request, criteria, size] of CARDS) {
  await send('card.create', { projectId, draft: { title, request, criteria, workflow: 'implement', size, mode: 'agent', assigneeId: null } });
}
console.log(`Đã tạo project BH với ${CARDS.length} thẻ ở Backlog.`);
