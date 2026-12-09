Checklist review PR (03 §8):
1. PR khớp đúng một task; tiêu đề có `T-xx-yy`.
2. Mọi AC của task có test; test kiểm tra hành vi, không kiểm tra chi tiết cài đặt.
3. Không vi phạm dependency rule; không thêm logic nghiệp vụ vào `ui`.
4. Thay đổi trạng thái đi qua kernel, trong transaction (INV-03).
5. Mọi đường dẫn / process chạy đúng trên Windows (đường dẫn có khoảng trắng, `\`, 8.3).
6. Không có chuỗi cứng trên UI (i18n); không có `any` không giải thích.
7. Không có secret / dữ liệu thật trong fixture.
