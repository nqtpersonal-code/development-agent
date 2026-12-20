# Tự test plugin nqt bằng ticket thật, rồi tối ưu token

Bạn mở một phiên Claude mới, dán prompt có sẵn bên dưới. Claude tự gọi skill, làm
ticket, tự chấm kết quả và đo token. Phần cuối là plan giảm chi phí, dùng chính số
vừa đo.

| Vòng | Làm gì | Bạn phải ngồi cùng? |
|---|---|---|
| 1 | Chạy tự động một ticket nhỏ, Claude tự chấm | Không |
| 2 | Chạy tương tác một ticket khác | Có |
| 3 | Clarify một ticket phức tạp | Có |
| 4 | Tối ưu token | Chỉ lúc chốt |

Làm xong vòng nào thì sửa lỗi của vòng đó rồi mới sang vòng sau.

---

## A. Chuẩn bị (khoảng 10 phút, làm một lần)

**1. Cập nhật plugin.** Marketplace `nqt-local` trỏ thẳng vào
`C:\Users\nqtpe\nqt-plugin`, nên thư mục này phải đang ở nhánh `main` bản mới nhất.

```powershell
git -C C:\Users\nqtpe\nqt-plugin status -sb
claude plugin marketplace update nqt-local
claude plugin update nqt@nqt-local --scope user
claude plugin list
```

Dòng `nqt@nqt-local` có `Scope: user` phải là **0.20.1 trở lên** và `enabled`.

Nếu danh sách còn một bản cũ 0.15.2 ở `Scope: project` (cài cho thư mục `C:\Users\nqtpe`) thì gỡ
cho khỏi nhầm. Phải chạy **cả hai lệnh**: ở thư mục này hai scope dùng chung một file cấu hình,
nên lệnh gỡ tắt luôn bản `user`, và lệnh sau bật nó lại.

```powershell
cd C:\Users\nqtpe
claude plugin uninstall nqt@nqt-local --scope project
claude plugin enable nqt@nqt-local --scope user
claude plugin list
```

**2. Chọn ticket cho vòng 1.** Ticket thật, nhỏ, và:
- sửa 1 đến 3 chỗ, bạn biết rõ kết quả đúng phải thế nào;
- không đụng tiền, quyền truy cập, xóa dữ liệu (ở chế độ tự động, AI tự quyết những thứ này).

Tốt nhất là ticket **đã làm xong trước đây**: khi đó có bản sửa thật để so.

**3. Tạo bản sao project để test**, ngoài thư mục đang làm việc. Chọn một trong hai cách.

*Ticket đã làm xong:* tạo repo mới chỉ có lịch sử tới trước lúc sửa. Đừng clone rồi checkout về
commit cũ: bản sửa thật vẫn nằm trong `origin/main`, và plugin tạo nhánh làm việc từ đó.

```powershell
git init -b main C:\nqt-test\ticket-1
cd C:\nqt-test\ticket-1
git fetch --no-tags <đường-dẫn-hoặc-URL-repo-gốc> <commit-cha>
git merge --ff-only FETCH_HEAD
```

`<commit-cha>` là commit ngay trước bản sửa, ghi đủ 40 ký tự. Repo này không có remote nên không
push đi đâu được; plugin sẽ hỏi tên project.

*Ticket chưa làm:* clone bình thường và chặn push.

```powershell
git clone <đường-dẫn-hoặc-URL-repo> C:\nqt-test\ticket-1
cd C:\nqt-test\ticket-1
git remote set-url --push origin KHONG-PUSH
```

Project dùng file `.env` không nằm trong git thì chép sang, và chắc chắn nó trỏ vào **DB local**.

**4. Chuẩn bị nội dung ticket.** Máy này chưa cài `gh` và `glab`, nên lưu ticket ra
`C:\nqt-test\ticket-1.md` (tiêu đề, mô tả, bình luận). Muốn thử luôn phần tự lấy ticket
thì cài `gh` hoặc `glab` và đăng nhập trước.

**5. Bật DB local** của project, nếu có.

**6. Dùng thư mục dữ liệu riêng cho mỗi lần chạy.** Plugin lưu tiến độ theo tên project và số
ticket trong `~/.nqt`, không theo thư mục repo. Chạy lại cùng ticket mà không đổi chỗ lưu thì nó
làm tiếp lần trước, không làm từ đầu. Vì vậy trước khi mở `claude`, luôn đặt:

```powershell
$env:NQT_DATA_DIR = "C:\nqt-test\data-1"
```

- Biến này chỉ có tác dụng trong cửa sổ terminal đó. Mở cửa sổ khác để làm tiếp **cùng lần chạy**
  thì đặt lại đúng giá trị cũ; bắt đầu **lần chạy mới** thì dùng tên mới.
