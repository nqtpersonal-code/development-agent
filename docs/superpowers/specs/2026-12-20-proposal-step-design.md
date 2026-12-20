# Bước Đề xuất: bạn duyệt việc sẽ làm trước khi đội bắt đầu — thiết kế

Ngày: 2026-12-20 · Trạng thái: owner đã duyệt

## 1. Mục đích

Trước khi BA chạy, agent phải trình bày tổng quan **những việc dự định làm** để owner duyệt.
Owner góp ý bao nhiêu vòng cũng được; chưa duyệt thì không làm tiếp. **Clarify gộp hẳn vào bước này**
(owner chốt ngày 2026-12-20): không còn lệnh riêng.

**Owner quyết ngay từ đầu** ticket có cần đề xuất không (chốt sau, cùng ngày). Có → bắt buộc duyệt, script chặn.
Không → chạy như trước: BA làm luôn, chế độ tự động bắt đầu được ngay.

**Không nhằm:** thay bản tóm tắt của BA (tiêu chí chi tiết), hay chốt thiết kế kỹ thuật.

**Coi là hỏng nếu:** owner phải đọc dài mới hiểu; danh sách sót chỗ phải sửa; có cách nào đó để đội bắt
đầu khi chưa duyệt; BA hỏi lại điều đã chốt ở đề xuất.

## 2. Luồng

```
setup → proposal (nghe owner → nghiên cứu → đề xuất ⇄ góp ý → duyệt) → analysis (BA) → … như cũ
```

- `proposal` là bước mới. Dò code chuyển từ `analysis` sang đây và chỉ chạy một lần; BA dùng lại.
- Cả `setup` và `proposal` chạy trong phiên của owner, ở cả hai chế độ. Runner chạy nền chỉ bắt đầu từ `analysis`.
- Câu hỏi đầu phiên "có clarify trước không" đổi thành "ticket này có cần đề xuất cho bạn duyệt trước không?", kèm lời khuyên của plugin. Ba câu còn lại giữ nguyên.
- Owner chọn không → bước `proposal` được bỏ qua và dò code chạy trong `analysis`. Script chỉ cho bỏ qua khi có câu trả lời của chính owner.

### Những gì của clarify nằm trong bước này

| Phần của clarify | Trong bước Đề xuất |
|---|---|
| Hỏi owner muốn gì ngoài ticket, có hình hay tài liệu không | Luôn chạy, một câu hỏi mở, lúc đầu |
| Dò code và dữ liệu, trả lời "hệ thống đang chạy thế nào" | Luôn chạy |
| Hướng dẫn hiểu ticket, luồng thêm/sửa, câu hỏi cho owner | Luôn chạy, chính là bản đề xuất |
| Phương án, rủi ro, thiết kế kỹ thuật, mockup, cách triển khai | Tự chạy khi ticket có thứ để xét (nhiều cách làm, code nhân bản, đổi dữ liệu, đổi màn hình), không cần owner yêu cầu. Phần nào không chạy thì nói rõ vì sao |
| BA, tìm chỗ sót, kịch bản test nháp | Không chạy ở đây: các bước ngay sau làm đúng việc này, chạy hai lần chỉ tốn thêm |

Đây cũng là cách clarify đang làm: phần nào không có gì để xét thì bỏ qua. Ticket nhỏ vì thế tự nhẹ, không cần chế độ riêng.

## 3. Bản đề xuất (`WORK/proposal.md`)

```
Trạng thái: bản nháp | đã duyệt (ngày)
Hiểu ticket thế nào: 2-3 câu
Việc sẽ làm
  G1 [Thêm] Màn hình cấu hình học phí — hiện gì, ai dùng            mockup: …/M1.html
  G2 [Sửa]  Màn hình tính học phí — công thức cũ → mới, ví dụ bằng số thật
            ảnh hưởng: hoá đơn, tin nhắn nhắc phí                    mockup: …/M2.html
Không làm: …
Giả định: …
Cần bạn quyết: câu hỏi, có phương án khuyên dùng đứng đầu
```

- Mỗi việc viết bằng lời người dùng: hôm nay thế nào, sau khi làm thế nào. Đổi công thức hay quy tắc thì phải có ví dụ trước/sau.
- Mockup là file HTML tĩnh, vẽ cho màn hình mới hoặc có bố cục, luồng thay đổi. Thêm một chữ hay một cột thì chỉ tả bằng lời; owner muốn vẽ thì vẽ.
- Ticket nhỏ có thể chỉ có một việc. Không độn thêm mục; mục trống ghi "không có".

## 4. Vòng góp ý và duyệt

