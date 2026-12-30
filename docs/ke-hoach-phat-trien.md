# Kế hoạch phát triển plugin nqt

Cập nhật: 30/12/2026. Bản hiện tại: 0.41.2.

## Việc tiếp theo

### 1. Chạy thử trọn một ticket ở chế độ tự động

- [ ] Nhánh tính năng được tạo đúng, không commit thẳng lên `main`.
- [ ] qa khởi động và tắt app đúng cách, runner không dừng giữa chừng.

Hai lỗi này sửa ở 0.36.1, mới qua unit test. Cần DB thử trong Docker. Lần chạy trước tốn khoảng 5,5 USD.

### 2. Thử trên tracker thật

- [ ] Cài và đăng nhập `gh` hoặc `glab`.
- [ ] `gather-feedback` đọc đúng merge request, pipeline và bình luận, và chỉ gọi lệnh đọc.

Đến nay mới chạy với tracker giả lập.

### 3. Dùng cho một ticket thật

- [ ] Chạy ở chế độ có hỏi trên một project thật.
- [ ] Chạy `/nqt:retro` cho ticket đó và ghi lại chỗ vấp.

## Chuẩn bị sẵn: SonarQube tuỳ chọn trong review

Chưa làm, vì chưa có Sonar để thử. Làm khi một project bắt đầu dùng.

- [ ] Kiểm tra trước: bản miễn phí có phân tích được từng nhánh hay merge request không (theo trí nhớ là không, chưa xác minh).
- [ ] Script tự dò: `sonar-project.properties`, bước sonar trong pipeline, hoặc `sonar-scanner` trên máy. Không thấy thì không hỏi.
- [ ] Thấy thì hỏi một lần cho mỗi project "có dùng Sonar trong review không", lưu vào `project.md`.
- [ ] Script lấy kết quả, chỉ giữ lỗi trên dòng ticket sửa, gán mã; reviewer kết luận từng mã (giống `checks.md`).
- [ ] Mặc định chỉ quét vào server chạy trên máy mình. Server chung thì chỉ đọc kết quả pipeline đã quét.
- [ ] Token lấy từ biến môi trường, plugin không lưu.
- [ ] Sonar không chạy được thì báo cáo ghi "chưa chạy", ticket vẫn đi tiếp.

## Công nghệ cần hỗ trợ: .NET, Java, Angular, mobile

**.NET** (đã có: dò theo tên, route ASP.NET và Razor, EF Core, SQL Server):

- [ ] Dùng cho một ticket thật, ghi lại chỗ dò bị sót.
- [ ] Gọi qua MediatR hay đăng ký DI: xem có cần luật riêng không.
- [ ] Roslyn làm nguồn tìm chỗ dùng, khi dò theo tên không đủ.

**Angular** (đã có: route khai báo `component:`, lời gọi HttpClient):

- [ ] Đọc route tải trễ (`loadComponent`, `loadChildren`).
- [ ] Nối component con (dùng qua selector trong template) với màn hình chứa nó.
- [ ] Cho trình biên dịch TypeScript dò cả front-end (hiện chỉ dò back-end).

**Java** (mới có dò theo tên), làm theo thứ tự khi có dự án thật để thử:

- [ ] Route Spring, để dò ngược tới được API và màn hình.
- [ ] JPA/Hibernate: entity nào ứng với bảng, cột nào.
- [ ] Trình biên dịch (Eclipse JDT) làm nguồn tìm chỗ dùng.

**Mobile** (mới có dò theo tên; chưa đọc được màn hình và điều hướng), thứ tự đề nghị:

- [ ] React Native (TypeScript): nhận màn hình và điều hướng (React Navigation, Expo Router).
- [ ] Flutter (Dart): màn hình, route, lời gọi API.
- [ ] Android (Kotlin, Java): màn hình Activity, Fragment, Compose; lời gọi Retrofit; database Room.
- [ ] iOS (Swift): màn hình SwiftUI, UIKit; lời gọi API.
- [ ] Cách chạy test trên máy ảo (hiện chỉ test được trên trình duyệt bằng Playwright).
- [ ] Đọc database trong máy (SQLite): hiện chỉ đọc PostgreSQL, MySQL, SQL Server.

## Còn hoãn, chưa gấp

- [ ] Bước kiểm tra phần tách riêng chưa nhận chữ "không" tiếng Việt.
- [ ] Mã lỗi `B<n>` không được so giữa các vòng kiểm thử.
- [ ] `branch-check`: tên file bị git đặt trong ngoặc kép, và file đã stage nằm trong danh sách bỏ qua (`ignoreDirty`), chưa được xử lý đúng.
- [ ] `owner-words`: cụm như "the orders table" (từ chỉ bảng dữ liệu trong câu cho chủ ticket).
- [ ] spec-checker được bảo chạy `brief-for` trong khi nó không có shell (lỗi có từ trước).
- [ ] code-tracer và ba còn tin vào comment trong code; một comment sai đã lọt đến bước architect mới bị phát hiện.
- [ ] `scenario-labels` và `diff-reach` còn báo nhầm (ví dụ biến cục bộ bị coi là tên đã đổi).
- [ ] `gather-feedback`: cùng một góp ý có thể được xếp loại khác nhau giữa các lần chạy.