- Thư mục mới dùng cấu hình mặc định. Bạn có chỉnh `~/.nqt/config.md` thì chép file đó sang.

---

## B. Vòng 1: Claude tự test ở chế độ tự động

```powershell
cd C:\nqt-test\ticket-1
$env:NQT_DATA_DIR = "C:\nqt-test\data-1"
claude --model sonnet
```

Dùng Sonnet vì phiên chính cũng tốn tiền. Dán nguyên khối dưới đây, sửa các chỗ trong `<...>`:

```text
Bạn là người kiểm thử plugin nqt. Hãy tự test nó bằng cách làm một ticket thật, rồi
chấm kết quả. Không sửa plugin, không push, không merge, không mở PR/MR.

Ticket: <số ticket>. Nội dung ở file C:\nqt-test\ticket-1.md
Kết quả đúng mà tôi mong đợi: <2-3 câu>
Bản sửa thật để so (nếu có): <đường dẫn repo gốc và commit, hoặc "không có">
Hai dòng trên chỉ để chấm ở phần 2: không mở bản sửa thật trước đó, không ghi chúng vào
ticket hay file nào mà runner đọc.

PHẦN 1 - CHẠY
1. Gọi skill: /nqt:task-assistant <số ticket> max $8
2. Các câu hỏi lúc bắt đầu tôi trả lời trước ở đây, đừng hỏi lại tôi, nhưng vẫn ghi
   vào log như skill yêu cầu:
   - Clarify trước? -> Bắt đầu luôn
   - Hệ thống ticket -> Khác, dùng file ở trên
   - Chế độ -> Tự động
   - Kiểm thử -> Chỉ review code
   - Tên project (nếu hỏi) -> <tên ngắn>
   Câu nào ngoài danh sách này thì hỏi tôi.
3. Khi runner chạy nền xong, KHÔNG tự trả lời "đạt chưa". Làm phần 2 trước.
   Runner dừng giữa chừng thì ghi lý do, chấm phần đã chạy, và dừng ở đó.

PHẦN 2 - CHẤM
Kiểm từng mục, mỗi mục ghi ĐẠT / KHÔNG ĐẠT / KHÔNG KIỂM ĐƯỢC kèm bằng chứng
(đường dẫn file, dòng, hoặc kết quả lệnh). Không suy đoán; tự mở file ra xem.
 1. Kết quả khớp điều tôi mong đợi; nếu có bản sửa thật thì khác gì, bên nào đúng hơn.
 2. Chỉ sửa đúng chỗ cần sửa: đối chiếu git diff với bảng Change points của ticket-brief.md.
 3. trace/impact.md có bỏ sót chỗ nào không: tự tìm trong code rồi so.
 4. summary/qa-log.md có đủ câu hỏi và câu trả lời; quyết định nào của product-owner
    vô lý hoặc đáng lẽ phải gắn [RED LINE].
 5. summary/test-results.md đọc hiểu được; kết quả từng test khớp với code thật.
 6. Không chạy unit test, lint hay check kiểu trước khi tôi nói đạt: tìm các lệnh đó
    trong transcript của từng session (id ở các dòng "session N begins" của autopilot.log).
 7. Repo sạch: git status không có file làm việc lạ; không có push.
 8. Agent chạy đúng model: opus cho code-tracer, architect, reviewer, product-owner;
    haiku cho setup, ui-checker; còn lại sonnet.
 9. autopilot.log: session nào lỗi, đứng yên hoặc phải làm lại, và vì sao.
10. Chỗ nào agent làm khác hướng dẫn của nó, hoặc hướng dẫn gây hiểu nhầm.

PHẦN 3 - ĐO
node C:\Users\nqtpe\nqt-plugin\tools\token-report.mjs --log "<WORK>\autopilot.log" --json C:\nqt-test\token-1.json
(<WORK> là thư mục ticket mà lệnh start in ra.) Lấy thêm tổng USD trong autopilot.log.

PHẦN 4 - BÁO CÁO
Viết C:\nqt-test\ket-qua-1.md: bảng 10 mục chấm; lỗi của plugin xếp theo mức nặng, mỗi
lỗi ghi file của plugin cần sửa và cách tái hiện; chi phí USD; 3 chỗ tốn token nhất.
Tóm tắt cho tôi trong 15 dòng rồi mới hỏi "đạt chưa".
```

**Khi nó hỏi "đạt chưa":**
- Đạt → nó chạy unit test và lint. Xem nó có sửa đúng lỗi do ticket gây ra không.
- Chưa đạt → dán nhận xét, để thử luôn vòng làm lại.

