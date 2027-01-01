# Hướng dẫn người giữ trạm

Trạm giữ bảng việc của nhóm. Đặt trạm trên một máy luôn bật, trong mạng nội bộ hoặc mạng riêng ảo của nhóm. Không mở cổng của trạm ra internet.
Bản cài có sẵn mọi thứ cần để chạy, máy không phải cài Node. Cần Windows 10 trở lên hoặc Linux dùng glibc 2.28 trở lên (Ubuntu 20.04, Debian 10 trở lên), 64-bit.

## Chọn chỗ đặt dữ liệu và bản sao lưu

- **Dữ liệu** đặt trên ổ của chính máy đó, không đặt trên ổ mạng hay thư mục đồng bộ. Trên Windows, chọn một thư mục chưa có để trạm tự tạo.
- **Bản sao lưu nên ở ổ đĩa khác.** Không chọn thì trạm đặt cạnh thư mục dữ liệu, và hỏng ổ sẽ mất cả hai. Chọn một thư mục chưa có, trạm tự tạo và chỉ cho tài khoản của bạn đọc.
- **Máy chỉ có một ổ đĩa** vẫn dùng được: đặt bản sao lưu ở thư mục khác trên cùng ổ, ví dụ `C:\aidev-station-backup`. Cách này cứu được khi xoá nhầm hay hỏng dữ liệu, không cứu được khi hỏng ổ. Vì vậy mỗi tuần nên chép file sao lưu mới nhất sang một máy khác hay ổ USB, và giữ file đó kín như dữ liệu của trạm.
- **Không đặt hai thư mục này bên trong thư mục chương trình:** lên bản mới là xoá cả thư mục chương trình. Trạm từ chối nếu thấy đặt như vậy.

## Windows

1. Mở PowerShell bằng **Run as administrator**, vẫn là tài khoản bạn dùng hằng ngày, rồi giải nén vào `C:\Program Files`:

   ```powershell
   Expand-Archive "$HOME\Downloads\aidev-station-win32-x64.zip" -DestinationPath $env:ProgramFiles -Force
   cd "$env:ProgramFiles\aidev-station-win32-x64"
   ```

2. Tạo trạm:

   ```powershell
   .\station init --name "Trạm của nhóm" --data C:\aidev-station-data --backup-dir D:\aidev-station-backup
   ```

   Máy không có ổ `D:` thì thay bằng `--backup-dir C:\aidev-station-backup`.