## Chưa được kiểm chạy thật

- Skill `review-branch` giao lại cho reviewer khi thiếu kết luận cho một mã trong `checks.md` (mới kiểm ở mức lệnh `check-work`).
- `review-branch` mới thử trên một project mẫu nhỏ, một nhánh mỗi lần.

## Đã xong gần đây

| Bản | Nội dung |
|---|---|
| 0.36.0 | Bổ sung các thiếu sót theo báo cáo so sánh; thêm `review-branch` và `gather-feedback` |
| 0.36.1 | Script tạo nhánh ticket; qa khởi động và tắt app như các agent khác |
| 0.36.2 | `diff-reach` thấy hàm generic và tìm đúng nhánh được review; `review-branch` nhận tên dự án; câu chèn lệnh được xếp riêng |
| 0.36.3 | Reviewer chạy mỗi lần một lệnh |
| 0.36.4 | Script chạy các bước kiểm tra của review nhánh, reviewer phải kết luận từng mục |
| 0.36.5 | Phiên tự động không còn cắt agent sau 10 phút; qc ghi từng kịch bản |
| 0.36.6 | Sửa các lỗi tìm ra từ lần chạy tự động trọn ticket |
| 0.37.0 | Đọc hàm, ràng buộc và view lồng nhau trong database; báo chỗ chưa mở khi dò người gọi; thêm nguồn từ trình biên dịch TypeScript và dò từ thuộc tính hay enum; log ghi lệnh bị từ chối và thao tác cuối; chia vòng test dài thành phần |
| 0.38.0 | Kiểm kịch bản so với yêu cầu trước khi chạy; dev phải trả lời từng finding và ghi chỗ bản sửa chạm tới; kiểm số đếm kết quả; từ vòng 2 chỉ chạy lại phần cần chạy |
| 0.38.1 | UI check không đo trang đăng nhập; kịch bản chạy trên trình duyệt phải có ảnh; link ảnh đúng; phiên tự động không gọi final-checks |
| 0.38.2 | `--login` nhận file; cờ cho ô mật khẩu chỉ dùng sau khi đăng nhập được; `ui/report.json` phải đúng bản script ghi |
| 0.39.0 | Ghi điều phải luôn đúng và các bước chuyển trạng thái; review kết luận từng điều, qa thử bước chuyển không được phép |
| 0.39.1 | Kết quả khác Expected thì không được đạt; điều review chưa chắc hoặc thấy bị phá tự lên mục "Cần bạn xem"; nhãn câu hỏi theo tiếng Việt |
| 0.40.0 | Product-owner đối chiếu điều phải luôn đúng và bước chuyển trạng thái trước khi quyết; quyết định do máy đưa ra gắn nhãn AUTO, không còn là OWNER |
| 0.40.1 | Báo cáo lỗi không còn chép lời của phiên; giả định trong đề xuất không còn được coi là quyết định; không mở phiên mới khi báo cáo đã xong; ghi state không hỏng vì Windows từ chối đổi tên |
| 0.40.2 | Script chặn quyết định dẫn giả định làm ý chủ ticket, "Must hold" tả phương án bị loại hay đánh số lạ; sửa đường dẫn ảnh giao diện; mỗi mục có sẵn chỉ kê một lần |
| 0.40.3 | Kiểm giả định cả ở các lần duyệt; báo cáo không được nói chủ ticket đã chọn điều họ không được hỏi |
| 0.41.0 | Cảnh báo khi ticket đã có merge request đang mở hoặc được giao cho người khác |
| 0.41.1 | Giả định trong đề xuất không còn thành ý chủ ticket; báo cáo tự liệt kê chúng trong mục cần xem; giả định đụng tiền, dữ liệu cũ hay quyền phải được hỏi |
| 0.41.2 | Mục giả định trong báo cáo không còn nói "chưa được hỏi" khi đã hỏi, và không còn dấu rỗng |

## Ghi chú

<!-- Ghi ý tưởng, lỗi mới gặp hoặc quyết định ở đây, mỗi dòng kèm ngày. -->

- 28/12/2026 · Xây các mẫu giao diện responsive để chuẩn hoá code khi làm màn hình.
- 28/12/2026 · Tách thành 3 module liên kết với nhau:
  - **dev**: plugin hiện tại;
  - **qa** (mới): chuyên sâu cho kiểm thử;
  - **ba** (mới): chuyên sâu cho phân tích nghiệp vụ.

  Cần chốt khi thiết kế: ba module trao đổi với nhau bằng file nào (ví dụ brief, kịch bản kiểm thử), mỗi module có chạy riêng được không, và phần ba, qa đang có trong dev giữ lại đến đâu.
