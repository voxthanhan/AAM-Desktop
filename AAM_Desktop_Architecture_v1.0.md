# AI Account Manager — AAM Desktop

> **Bản thiết kế sản phẩm, UX/UI và kiến trúc kỹ thuật v1.0**  
> Rust + Tauri v2 · Windows-first · Local-first · Multi-account  
> Ngày: 17/12/2026 · Trạng thái: Đề xuất triển khai, chưa phải phần mềm đã xây dựng hoặc kiểm thử

## Mục lục

1. [Tóm tắt và quyết định thiết kế](#1-tóm-tắt-và-quyết-định-thiết-kế)
2. [Phạm vi và ma trận khả năng](#2-phạm-vi-và-ma-trận-khả-năng)
3. [Mô hình quản lý tài khoản và môi trường](#3-mô-hình-quản-lý-tài-khoản-và-môi-trường)
4. [Thiết kế trải nghiệm và giao diện](#4-thiết-kế-trải-nghiệm-và-giao-diện)
5. [Luồng nghiệp vụ](#5-luồng-nghiệp-vụ)
6. [Kiến trúc hệ thống và công nghệ](#6-kiến-trúc-hệ-thống-và-công-nghệ)
7. [Quản lý Web, Web Window và Native](#7-quản-lý-web-web-window-và-native)
8. [Dữ liệu và lưu trữ](#8-dữ-liệu-và-lưu-trữ)
9. [Backend contract và cấu trúc mã nguồn](#9-backend-contract-và-cấu-trúc-mã-nguồn)
10. [Bảo mật và vận hành](#10-bảo-mật-và-vận-hành)
11. [Chuyển đổi từ Rust CLI v0.1](#11-chuyển-đổi-từ-rust-cli-v01)
12. [Kiểm thử và tiêu chí nghiệm thu](#12-kiểm-thử-và-tiêu-chí-nghiệm-thu)
13. [Lộ trình triển khai và rủi ro](#13-lộ-trình-triển-khai-và-rủi-ro)
14. [Tài liệu tham chiếu](#14-tài-liệu-tham-chiếu)

---

## 1. Tóm tắt và quyết định thiết kế

### 1.1. Bài toán

Người dùng có nhiều tài khoản Gmail, dùng chúng để đăng nhập ChatGPT, Claude, Google Antigravity và các dịch vụ Google. Nhu cầu là quản lý ở một nơi, nhận biết mình đang sử dụng tài khoản nào, mở nhanh đúng môi trường, duy trì đăng nhập khi nhà cung cấp cho phép, và sử dụng cả Web lẫn ứng dụng Desktop chính thức. Nhiều tài khoản phải có thể hoạt động đồng thời, không buộc đăng xuất Web mỗi lần đổi tài khoản.

AAM là **trung tâm điều phối tài khoản và môi trường làm việc**, không phải trình duyệt mới, ứng dụng thay thế ChatGPT/Claude/Antigravity, trình quản lý mật khẩu hay cổng API AI. Mỗi dịch vụ vẫn thực hiện xác thực và quản lý dữ liệu của chính nó.

### 1.2. Quyết định kiến trúc

| Quyết định | Lựa chọn |
|---|---|
| Sản phẩm | AAM Desktop, ứng dụng độc lập, có installer Windows |
| Nền tảng đầu tiên | Windows 11 x64; Windows 10 chỉ hỗ trợ nếu còn tương thích và được kiểm thử |
| Công nghệ | Rust + Tauri v2 + React + TypeScript + Tailwind CSS v4 |
| Dữ liệu | SQLite local, không cần máy chủ, không bắt buộc đăng ký AAM |
| Web | Chrome hoặc Edge, mỗi tài khoản một user-data-dir độc lập do trình duyệt quản lý |
| Web Window | Chromium `--app`, dùng cùng profile Web; không gọi nhầm là app native |
| Native | Adapter riêng cho từng ứng dụng; mở đúng môi trường đã liên kết và xác nhận tài khoản thủ công khi cần |
| Nhiều tài khoản native đồng thời | Ưu tiên hỗ trợ chính thức nếu đã kiểm chứng; nếu không, VM Windows bền vững riêng cho từng môi trường, dùng qua cửa sổ VM |
| UX | Ma trận tài khoản × dịch vụ, Quick Launch, Workspace, System Tray |
| Phạm vi bảo mật | Không đọc cookie/token, không sao chép dữ liệu xác thực giữa ứng dụng, không xoay vòng tài khoản theo quota |

**Điểm quan trọng:** tách được phiên Web không có nghĩa tách được phiên native. AAM chỉ tuyên bố hỗ trợ đa instance native trên cùng Windows user khi ứng dụng đó có cơ chế được hỗ trợ và đã qua kiểm thử. Nếu chưa có, giao diện phải chỉ ra giới hạn và phương án thay thế, không được báo đã chuyển tài khoản thành công chỉ vì tiến trình khởi chạy.

### 1.3. Nguyên tắc sản phẩm

- Tài khoản là trung tâm; dịch vụ, phiên đăng nhập và môi trường là các thuộc tính liên kết.
- Mọi thao tác mở nhanh phải hiện tên tài khoản đích, dịch vụ và chế độ mở.
- Đường đi phổ biến: mở AAM → một lần nhấp vào dịch vụ đã cấu hình.
- Không tự động đổi danh tính khi chạy một workspace; khi xung đột, dừng mục xung đột và cho người dùng lựa chọn.
- Local-first: quản lý được danh mục, thiết lập và lịch sử mở kể cả offline; dịch vụ AI cần kết nối mạng.
- Phát triển monolith module hóa trước, không microservice, không Redis, không server riêng khi chưa cần.

## 2. Phạm vi và ma trận khả năng

### 2.1. Các dịch vụ ban đầu

| Dịch vụ | Web | Web Window | Native Windows | URL Web mặc định |
|---|---|---|---|---|
| Gmail | Có | Có, kiểm thử | Không có ứng dụng native riêng trong phạm vi | https://mail.google.com/ |
| ChatGPT | Có | Có, kiểm thử | App chính thức | https://chatgpt.com/ |
| Claude | Có | Có, kiểm thử | App chính thức | https://claude.ai/ |
| Google Antigravity | Có, tùy chức năng và quyền truy cập | Có, kiểm thử | App chính thức | https://antigravity.google.com/ |
| Gemini | Có | Có, kiểm thử | Ngoài phạm vi native | https://gemini.google.com/ |
| Google AI Studio | Có | Có, kiểm thử | Ngoài phạm vi native | https://aistudio.google.com/ |

Antigravity Web không phải bản sao đầy đủ của app local: Remote Agents và Remote Control có điều kiện về gói dịch vụ, quyền tổ chức, máy host và tài khoản. Không quảng cáo Web Window như một IDE local tương đương native. [R9–R11]

### 2.2. Khả năng cách ly và sử dụng đồng thời

| Chế độ | Cách ly tài khoản | Đồng thời trên một màn hình | Mức hỗ trợ mục tiêu |
|---|---|---|---|
| Web khác profile | Cookie/storage riêng theo user-data-dir | Có | MVP |
| Web Window khác profile | Giống Web | Có | MVP sau smoke test Chrome/Edge |
| Web + Native cùng Gmail | Phiên độc lập, người dùng xác nhận ở cả hai | Có | MVP |
| ChatGPT + Claude + Antigravity native cùng Gmail | Mỗi ứng dụng có kho xác thực riêng | Có nếu từng app hoạt động bình thường | MVP, kiểm thử thực tế |
| Hai Gmail trong cùng một native app, cùng Windows user | Chưa có giao diện quản lý chung được xác minh | Không cam kết | Chỉ bật nếu adapter có hỗ trợ chính thức và kiểm thử |
| Native trong các Windows user riêng | Tách theo OS user, còn phụ thuộc app | Không phải cùng desktop tương tác | MVP: hướng dẫn chuyển user, cấu hình tại mỗi user |
| Native trong VM bền vững riêng | Tách theo guest OS | Có, thông qua cửa sổ VM đang chạy | Giai đoạn 2: PoC rồi triển khai |

MVP = phiên bản tối thiểu khả dụng. Cột mức hỗ trợ là mục tiêu triển khai, không phải kết quả đã kiểm chứng. Không cần VM nếu chỉ muốn nhiều tài khoản Web hoặc muốn các app native khác nhau hoạt động trên cùng một tài khoản.

### 2.3. Ngoài phạm vi

Không quản lý hộp thư, đọc nội dung chat, đồng bộ prompt, chuyển hội thoại giữa tài khoản, chia sẻ subscription, tự động đăng nhập, vượt giới hạn sử dụng, giả lập API nội bộ hay giám sát hoạt động trong các ứng dụng bên thứ ba. Các tính năng tích hợp chính thức sau này phải có consent, phạm vi riêng và không phải điều kiện để launcher hoạt động.

## 3. Mô hình quản lý tài khoản và môi trường

Không đồng nhất Gmail với danh tính đang đăng nhập trong từng dịch vụ. Ví dụ, một thẻ tài khoản `Công việc` có Gmail chính nhưng Claude dùng email khác hoặc ChatGPT thuộc workspace doanh nghiệp. AAM cần ghi nhận được các trường hợp đó, đồng thời ngăn nhầm lẫn.

| Thực thể | Vai trò | Ví dụ (giả lập) |
|---|---|---|
| Account | Nhóm danh tính người dùng tự đặt | Công việc · work@example.com |
| ServiceIdentity | Email dự kiến, workspace, gói của một dịch vụ | ChatGPT · work@example.com · Team |
| BrowserProfile | User-data-dir thuộc Account và engine cố định | Edge · profile UUID |
| NativeEnvironment | Môi trường native có biên cách ly | Local Windows SID, Windows user, VM guest |
| NativeBinding | Một dịch vụ + Account liên kết với một môi trường | Claude · Công việc · VM Work |
| Workspace | Danh sách mục mở được lưu | Nghiên cứu: ChatGPT Web, Claude Native, Antigravity Web |
| LaunchRecord | Kết quả yêu cầu mở và thời gian | Đã gửi yêu cầu mở Claude lúc 09:05 |
| Subscription | Thông tin gói, ngày gia hạn, nguồn | Nhập tay, không suy diễn từ email |

Mỗi `Account` mặc định có đúng một `BrowserProfile` đang hoạt động. Các profile cũ nếu đổi browser được lưu riêng, không tái sử dụng cùng đường dẫn cho engine khác. `NativeEnvironment` có ID ổn định; không dùng nickname hoặc tên email làm khóa thư mục. NativeBinding duy nhất theo cặp (dịch vụ, môi trường) nếu adapter chưa được xác nhận đa tài khoản. Một môi trường có thể chạy các dịch vụ khác nhau, kể cả mỗi dịch vụ dùng một danh tính khác nhau nếu người dùng cấu hình rõ.

### 3.1. Tách ba loại trạng thái

| Nhóm | Giá trị | Ý nghĩa |
|---|---|---|
| Cấu hình | Chưa thiết lập / Sẵn sàng mở / Thiếu ứng dụng / Xung đột / Môi trường khác | Khả năng thực hiện yêu cầu |
| Tiến trình | Chưa quan sát / Đang gửi yêu cầu / Đã gửi / Phát hiện đang chạy / Lỗi | Trạng thái khởi chạy, không chứng minh đăng nhập |
| Danh tính | Chưa xác nhận / Người dùng đã xác nhận / Cần kiểm tra lại | Chỉ phản ánh xác nhận thủ công hoặc API chính thức đã tích hợp |

Không hiển thị chấm xanh "Online/Đã đăng nhập" chỉ dựa vào PID, cookie tồn tại, URL hoặc thư mục profile. Nếu browser đã chạy, process con có thể kết thúc ngay vì browser chuyển tiếp yêu cầu mở tới instance cũ; đó không phải lỗi tự động. Dùng thời gian xác nhận cuối và ghi rõ nguồn.

## 4. Thiết kế trải nghiệm và giao diện

### 4.1. Định hướng thiết kế

Giao diện theo kiểu **desktop productivity hub**, ưu tiên đọc nhanh và thao tác ít hơn dashboard trang trí. Mặc định tiếng Việt, hỗ trợ tiếng Anh, Light/Dark/System. Dùng icon thương hiệu từ nguồn được phép, màu tài khoản do người dùng chọn; không lấy màu làm dấu hiệu duy nhất. Tên và email tài khoản luôn nhìn thấy tại điểm mở ứng dụng.

Bố cục 3 vùng: sidebar 216–232 px, vùng nội dung co giãn, panel chi tiết 320–360 px chỉ mở khi cần. Kích thước cửa sổ đề xuất 1320 × 820 px; ở kích thước nhỏ hơn 1050 px thu sidebar thành icon, ẩn panel và cuộn ngang có cột tên tài khoản cố định. Màn hình nhỏ dùng card thay cho ma trận. Không ép nội dung vừa một màn hình bằng chữ nhỏ.

### 4.2. Điều hướng

| Màn hình | Nội dung chính |
|---|---|
| Tổng quan | Ma trận tài khoản, launcher, tài khoản ghim, gần đây, cảnh báo cấu hình |
| Tài khoản | CRUD, nhóm, màu, danh tính từng dịch vụ, profile, trạng thái |
| Ứng dụng & môi trường | Danh mục dịch vụ, app đã phát hiện, native binding, VM, tương thích |
| Workspace | Tạo bộ ứng dụng theo công việc, kiểm tra xung đột và mở nhóm |
| Gói dịch vụ | Gói, ngày gia hạn, chi phí nhập tay, link trang quản lý chính thức |
| Nhật ký | Kết quả launch, thời gian, lỗi và đề xuất xử lý; không chứa nội dung chat |
| Cài đặt | Browser, theme, shortcut, quyền riêng tư, sao lưu, cập nhật |

### 4.3. Wireframe — Tổng quan (ma trận mặc định)

```text
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ AAM  AI Account Manager             Tìm tài khoản, dịch vụ... Ctrl+K    [⚙]   [−][□][×]   │
├───────────────────┬───────────────────────────────────────────────────────────────────────┤
│ ● Tổng quan       │  Tài khoản & ứng dụng                            [+ Thêm tài khoản] │
│   Tài khoản       │  Mở đúng tài khoản, đúng môi trường                                  │
│   Ứng dụng        │                                                                       │
│   Workspace       │  [3 tài khoản]  [3 app đã phát hiện]  [2 cần kiểm tra]                │
│   Gói dịch vụ     │                                                                       │
│   Nhật ký         │  Workspace ghim: [Công việc ▶] [Nghiên cứu ▶]                        │
│                   │  [Tất cả ▾] [Nhóm ▾] [Ghim ★]                   [Ma trận | Thẻ]      │
│ ────────────────  │ ┌──────────────────┬──────────┬────────────┬───────────┬────────────┐ │
│   Cài đặt         │ │ Tài khoản         │ Gmail    │ ChatGPT    │ Claude    │ Antigravity│ │
│                   │ ├──────────────────┼──────────┼────────────┼───────────┼────────────┤ │
│                   │ │ 🔵 Công việc  ★   │ [Web ↗]  │ [Web ↗]    │ [Web ↗]   │ [Web ↗]    │ │
│                   │ │ work@example.com │          │ [App ▾]    │ [App ▾]   │ [App ▾]    │ │
│                   │ │ Edge · Local     │          │ Đã xác nhận│ Chưa KT   │ Đã xác nhận│ │
│                   │ ├──────────────────┼──────────┼────────────┼───────────┼────────────┤ │
│                   │ │ 🟣 Nghiên cứu     │ [Web ↗]  │ [Web ↗]    │ [Web ↗]   │ [Web ↗]    │ │
│                   │ │ lab@example.com  │          │ [App ▾]    │ [App ▾]   │ [App ▾]    │ │
│                   │ │ Chrome · VM Lab  │          │ VM Lab     │ VM Lab    │ VM Lab     │ │
│                   │ ├──────────────────┼──────────┼────────────┼───────────┼────────────┤ │
│                   │ │ 🟢 Cá nhân        │ [Web ↗]  │ [Web ↗]    │ [Web ↗]   │ [Web ↗]    │ │
│                   │ │ me@example.com   │          │ [Thiết lập]│ [Thiết lập]│[Thiết lập]│ │
│                   │ └──────────────────┴──────────┴────────────┴───────────┴────────────┘ │
│                   │  Gần đây: Claude · Công việc · Native · Đã gửi yêu cầu mở            │
├───────────────────┴───────────────────────────────────────────────────────────────────────┤
│ Local-first  •  Windows user hiện tại: Work                      [Trợ giúp]  AAM v1.0   │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

Đây là wireframe định hướng, không phải ảnh giao diện đã chạy. VM Lab minh họa trạng thái sau khi tính năng VM ở giai đoạn 2 được triển khai. Trong MVP, cột VM chưa khả dụng. Các địa chỉ email đều là dữ liệu mẫu.

**Cách tương tác:** mỗi ô có nút Web trực tiếp và nút App native nếu hỗ trợ. Mũi tên bên cạnh App mở lựa chọn `Web Window`, `Native chính thức`, `Chi tiết môi trường`; khi chế độ App chưa thiết lập, chỉ mở cấu hình thay vì âm thầm mở Web. Menu có nhãn đầy đủ, luôn phân biệt hai chế độ. Các service phụ (Gemini, AI Studio) có thể hiện/ẩn từ cấu hình cột. Hover, focus và tooltip không được là nơi duy nhất chứa thông tin quan trọng.

### 4.4. Wireframe — Chế độ thẻ và panel chi tiết

```text
┌─ 🔵 Công việc ★ ──────────────────────────┐   ┌─ Chi tiết: ChatGPT / Công việc ───────┐
│ work@example.com                [···]     │   │ Email dự kiến: work@example.com      │
│ Edge · Windows Local                      │   │ Workspace: Cá nhân                   │
│                                           │   │ Gói: Plus (nhập tay)                  │
│ Gmail       [Web] [Window]                │   │                                      │
│ ChatGPT     [Web] [Window] [Native]       │   │ Web:    Sẵn sàng mở                   │
│ Claude      [Web] [Window] [Native]       │   │ Native: Local Windows · đã liên kết   │
│ Antigravity [Web] [Window] [Native]       │   │ Danh tính: Người dùng đã xác nhận     │
│                                           │   │ Lần cuối: 16/12/2026, 09:30           │
│ [Mở workspace ▶] [Chi tiết]               │   │ [Mở Web] [Mở Window] [Mở Native]     │
└───────────────────────────────────────────┘   │ [Xác nhận tài khoản] [Đổi môi trường] │
                                                └──────────────────────────────────────┘
```

Chế độ thẻ phù hợp khi có ít tài khoản hoặc cửa sổ hẹp. Không hiển thị nhãn gói nếu người dùng chưa khai báo hoặc chưa có nguồn chính thức. Panel chi tiết thay thế dialog nhiều tầng cho các thao tác thường gặp.

### 4.5. Quick Launcher và System Tray

- `Ctrl+K` trong ứng dụng: mở Command Palette; tìm theo tên tài khoản, email, alias, service, workspace và chế độ. Ví dụ `lab claude app` trả về đúng mục Native của Nghiên cứu kèm môi trường; Enter thực hiện khi không xung đột.
- Phím global mặc định đề xuất `Ctrl+Alt+Space`, cho đổi hoặc tắt vì có thể trùng phần mềm khác. Khi lỗi đăng ký phím tắt, vẫn dùng tray bình thường.
- Tray menu: workspace ghim, tài khoản ghim, dịch vụ mở gần đây, Mở AAM, Thoát AAM. Mục lệnh luôn ghi account + mode; số mục giới hạn để tránh menu quá dài.
- Đóng cửa sổ có thể thu về tray (tùy thiết lập); Thoát AAM không tự đóng browser/native do AAM đã mở. Không tự khởi chạy cùng Windows nếu chưa bật tùy chọn.

### 4.6. Hệ thống thiết kế

| Token / quy tắc | Light | Dark |
|---|---|---|
| Nền | `#F8FAFC` | `#0B1220` |
| Surface | `#FFFFFF` | `#111827` |
| Chữ chính | `#0F172A` | `#F1F5F9` |
| Chữ phụ | `#475569` | `#A3B1C6` |
| Accent | `#2563EB` | `#60A5FA` |
| Border | `#E2E8F0` | `#283548` |
| Font | Segoe UI / Inter / system sans | Tương tự |
| Bo góc | 8–12 px | Tương tự |
| Spacing | 4 / 8 / 12 / 16 / 24 px | Tương tự |
| Cỡ chữ | 14 px nội dung; 12–13 px metadata; 22–24 px heading | Tương tự |

Dùng CSS custom properties và Tailwind v4; nút chính cao 36–40 px, hàng ma trận 72–88 px, label ngắn nhưng không cắt mất email khi cần phân biệt tài khoản. Kiểm tra contrast WCAG AA, focus ring, tab order, aria-label cho nút chỉ icon, screen reader, Windows scaling 125/150/200%, reduced motion. Không dùng nhiều gradient hay badge màu nếu không có ý nghĩa. Khi cần ẩn email để trình chiếu, dùng chế độ privacy riêng (không phải tính năng bảo mật Windows).

## 5. Luồng nghiệp vụ

### 5.1. First-run wizard (3 bước)

1. **Kiểm tra máy:** phát hiện Chrome/Edge, ứng dụng native, phiên Windows hiện tại. Cho chọn browser mặc định; chỉ kiểm tra cài đặt, không yêu cầu credential.
2. **Thêm tài khoản:** nhập email và tên gợi nhớ, chọn màu/nhóm, chọn các dịch vụ cần dùng. Sinh UUID và user-data-dir. Không yêu cầu mật khẩu, OAuth hay API key.
3. **Đăng nhập lần đầu:** mở Gmail trong profile riêng, tiếp tục mở các dịch vụ đã chọn, người dùng tự xác thực/2FA rồi xác nhận email ở từng dịch vụ. Có thể bỏ qua và thiết lập sau. Native có bước liên kết môi trường và kiểm tra tài khoản riêng.

Không tạo đồng loạt hàng chục browser nếu người dùng nhập nhiều tài khoản. Cho import CSV metadata hoặc migration CLI, rồi thiết lập lần lượt.

### 5.2. Mở Web / Window

```mermaid
flowchart TD
    A[Chọn tài khoản và dịch vụ] --> B[Kiểm tra cấu hình và profile]
    B --> C{Browser và profile hợp lệ?}
    C -- Không --> D[Thông báo lỗi và cách khắc phục]
    C -- Có --> E[Khởi chạy đúng browser và user-data-dir]
    E --> F[Ghi nhận đã gửi yêu cầu mở]
    F --> G{Người dùng thấy đúng danh tính?}
    G -- Có --> H[Xác nhận thủ công nếu cần]
    G -- Không --> I[Đăng nhập hoặc đổi tài khoản trong dịch vụ]
    I --> H
```

Không bắt buộc xác nhận lặp lại sau mỗi lần mở nếu đã cấu hình; nút xác nhận luôn có sẵn. Nếu chưa xác nhận, hiện nhãn nhắc nhỏ, không khóa Web. Khi người dùng đổi email dự kiến hoặc reset profile, xóa trạng thái xác nhận trước đó.

### 5.3. Mở Native

```mermaid
flowchart TD
    A[Chọn Native của một tài khoản] --> B[Tra NativeBinding và capability]
    B --> C{Binding hợp lệ và không xung đột?}
    C -- Không --> D[Thiết lập hoặc xử lý xung đột]
    C -- Có --> E{Môi trường nào?}
    E -- Local hiện tại --> F[Mở app chính thức qua adapter]
    E -- Windows user khác --> G[Hướng dẫn Switch user và mở AAM tại đó]
    E -- VM đã cấu hình --> H[Mở cửa sổ VM hoặc yêu cầu mở qua guest agent]
    F --> I[Ghi kết quả yêu cầu mở]
    H --> I
    G --> J[Chờ người dùng thao tác tại phiên đích]
    I --> K[Người dùng kiểm tra danh tính trong app]
```

Khi native binding chưa xác nhận, cho mở lần đầu với cảnh báo rõ ràng. Khi đã có binding khác cùng service + environment, chặn mặc định; nếu người dùng thực sự muốn đổi tài khoản, họ phải đổi qua UI chính thức, xác nhận lại và cập nhật binding. Không tự sign-out app hiện có. Nếu có tiến trình hoặc tác vụ đang chạy, cảnh báo trước việc chuyển đổi; không kill cưỡng bức.

### 5.4. Workspace

Workspace lưu danh sách `(account_id, service_id, launch_mode, environment_id nếu native)` và thứ tự ưu tiên. Ví dụ:

| Workspace | Thành phần |
|---|---|
| Công việc | Gmail Web + ChatGPT Native + Claude Native cùng tài khoản Work |
| Phân tích chứng khoán | ChatGPT Web tài khoản Research + Claude Window tài khoản Research + Antigravity Native ở môi trường đã liên kết |
| Đối chiếu nhiều tài khoản | ChatGPT Window Work + ChatGPT Window Personal + Claude Web Research |

Trước khi mở: kiểm tra browser, profile, native binding, app và xung đột giữa các item; hiện preview và đề nghị bỏ qua item không khả dụng hoặc sửa. Với workspace đã hợp lệ, cho mở một click. Hàng đợi giới hạn 2–3 yêu cầu đồng thời (cấu hình), serialize theo profile/môi trường khi cần; không lặp vô hạn. Kết quả từng mục độc lập, không rollback các ứng dụng đã mở khi một mục lỗi. Hủy chỉ dừng mục chưa gửi. Retry chỉ mục lỗi, không mở trùng các mục thành công.

### 5.5. Chỉnh sửa, xóa, phục hồi

- Đổi nickname, màu, nhóm: không đổi thư mục profile. Đổi email dự kiến: cảnh báo đây chỉ là metadata; không đổi phiên đăng nhập, đặt lại xác nhận ở dịch vụ liên quan.
- Xóa khỏi danh mục mặc định chỉ lưu trữ (archive), giữ profile; cho khôi phục. Xóa dữ liệu browser là thao tác khác, yêu cầu đóng browser của profile đó và xác nhận đường dẫn.
- Reset profile: tạo profile mới, giữ bản cũ dạng quarantine trong thời hạn do người dùng chọn; không copy cookie/token. Nếu cần giải phóng dung lượng, dùng cơ chế xóa an toàn trong biên thư mục của AAM.
- Khôi phục metadata không khôi phục đăng nhập nếu profile gốc mất hoặc không còn tương thích. Khi đó tạo profile mới và đăng nhập lại.

## 6. Kiến trúc hệ thống và công nghệ

### 6.1. Sơ đồ tổng thể

```mermaid
flowchart TB
    subgraph UI[Tauri WebView2 - giao diện local]
      Dashboard[Dashboard / Account Matrix]
      Palette[Command Palette / Workspace]
      Settings[Settings / Diagnostics]
    end
    UI --> IPC[Tauri IPC - commands có kiểu]
    subgraph Rust[Rust application core]
      IPC --> Accounts[Account and Profile Manager]
      IPC --> Launch[Launch Orchestrator]
      IPC --> Catalog[Service Catalog / App Discovery]
      IPC --> Audit[Activity and Subscription Manager]
      Launch --> Policy[Capability and Conflict Policy]
      Policy --> Web[Browser Adapter]
      Policy --> Native[Native Adapter Registry]
      Policy --> VM[VM Adapter - giai đoạn 2]
      Accounts --> Repo[SQLite Repository]
      Launch --> Repo
      Catalog --> Repo
      Audit --> Repo
    end
    Web --> Chrome[Chrome or Edge profiles]
    Native --> Windows[Native apps in current Windows user]
    VM --> Guests[Persistent VM guests]
    Chrome --> Providers[Google / ChatGPT / Claude]
    Windows --> Providers
    Guests --> Providers
```

Frontend chỉ render dữ liệu và gửi yêu cầu typed; policy, path, service registry, launch validation và DB do Rust sở hữu. Tauri WebView2 chỉ phục vụ assets nội bộ của AAM. Không đưa website đăng nhập Google hoặc app AI vào WebView có IPC của AAM; Google hạn chế embedded user-agent cho OAuth. [R5]

### 6.2. Stack đề xuất

| Lớp | Công nghệ | Lý do |
|---|---|---|
| Desktop shell | Tauri v2, WebView2 | Tích hợp hệ điều hành, installer, tray; Rust backend |
| UI | React, TypeScript strict, Vite | Component hóa ma trận, biểu mẫu, panel |
| Styling | Tailwind CSS v4, CSS variables, Lucide | Theme nhất quán, giao diện nhẹ |
| Components | Radix UI hoặc shadcn/ui chọn lọc | Dialog, dropdown, tooltip, focus, keyboard |
| Client state | TanStack Query + Zustand nhỏ | Tách dữ liệu backend với trạng thái UI; không thêm state store lớn |
| Table | TanStack Table, virtualization nếu cần | Sort, filter, sticky column; không render quá nhiều hàng |
| Domain | Rust stable, serde, uuid, thiserror | Kiểu rõ ràng và validation |
| Concurrency | tokio (runtime Tauri), semaphore, spawn_blocking khi cần | Không chặn UI, điều phối launch |
| Persistence | rusqlite + SQLite bundled, migrations SQL | Local DB, transaction, backup; không expose SQL ra frontend |
| Windows | windows crate, std::process::Command | SID, app activation, process discovery, path handling |
| Logging | tracing + tracing-subscriber, log rotation | Diagnostic có cấu trúc và redaction |
| Plugins Tauri | single-instance, global-shortcut, updater; tray core; autostart tùy chọn | UX desktop và cập nhật [R1–R4] |
| Test | cargo test, Vitest, Testing Library, Windows smoke/E2E | Kiểm thử tầng domain, UI, và OS thật |

Chọn phiên bản stable tương thích ở thời điểm tạo project, khóa Cargo.lock và lockfile JS; không ghi cứng số phiên bản patch chưa kiểm tra. Không cần Polars, Python, AI model, service background hoặc web server cho bài toán này. Rust giữ core; React chỉ là lớp giao diện. Sử dụng một frontend stack, không ghép React với Vue/Svelte.

## 7. Quản lý Web, Web Window và Native

### 7.1. Browser Adapter

- Phát hiện Chrome/Edge qua đường dẫn cài đặt và registry/App Paths phù hợp. Nếu không tìm thấy, người dùng chọn `.exe` qua hộp thoại và xác nhận browser; kiểm tra file, identity sản phẩm/chữ ký khi có thể. Không chạy lệnh tự nhập từ frontend.
- Mỗi profile có `engine`, `profile_uuid`, path do backend tạo và `schema_version`. Đổi browser mặc định chỉ ảnh hưởng profile mới. Đổi engine cho profile đã tồn tại phải tạo profile mới, giữ profile cũ, yêu cầu đăng nhập lại.
- Browser launch dùng `Command::new(executable).arg(...)`, không qua `cmd /C` hay chuỗi shell động. URL dịch vụ do registry tin cậy quản lý; MVP không có URL tùy ý.
- Web: `--user-data-dir=<profile_dir>` và URL; có thể dùng `--new-window` theo tùy chọn. Window: cùng profile + `--app=<https_url>`. Kiểm tra behavior khi browser đang chạy; nếu app mode không khả dụng, báo lỗi và cho chọn mở Web.
- Không bật remote-debugging-port, không điều khiển DevTools, không tắt sandbox hoặc cơ chế bảo vệ browser. Không đọc database Cookies/Login Data/Local Storage. Cookie tồn tại hay hết hạn do browser/dịch vụ quyết định.

```rust
// Minh họa: executable, profile_dir và url đều được policy kiểm tra trước.
use std::{ffi::OsString, path::Path, process::{Child, Command}};

fn launch_browser(executable: &Path, profile_dir: &Path,
                  url: &str, app_mode: bool) -> std::io::Result<Child> {
    let mut data_arg = OsString::from("--user-data-dir=");
    data_arg.push(profile_dir);
    let mut cmd = Command::new(executable);
    cmd.arg(data_arg);
    if app_mode { cmd.arg(format!("--app={url}")); }
    else { cmd.arg("--new-window").arg(url); }
    cmd.spawn()
}
```

Đây là đoạn minh họa, không phải hàm public nhận dữ liệu thô từ UI. Caller phải enforce allowlist HTTPS, kiểm tra canonical path và engine, bảo vệ against reparse point, quản lý launch queue, thu hồi child handle đúng cách và ghi kết quả. Chromium có tài liệu về user-data-dir riêng; app mode cần kiểm thử riêng theo phiên bản Chrome/Edge. [R6]

### 7.2. Native Adapter Registry

Mỗi adapter có capability matrix riêng: `discover`, `launch`, `focus` (best-effort), `official_switch` (mặc định false/unknown), `official_multi_instance` (mặc định false/unknown), `supported_environment_kinds`, `last_tested_app_version`, `compatibility_status`. Khi version app đổi ngoài dải đã test, đánh dấu cần kiểm tra lại; launch thông thường vẫn có thể cho phép với cảnh báo, còn cơ chế switch/multi-instance nâng cao phải tắt cho tới khi xác minh.

| Adapter | Discovery / activation đề xuất | Giới hạn |
|---|---|---|
| ChatGPT | Phát hiện app hiện hành trong Start menu, AUMID nếu packaged; Win32 path nếu có bản phân phối phù hợp | Có thể có nhiều bản app trên máy; chọn rõ. Tài liệu switch hai tài khoản Web/Mobile không chứng minh desktop API. [R7] |
| Claude | Phát hiện Win32/packaged app, chọn đúng bản cài qua UI | Cơ chế switch giữa tổ chức cùng email không chứng minh hỗ trợ nhiều Gmail native đồng thời. [R8] |
| Antigravity | Phát hiện app chính thức qua Start menu/đường dẫn, mở ứng dụng local | Không mặc định có CLI flag cho tách account; auth và project theo app. [R9–R11] |

Ưu tiên Windows API cho discovery/activation: ứng dụng packaged dùng AUMID và `IApplicationActivationManager` khi phù hợp; Win32 dùng đường dẫn tin cậy hoặc shortcut chuẩn đã chọn. Bản đầu có thể dùng `Get-StartApps` với script cố định không nội suy input để discovery; không dùng nó làm nguồn xác thực danh tính. Tên hiển thị trùng nhau cần người dùng chọn. Không hardcode path tới binary trong thư mục version của Microsoft Store. Fallback: mở Start hoặc trang download chính thức với hướng dẫn; không tự tải binary không xác minh.

### 7.3. Ba cấp Native Environment

**A. Local Windows (mặc định):** liên kết dự kiến với Windows user hiện tại bằng SID, lưu theo từng service. AAM mở app đã cài; người dùng đăng nhập trực tiếp trong app. Có thể chạy cả ChatGPT, Claude và Antigravity cùng lúc, nếu hệ điều hành và app cho phép. Không cam kết nhiều account cùng app trên local user.

**B. Windows user riêng (tùy chọn MVP):** tạo user tiêu chuẩn qua Settings Windows; đăng nhập vào từng user và thiết lập AAM, app chính thức, browser tại đó. Switch user thay vì sign-out nếu muốn giữ môi trường. Một desktop tương tác tại một thời điểm. AAM trong user A không giả định có thể quản lý cửa sổ hoặc DB của user B; metadata import/export tùy chọn, không truy cập AppData chéo. Không lưu mật khẩu Windows, không tạo dịch vụ chạy SYSTEM, không tự sử dụng runas với credential. Windows window station, desktop và token là các cơ chế riêng, nên không hứa `CreateProcessWithLogonW` sẽ chạy an toàn mọi packaged app ở user khác trên desktop hiện tại. [R12]

**C. Persistent VM (giai đoạn 2):** dành cho yêu cầu mở đồng thời nhiều Gmail trong *cùng* ứng dụng native, mà app không hỗ trợ multi-instance chính thức. Mỗi VM Windows có tài khoản OS, profile, các app và dữ liệu riêng. Một VM có thể chứa cả 3 app, không cần mỗi app một VM. Hiển thị cửa sổ guest bằng trình quản lý VM/VMConnect hay remote desktop phù hợp, không phải nhúng native app thật vào WebView AAM.

```text
Windows host — AAM
 ├─ Local: Gmail A → ChatGPT / Claude / Antigravity native
 ├─ VM Work (Windows guest): Gmail B → cả 3 app native
 └─ VM Lab  (Windows guest): Gmail C → cả 3 app native
```

VM cần kiểm tra VT-x/AMD-V, RAM/disk, edition Windows, giấy phép guest, điều khoản dịch vụ, mạng và khả năng cài app. Hyper-V là ứng viên trên edition hỗ trợ; có thể chọn provider VM khác sau PoC. Windows Sandbox không phù hợp lưu đăng nhập lâu dài vì dữ liệu bị bỏ khi đóng. [R13]

Ước lượng **lập kế hoạch**, không phải thông số tối thiểu chính thức: host 16 GB RAM nên cân nhắc chỉ một VM nhẹ hoặc ưu tiên Web; host 32 GB trở lên linh hoạt hơn khi chạy 1–2 guest. Bắt đầu PoC với 2–4 vCPU, 6–8 GB RAM và 50–80 GB ổ đĩa động cho một guest, điều chỉnh theo các app và dự án thực tế. Antigravity chạy tác vụ local có thể cần nhiều tài nguyên hơn. Không tự cấp phát VM nặng hàng loạt.

**Triển khai VM theo hai nấc:**

- V2a: người dùng tự tạo VM, cài app, AAM chỉ lưu VM ID và mở cửa sổ VM theo adapter đã test. Người dùng mở app trong guest; không gọi thành công ở host là đã mở app trong guest.
- V2b (chỉ nếu cần): agent nhỏ bằng Rust cài trong guest, chạy quyền user. Pair thủ công, mutual TLS hoặc cơ chế xác thực tương đương, endpoint private, firewall giới hạn host. Chỉ nhận `service_id` và `request_id` allowlist; không truyền lệnh shell, đường dẫn tùy ý, token, password hay nội dung chat. Request có expiry/idempotency, ack và lỗi tách biệt. Không dùng guest agent nếu chưa giải quyết xác thực, cập nhật và network isolation. Tắt chia sẻ ổ đĩa/clipboard mặc định khi cần biên cách ly mạnh; cho người dùng quyết định.

### 7.4. Subscription và Usage Monitor

MVP chỉ lưu plan, currency, giá, ngày gia hạn, ghi chú và link quản lý chính thức do người dùng chọn. Cho nhắc trong app theo ngày, mặc định không tự gửi thông tin ra ngoài; nếu AAM không chạy thì không hứa nhắc đúng giờ. Giai đoạn sau chỉ tích hợp usage nếu có API công khai, điều khoản cho phép và scope riêng. API billing/quota không đồng nghĩa quota của app ChatGPT/Claude. Dữ liệu không truy xuất được phải hiển thị `Không có dữ liệu`, không dùng ước lượng làm quota thật và không tự chuyển tài khoản khi chạm giới hạn.

## 8. Dữ liệu và lưu trữ

### 8.1. Cấu trúc thư mục

```text
%LOCALAPPDATA%/AAM/
  data/
    aam.sqlite3
  profiles/
    <profile-uuid>/              # Browser sở hữu nội dung
  logs/
    aam-YYYY-MM-DD.log
  backups/
    metadata-YYYYMMDD-HHMMSS.db
  quarantine/
    <profile-uuid>/              # Profile ngừng dùng, không tự đọc
```

Dùng Tauri path resolver và xác nhận thực tế đường dẫn theo identifier sản phẩm; cấu trúc trên là quy ước đích. Không ghi dữ liệu vào Program Files hoặc thư mục đồng bộ OneDrive. Không dùng SQLite chung giữa nhiều Windows user. Cài đặt ứng dụng per-user không đòi admin theo mặc định.

### 8.2. Schema logic

| Bảng | Trường chính | Ràng buộc / ghi chú |
|---|---|---|
| `accounts` | id, alias, display_name, email, group_name, color, sort_order, pinned, archived_at, created_at, updated_at | UUID; alias unique; email không rỗng; trùng email cảnh báo và cho phép có chủ đích |
| `services` | id, display_name, web_url, enabled, native_adapter_id | ID và URL do registry sở hữu, không nhận URL launch tùy ý từ frontend |
| `service_identities` | id, account_id, service_id, expected_email, workspace_label, enabled, preferred_mode | UNIQUE(account_id, service_id) trong MVP |
| `browser_profiles` | id, account_id, engine, relative_path, lifecycle, created_at | UNIQUE(relative_path); unique active profile/account bằng partial index |
| `native_environments` | id, kind, label, windows_sid, provider, external_id, compatibility | SID/provider ID tùy kind; không credential |
| `native_bindings` | id, identity_id, service_id, environment_id, app_installation_id, created_at | UNIQUE(identity_id, environment_id); UNIQUE(service_id, environment_id) trong MVP, FK ghép để identity/service nhất quán |
| `identity_confirmations` | id, identity_id, mode_scope, context_id, status, confirmed_at, source | scope `web_profile` hoặc `native_binding`; xác nhận Web/Window dùng chung profile, không dùng chung native |
| `app_installations` | id, adapter_id, install_kind, locator, version, discovered_at, approved_at | locator path/AUMID đã xác nhận, không chứa command string |
| `workspaces` | id, name, description, pinned, created_at | tên không rỗng |
| `workspace_items` | id, workspace_id, identity_id, mode, environment_id, position | environment chỉ có với native; kiểm tra binding lúc launch |
| `subscriptions` | id, identity_id, plan_label, amount_minor, currency, renewal_date, source, updated_at | nullable cho giá/ngày; tiền dùng integer đơn vị nhỏ nhất; không khẳng định tự động gia hạn |
| `launch_records` | id, request_id, identity_id, mode, environment_id, status, error_code, started_at, ended_at | idempotency request ID; không lưu cookie, token hay nội dung chat |
| `settings` | key, json_value, schema_version | allowlist keys; validate theo type ở Rust |

Bảng danh tính có thể mở rộng thêm nhiều danh tính theo một dịch vụ trong tương lai, nhưng MVP giữ một danh tính dự kiến mỗi cặp account/service để UI đơn giản. Tất cả khóa ngoại được bật `PRAGMA foreign_keys = ON` cho mỗi kết nối; SQLite WAL và busy_timeout có giới hạn; viết qua repository và transaction. Dùng UTC cho timestamp, local timezone cho hiển thị, ngày gia hạn dùng ISO date. Migration forward theo version, backup trước migration phá cấu trúc, test phục hồi. Không lưu trạng thái `running` qua restart như một sự thật, phải kiểm tra lại hoặc về `unknown`.

### 8.3. Backup và export

- Export metadata JSON/CSV (không credential, cookie, log mặc định), gồm schema version và mapping account/service/workspace; cho ẩn email khi chia sẻ.
- Backup SQLite qua backup API hoặc quy trình đóng kết nối nhất quán, không copy file DB đang WAL một cách tùy tiện. Giữ số bản theo chính sách do người dùng chọn, ví dụ 5 bản gần nhất.
- Import preview, validate version, số hàng, UUID, ràng buộc và conflict; transaction all-or-nothing. Path/AUMID từ máy cũ phải xác nhận lại trên máy mới; Windows SID/VM binding không tự có hiệu lực.
- Không backup browser profile hoặc native app session trong AAM. Người dùng cần đăng nhập lại khi chuyển máy nếu browser/nhà cung cấp yêu cầu. File metadata vẫn chứa email, lưu cục bộ và cần được bảo vệ như dữ liệu cá nhân.

## 9. Backend contract và cấu trúc mã nguồn

### 9.1. Kiểu domain và adapter contract (minh họa)

```rust
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LaunchMode { Web, Window, Native }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchRequest {
    pub request_id: Uuid,
    pub identity_id: Uuid,
    pub mode: LaunchMode,
    pub environment_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LaunchStatus { Requested, Dispatched, ObservedRunning, Failed, Cancelled }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchOutcome {
    pub request_id: Uuid,
    pub status: LaunchStatus,
    pub error_code: Option<String>,
    pub message_key: String,
}
```

`Dispatched` = đã gửi yêu cầu mở, không phải `authenticated`; `ObservedRunning` chỉ dùng khi đủ bằng chứng process/window liên quan. `NativeAdapter` trait nội bộ nhận `ValidatedLaunchContext`, trả về `LaunchOutcome` hoặc lỗi typed; không chứa logic database trực tiếp. Tất cả `LaunchRequest` phải resolve từ ID sang registry, kiểm tra profile/môi trường và policy trước khi gọi adapter. Ví dụ code chưa phải thư viện hoàn chỉnh hoặc đã compile.

### 9.2. Tauri commands (IPC)

| Command | Đầu vào | Đầu ra / mục đích |
|---|---|---|
| `get_dashboard` | filter / page | AccountSummary + service/mode state |
| `list_accounts` | filter / page | Danh mục |
| `create_account`, `update_account` | typed DTO | Tài khoản, validation errors |
| `archive_account`, `restore_account` | account_id | Trạng thái archive |
| `configure_identity` | identity DTO | Email, workspace, preferred mode |
| `discover_apps` | không hoặc adapter ID | Danh sách ứng viên và kết quả phát hiện |
| `approve_installation` | candidate ID | Xác nhận app đã phát hiện; đường dẫn thủ công qua dialog backend |
| `list_environments` | filter | Local và môi trường đã cấu hình |
| `bind_native`, `unbind_native` | typed binding DTO / ID | Kiểm tra SID, conflict, app locator |
| `confirm_identity` | identity ID, context ID, source | Lưu xác nhận thủ công và timestamp |
| `preflight_launch` | LaunchRequest | Plan, warnings, blocking reason |
| `launch` | LaunchRequest | LaunchOutcome |
| `save_workspace`, `list_workspaces` | typed DTO / filter | Workspace metadata |
| `preflight_workspace`, `launch_workspace` | workspace_id, options, request_id | Kết quả từng mục, progress |
| `cancel_workspace` | request_id | Hủy các mục chưa dispatch |
| `list_activity` | filter / page | LaunchRecord đã lọc |
| `get_settings`, `update_settings` | typed settings | Thiết lập hợp lệ |
| `export_metadata`, `import_preview`, `import_commit` | export options / backend file selection / import ID | Backup và import |
| `reset_profile`, `purge_profile` | profile ID + confirmation ID | Thao tác nhạy cảm, xác nhận lại điều kiện trước khi thực hiện |

Events nội bộ `launch:progress`, `workspace:progress`, `inventory:changed`, `settings:changed` chỉ chứa ID, status, error code và dữ liệu hiển thị tối thiểu. Frontend query cache invalidate theo sự kiện hoặc fetch lại khi cửa sổ focus. Không push log raw chứa full path/email. IPC không cung cấp `run_command`, `execute_sql`, `read_file(path)` hay `open_url(any_url)` tổng quát.

Mã lỗi chuẩn: `BROWSER_NOT_FOUND`, `PROFILE_ENGINE_MISMATCH`, `PROFILE_IN_USE`, `PROFILE_PATH_INVALID`, `NATIVE_NOT_INSTALLED`, `NATIVE_BINDING_CONFLICT`, `WRONG_WINDOWS_USER`, `ENVIRONMENT_OFFLINE`, `UNSUPPORTED_MODE`, `ACTIVATION_FAILED`, `IMPORT_INVALID`, `DB_BUSY`. UI dịch sang thông báo dễ hiểu, kèm hành động khắc phục và nút sao chép mã lỗi; không hiển thị raw exception mặc định.

### 9.3. Cấu trúc repository

```text
ai-account-manager/
├─ README.md
├─ docs/
│  ├─ architecture.md
│  ├─ adr/                      # quyết định kiến trúc
│  ├─ compatibility-matrix.md
│  └─ threat-model.md
├─ package.json
├─ pnpm-lock.yaml
├─ src/                         # React + TypeScript
│  ├─ app/                      # shell, routes, providers
│  ├─ components/               # UI dùng chung
│  ├─ features/
│  │  ├─ dashboard/             # matrix, card, drawer
│  │  ├─ accounts/              # forms, wizard
│  │  ├─ applications/
│  │  ├─ workspaces/
│  │  ├─ subscriptions/
│  │  ├─ activity/
│  │  └─ settings/
│  ├─ launcher/                 # command palette
│  ├─ lib/ipc/                  # typed invoke wrappers
│  ├─ styles/
│  └─ i18n/
├─ src-tauri/
│  ├─ Cargo.toml
│  ├─ Cargo.lock
│  ├─ tauri.conf.json
│  ├─ capabilities/
│  │  └─ main.json
│  ├─ migrations/
│  └─ src/
│     ├─ main.rs
│     ├─ lib.rs
│     ├─ domain/                # entities, errors, policy
│     ├─ application/           # use cases, orchestrator
│     ├─ infrastructure/
│     │  ├─ db/
│     │  ├─ browser/
│     │  ├─ native/             # chatgpt, claude, antigravity
│     │  ├─ windows/
│     │  └─ vm/                 # phase 2, feature-gated
│     ├─ commands/              # Tauri IPC thin handlers
│     ├─ tray/
│     └─ diagnostics/
└─ tests/                       # fixtures and Windows acceptance scripts
```

Tách module theo trách nhiệm, không tạo crate cho từng màn hình. Khi core ổn định mới cân nhắc tách Rust library crate nếu muốn giữ CLI như một frontend khác dùng cùng core; không duy trì hai bộ policy độc lập.

## 10. Bảo mật và vận hành

### 10.1. Threat model và guardrails

| Rủi ro | Kiểm soát |
|---|---|
| Mở nhầm tài khoản | Hiện target account/mode/environment; preflight, native conflict, xác nhận danh tính riêng từng context |
| Đánh cắp cookie/token | Không truy xuất, export hoặc decrypt session; login do browser/app đảm nhiệm |
| Command injection | Chỉ lệnh typed theo ID, allowlist service/args; `Command` tách args, không chạy shell string động |
| Thư mục giả, junction, path traversal | Sinh UUID, dùng path từ backend; canonicalize và kiểm tra containment/reparse point, không follow link khi purge; kiểm tra lại ngay trước thao tác |
| Mở binary giả | Khám phá app từ OS; người dùng xác nhận candidate, kiểm tra chữ ký/nguồn khi có thể, xác minh lại trước launch |
| Tauri IPC bị lạm dụng | Local assets only, CSP hạn chế, capabilities tối thiểu theo window, tự validate tại mỗi command, không quyền shell/fs tổng quát |
| Người dùng Windows khác truy cập | Lưu local per-user, ACL mặc định của OS + kiểm tra; không dùng kho profile công khai |
| Nhiễm mã độc hoặc truy cập cùng OS user | Nêu giới hạn; profile tách logic, không phải sandbox chống kẻ tấn công cùng quyền; VM/OS isolation khi cần |
| Log chứa dữ liệu cá nhân | Redact email/path trong log kỹ thuật, không log token; consent rõ cho diagnostic export |
| Cập nhật độc hại | Tauri updater xác minh chữ ký, HTTPS, build provenance, khóa signing riêng trong CI |
| Mất dữ liệu khi xóa/migrate | Archive mặc định, backup metadata, transaction, purge xác nhận và đóng profile, recovery test |

CSP khởi đầu theo hướng `default-src 'self'`, script/style/connect chỉ cho asset nội bộ và transport IPC cần thiết của Tauri trên nền tảng đích; kiểm thử cấu hình thực tế thay vì copy nguyên CSP web truyền thống. Không grant remote origin vào capabilities. Tauri capability cho phép thu hẹp quyền theo window; phải rà soát cả plugin permission và custom commands. [R1]

MVP không cần Windows Credential Manager vì không có secret riêng. Chỉ dùng Credential Manager/DPAPI hoặc key store phù hợp nếu giai đoạn sau thực sự có secret của *AAM* (ví dụ khóa xác thực guest agent), không dùng để lấy credential của ứng dụng khác. Không tự động xoay tài khoản để vượt giới hạn, không vượt MFA, không giả lập client của nhà cung cấp.

### 10.2. Độ tin cậy, hiệu năng và khả năng phục hồi

- AAM single-instance trong phạm vi triển khai đã test; không áp dụng khóa này lên browser hoặc native app. Khởi chạy AAM lần hai focus cửa sổ hiện có.
- Mục tiêu nghiệm thu trên máy Windows 11 tham chiếu (SSD, 16 GB RAM, WebView2 sẵn có): UI dùng được trong 2 giây sau mở ở warm start; lọc 100 account trong dưới 100 ms; dispatch yêu cầu launch trong 500 ms ở p95, không tính thời gian browser/app mở. Đo thực tế, không quảng cáo đây là benchmark đã đạt.
- Idle không polling quota hay đọc process liên tục. App discovery khi start/refresh, cache TTL; process observation nhẹ khi cần. Giới hạn launch concurrency, retry hữu hạn, timeout cho discovery và VM calls.
- Khi không có mạng, quản lý dữ liệu vẫn hoạt động; UI không đánh dấu mọi tài khoản lỗi đăng nhập. Khi browser đã mở và AAM crash, phiên browser vẫn do browser quản lý. Lúc khởi động lại, trạng thái request chưa kết thúc → unknown/interrupted, không tự mở lại.
- Nhật ký hoạt động mặc định giữ 30 ngày (cấu hình), log kỹ thuật xoay vòng giới hạn dung lượng, hỗ trợ xóa. Không mặc định telemetry ra ngoài.

### 10.3. Đóng gói và phát hành

Dùng NSIS per-user cho MVP, MSI nếu nhu cầu IT doanh nghiệp. Kiểm tra WebView2 runtime, ký mã Windows khi có hạ tầng phù hợp, tạo installer trên Windows runner. [R4] Updater chỉ bật sau khi có signing key, manifest và cơ chế phân phối; xác minh chữ ký không thay thế kiểm thử migration DB. Giữ installer phiên bản trước, nhưng rollback binary chỉ khi schema tương thích hoặc có backup phục hồi. Uninstall mặc định giữ metadata/profile và có lựa chọn xóa rõ ràng, không đụng profile Chrome/Edge bên ngoài AAM.

## 11. Chuyển đổi từ Rust CLI v0.1

Đã đối chiếu `README.md` và `src/main.rs` của bản script trước đó. CLI hiện lưu `accounts.tsv`, `native-binding.tsv`, browser profile theo alias dưới `%LOCALAPPDATA%/AAM-Rust`, dùng `AAM_BROWSER` để chọn browser, `Get-StartApps` để phát hiện app, launch qua `Command` và có binding Windows user toàn cục.

| CLI v0.1 | Chuyển sang Desktop |
|---|---|
| `add`, `list` | Account CRUD, wizard, SQLite |
| `web`, `window` | Browser adapter + typed launch orchestration |
| Profile theo alias | Profile ID ổn định; legacy path được nhận diện và di trú có kiểm soát |
| `AAM_BROWSER` | Browser registry + engine cố định theo profile |
| `bind-native` + `whoami` | Native binding theo service + SID Windows, xác nhận người dùng |
| `apps` | App discovery + approval UI |
| `native` | Adapter chuyên biệt, capability, lỗi và preflight |
| `data` | Storage settings, metadata backup/import |

**Quy trình migration:**

1. Phát hiện thư mục CLI cũ (không tự scan profile ngoài thư mục đó). Parse TSV strict, preview, phát hiện alias/email lỗi hoặc trùng, sinh UUID, import metadata trong transaction.
2. Với profile cũ, CLI không lưu engine per-profile; yêu cầu người dùng xác nhận browser đã dùng trước đây. Có thể giữ legacy directory tại chỗ dưới root đã phê duyệt để tránh phá phiên. Không copy riêng cookie/token hay tự đổi browser. Nếu muốn di chuyển cả thư mục browser, chỉ thực hiện sau khi mọi process dùng profile đã đóng, có lựa chọn rollback; tính tương thích và việc giữ login không được đảm bảo. Phương án mặc định an toàn hơn là giữ path cũ hoặc tạo profile mới và đăng nhập lại. Path legacy phải được policy kiểm tra riêng.
3. Import native binding cũ chỉ như gợi ý, xác nhận SID hiện tại và từng app; không chuyển trạng thái sang đã xác thực. Không nhập mật khẩu/token vì CLI cũng không lưu chúng.
4. Ghi marker migration idempotent sau khi commit; chạy lại không tạo tài khoản trùng. Không tự xóa thư mục CLI, cho người dùng tiếp tục sử dụng khi cần; tránh chạy hai launcher với thao tác di trú/reset cùng profile.

## 12. Kiểm thử và tiêu chí nghiệm thu

### 12.1. Acceptance test bắt buộc

| ID | Kịch bản | Điều kiện đạt |
|---|---|---|
| AC-01 | Thêm/sửa 10 tài khoản, khởi động lại | Dữ liệu giữ đúng, không thay path khi đổi nickname, filter/sort đúng |
| AC-02 | 2 Gmail khác nhau mở cùng ChatGPT Web | Hai cửa sổ/phiên đồng thời; người thử nghiệm xác nhận email khác nhau trong UI nhà cung cấp |
| AC-03 | Web Window + Web cùng account | Cùng profile; xác nhận đúng email; profile khác không chia sẻ session |
| AC-04 | Đổi mặc định Chrome sang Edge | Profile cũ dùng engine cũ; profile mới theo lựa chọn mới; không trộn thư mục |
| AC-05 | Browser hoặc app đã chạy | Ghi dispatched đúng, không báo lỗi sai do child exit, không khẳng định authenticated |
| AC-06 | ChatGPT, Claude, Antigravity native cùng local environment | Mở đúng app đã phê duyệt; user xác nhận từng email; thử đồng thời |
| AC-07 | Hai account yêu cầu cùng native app trong local environment | Chặn xung đột hoặc yêu cầu đổi qua UI chính thức; không ghi đè binding im lặng |
| AC-08 | Binding khác Windows SID | Không launch dưới danh tính sai; hướng dẫn chuyển user và xác nhận lại |
| AC-09 | App thiếu/trùng tên/đổi bản phân phối | UI rõ candidate hoặc hướng dẫn cài; không chạy binary phỏng đoán |
| AC-10 | Workspace có một mục lỗi | Preflight thấy lỗi, cho bỏ qua; kết quả từng mục, retry không mở lại mục đã dispatch |
| AC-11 | Profile đang chạy, purge/reset | Chặn purge khi không xác định an toàn; archive không xóa file; không đụng thư mục ngoài AAM |
| AC-12 | DTO chứa path traversal hoặc command | Backend từ chối, không tạo tiến trình hoặc file ngoài vùng cho phép |
| AC-13 | Import metadata lỗi/duplicate/schema mới | Preview báo lỗi, không để DB ghi dở; backup phục hồi thành công |
| AC-14 | Migration CLI | Import metadata đúng, engine cũ cần xác nhận, rerun idempotent, không mất dữ liệu cũ |
| AC-15 | Offline, hết hạn phiên, 2FA | Không crash; mở được launcher, không tự đổi tài khoản; login xử lý tại nhà cung cấp |
| AC-16 | Tray, global shortcut, close/exit | Đúng account/mode, conflict shortcut xử lý được, thoát không kill app khác |
| AC-17 | Light/Dark, 125/150/200% scaling, keyboard | Không vỡ layout, thao tác được bằng keyboard, contrast đạt mục tiêu |
| AC-18 | Tauri capability và update | Remote origin không có quyền IPC; updater từ chối chữ ký sai; DB migration có backup |
| AC-19 (V2) | Local + VM, hai account native cùng app | Hai cửa sổ môi trường đồng thời, user xác nhận email khác nhau; đóng/mở lại guest vẫn đăng nhập nếu provider cho phép |
| AC-20 (V2b) | Guest agent | Từ chối host chưa pair/replay/lệnh ngoài allowlist; host offline không báo guest đã launch |

### 12.2. Chiến lược kiểm thử

- Unit: DTO validation, uniqueness, registry, state machine, conflict matrix, request idempotency, path policy (bao gồm junction/reparse trên Windows).
- Integration: SQLite migrations/rollback, repository, adapter mock, discovery fixtures, queue/cancellation, import/export.
- UI: form, matrix/card, command palette, tooltip/focus, action labels, empty/loading/error states; test bằng fixture không cần email thật.
- Windows thật/VM kiểm thử có UI: phiên bản Windows, Chrome/Edge và bản native app thực tế; OAuth/2FA thủ công với tài khoản được phép, không lưu credential vào fixture/CI. Lập bảng `service + app_version + OS + install_kind + mode + result + tested_at`.
- CI: format, clippy, cargo test, frontend lint/typecheck/test/build, dependency audit, Windows installer smoke test. Linux runner có thể test domain nhưng không chứng minh Windows activation hoạt động.

Điều kiện phát hành MVP: AC-01 đến AC-18 đạt trong phạm vi đã công bố; nếu một mode thất bại thì tắt mode đó hoặc ghi rõ unsupported, không đánh dấu đã đạt. AC-19/20 là điều kiện riêng cho tính năng VM, không làm trì hoãn bản Web + local native.

## 13. Lộ trình triển khai và rủi ro

### 13.1. Ưu tiên theo milestone

| Milestone | Phạm vi | Đầu ra / cổng kiểm tra |
|---|---|---|
| M0 — Technical spike | Tauri skeleton, Chrome/Edge profile, app mode, activation cho từng native app | Chạy trên Windows thật; compatibility matrix; quyết định supported modes |
| M1 — Core | SQLite, account/identity/profile, typed IPC, browser adapter, migration CLI | AC-01–05, AC-12–15 theo phạm vi |
| M2 — UI | Dashboard matrix/card, wizard, detail drawer, search, Command Palette, theme | UI/keyboard/DPI; thao tác mở nhanh hoàn chỉnh |
| M3 — Native & Workspace | Discovery, local binding theo service, switch-user guide, queue, tray, logs | AC-06–10, AC-16; không giả danh hỗ trợ multi-instance |
| M4 — Release v1.0 | Settings, subscription manual, backup, security hardening, installer | AC-01–18; checklist release và tài liệu sử dụng |
| M5 — Native isolation v2 | Persistent VM manual onboarding, mở cửa sổ guest, resource checks | AC-19; xác nhận app chạy thật trong guest |
| M6 — Tùy chọn | Guest agent có xác thực, API usage chính thức nếu có, thêm dịch vụ | AC-20 và kiểm thử bảo mật riêng; có thể bỏ nếu không cần |

M0 là bước quan trọng nhất: trước khi đầu tư UI đầy đủ, xác nhận đường dẫn khởi chạy và sự khác biệt của các bản app chính thức. M1–M4 cấu thành bản ứng dụng thực tế khả dụng. Nếu yêu cầu tuyệt đối là nhiều Gmail trong cùng native app đồng thời trên một màn hình, M5 là hạng mục bắt buộc trước khi tuyên bố đáp ứng đầy đủ yêu cầu đó, trừ khi có hỗ trợ chính thức khác được kiểm chứng.

### 13.2. Rủi ro và quyết định còn mở

| Vấn đề | Mức ảnh hưởng | Hướng xử lý |
|---|---|---|
| Native app thay đổi cách xác thực hoặc cài đặt | Cao | Adapter theo version; feature gating; test sau cập nhật |
| Không có native API chuyển account chính thức | Cao | Không làm cơ chế session swap; VM hoặc đổi qua UI chính thức |
| VM không đủ RAM/disk hoặc không tương thích app | Cao | PoC trước; giảm số guest hoặc dùng Web; không hứa native đồng thời khi chưa test |
| App mode Chromium thay đổi | Trung bình | Test riêng Chrome/Edge; fallback Web theo lựa chọn người dùng |
| OAuth hết hạn / MFA | Bình thường | Nhà cung cấp xử lý; AAM hiển thị hướng dẫn, không tự bypass |
| Sai metadata và danh tính thật | Cao | Xác nhận riêng theo context, nhãn rõ ràng, không đánh đồng process và auth |
| Người dùng có nhiều tài khoản hơn dự kiến | Trung bình | Search, tags, favorites, pagination/virtualization; không mở đồng loạt |

Các quyết định do bản thiết kế đề xuất khi chưa có thông số máy: Windows-first, React thay vì HTML thuần, SQLite, Chrome/Edge, một profile active mỗi account, VM bền vững ở v2 và subscription nhập tay. Chưa xác định số lượng tài khoản native cần chạy đồng thời, Windows edition, RAM, disk, bản cài chính xác của từng ứng dụng và quyền dùng VM; các thông tin này không cản trở thiết kế MVP nhưng quyết định tính khả thi và chi phí tài nguyên của M5. Không có benchmark hoặc thử nghiệm native/VM thực tế trong tài liệu này.

### 13.3. Định nghĩa sản phẩm hoàn chỉnh

AAM đạt mục tiêu khi người dùng có thể nhìn thấy tài khoản, dịch vụ, mode, môi trường và tình trạng xác nhận ngay trên một màn hình; mở đúng môi trường trong một click; chạy nhiều phiên Web độc lập cùng lúc; mở app native chính thức mà không xử lý credential; tạo workspace và chuyển đổi công việc nhanh; và hiểu rõ khi nào cần VM hoặc thao tác đăng nhập trực tiếp. Không đánh đổi độ an toàn hay tính trung thực của trạng thái chỉ để tạo cảm giác chuyển account tự động.

## 14. Tài liệu tham chiếu

Tài liệu công khai được đối chiếu tại thời điểm soạn 17/12/2026. Đối với phần mềm thay đổi thường xuyên, cần kiểm tra lại version và điều khoản trước khi triển khai. Các mục UX, schema, ngưỡng hiệu năng, RAM và roadmap là đề xuất của thiết kế, không phải thông số do nhà cung cấp công bố.

- **[R1] Tauri v2 — Capabilities:** https://v2.tauri.app/security/capabilities/
- **[R2] Tauri v2 — System Tray:** https://v2.tauri.app/learn/system-tray/
- **[R3] Tauri v2 — Single Instance / Global Shortcut:** https://v2.tauri.app/plugin/single-instance/ · https://v2.tauri.app/plugin/global-shortcut/
- **[R4] Tauri v2 — Windows Installer / Updater:** https://v2.tauri.app/distribute/windows-installer/ · https://v2.tauri.app/plugin/updater/
- **[R5] Google — OAuth 2.0 Policies / Desktop Apps:** https://developers.google.com/identity/protocols/oauth2/policies · https://developers.google.com/identity/protocols/oauth2/native-app
- **[R6] Chromium — User Data Directory / Separate Profiles:** https://chromium.googlesource.com/chromium/src/+/HEAD/docs/user_data_dir.md · https://chromium.googlesource.com/playground/chromium-org-site/+/master/developers/creating-and-using-profiles.md
- **[R7] OpenAI — Multiple ChatGPT accounts on web and mobile / Windows app / new desktop app:** https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile · https://help.openai.com/en/articles/9982051-using-the-chatgpt-windows-app · https://help.openai.com/en/articles/20001276-moving-to-the-new-chatgpt-desktop-app
- **[R8] Claude — Log in to your Claude account:** https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account
- **[R9] Google Antigravity — Get started:** https://antigravity.google/docs/getting-started/?tab=web
- **[R10] Google Antigravity — Remote Agents:** https://antigravity.google/docs/remote-agents/
- **[R11] Google Antigravity — Authenticate / Settings:** https://antigravity.google/docs/install/ · https://antigravity.google/docs/settings/
- **[R12] Microsoft — CreateProcessAsUserW / CreateProcessWithLogonW / Window Station and Desktop Creation:** https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessasuserw · https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw · https://learn.microsoft.com/en-us/windows/win32/winstation/window-station-and-desktop-creation
- **[R13] Microsoft — Windows Sandbox overview:** https://learn.microsoft.com/en-us/windows/security/threat-protection/windows-sandbox/windows-sandbox-overview
- **[R14] Nội bộ — AAM Rust CLI v0.1:** `aam-rust-v0.1.zip`, `README.md`, `src/main.rs` (đã đối chiếu mã nguồn trước khi lập thiết kế).

---

**Khuyến nghị chốt:** Rust + Tauri v2 + React/TypeScript + Tailwind v4 + SQLite. Thiết kế lấy ma trận tài khoản × dịch vụ và Quick Launcher làm trung tâm. Dùng browser profile độc lập cho Web, native adapter chính thức cho app, và bổ sung VM bền vững cho trường hợp thực sự cần nhiều phiên native khác tài khoản đồng thời. Không xây browser, password manager hoặc dịch vụ proxy AI mới.