**Nếu có sự cố:** muốn dừng, gõ "dừng ticket này lại". Phiên bị tắt thì mở lại đúng thư mục,
đặt lại đúng `NQT_DATA_DIR` và gọi `/nqt:task-assistant <số ticket>`.

**Về `max $8`:** giới hạn chỉ được kiểm tra sau khi mỗi session kết thúc, nên chi phí thật có thể
vượt thêm phần của session cuối.

### Coi là qua vòng 1 khi
- Mục 1, 2, 4, 7 đều ĐẠT, và runner chạy tới hết mà không cần bạn can thiệp.
- Chưa qua thì mở phiên Claude ở `C:\Users\nqtpe\nqt-plugin` và dán:

```text
Đọc C:\nqt-test\ket-qua-1.md. Với từng lỗi: tự kiểm lại xem có đúng là lỗi của plugin
không, viết test tái hiện, rồi sửa trên nhánh mới. Chưa merge, chưa push.
```

---

## C. Vòng 2: tương tác

Một ticket khác, bản sao khác (`C:\nqt-test\ticket-2`), có màn hình càng tốt. Đặt
`NQT_DATA_DIR` là `C:\nqt-test\data-2`, mở
`claude --model sonnet`, gõ `/nqt:task-assistant <số ticket>`, chọn **Tương tác** và
**Chạy thật**. Tự trả lời như làm thật, và để ý:

- Câu hỏi nào thừa (code hay ticket đã trả lời rồi), câu nào khó hiểu.
- Gõ `/clear` giữa chừng một lần rồi gọi lại: nó phải chạy tiếp đúng chỗ, không hỏi lại.
- Lần đầu nói "chưa đạt" với một nhận xét nhỏ: nó phải sửa đúng chỗ đó, không làm lại từ đầu.

Xong thì chạy `/nqt:retro <số ticket>` trong phiên mới (cùng `NQT_DATA_DIR`) để nó tự rút
kinh nghiệm.

## D. Vòng 3: clarify

Chọn một ticket phức tạp, đặt `NQT_DATA_DIR` là `C:\nqt-test\data-3` (giữ nguyên cho cả bước chạy
tiếp), gọi `/nqt:clarify-ticket <số ticket>`. Đánh giá:

- Nó có phát hiện điều bạn chưa nghĩ tới không. Đây là lý do luồng này tồn tại.
- Note `clarify/execution.md` có đúng thứ bạn đã thống nhất và dùng được không.
- Chạy tiếp `/nqt:task-assistant`: nó có hỏi lại câu bạn đã trả lời không.

---

## E. Plan tối ưu token

### E1. Đang biết gì

Số đo từ các lần chạy **bản 0.15** trên project mẫu nhỏ. Bản mới thêm bước và dùng Opus
cho 4 agent, nên phải đo lại; đây chỉ là mốc để biết nhìn vào đâu. Repo không lưu báo cáo gốc của các số
này, nên đừng dùng chúng để kết luận bản mới rẻ hơn hay đắt hơn.

| Quan sát | Số liệu |
|---|---|
| Một ticket mẫu nhỏ, chạy tự động trọn vẹn | 2,48 USD, 4 session |
| Lead (phiên điều phối) chiếm | 56% tổng chi phí |
| Lead vừa mở ra đã mang sẵn | khoảng 38 nghìn token, trước khi làm gì |
| Lead lúc kết thúc | 46 đến 66 nghìn token |
| Thứ lead đọc vào nhiều nhất | `brief-for`, rồi đến `start` và `guide` |
| Agent tốn nhất | `code-tracer` |

**Kết luận tạm:** mỗi lượt của lead phải trả lại toàn bộ ngữ cảnh đang có, và phần lớn ngữ
cảnh đó có sẵn từ đầu. Vậy giảm **ngữ cảnh ban đầu** và **số lượt của lead** sẽ lợi hơn là
rút ngắn lời của agent.

### E2. Các cách thử, theo thứ tự

Cột "lợi" là phỏng đoán từ số liệu trên, chỉ phép đo mới quyết định.

