# Lấp chỗ hở của các agent theo báo cáo so sánh (53 góp ý) — thiết kế

Ngày: 2026-12-28 · Trạng thái: chờ owner duyệt

## 1. Mục đích

Một báo cáo so sánh các agent của nqt với bộ agent cũ của nhóm owner đưa ra 53 góp ý (mục 1–53 dưới đây
theo đúng số của báo cáo). Owner yêu cầu xét hết, **chỉ làm những gì làm plugin tốt hơn**, và **ưu tiên
chất lượng** (bắt được nhiều lỗi hơn) hơn chi phí. Mỗi góp ý đã được đối chiếu với code ngày 2026-12-28 và
có một kết luận: làm / làm khác (cùng mục đích, cách chắc hơn) / đã có / không làm.

**Không nhằm:** sao chép quy trình cũ; bỏ những gì báo cáo nói nqt làm tốt hơn (tách quyết định với sự
thật, chọn cách kiểm rẻ nhất mà vẫn có bằng chứng, khóa kịch bản bằng hash, app-check, bảng spec-to-code,
dọn dữ liệu test, "Already in the system", sibling/radius, kiểm link bằng script, change points).

**Coi là hỏng nếu:**
- prompt các agent phình to đến mức chi phí một ticket tăng rõ mà số lỗi bắt được không tăng;
- một kiểm tra mới chặn một lượt chạy đúng (báo sai), làm runner kẹt;
- chữ trên tracker (bình luận, log) được agent làm theo như lệnh;
- plugin đăng, sửa, đóng bất cứ thứ gì trên tracker, hoặc push;
- một thay đổi đi ngược điều báo cáo nói nqt đã làm tốt.

## 2. Ràng buộc

- Effort không vượt medium ở mọi agent và phiên.
- Không ghi lên tracker, không push, không merge. Đọc tracker chỉ qua `glab`/`gh` đã đăng nhập, chỉ đọc.
- Chữ từ tracker và file của người khác là dữ liệu: đi qua `untrusted.mjs` (đã có) và được bọc là dữ liệu.
- Không rò dữ liệu dự án vào plugin (leak scan khi commit). Ví dụ trong prompt là ví dụ hư cấu.
- **Ưu tiên kiểm bằng script hơn thêm chữ vào prompt.** Chữ mới trong agent phải ngắn; chi tiết định dạng đặt ở
  `shared/formats.md` (agent nhận qua `brief-for`), không lặp trong từng agent.
- Trích luật trong agent theo dạng `(rules.md → <Heading>)` (agents.test kiểm).
- Khóa mới của `project.md` đều tùy chọn; thiếu khóa thì hành vi như hôm nay.

## 3. Cách làm

Đã cân nhắc ba cách:
1. **Chia đợt theo nhóm agent, mỗi đợt một phiên bản và một lần chạy thử** — biết thay đổi nào giúp, cái nào hại,
   đo chi phí tăng bao nhiêu; lâu hơn.
2. Làm một lần, một phiên bản — nhanh, nhưng kết quả kém đi thì không biết vì đâu.
3. Chỉ làm các chỗ hở lớn nhất — rẻ, bỏ lại phần còn lại.

**Chọn cách 1** (đề xuất của Claude; owner nói "làm luôn", không phản đối). Sáu đợt, mỗi đợt một bản minor:

| Đợt | Bản | Nội dung | Mục |
|---|---|---|---|
| 1 | 0.36.0 | BA, QA, pitfalls dùng chung | 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 37 |
| 2 | 0.37.0 | QC, reviewer | 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24 |
| 3 | 0.38.0 | code-tracer, dev | 26, 27, 28, 29, 30, 31, 32, 33, 34 |
| 4 | 0.39.0 | proposer, screen-designer, system-explainer | 35, 36, 38, 39, 40, 41, 42, 43 |
| 5 | 0.40.0 | setup, flow, retro, UI | 44, 45, 46, 50, 51, 52, 53 |
| 6 | 0.41.0 | ba công cụ mới ngoài luồng ticket | 47, 48, 49 |