1. Lead hiện đề xuất ngay trong khung chat, kèm đường dẫn mockup, rồi hỏi: **Duyệt** · **Cần sửa** (owner ghi góp ý).
2. Góp ý được lưu nguyên văn; chỉ phần bị ảnh hưởng được viết, vẽ hoặc dò lại; lead chỉ hiện phần đã đổi. Không giới hạn số vòng.
3. Owner hỏi thêm về hệ thống, hoặc nghi ngờ một kết luận → agent kiểm lại trong code rồi quay về đề xuất.

**Chặn bằng script, không chỉ dặn trong prompt:**
- Bước `proposal` chỉ xong khi có câu trả lời duyệt của chính owner trong nhật ký và không còn câu hỏi mở.
- Đề xuất bị sửa sau khi duyệt thì phải duyệt lại.
- Runner tự động từ chối chạy khi đề xuất chưa duyệt; product-owner không được duyệt thay.

## 5. Sau khi duyệt

- Việc đã duyệt là **quyết định của owner**, không còn là "tài liệu tham khảo" như clarify guide. BA phải đưa đủ từng `G<n>` vào bản tóm tắt và không hỏi lại điều đã chốt.
- BA ghi mục **Khác với đề xuất** (hoặc "không có"). Không khác gì → không hỏi duyệt bản tóm tắt nữa. Có khác → chỉ đưa phần khác ra duyệt.
- **Mockup chỉ vẽ ở bước Đề xuất.** Bước thiết kế màn hình dùng mockup đã duyệt và chỉ viết thêm chi tiết bằng lời (trường, thông báo, bố cục điện thoại); không vẽ lại, không hỏi "có muốn mockup không", không hỏi duyệt lại nếu làm đúng mockup.
- Phát sinh màn hình chưa có trong đề xuất, hoặc phải khác mockup → là "khác đề xuất". Tương tác: vẽ đúng phần đó và hỏi owner. Tự động: tả bằng lời trong báo cáo, không vẽ, vì không có ai xem để góp ý.

**Giữa chừng phải làm khác đề xuất** (ví dụ phải sửa thêm một màn hình):

| Chế độ | Xử lý |
|---|---|
| Tương tác | Hỏi owner |
| Tự động | Hỏi product-owner, nó tự quyết và **không dừng** (owner chốt ngày 2026-12-20) |

**Câu hỏi mới mà đề xuất chưa nói tới** được xử lý giống bảng trên. Product-owner dựa lần lượt vào: điều
owner đã duyệt và đã nói, ticket, quyết định cũ; rồi cách hệ thống đang chạy; rồi cách hẹp nhất giữ nguyên
hành vi hiện tại. Nó không tự thêm việc mới.

Mọi câu hỏi và quyết định nằm trong nhật ký và báo cáo. Báo cáo xếp theo thứ tự: lằn ranh đỏ → **khác** điều
đã duyệt → **chưa có** trong điều đã duyệt. Trả lời một câu mới mà phải thêm việc ngoài danh sách thì thuộc nhóm "khác".

## 6. Gỡ và chuyển đổi

- Gỡ `/nqt:clarify-ticket` và `/nqt:task-assistant clarify`. Agent `clarifier` đổi thành `proposer`.
- Ticket đang chạy dở bằng bản cũ: đã xong phân tích → bỏ qua bước mới; chưa xong → đi qua bước mới.
- Ticket đã có clarify guide nhưng chưa phân tích: guide và mockup cũ làm nguyên liệu cho đề xuất.

## 7. Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **A. Dò code rồi đề xuất (chọn)** | Danh sách đủ chỗ phải sửa; dò một lần | Phải chờ dò code rồi mới thấy đề xuất |
| B. Đọc ticket rồi đề xuất ngay | Thấy đề xuất rất nhanh | Dễ bắt owner duyệt danh sách thiếu hoặc sai |
| C. Giữ nghiên cứu sâu thành phần tùy chọn | Rẻ hơn | Không đúng yêu cầu gộp; owner phải tự biết lúc nào cần |

## 8. Chi phí

Thêm một lần gọi `proposer` mỗi vòng, cộng các phần nghiên cứu khi ticket có thứ để xét. Bù lại, BA hỏi ít hơn và thường
không cần duyệt bản tóm tắt. Mức tăng ròng chưa biết; sẽ đo bằng ticket mẫu.

## 9. Kiểm tra

- Unit test: không qua được bước khi chưa có owner duyệt, khi sửa sau duyệt, khi còn câu hỏi mở; runner từ chối chạy; BA sót một `G<n>` bị báo lỗi; chuyển đổi ticket cũ; không còn tham chiếu tới lệnh clarify.
- Chạy thật ticket mẫu có màn hình: góp ý ít nhất một vòng, duyệt, rồi chạy tự động tới hết.

## 10. Để người làm tự quyết

Định dạng máy đọc của `proposal.md`, cách nhận ra đề xuất đã bị sửa sau khi duyệt, câu chữ trong prompt.