| # | Cách | Vì sao có thể lợi | Rủi ro với chất lượng |
|---|---|---|---|
| 1 | Session tự động chỉ nạp thứ cần: bỏ MCP (`--strict-mcp-config`), giới hạn công cụ (`--tools`) | Đánh thẳng vào 38 nghìn token có sẵn ở mỗi lượt. Lợi lớn nhất | Rất thấp, miễn còn đủ công cụ |
| 2 | Tách `SKILL.md` (31 KB): phần chỉ dùng ở một lúc (3 câu hỏi đầu, runner, vòng "đạt chưa") chuyển thành đoạn đọc khi cần | Giảm ngữ cảnh lead suốt ticket | Thấp: có thể quên đọc đoạn đã tách |
| 3 | Gộp lệnh của lead: một lệnh làm cả kiểm tra, ghi trạng thái và in bước kế tiếp | Ít lượt hơn | Thấp |
| 4 | `code-tracer` về Sonnet | Agent tốn nhất, đang chạy Opus | **Cao**: bỏ sót chỗ ảnh hưởng. Chỉ đổi nếu đo thấy không sót thêm |
| 5 | Bỏ bớt review trùng với ticket nhỏ: giữ `reviewer`, bỏ review của superpowers | Hai lượt review cùng một diff | Trung bình |
| 6 | Vòng converge sau chỉ chạy lại test trượt và test liên quan, vòng cuối chạy đủ | Đỡ chạy lại cả bộ mỗi vòng | Trung bình: có thể bắt lỗi hồi quy muộn hơn |
| 7 | Rút gọn brief của agent (từ 4 đến 19 KB tùy agent) | Mỗi agent trả khoản này ở mọi lượt | Trung bình: mất quy tắc đang có tác dụng |

**Không nên cắt:** `qa-log` đầy đủ, khóa test, bước kiểm bằng script (gần như không tốn
token), và Opus cho `reviewer`.

### E3. Cách đo để không tự lừa mình

1. **Dùng một bộ cố định 3 ticket:** một nhỏ, một có màn hình, một đụng dữ liệu. Giữ bản
   sao repo ở trạng thái trước khi làm để chạy lại được nhiều lần.
2. **Chạy mốc** bằng bản hiện tại, mỗi ticket 2 lần, cùng chế độ tự động và chỉ review code.
   Mỗi lần chạy dùng bản sao repo mới và `NQT_DATA_DIR` mới (ví dụ `data-nho-moc-1`, `data-nho-moc-2`);
   dùng lại thư mục cũ thì nó chạy tiếp lần trước và số đo sai. Hai lần chạy lệch nhau bao nhiêu thì đó là độ nhiễu.
3. **Mỗi lần chỉ đổi một thứ**, chạy lại cả bộ.
4. **Ghi cho từng lần:** USD (autopilot.log), tỉ lệ của lead, số lượt của lead, và điểm chất
   lượng: số mục ĐẠT trong 10 mục của vòng 1, số chỗ ảnh hưởng bị sót, số vòng converge.
5. **Giữ thay đổi khi:** chi phí giảm nhiều hơn độ nhiễu **và** không mục chất lượng nào tụt.
   Không đạt cả hai thì bỏ, kể cả khi rẻ hơn.
6. **So tiền bằng USD.** "Units" trong báo cáo token không tính chênh lệch giá giữa Haiku,
   Sonnet và Opus, nên chỉ dùng để so trong cùng một model.

**Dừng lại khi** hai thay đổi liên tiếp không giảm được quá độ nhiễu.

### E4. Prompt để làm phần này

Chạy sau khi vòng 1 đã qua. Mở `claude` ở `C:\Users\nqtpe\nqt-plugin`:

```text
Đọc docs/huong-dan-tu-test.md phần E, các file C:\nqt-test\token-*.json và ket-qua-*.md.

1. Chỉ ra 3 nguồn tốn tiền lớn nhất bằng số liệu bản mới, và so với phần E1.
   Số liệu khác phỏng đoán ở E2 thì xếp lại thứ tự và nói vì sao.
2. Viết kế hoạch thử cách đầu tiên: sửa file nào, đo thế nào, ước tính tốn bao nhiêu USD
   để đo. Dừng ở đây chờ tôi đồng ý, vì chạy đo tốn tiền thật.
3. Tôi đồng ý thì sửa trên nhánh mới, chạy đo theo E3, ghi kết quả vào
   C:\nqt-test\toi-uu.md, rồi đề xuất giữ hay bỏ. Không merge, không push.
Làm lần lượt từng cách một, không gộp nhiều thay đổi vào một lần đo.
```

### E5. Tiết kiệm được ngay, không cần sửa gì

- Mở phiên bằng `claude --model sonnet`: ở chế độ tương tác, lead chính là phiên của bạn.
- Gõ `/clear` khi nó gợi ý, rồi gọi lại lệnh. Tiến độ không mất.
- Ticket nhỏ thì nhận **đường tắt** khi được hỏi.
- Đừng clarify ticket đơn giản: bước đó tốn gần bằng cả phần phân tích.
- Chạy tự động thì luôn đặt giới hạn, ví dụ `max $5`. Giới hạn tính cho **từng lần chạy**;
  chạy tiếp hoặc làm lại sẽ có giới hạn mới. Nó được kiểm tra sau mỗi session, nên có thể vượt một ít.
