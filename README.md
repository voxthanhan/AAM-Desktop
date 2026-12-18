# AAM Desktop

AAM Desktop quản lý tài khoản và mở Gmail, ChatGPT, Claude, Antigravity, Gemini và AI Studio trên Windows. Mỗi tài khoản có một hồ sơ Chrome hoặc Edge riêng. Web và Web Window của cùng tài khoản chia sẻ hồ sơ đó. Tài liệu thiết kế gốc nằm trong [AAM_Desktop_Architecture_v1.0.md](AAM_Desktop_Architecture_v1.0.md).

## Chạy và đóng gói trên Windows

Chuẩn bị Node.js 24, Rust stable từ 1.94 với đích `x86_64-pc-windows-msvc`, Visual Studio Build Tools có workload C++ và WebView2 Runtime. [Tauri v2 Prerequisites](https://v2.tauri.app/start/prerequisites/)

```powershell
npm ci
npm run tauri -- dev
npm run tauri -- build --bundles nsis
```

Installer theo người dùng được tạo trong `src-tauri/target/release/bundle/nsis/`.

## Cập nhật và phát hành

- Từ v1.1.1, AAM kiểm tra GitHub Releases khi mở ứng dụng. Trong **Cài đặt → Cập nhật AAM**, có thể kiểm tra lại, xem phiên bản và chọn **Tải và cài**. AAM xác minh chữ ký Tauri và phiên bản đã ký, sao lưu SQLite, rồi chạy bộ cài để khởi động lại. Bản v1.0 cài một lần bằng installer trên [GitHub Releases](https://github.com/voxthanhan/AAM-Desktop/releases).
- Push nhánh chạy kiểm thử và tạo artifact để kiểm tra. Để phát hành bản ổn định, cập nhật phiên bản trong `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` và lockfile tương ứng. Push commit lên `main`, sau đó push tag `vX.Y.Z` trỏ tới commit đó. Workflow kiểm tra phiên bản và chữ ký trước khi công bố installer, `.sig` và `latest.json`.
- Khóa công khai nằm trong cấu hình Tauri. Khóa riêng nằm trong GitHub Actions secret `TAURI_SIGNING_PRIVATE_KEY`. Với khóa có mật khẩu, khai báo thêm `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Các bản phát hành tiếp theo dùng cùng khóa ký updater để ứng dụng đã cài xác minh được. Chữ ký Tauri của gói cập nhật và chữ ký Authenticode của Windows dùng cơ chế riêng. [Tài liệu Tauri Updater](https://v2.tauri.app/plugin/updater/)

## Các luồng chính

- Thêm tài khoản và chọn trình duyệt muốn dùng. Trong danh sách **Đăng nhập dịch vụ**, chọn một dịch vụ, bấm **Mở** và đăng nhập ở đó. Quay lại AAM và bấm **Tôi thấy đúng email** sau khi đối chiếu. Bạn có thể làm tiếp từ **Tài khoản → Đăng nhập dịch vụ** hoặc từ dòng xác nhận dưới nút **Web** ở **Tổng quan**.
- Dùng **Web** trong ma trận để mở nhanh. Menu cạnh nút Web có **Web Window**, **Native** và chi tiết. Dùng **Ctrl+K** để tìm theo tên, email, alias, dịch vụ, chế độ hoặc Workspace.
- Để mở Native, vào **Ứng dụng**, kiểm tra nhà phát hành và phê duyệt bản cài. Mở chi tiết dịch vụ để liên kết môi trường **Windows Local**, rồi chọn mục **Ứng dụng Windows** trong danh sách đăng nhập để mở và xác nhận email. AAM ghi nhận xác nhận Web và ứng dụng Windows riêng. Mỗi dịch vụ có một liên kết cho mỗi người dùng Windows. Với người dùng khác, dùng **Switch user** rồi thiết lập AAM trong phiên tương ứng.
- Workspace kiểm tra từng mục trước khi chạy. Có thể bỏ qua mục lỗi, hủy phần còn chờ và thử lại các mục lỗi hoặc đã hủy. Nhật ký phân biệt yêu cầu đã gửi với xác nhận danh tính do người dùng thực hiện.
- Gói dịch vụ và ngày gia hạn được nhập tay. AAM hiển thị nhắc gia hạn khi mở mục **Gói dịch vụ**. Usage tự động, máy ảo và guest agent thuộc các giai đoạn sau.

## Dữ liệu và chuyển đổi

Tauri lưu dữ liệu theo người dùng dưới thư mục ứng dụng `vn.aam.desktop` trong LocalAppData. Bên trong có `data/aam.sqlite3`, `profiles/<uuid>` và `backups/`. Tạo hồ sơ thay thế sẽ chuyển hồ sơ cũ sang trạng thái cách ly tại vị trí hiện tại. Khi muốn xóa hồ sơ cũ, hãy đóng hẳn trình duyệt tương ứng, xem đường dẫn rồi xác nhận xóa. Lưu trữ tài khoản giữ lại dữ liệu.

Trong **Cài đặt**, dùng JSON cho danh mục đầy đủ và CSV cho danh sách tài khoản. Bản sao SQLite được tạo nhất quán bằng API Backup của SQLite. Có thể chọn tệp `.db`, JSON hoặc CSV để xem trước và nhập vào danh mục. Các ID hoặc alias đã có sẽ được báo xung đột. Nhập portable tạo hồ sơ mới. Liên kết native và xác nhận danh tính cần thiết lập lại. Cookie, mật khẩu và dữ liệu xác thực do trình duyệt hoặc ứng dụng quản lý.

AAM phát hiện CLI cũ tại `%LOCALAPPDATA%/AAM-Rust/accounts.tsv`. Luồng migration nhận TSV có cột `alias` và `email`, hoặc TSV hai cột theo thứ tự đó. Có thể giữ thư mục legacy dưới `AAM-Rust/profiles/<alias>` sau khi xác nhận trình duyệt đã dùng với các thư mục được nhập. Nếu tập profile dùng nhiều trình duyệt, chọn tạo hồ sơ mới. Mỗi alias đã nhập được đánh dấu để chạy lại an toàn.

## Kiểm thử

```powershell
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

- Kiểm thử tự động dùng dữ liệu giả và thư mục tạm. Chúng kiểm tra lưu cấu hình, phạm vi xác nhận, xung đột liên kết, ID yêu cầu, retry Workspace, nhập dữ liệu, sao lưu và migration.
- Có thể chạy `node tests/ui-smoke.mjs` sau khi build frontend và cài `playwright-core` vào môi trường kiểm thử. Đặt `AAM_PLAYWRIGHT_MODULE` nếu dùng một bản Playwright Core ngoài workspace. Bài kiểm tra chạy trên Edge với IPC giả lập, dùng tài khoản mẫu và máy chủ loopback.
- Xem [bảng nghiệm thu Windows](tests/WINDOWS_ACCEPTANCE.md) để đối chiếu kết quả thử và tiêu chí AC-01–AC-18. Cần tài khoản được phép để xác minh phiên đăng nhập song song, OAuth và 2FA.
- VM bền vững và guest agent thuộc phạm vi nghiệm thu của giai đoạn sau. Chỉ công bố các chế độ trên bản cài đã nghiệm thu.