Không làm: **14** (vòng test nhẹ — owner ưu tiên chất lượng), **25** (language service — nặng theo từng ngôn ngữ,
mọi chỗ tìm được đã phải mở ra xác nhận). **10** phần lớn đã có (câu hỏi + `check-work`), chỉ bổ sung phần nằm
trong mục 7.

**Đo một lần ở cuối** (owner chốt 2026-12-28: "làm xong hết rồi chạy"): các đợt là các phần của kế hoạch, mỗi phần
xong thì `npm test` xanh; khi xong cả 6, chạy tự động một ticket của `school-test` có cài sẵn vấn đề nhắm các mục
mới (một luật dựa trên phân loại mà dữ liệu không phân biệt được; một nhãn nút trong kịch bản khác nhãn thật; một
bẫy trong `pitfalls.md`; một thông báo lỗi khó hiểu; …), so với lần ticket-6 ($5.55, 4 phiên, bắt 6/7). Ghi chi
phí, số phiên, số vấn đề bắt được, lỗi giả của kiểm tra mới vào `C:\nqt-test\toi-uu.md`. Chi phí tăng > 25% mà không
bắt thêm được gì → xem lại các phần làm prompt dài nhất. Số phiên bản: quyết khi commit (hỏi owner).

## 4. Khóa mới trong `project.md`

Đều tùy chọn, ghi trong `shared/formats.md`, đọc qua một hàm chung (cùng chỗ `appPolicyOf`):

| Khóa | Dạng | Dùng ở |
|---|---|---|
| `extraSources` | danh sách `{ name, path \| command, when }` — file hoặc lệnh chỉ đọc | ba (đọc như bình luận của ticket) — mục 4 |
| `reviewRulesDir` | đường dẫn trong repo | `review-rules` đọc thêm, ưu tiên bản trong checkout — mục 22 |
| `severityMap` | `{ "<chữ của nhóm>": critical\|important\|minor }` | reviewer — mục 23; mặc định blocking→important, security→critical, suggestion/nit→minor |
| `deliverables` | danh sách `{ path, who: dev\|lead, what }`, path có `{ticket}` | reviewer kiểm, dev được ghi đúng các path này — mục 24 |
| `systemDocsDir` | đường dẫn trong repo | code-tracer đọc file khớp trước khi tìm — mục 30 |
| `ignoreDirty` | danh sách glob | setup — mục 46 |
| `branchPrefixes` | `{ "<nhãn hoặc loại>": "<tiền tố>" }` | setup — mục 45; mặc định bug→bugfix, hotfix→hotfix, còn lại feature |

## 5. Từng đợt

### Đợt 1 — BA, QA, pitfalls (0.36.0)