3. Cho trạm tự chạy khi máy bật, kể cả khi chưa ai đăng nhập:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install-task.ps1 -Data C:\aidev-station-data
   ```

   Lệnh báo thư mục chương trình không dùng được thì chạy lần lượt ba lệnh `cd $HOME`, `cmd /c rmdir …`, `Expand-Archive …` ở mục [Lên bản mới](#lên-bản-mới), rồi `cd` vào lại như bước 1 và chạy lại lệnh này.

4. Cho máy khác trong mạng nội bộ nối vào:

   ```powershell
   New-NetFirewallRule -DisplayName "AIDev Station" -Direction Inbound -Program "$env:ProgramFiles\aidev-station-win32-x64\node.exe" -Protocol TCP -LocalPort 7443 -Profile Private,Domain -Action Allow
   ```

   Mạng của máy này đang để kiểu **Công cộng** thì máy khác không nối được. Mạng tin được thì chuyển sang **Riêng tư** trong Cài đặt của Windows; không tắt tường lửa.

Sau khi máy bật, chờ khoảng hai phút rồi hãy xem trạm: trạm chờ một phút cho mạng lên. Chưa chạy được thì cứ 5 phút Windows gọi lại một lần.

- **Dừng hẳn:** `Disable-ScheduledTask "AIDev Station"`, rồi `Stop-ScheduledTask "AIDev Station"`. Thiếu lệnh đầu thì trong vòng 5 phút trạm tự chạy lại.
- **Chạy lại:** `Enable-ScheduledTask "AIDev Station"`, rồi `Start-ScheduledTask "AIDev Station"`.

Gỡ: chạy `install-task.ps1 -Remove`; dữ liệu còn nguyên.

### Trạm không tự chạy

1. Chạy `.\station status --data C:\aidev-station-data`. Trạm không chạy thì lệnh in thêm lần tự chạy gần nhất và mã lỗi, nếu Windows có ghi lại.
2. **Windows đã gọi được trạm:** xem các dòng cuối của `C:\aidev-station-data\station.log`. File đầy 1 MB thì trạm chuyển sang `station.log.1` và ghi file mới.
3. **Windows không gọi được trạm:** `station.log` không có dòng nào mới. Hay gặp ở máy dùng tài khoản miền công ty: Windows phải hỏi máy chủ miền rồi mới chạy trạm. Chờ 5 phút để Windows gọi lại, hoặc chạy ngay bằng `Start-ScheduledTask "AIDev Station"`.
4. **Không thấy dòng nào về lần tự chạy:** Windows đang tắt nhật ký này. Mở **Event Viewer** › Applications and Services Logs › Microsoft › Windows › TaskScheduler › Operational, chọn **Enable Log**, rồi xem lại sau lần bật máy kế tiếp.

**Máy lúc bật không liên lạc được máy chủ miền** (mang về nhà, phải bật mạng riêng ảo sau khi đăng nhập) thì trạm chỉ lên sau khi nối được mạng công ty, chậm nhất 5 phút sau đó. Không bao giờ nối được thì đừng đặt trạm trên máy đó bằng tài khoản miền; hãy đặt ở máy khác, hoặc làm cả bốn bước trên bằng một tài khoản riêng của máy.

## Linux

```bash
sudo mkdir -p /opt/aidev-station
sudo tar -xzf aidev-station-linux-x64.tar.gz -C /opt/aidev-station --strip-components=1
sudo useradd --system --no-create-home --shell /usr/sbin/nologin aidev-station
sudo install -d -m 700 -o aidev-station -g aidev-station /var/lib/aidev-station /mnt/o-khac/aidev-station-backup
sudo -u aidev-station /opt/aidev-station/station init --name "Trạm của nhóm" --data /var/lib/aidev-station --backup-dir /mnt/o-khac/aidev-station-backup
sudo cp /opt/aidev-station/aidev-station.service /etc/systemd/system/
sudo systemctl enable --now aidev-station
```

Thay `/mnt/o-khac` bằng ổ khác trên máy đó. Máy chỉ có một ổ thì dùng `/var/backups/aidev-station` ở cả hai lệnh có `/mnt/o-khac`. Trạm không lên thì xem `journalctl -u aidev-station`. Máy có tường lửa thì mở cổng TCP 7443 cho mạng nội bộ. Các lệnh dưới đây chạy bằng `sudo -u aidev-station /opt/aidev-station/station …`.

Gỡ trạm; dữ liệu và bản sao lưu còn nguyên:

```bash
sudo systemctl disable --now aidev-station
sudo rm /etc/systemd/system/aidev-station.service
sudo systemctl daemon-reload
sudo rm -r /opt/aidev-station
```

## Việc hằng ngày

Lệnh nào cũng thêm `--data <thư mục dữ liệu>`. Gõ `station` để xem mọi lệnh.

| Việc | Lệnh |
|---|---|
| Mời một người; gửi cả ba dòng in ra cho người đó | `station invite "Tên"` |
| Xem các máy, thu hồi một máy | `station devices`, `station revoke <mã máy>` |
| Xem trạm có chạy không, bản sao lưu mới nhất ngày nào | `station status` |
| Sao lưu ngay | `station backup now` |

**Mỗi tuần nên xem `station status` một lần:** ngày của bản sao lưu mới nhất cũ hơn hôm qua nghĩa là trạm không ghi được bản mới, lý do nằm trong log.

## Khôi phục

1. Dừng hẳn trạm (Windows: hai lệnh ở mục [Windows](#windows); Linux: `sudo systemctl stop aidev-station`).
2. `station restore` để xem danh sách, rồi `station restore <tên bản>`. Chép bản sao lưu từ máy khác sang thì ghi đường dẫn tới file.
3. **Bật lại lịch rồi chạy lại trạm.** Windows: `Enable-ScheduledTask "AIDev Station"`, rồi `Start-ScheduledTask "AIDev Station"`; thiếu lệnh đầu thì trạm chạy ngay bây giờ nhưng không tự lên ở lần bật máy sau. Linux: `sudo systemctl start aidev-station`. App của mọi người tự tải lại bảng. Máy nào vào trạm sau lúc chụp thì lệnh in tên ra để mời lại.

**Chuyển sang máy mới:** cài như trên, `init`, rồi `restore`. Bản sao lưu không có khoá riêng của chứng chỉ, nên từng người phải xác nhận dấu nhận dạng mới ở Settings › Trạm.

## Lên bản mới

Sao lưu, dừng trạm, **xoá thư mục chương trình cũ** rồi mới giải nén bản mới, để không còn file của bản cũ lẫn vào. **Không xoá thư mục dữ liệu và thư mục sao lưu:** bản mới dùng tiếp dữ liệu đó, không chạy lại `init`.

Windows, trong PowerShell mở bằng **Run as administrator**, sau khi tải file nén mới về, chạy từng dòng một:

```powershell
cd $HOME
& "$env:ProgramFiles\aidev-station-win32-x64\station" backup now --data C:\aidev-station-data
Disable-ScheduledTask "AIDev Station"
Stop-ScheduledTask "AIDev Station"
cmd /c rmdir /s /q "$env:ProgramFiles\aidev-station-win32-x64"
Expand-Archive "$HOME\Downloads\aidev-station-win32-x64.zip" -DestinationPath $env:ProgramFiles -Force
cd "$env:ProgramFiles\aidev-station-win32-x64"
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-task.ps1 -Data C:\aidev-station-data
```

Lệnh cuối đăng ký lại lịch tự chạy theo bản mới rồi chạy trạm.

Lệnh xoá báo file đang được dùng thì đợi vài giây cho trạm dừng hẳn rồi chạy lại lệnh đó.

Linux:

```bash
sudo -u aidev-station /opt/aidev-station/station backup now --data /var/lib/aidev-station
sudo systemctl stop aidev-station
sudo rm -r /opt/aidev-station
sudo mkdir -p /opt/aidev-station
sudo tar -xzf aidev-station-linux-x64.tar.gz -C /opt/aidev-station --strip-components=1
sudo systemctl start aidev-station
```

### Quay lại bản cũ

Bản mới có thể đổi cấu trúc dữ liệu. Bản cũ không đọc được dữ liệu đã nâng, nên:

- **Giữ file cài của bản cũ** (`.zip` hoặc `.tar.gz`) tới khi bản mới chạy ổn.
- **Chạy bất kỳ lệnh nào của bản mới, kể cả `station status`, là dữ liệu được nâng.** Ngay trước lúc nâng, trạm tự chụp một bản tên `station-upgrade-<ngày giờ>.db` vào thư mục sao lưu và in đường dẫn ra. In ra "Không chụp được" thì bản để quay lại là bản bạn chụp bằng `backup now` ở bước đầu.

Muốn quay lại:

1. Dừng hẳn trạm, xoá thư mục chương trình rồi giải nén **bản cũ**, như các lệnh ở trên.
2. Bằng bản cũ: `station restore <đường dẫn đầy đủ tới file station-upgrade-….db>`. **Mọi thứ nhóm ghi sau lúc nâng sẽ mất.** Dữ liệu đã nâng vẫn được giữ dưới tên khác trong thư mục dữ liệu.
3. Xem lại `station devices`: máy đã thu hồi sau lúc nâng có thể dùng lại được thì thu hồi lại, máy vào trạm sau lúc đó thì mời lại.
4. Bật lại trạm như bước 3 của mục [Khôi phục](#khôi-phục).
