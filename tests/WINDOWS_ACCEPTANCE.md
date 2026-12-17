# Nghiệm thu AAM Desktop trên Windows

Phạm vi triển khai hiện tại là Windows 11 x64, hồ sơ Web/Web Window và Native trong phiên Windows cục bộ. Bảng này mô tả kết quả từ quá trình triển khai và các bước xác minh còn lại theo [đặc tả](../AAM_Desktop_Architecture_v1.0.md).

Môi trường kiểm tra là Windows 11 26H2 (build 26300), Chrome 159.0.8154.59, Rust 1.100.1 và Node 24.20.0. Windows trả về các bản cài ChatGPT Store 26.1212.5555.0, Claude Store 6.28899.6.0 và Antigravity Win32 2.39.0.0 khi kiểm tra danh sách cài đặt trong phiên người dùng.

Build release tạo installer NSIS x64 theo người dùng. Khi chạy tệp thực thi release trực tiếp, Windows nhận cửa sổ AAM, WebView2 hiển thị thiết lập lần đầu, SQLite được tạo và lần mở thứ hai trả về phiên đang chạy. Pipeline CI có bước kiểm tra chạy installer trong runner dùng một lần.

| ID | Đã xác minh | Còn phải xác minh |
| --- | --- | --- |
| AC-01 | SQLite giữ 10 tài khoản qua lần mở lại, đổi alias giữ profile UUID. UI với dữ liệu mẫu dựng ma trận và thẻ. | Thử CRUD qua toàn bộ giao diện Windows ở quy mô sử dụng thực tế. |
| AC-02 | Profile được phân theo tài khoản và engine. | Hai email thật mở đồng thời trong cùng dịch vụ trên Chrome/Edge. |
| AC-03 | Web và Window dùng chung profile và phạm vi xác nhận. Smoke UI gửi đúng mode Window. | Mở Web và Window của cùng tài khoản, xác minh trạng thái đăng nhập ở cả hai. |
| AC-04 | Đổi mặc định chỉ ảnh hưởng profile mới. Reset tạo UUID mới và giữ hồ sơ cũ. | Chạy smoke Web/Window trên cả hai engine. |
| AC-05 | Request ID được xử lý idempotent. Nhãn UI ghi nhận việc gửi yêu cầu. | Khởi chạy khi cả browser lẫn app đang mở, đối chiếu hành vi tiến trình con. |
| AC-06 | Phát hiện bản cài Windows của ba nhà cung cấp. | Xác minh cửa sổ app native mở được và từng email thật trong UI nhà cung cấp. |
| AC-07 | Kiểm thử lưu trữ chặn liên kết hai tài khoản vào cùng dịch vụ và môi trường. | Thử bỏ liên kết và đổi danh tính qua UI chính thức. |
| AC-08 | Binding SID khác bị từ chối trong preflight và bind. | Thử Switch user giữa hai Windows user. |
| AC-09 | Phát hiện trả trạng thái chưa đầy đủ khi Windows hạn chế Appx và giữ nhánh Win32. Ứng viên cần phê duyệt. | Thử cài lại, đổi bản phân phối và trùng tên bản cài trong phiên thường. |
| AC-10 | Preflight chặn mục lỗi. Retry chỉ dùng lại vị trí lỗi hoặc đã hủy. | Kiểm thử hủy giữa một lượt mở dùng ứng dụng thực tế. |
| AC-11 | Archive giữ thư mục. Reset thay phạm vi xác nhận. Profile active không purge được. | Kiểm thử purge với trình duyệt đang chạy và với junction Windows trên máy nghiệm thu. |
| AC-12 | DTO từ chối dữ liệu lệnh và ID sai. Policy từ chối alias làm traversal. | Kiểm thử IPC trên bản đóng gói với đầu vào sai và origin ngoài. |
| AC-13 | Preview rollback, trùng ID và schema mới bị từ chối, khôi phục metadata từ bản sao SQLite. | Khôi phục bản sao từ lần cài và phiên bản dữ liệu khác. |
| AC-14 | Migration với TSV mẫu nhập đúng, giữ thư mục legacy và chạy lại không tạo trùng. | Xác nhận định dạng và phiên thực tế từ bản CLI đang dùng. |
| AC-15 | Danh mục và persistence chạy cục bộ với fixture. | Kiểm thử offline, hết hạn phiên, OAuth và 2FA. |
| AC-16 | Ctrl+K qua kiểm thử bàn phím với IPC giả lập. Tệp thực thi release giữ một tiến trình AAM khi mở lần thứ hai. | Kiểm thử khay, phím global, xung đột phím và thoát trong Windows tương tác. |
| AC-17 | Edge dựng layout 1320×820 và 500×700, tự chuyển sang thẻ ở màn hình hẹp. Kiểm thử đổi giao diện tối và tiếng Anh. | Đo contrast và scaling 125/150/200% trên Windows. |
| AC-18 | Capabilities cấp cho window local với lệnh typed. Có policy CSP và bản sao SQLite. Luồng phát hành kiểm tra chữ ký, phiên bản đã ký và từ chối installer bị sửa trước khi đăng lên GitHub Releases. | Smoke origin ngoài và nâng cấp qua hai bản đã phát hành trên Windows. |

AC-19 và AC-20 thuộc giai đoạn VM/guest agent. Chỉ công bố kết quả hỗ trợ native theo bản cài và chế độ đã được xác nhận trên máy nghiệm thu.