- **1 Dữ liệu có phân biệt được không.** `ba.md` thêm bước "Feasibility with data": luật nào dựa trên phân loại
  (do người / do hệ thống, cũ / mới…) → ghi vào `Need from tracer` "cột/cờ nào tách hai nhóm". `ba.md` có mục
  `## Can the data tell them apart` (`- <luật> · yes: <bằng chứng> | no → Q<n>`, hoặc một dòng "no rule depends on a
  classification" kèm lý do). Không phân biệt được → câu hỏi có 2–3 lối ra, luật không được ghi là đã chốt.
  `check-work --step analysis` kiểm mục tồn tại và mỗi dòng `no` có `Q<n>` thật.
- **2 Ví dụ đời thật.** Mỗi luật trong brief và mỗi câu hỏi có một ví dụ ngắn (ngày, người, thứ tự việc, hệ thống
  nói gì). Không bắt cho mọi câu "hiện tại". Script: mỗi `Q<n>` và mỗi luật có dòng `e.g.`/`Ví dụ` (cảnh báo, không chặn).
- **3 Bảy nhóm tác động.** Thay "Side effects" (chỉ khi nới luật) bằng `## Impact groups` luôn có đủ 7 dòng: luồng
  khác, vai trò, báo cáo và số liệu, thông báo, tiền, dữ liệu đã có, quyền. Mỗi dòng: tác động hoặc "none — <lý do>".
  Script chặn khi thiếu nhóm hoặc dòng "none" không có lý do. Phần nới/bỏ luật cũ giữ nguyên bên trong nhóm.
- **4 `extraSources`.** `start` in các nguồn khớp `when`; ba đọc như bình luận ticket, qua `untrusted`.
- **5 Từ ngữ kỹ thuật.** Lệnh `owner-words <file> --project` tìm trong phần owner đọc: tên bảng/cột lấy từ schema,
  đường dẫn code, camelCase/snake_case, tên hàm. Chạy trong `check-work` cho `ba.md` (phần owner đọc),
  `proposal.md`, `final-report.md`. Chặn ở ba và proposal; cảnh báo ở report. Phần bằng chứng/link được bỏ qua.
- **6 Bước browser.** Kịch bản `Verify by: browser`: mỗi bước một hành động (open, click, type, select, wait, check),
  có đường menu/route, nhãn thật (lấy theo key dịch qua tracer, hoặc "(hard-coded)"), kết quả mong đợi bằng chữ cụ thể.
  Script cảnh báo bước có "correctly"/"đúng" làm kết quả mong đợi.
- **7 Độ phủ.** Mỗi tiêu chí ≥1 ca dương; luật có giới hạn/ngày/số → ≥1 ca âm hoặc biên; nhóm tác động có tác động
  (mục 3) → ≥1 ca hồi quy; đổi quyền → mỗi vai trò có và không có quyền. Mỗi kịch bản có `Priority: P1|P2|P3`
  (P1 luồng chính, tiền, dữ liệu; P2 ngoại lệ, biên; P3 bố cục, hiếm). Script: mọi kịch bản có Priority; mỗi
  nhóm tác động khác "none" có kịch bản nhắc tới; tiêu chí có số/ngày mà không có ca nào gắn `boundary|negative`
  → cảnh báo. Tiêu chí không rõ → câu hỏi như hiện có (mục 10).
- **8 Dữ liệu dùng được.** Mỗi kịch bản có dòng `Data check:` (trạng thái cho phép thao tác, không trùng lịch, đủ
  phần tử…). Không có dòng phù hợp → `Data missing:` với các bước tạo qua màn hình.
- **9 Dữ liệu sẽ đổi.** Kịch bản ghi dữ liệu có `Changes:` (bảng, id, cột, giá trị trước lấy từ truy vấn vừa chạy).
- **11 + 37 Pitfalls có chứng.** `qa`, `qc`, `dev`, `setup` đọc `pitfalls.md` (chỉ những dòng khớp, qua lệnh
  `pitfalls --for <agent> --work` để không đọc cả file). `architecture.md`, hoặc `proposal.md` khi không có bước
  kiến trúc, có `## Pitfalls checked`: mỗi dòng của `pitfalls.md` một dòng `applies — handled by … | does not apply
  — <lý do>`. Mỗi bẫy `applies` có kịch bản hoặc ca `code` có `file:line`, chạy bằng tài khoản bẫy yêu cầu.
  `check-work` kiểm cả hai khi dự án có `pitfalls.md`.

### Đợt 2 — QC, reviewer (0.37.0)

- **12 Kết luận tin cậy.** Không chấm điểm /100. Lệnh `qc-verdict "WORK"` đọc `qa-report.md` + `test-scenarios.md`
  và in một trong ba: `FAIL` (một P1 trượt hoặc một lỗi Critical) · `READY` · `NOT ENOUGH CONFIDENCE` kèm lý do hạ
  (P1 bị chặn/`not tested`; quá nửa ca chỉ `code`; ticket chạm tiền hoặc dữ liệu mà không có ca kiểm số sau thao tác;
  chỉ có kiểm kỹ thuật, không có luồng người dùng khi ticket có màn hình; brief chưa duyệt). Dòng đầu của
  `qa-report.md` và báo cáo cuối mang kết luận này. Chỉ là đề xuất; owner quyết.
- **13 Mức và mã lỗi.** Mỗi ca trượt thành `B<n>` với `Severity` (Critical/High/Medium/Low theo định nghĩa trong
  formats) và `Suspected: system | requirement | test` (khớp triage `dev | unclear | qa` đã có). Mã giữ qua các vòng:
  script so với `PREV` theo id kịch bản + bước trượt; cùng chỗ → cùng mã.
- **15 Sửa cách làm một bước.** Ý định rõ mà nhãn/menu đổi → qc làm theo cách đúng, ghi `Adjusted:` (bước, cũ → mới),
  không bao giờ đổi kết quả mong đợi; ca vẫn được chấm, và một mục cho `qa` sửa chữ kịch bản (sau khóa: qua duyệt và
  `lock-tests`). Đổi phương pháp kiểm (browser → code) vẫn bị cấm.
- **16 Bằng chứng khi trượt.** Ca browser trượt: ảnh, lỗi console, request lỗi lúc đó (Playwright ghi sẵn). Ca api:
  request, response, truy vấn DB. Ảnh của mọi ca nằm trong báo cáo cạnh bước.
- **17 Tự kiểm báo cáo.** `check-work --step converge` thêm: số đếm cộng đúng, mọi ảnh được nhắc tồn tại trên đĩa,
  kết luận khớp `qc-verdict`.
- **18 Đối chiếu bước test với code.** Reviewer thêm kiểm: mọi route, menu, nhãn nút/cột (theo key dịch), thông báo
  trong bước của kịch bản có trong code đã làm. Sai → finding `who: qa` trước khi qc chạy. Mỗi TC một dòng
  `TC<n> · <file:line> | not seen met`. Script hỗ trợ: lệnh `scenario-labels "WORK"` rút chuỗi trong ngoặc kép/route
  khỏi bước và tìm trong repo (cả file dịch), in cái không thấy.
- **19 Bảng ngoài diff.** Lệnh `diff-reach --base BASE` rút từ diff: export/hàm/prop/chữ ký đổi, cột/field entity,
  giá trị enum, hình API, hằng số, route, key dịch bị đổi/xóa/đổi tên; tìm mọi cách viết (Pascal/camel/snake/kebab/
  SCREAMING) ở mọi repo, và phía DB bằng `impact` có sẵn (view, trigger, procedure, liên kết ngầm). Ra bảng:
  thứ đổi · nơi dùng ngoài diff. Reviewer điền `compatible | broken | not sure` và kịch bản hồi quy hoặc `missing`.
- **20 Ai sửa.** Mỗi finding có `who: dev | qa | owner`.
- **21 Đổi phương pháp kiểm.** Reviewer chỉ được đề xuất **mạnh lên** (code → api/browser khi code rủi ro hơn dự kiến:
  tiền, quyền, component dùng chung, chỉ lộ khi chạy). Lead đưa qua duyệt và `lock-tests`. Không đề xuất yếu đi.
- **22 `reviewRulesDir`.** `review-rules` đọc thư mục trong checkout cùng bản trong data; trùng tên → bản checkout thắng, in ra.
- **23 `severityMap`.** Reviewer quy đổi theo bảng; không có bảng → mặc định ở mục 4.
- **24 `deliverables`.** Reviewer kiểm file tồn tại và khớp code; thiếu → finding `who: dev` (hoặc lead). Dev được
  ghi đúng các path khai báo — ngoại lệ có tên của luật "không sửa docs" (check 9 của reviewer ghi rõ).

### Đợt 3 — code-tracer, dev (0.38.0)

- **26 Phụ thuộc DB.** Đã có trong `impact`/`related` (view, trigger, procedure, liên kết ngầm, hub). Ghi vào
  `code-tracer.md` để agent đọc kết quả đó và đưa vào bản đồ; thêm unique/check constraint vào phần schema nếu reader
  của engine có.
- **27 Khai báo vs DB thật.** Luật: với các bảng trong bản đồ, quan hệ code khai báo mà DB không có (hoặc ngược lại)
  ghi `code and schema disagree`, không giải thích cho qua. Không viết script chung.
- **28 Dòng hub/cắt.** Kết quả `impact`/`related` có hub, depth limit, nhánh không mở → `check-work --step analysis`
  bắt mỗi cái có dòng trả lời trong bản đồ (`opened with depth n` hoặc `skipped — <lý do>`).
- **29 Đọc / ghi / suy ra.** Mỗi nơi trong bản đồ gắn `read | write | derive`; phần owner đọc liệt kê người đọc cột
  đổi trước, người ghi gọn sau. Script kiểm mọi nơi có nhãn.
- **30 `systemDocsDir` và enum.** Tracer đọc file mô tả khớp trước khi tìm (không có → một dòng nói vậy). Luật: giá trị
  enum đọc ở chỗ khai báo, không theo comment hay tóm tắt.
- **31 Nhãn từ file dịch.** Tên nút/tab/cột/menu lấy theo key dịch và file menu/route; không có key → "(hard-coded)".
  Không đoán từ tên component.
- **32 Dev và màn hình.** Kế hoạch đổi màn hình → dev đọc checklist UI defects và luật responsive của `ui.md` trước khi
  sửa (như checklist bảo mật khi đổi endpoint); task thêm cột/field gồm cả độ rộng, cột co giãn, xuống dòng.
- **33 `DISPUTED`.** Trả về của fix mode có dòng `DISPUTED: <finding id> · <lý do kỹ thuật> · <bằng chứng>` (dùng skill
  receiving-code-review); lead đưa owner hoặc reviewer quyết.
- **34 Ảnh hưởng của bản sửa.** Fix mode trả một dòng "other places affected by this fix" từ `radius`.

### Đợt 4 — proposer, screen-designer, system-explainer (0.39.0)

- **35 Hỏi trước.** Chế độ tương tác, đầu bước proposal: hỏi owner có muốn hỏi gì về hệ thống trước không (tùy chọn,
  log). Có → mỗi câu một `system-explainer`, câu trả lời và ý của owner vào `proposal/notes.md` (`## Owner's ideas`
  phải được phản ánh hoặc có lý do). Tự động: bỏ qua.
- **36 Bình luận cho nhóm.** Lệnh `proposal-comment "WORK"` xuất đề xuất thành chữ bình luận (ngôn ngữ dự án, không chữ
  kỹ thuật, có phần "cần ý kiến nhóm" với các lối, lối đề xuất, ví dụ) vào file để owner tự dán. `proposer` `update`
  nhận `TEAM_COMMENTS=<file>` (owner dán), tóm ai nói gì, chuyển điểm đã chốt sang "agreed". Không đọc/đăng tracker.
- **38 Hiện tại → mục.** Mỗi dòng "Today:" kết bằng `→ <mục đổi nó> | unchanged`. Script kiểm mọi must-patch trong
  bản đồ có trong một dòng như vậy.
- **39 Vẽ lại cả màn hình.** Màn hình chỉ thêm một phần → đọc code trang, component con, file dịch, menu; vẽ lại toàn bộ
  màn hình hiện tại (tiêu đề, bộ lọc, bảng/form, nhãn thật, thứ tự thật, class thật), phần mới đóng khung và ghi nhãn.
- **40 Tự đối chiếu bản vẽ.** Trước khi đưa owner: mọi thứ không mới khớp code; chỗ không đọc đủ code → ghi rõ trên
  trang và trong trả về, không đoán.
- **41 Mở cho owner, sửa tại chỗ.** Tương tác: lead mở mockup bằng trình duyệt mặc định và đưa link; góp ý → sửa đúng
  phần đổi, không viết lại file; mở lại. Luật ưu tiên: mockup quyết bố cục và nội dung, component của app quyết kiểu
  dáng; khác nhau → kiểu của app thắng, bố cục phải khác mockup thì ghi lý do. Tên component nên theo: tùy chọn.
- **42 Độ chắc theo bằng chứng.** `high` = đọc thân code hoặc thấy dữ liệu thật; `medium` = đọc code, không chạy, không
  thấy dữ liệu; `low` = suy luận. Dưới `high` → "how to confirm". Luật (rules.md, đọc bởi lead, ba, qa): câu trả lời
  dưới `high` không được dùng làm sự thật trong brief hay kết quả mong đợi. Thay 3 mức cũ (confirmed/partly/not found
  → high/medium-low/not found).
- **43 Gom mâu thuẫn.** Cuối free Q&A, lead gom các "Affects this ticket?" thành danh sách sửa (phần, chữ cũ → mới, vì
  sao, câu trả lời nào); owner duyệt/sửa/bỏ từng cái (log); cái được duyệt → `ba` `MODE=brief` với dòng ngày tháng
  trong Owner answers. Tự động: free Q&A đã bỏ, không đổi.

### Đợt 5 — setup, flow, retro, UI (0.40.0)

- **44 Ticket đã đóng.** Khi lấy ticket (`githost.mjs`), đọc trạng thái; đóng → `start` in cảnh báo và lead hỏi owner
  (log) trước khi đi tiếp; tự động → dừng `needs-owner`. Không đọc MR từ tracker (nhánh trùng đã đủ, mục 45).
- **45 Nhánh trùng.** Setup `git fetch --prune`, tìm nhánh local/remote có số ticket ở mọi tiền tố. Có → `need-owner:
  branch-exists` (dùng nó / tạo tên khác / dừng); nhánh đã merge vào base → khuyên tạo mới. Tiền tố theo
  `branchPrefixes` và loại ticket của ba (bug → bugfix).
- **46 `ignoreDirty`.** File khớp danh sách và là thay đổi duy nhất → setup khôi phục và in một dòng. File không khớp
  mà khác chỉ một dòng giống thời gian → vẫn `need-owner`, nhưng nói rõ "chỉ khác dòng thời gian" và gợi ý thêm vào
  `ignoreDirty`. Không bao giờ tự khôi phục file không có trong danh sách.
- **50 Sự kiện lỗi.** Lệnh `event "WORK" --kind requirement|design|test|code|test-method|environment|process --found
  <step> --started <step> --could-catch <step> --why missing-instruction|skipped|missing-data|tool-limit --text-file`
  ghi vào `WORK/events.md`. Lead gọi ngay khi phát hiện sai của bước trước hoặc owner chỉ ra kết luận sai. Retro đọc,
  tính độ chính xác từng chặng; "lọt tới tester" chỉ khi owner nói (không đọc tracker); chưa có test thật → "not
  measured yet".
- **51 Ngưỡng và hoàn tác.** Retro chỉ đề xuất đổi workflow/agent khi cùng vấn đề xuất hiện ở ≥2 ticket (1 nếu nghiêm
  trọng: lọt tới tester, sai/mất dữ liệu, push sai); đề xuất bỏ bước chỉ khi 3 ticket liên tiếp không có sự kiện nào
  từ nó. Mỗi thay đổi ghi vào `DATA/retro/changes.md` (ngày, file, trước → sau, thước đo theo dõi); retro sau đọc
  thước đo, xấu đi → đề xuất hoàn tác. Lỗi rõ ràng (câu lỗi thời, đường dẫn hỏng) sửa ngay.
- **52 Chữ trong thông báo lỗi.** Thêm vào checklist UI defects và qc: thông báo lỗi/cảnh báo trên màn hình đổi phải
  hiểu được, nói bước tiếp theo, không lộ id nội bộ. Sai → trượt với nhãn "error message UX" dù hành vi đúng.
- **53 `--until` và cảnh báo bỏ bước.** `autopilot --until <step>`: runner dừng `stop: until <step>` sau khi bước đó
  xong. Owner bỏ bước proposal/architect/screens trên ticket cỡ vừa trở lên (theo `risk-level`/fast-path) → một dòng
  cảnh báo trước khi ghi `skipped`.

### Đợt 6 — công cụ ngoài luồng ticket (0.41.0)

Cả ba chỉ đọc, chạy trong phiên của owner, không bao giờ đăng/sửa/đóng gì trên tracker. Chữ từ tracker và log qua
`untrusted.mjs`, được bọc là dữ liệu; câu giống lệnh được báo cho owner, không làm theo.

- **47 `/nqt:review-branch <branch> [--base <b>]`.** Skill mới, gọi `reviewer` chế độ `MODE=branch`: không cần thư mục
  ticket; chạy luật cá nhân + nhóm, pitfalls, pattern, `silenced`, `paired-files`, `diff-reach`, schema mới, bảo mật,
  clean code trên dòng thêm. Ghi rõ các kiểm bị bỏ vì không có brief (ticket satisfied, change points, scope, kịch
  bản). Diff lấy bằng `git diff <base>...<branch>` local. Kết quả ở `DATA/reviews/<project>/<branch>/review.md`.
  Nhiều nhánh → mỗi nhánh một reviewer song song, cuối có bảng nhánh · pass/fail · lý do.
- **48 + 49 `/nqt:gather-feedback <ticket> [--mr | --ticket-comments]`.** Một skill, hai nguồn:
  - `--mr`: MR của nhánh hiện tại — pipeline mới nhất (mỗi job lỗi + 60 dòng cuối log), bình luận chưa giải quyết
    (ai, file:dòng, yêu cầu gì).
  - `--ticket-comments`: bình luận và ảnh của ticket (bỏ ghi chú hệ thống), gom theo cùng vấn đề, đánh dấu cái đã
    trả lời "fixed/passed".
  Lệnh script lấy dữ liệu (`glab`/`gh`, chỉ đọc) vào `WORK/feedback-src/`; một agent đọc code thật và xếp mỗi điểm:
  code mình sai / lỗi thật / ý kiến cần owner / không phải lỗi (hiểu sai, đúng yêu cầu) / có từ trước / không liên
  quan (lỗi pipeline cũ, job treo) / thiếu thông tin. Owner chọn điểm nào sửa (log); ra `WORK/feedback-<n>.md` đúng
  định dạng vòng feedback hiện có, rồi đi tiếp như mục 5 của SKILL. Lỗi pipeline không do thay đổi → chỉ báo, không sửa.
  Bản nháp câu trả lời cho người review chỉ là file để owner tự dán.

## 6. Để lại cho builder

- Cách tách văn bản, regex, tên hàm trong các script mới (`owner-words`, `qc-verdict`, `scenario-labels`,
  `diff-reach`, `event`, `proposal-comment`, lấy feedback) — giữ thói quen hiện có: lib riêng + lệnh trong `nqt.mjs`
  + test đơn vị.
- Chữ chính xác trong agent; giữ ngắn, định dạng đặt trong `formats.md`.
- Kiểm tra nào chặn, kiểm tra nào chỉ cảnh báo: theo bảng trên; chỗ chưa nói → cảnh báo (ít rủi ro làm kẹt runner).
- Ticket test và vấn đề cài cho mỗi đợt đo.
- README: một đoạn cho mỗi lệnh/khóa/skill mới.

## 7. Quyết định của Claude (owner kiểm khi đọc)

- Chọn cách chia 6 đợt và đo sau mỗi đợt.
- 12: kết luận 3 mức bằng script, không chấm /100.
- 21: chỉ đề xuất kiểm mạnh lên.
- 27: chỉ là luật, không script.
- 44: chỉ trạng thái ticket, không đọc MR.
- 46: chỉ tự khôi phục file có trong `ignoreDirty`.
- 47–49 thành hai skill mới, chỉ đọc, chạy trong phiên owner.
- Ngưỡng xem lại đợt: chi phí tăng > 25% mà không bắt thêm gì.
