# task-assistant: một lối vào duy nhất cho ticket — thiết kế

Ngày: 2026-12-19 · Trạng thái: chờ owner duyệt

## 1. Mục đích và lý do

Owner muốn giao ticket qua **một lối vào có tên đủ nghĩa và chuyên nghiệp**:
`/nqt:task-assistant`. Từ nay owner chỉ dùng lối vào này, nên hai lệnh cũ
`/nqt:work-ticket` và `/nqt:auto-ticket` được **gỡ bỏ**, nội dung của chúng gộp
vào `task-assistant`.

Cùng lúc, owner muốn:
- được hỏi 3 câu ở đầu mỗi ticket (hệ thống ticket, tự động hay tương tác, kiểm
  thử chạy thật hay chỉ review code);
- một **thư mục tổng kết** để xem lại sau khi xong: toàn bộ hỏi đáp, không sót
  câu nào, và kết quả test dễ đọc có ảnh nhúng;
- được hỏi "đạt chưa" ở cuối, và dán nhận xét để làm lại;
- tách vai **QA** (soạn test case) và **QC** (chạy test, báo cáo);
- flow đi theo khung tham khảo của owner: specify → clarify → plan (người
  duyệt) → checklist (soát spec, người duyệt, thiếu thì quay lại clarify) → task
  → analyze → test (người duyệt rồi khóa) → implement → converge (so code với
  spec, lặp tới khi khớp). Owner: "làm hết".

## 2. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Skill `task-assistant` thay `work-ticket` và `auto-ticket`; chạy ở phiên
  chính (một subagent không gọi được subagent khác, nên lối vào không thể là một
  file trong `agents/`).
- 3 câu hỏi đầu, lưu lựa chọn để resume và để runner tự động đọc được.
- Chế độ tự động: agent trả lời **mọi** câu hỏi, kể cả red line (owner chọn).
- Chế độ "chỉ review code": mọi test case được kiểm bằng review code.
- Thư mục `WORK/summary/` với `qa-log.md` đầy đủ **được bảo đảm bằng script**,
  `test-results.md` có ảnh nhúng.
- Vòng "đạt chưa → làm lại" sau báo cáo.
- Agent `qc` mới; `qa` chỉ còn soạn test case.
- Flow mới theo khung tham khảo (mục 5.6): duyệt plan, bước checklist với agent
- Graphify bắt buộc cài, dựng đồ thị code mới ở đầu ticket và trước Review, làm
  nguồn bổ sung cho các script tìm chỗ ảnh hưởng (mục 5.7).
  `spec-checker` mới, duyệt và khóa kịch bản test, bước converge thay bước qa.

**Không làm trong đợt này**
- Hệ thống ticket ngoài GitLab/GitHub có công cụ đọc tự động (Jira, Azure
  DevOps…): đợt này đi qua tùy chọn "khác" (dán nội dung hoặc file).
- Đổi các agent khác ngoài những chỗ nêu ở mục 8.

**Phản mục tiêu**
- Một câu hỏi được hỏi hoặc được agent trả lời mà không có trong `qa-log.md`.
- Hỏi lại 3 câu mỗi lần resume sau `/clear` hoặc mỗi session của runner.
- Ở chế độ tự động, dừng lại chờ owner giữa chừng (trừ lỗi môi trường).
- Ảnh trong `test-results.md` không hiện khi mở file.
- Push, merge, mở PR/MR (giữ nguyên quy tắc hiện có).

## 3. Ràng buộc

- Chỉ Node, không phụ thuộc mới; Playwright và driver DB vẫn cài dần vào
  `~/.nqt/runtime` như hiện nay.
- Mọi câu hỏi tới owner vẫn qua hộp chọn (AskUserQuestion), phương án khuyến nghị
  đứng đầu, như quy tắc hiện có.
- Tên mục và nhãn trong file làm việc giữ tiếng Anh (script đọc chúng); nội dung
  viết bằng `LANGUAGE` của owner.
- Toàn bộ `npm test` phải pass; test nào nhắc tới skill cũ được sửa theo.

## 4. Các hướng đã cân nhắc

| Hướng | Đánh đổi | Kết quả |
|---|---|---|
| A. Skill mới làm lối vào, giữ hai lệnh cũ | Ít rủi ro, nhưng còn 3 lệnh song song | Loại |
| **B. Gộp hai lệnh cũ vào `task-assistant`, gỡ lệnh cũ** | Một lối vào, một đường code; người quen lệnh cũ phải đổi | **Chọn** (owner: "sau này tôi chỉ gọi task-assistant thôi nên dọn mấy cái cũ đi cũng được") |
| C. Chế độ tự động chạy ngay trong phiên chính, bỏ runner nền | Code gọn hơn, nhưng phiên phình to và mất giới hạn chi phí | Loại |

## 5. Luồng của `task-assistant`

```
/nqt:task-assistant [<project>] <ticket> [max $N]
  │
  ├─ start (như hiện nay): data dir, project, state.json
  ├─ state chưa có lựa chọn? → hỏi 3 câu (5.1) → lưu
  │    (đã có → bỏ qua, chỉ nhắc lại một dòng: "GitLab · tự động · chạy thật")
  ├─ tương tác → chạy flow ngay trong phiên (như work-ticket cũ)
  │  tự động   → khởi động runner nền (như auto-ticket cũ), báo nơi xem log
  ├─ report xong → dựng WORK/summary/ (5.3)
  └─ hỏi "đạt chưa?" (5.4) → đạt: kết thúc · chưa: ghi nhận xét → làm lại
```

### 5.1 Ba câu hỏi đầu
Hỏi trong **một** lần gọi hộp chọn (3 câu độc lập), phương án khuyến nghị đứng
đầu.

1. **Hệ thống ticket**
   - `GitLab (glab)`, `GitHub (gh)`; phương án đứng đầu là cái `detect-host` dò
     được từ git remote.
   - `Khác`: owner nhập tay — dán nội dung ticket, hoặc đường dẫn file. Ticket
     được lưu vào `WORK/ticket.md` như hiện nay.
   - Chọn GitLab/GitHub → chạy ngay `glab auth status` / `gh auth status`.
     Chưa đăng nhập hoặc không có công cụ → nói rõ lệnh cần chạy
     (`glab auth login`…) và cho chọn: đăng nhập rồi thử lại, hoặc chuyển sang
     dán nội dung.
   - Lưu `gitHost` (đã có trong `project.md`) hoặc `ticketSystem: manual`.
2. **Chế độ chạy**: `Tương tác` · `Tự động`. Khuyến nghị: tương tác cho lần đầu
   với một project (chưa có `project.md`), tự động cho các lần sau.
   *(Quyết định của Claude.)*
3. **Kiểm thử**: `Chạy thật` · `Chỉ review code`. Khuyến nghị: chạy thật khi
   project có `runApp`/`appUrl`, ngược lại chỉ review code.
   *(Quyết định của Claude.)*

Lựa chọn lưu trong `state.json` → `flags`: `mode: interactive|auto`,
`testMode: run|review`, cùng `ticketSystem`. Resume sau `/clear` và các session
của runner đọc lại từ đây, không hỏi lại.

### 5.2 Hai chế độ chạy
- **Tương tác**: như `work-ticket` cũ. Mọi câu hỏi, mọi checkpoint đều đến
  owner. Điểm `/clear` nhắc owner gõ `/clear` rồi `/nqt:task-assistant <ticket>`.
- **Tự động**: như `auto-ticket` cũ, dùng runner nền (`nqt.mjs autopilot`) với
  giới hạn chi phí (mặc định $10 từ `config.md`, hoặc "max $N" trong lệnh). Mỗi
  session của runner gọi skill `nqt:task-assistant` với `--auto`.
  - `nqt:product-owner` trả lời mọi câu hỏi và mọi checkpoint, như hiện nay.
  - **Red line không còn dừng runner** (owner chọn phương án b). Product-owner
    vẫn nhận ra red line, vẫn chọn phương án hẹp nhất giữ hành vi hiện tại, và
    gắn nhãn `[RED LINE]` vào quyết định. `qa-log.md` và báo cáo cuối đưa các
    quyết định red line lên **đầu**, để owner duyệt trước khi push.
  - Lỗi môi trường (DB hoặc app không chạy được) vẫn dừng runner như hiện nay.
  - Owner gọi lại `/nqt:task-assistant <ticket>` khi runner đang chạy → báo tiến
    độ từ `autopilot.log`, không khởi động runner thứ hai.
  - Owner gọi lại khi runner **đã dừng** chưa xong (cost-cap, stuck, error, quá
    số session, lỗi môi trường) → nói lý do một dòng rồi hỏi: `Chạy tiếp tự động`
    *(khuyến nghị; với cost-cap thì kèm hỏi mức chi phí mới)* · `Chuyển sang
    tương tác`. Chọn chuyển thì `mode` đổi thành `interactive` và ghi vào log.
    Đổi chế độ chỉ xảy ra ở điểm này hoặc ở vòng "đạt chưa". *(Quyết định của
    Claude.)*
  - `mode` (bền, lưu cả ticket) khác `flags.auto` cũ (chỉ cho một session của
    runner): runner vẫn đặt `auto` cho session của nó như hiện nay; `mode` chỉ
    quyết định lối vào khởi động runner hay chạy tại phiên chính.

### 5.3 Thư mục tổng kết `WORK/summary/`
```
summary/
├── index.md          tổng quan: ticket, 3 lựa chọn, trạng thái, link tới 2 file dưới và final-report.md
├── qa-log.md         mọi câu hỏi và câu trả lời
├── test-results.md   kết quả từng test case, ngôn ngữ tự nhiên, ảnh nhúng
└── img/              ảnh chép từ WORK/ui/ và WORK/qa/, đặt tên theo test case
```
Ảnh được **chép vào `summary/img/`** và nhúng bằng đường dẫn tương đối
(`![TC2 trên điện thoại](img/TC2-375.png)`), để cả thư mục mở được ở bất kỳ đâu
(VS Code preview, chép sang máy khác). *(Quyết định của Claude.)*

**`qa-log.md`**, mỗi mục:
```
### Q3 — <câu hỏi, đúng nguyên văn đã hỏi>
- Bước: Ticket brief · Hỏi lúc: 2026-12-19 10:42
- Trả lời: <câu trả lời>
- Người trả lời: owner | product-owner [RED LINE] | lead
- Lý do / nguồn: <với agent: nguồn và điều gì sẽ đổi nếu owner chọn khác>
```
Ghi cả: 3 câu hỏi đầu, các checkpoint duyệt (brief, screens, architect…), câu
hỏi tự do (free Q&A), và nhận xét ở vòng "đạt chưa" (mục `F1`, `F2`…). Ở chế độ
tự động, các mục `[RED LINE]` đứng đầu file.

**Bảo đảm không sót bằng script, không dựa vào agent nhớ:**
- **Mã câu hỏi trong log là duy nhất theo ticket**: `<file>-Q<n>` (vd.
  `ba-Q1`, `architecture-Q1`), vì mỗi agent tự đánh số `Q1, Q2…` trong file của
  nó. Câu hỏi không gắn với file (3 câu đầu, checkpoint duyệt, free Q&A, nhận
  xét) dùng `start-1..3`, `approval-<n>`, `free-<n>`, `F<n>`. Không cần sửa cách
  đánh số của các agent. *(Quyết định của Claude.)*
- **Một câu hỏi chỉ vào log khi nó thật sự được hỏi**, qua lệnh mới
  `nqt.mjs ask <WORK> --id <mã> (--text "…" | --text-file f) [--step s]`:
  - Tương tác: lead gọi `ask` cho từng câu **ngay trước** khi đưa vào hộp chọn,
    với **đúng chữ owner sẽ thấy** (ghi ra file UTF-8 rồi truyền `--text-file`).
    `state --wait question` như cũ vẫn dùng để resume.
  - Tự động: lead gọi `ask` với `--from <file> --q Q1,Q3`; script lấy nguyên văn
    câu hỏi từ file làm việc theo mã. Không gọi `--wait` (để runner không dừng).
  - Câu trả lời ghi bằng `answer` (đã có; thêm `--by owner|product-owner|lead`)
    hoặc `state --clear-wait --answer "…"`.
  - Câu agent chuyển sang "Need from tracer", câu bị thay ở vòng BA sau, hay
    `Q<n>` chỉ được nhắc tới trong file khác **không** vào log vì chưa từng qua
    `ask`.
- `check-work --step report` (mới): **mọi mục đã `ask` phải có câu trả lời**;
  thiếu → không cho qua bước report. Quy tắc cho lead (trong `SKILL.md`): không
  câu hỏi nào được hỏi owner hay gửi product-owner mà không qua `ask` trước.
  *(Quyết định của Claude: kiểm theo những gì đã thật sự hỏi, vì quét mọi `Q<n>`
  trong file sẽ chặn gần như mọi ticket.)*

**`test-results.md`**: do `qc` viết. Mỗi test case: mã, mô tả bằng lời người
dùng, cách kiểm (chạy thật / API / review code), kết quả (đạt / không đạt /
chưa kiểm được) và lý do, bằng chứng (dữ liệu trước/sau, ảnh nhúng). Mở đầu là
bảng tóm tắt số đạt / không đạt / chưa kiểm. Phần UI của `ui-checker` được gộp
vào cùng file.

### 5.4 Vòng "đạt chưa"
Sau khi `summary/` dựng xong, ở phiên chính:
- Hỏi: **Kết quả đã đạt để kết thúc chưa?** `Đạt` · `Chưa đạt` (owner dán nhận
  xét vào ô "khác").
- **Đạt** → `state --set done`, nhắc owner tự review diff và push.
- **Chưa đạt** → nhận xét ghi vào `qa-log.md` (mục `F<n>`) và
  `WORK/feedback-<n>.md`. **Lead ở phiên chính** (owner đang ngồi đó, ở cả hai
  chế độ) xếp loại từng ý trong nhận xét và **sửa có mục tiêu**, không chạy lại
  cả flow:
  - **Code sai** → `nqt:dev` (chế độ fix, đã có) với nhận xét → review →
    **converge** (5.6).
  - **Test sai hoặc thiếu** → `qa` sửa đúng các case liên quan → duyệt +
    `lock-tests` lại → converge.
  - **Đổi yêu cầu nhỏ** → cập nhật `ticket-brief.md` (Owner answers, có log) →
    `qa` cập nhật case liên quan + duyệt + khóa lại → dev fix → review →
    converge.
  - **Đổi yêu cầu lớn** (màn hình mới, đổi cách lưu dữ liệu) → đề xuất tách thành
    ticket mới; owner chọn làm tiếp trong ticket này thì quay lại bước brief.
  - Lead nói ngắn cách xếp loại trước khi chạy. Vòng sửa chạy **theo chế độ đã
    chọn**: tự động → khởi động runner với `--feedback <file>`, runner chỉ chạy
    các bước sửa (lead dùng `state --reopen <bước>` đặt lại bước đó và các bước sau về pending, nên runner đếm tiến độ đúng).
  *(Quyết định của Claude: chạy lại cả plan và implement mỗi vòng sẽ tốn và làm
  lại các commit đã có.)*
- Không giới hạn số vòng. Mỗi vòng thêm một mục `F<n>` và một mục trong
  `final-report.md` → "Rounds".

### 5.5 Chế độ kiểm thử
- **Chạy thật**: như hiện nay. `qa` gắn cách kiểm cho từng case (`code` / `api` /
  `browser`), `qc` chạy đúng như đã gắn, `ui-checker` chạy cho màn hình đã đổi.
- **Chỉ review code**: `qa` gắn `code` cho mọi case (và ghi lý do chung một
  dòng). Bước kiểm thử **không** khởi động app, không cài Playwright, không chạy
  `ui-checker`. `qc` kiểm từng case bằng cách đọc diff và code liên quan, ghi kết
  quả kèm link `file:dòng` thay cho ảnh.
  - Kịch bản tái hiện lỗi `P…` và mốc hồi quy `R…` (hiện qa chạy trên app thật ở
    bước test-design) được **viết thành lập luận trên code**: chỗ nào gây lỗi,
    vì sao, sau khi sửa thì dòng nào thay đổi. Không chạy app.
  - **Đọc DB local (chỉ đọc) vẫn được**, vì không cần app: dữ liệu thật cho tiền
    điều kiện và để chứng minh lỗi có trong dữ liệu.
  - `check-work --step test-design` chấp nhận `P1` dạng lập luận khi
    `testMode=review`.
  *(Quyết định của Claude.)*

### 5.6 Flow theo khung tham khảo

Thứ tự bước mới (thay cho thứ tự cũ):

```
setup → analysis → screens → risk → brief → architect → checklist → test-design
→ free-qa → design → plan → plan-check → implement → review → converge → report → done
```

| Khung | Bước | Ai làm | Người duyệt (tương tác: owner · tự động: product-owner) |
|---|---|---|---|
| specify | analysis + brief | `code-tracer`, `ba` | duyệt brief (đã có) |
| clarify | analysis + brief | lead hỏi | trả lời câu hỏi (đã có) |
| plan | architect | `architect` | quyết các điểm nghiệp vụ (đã có) |
| **checklist** | **checklist** (mới) | `spec-checker` (mới) | **duyệt kết quả soát** |
| test | **test-design** (dời sau checklist) | `qa` | **duyệt rồi khóa** (mới) |
| task | plan | `superpowers:writing-plans` | — |
| analyze | plan-check | script + `plan-checker` | **duyệt plan** (mới) |
| implement | implement + review | `dev`, `reviewer` | — |
| **converge** | **converge** (mới, thay bước qa) | `qc` ∥ `ui-checker`, `dev` sửa | — |

*Thứ tự task/analyze sau test: test-design phải đứng trước plan để plan biết
các kịch bản đã khóa; quyết định của Claude.*

**Bước architect** giữ điều kiện "khuyến nghị chạy khi…" như cũ; bỏ qua được.

**Bước checklist (mới)**
- Agent `spec-checker` (mới, `agents/spec-checker.md`, sonnet, chỉ đọc + viết
  `WORK/spec-check.md`): soát `ticket-brief.md`, `screens.md`,
  `architecture.md` (nếu có) theo checklist mới
  `shared/checklists/spec-quality.md`: chỗ mơ hồ (từ không đo được: "nhanh",
  "hợp lý"), mâu thuẫn giữa các phần, thiếu trường hợp biên (rỗng, trùng, quá
  dài, không có quyền, lỗi mạng), thiếu trạng thái (rỗng, đang tải, lỗi), quy
  tắc dữ liệu và quyền chưa rõ, mỗi yêu cầu có TC, mỗi TC kiểm được. Không phải
  `ba` tự soát spec của mình.
- Mỗi chỗ thiếu thành một câu hỏi theo "Owner question format" (mã
  `spec-check-Q<n>`), kèm dẫn chứng.
- Có câu hỏi → **clarify**: lead hỏi (qua `ask`), ghi `answer`, gọi `ba`
  (MODE=brief) cập nhật brief, rồi chạy lại `spec-checker` trên phần đổi. Tối đa
  **2 vòng**; còn thiếu sau 2 vòng → hỏi owner đi tiếp hay dừng (tự động:
  product-owner quyết, ghi log).
- Không còn câu hỏi → checkpoint **"Spec đã đủ để làm?"** (duyệt).
- Đường tắt (ticket nhỏ) bỏ bước này. *(Quyết định của Claude.)*

**Duyệt và khóa kịch bản test (đổi test-design)**
- Sau khi `qa` soạn xong và `check-work --step test-design` qua: checkpoint
  **duyệt danh sách test case** (mã, mô tả bằng lời người dùng, cách kiểm). Sửa
  → `qa` làm lại đúng các case đó.
- Duyệt xong → `nqt.mjs lock-tests <WORK>`: lưu hash SHA-256 của
  `test-scenarios.md` vào `state.json` (`testsLock: { hash, at, round }`) và
  ghi một dòng vào `qa-log.md`.
- Mọi thay đổi kịch bản sau đó (free Q&A đổi brief, `qa` MODE=update khi
  spec/plan đổi, vòng "đạt chưa" loại "test sai") phải qua `qa` + duyệt lại +
  `lock-tests` lại.
- `check-work --step converge` và `--step report`: hash hiện tại khác
  `testsLock.hash` → báo "test-scenarios.md đổi sau khi khóa".
- Đường tắt vẫn duyệt và khóa (rẻ, và converge cần nó).

**Duyệt plan (đổi plan-check)**
- Sau khi `plan-check` và `plan-checker` cho `pass`: checkpoint **duyệt plan**,
  hiển thị bản rút gọn (từng task: làm gì, phục vụ TC nào, đụng file nào).
  Yêu cầu sửa → ghi log, chạy lại `superpowers:writing-plans` với nhận xét, rồi
  plan-check lại.
- Đường tắt: plan ≤ 3 task do `dev` viết, vẫn qua `plan-check`; **không** có
  checkpoint duyệt plan, để giữ đường tắt nhanh. *(Quyết định của Claude.)*

**Bước converge (mới, thay bước qa)**
Mỗi vòng `k` (tối đa `converge.maxRounds`, mặc định **3**, chỉnh trong
`project.md`):
1. Chạy thật: lead khởi động app (như bước qa cũ) và cài Playwright nếu cần.
2. `qc` chạy **toàn bộ kịch bản đã khóa** theo `testMode`; song song
   `ui-checker` (chạy thật + có UI).
3. `qc` lập **bảng đối chiếu spec ↔ code**: mỗi TC → chỗ được cài trong code
   (`file:dòng`) → kết quả các kịch bản của nó. TC không tìm thấy chỗ cài cũng
   tính là chưa khớp.
4. Mọi kịch bản đạt và mọi TC đều có chỗ cài → **khớp**, sang report.
5. Có fail → **phân xử từng case** (owner: "nếu fail thì coi do dev hay do qa
   sai rồi lặp tới khi ổn"). **Trọng tài là `ticket-brief.md`** (TC), không phải
   code hay kịch bản. `qc` đề xuất xếp loại kèm bằng chứng (TC nói gì · code làm
   gì `file:dòng` · kịch bản mong đợi gì), lead quyết:
   - **Lỗi dev** (code khác brief) → `dev` (MODE=fix) với danh sách → `reviewer`
     chỉ trên phần sửa.
   - **Lỗi QA** (kịch bản khác brief) → `qa` sửa đúng các case đó → **duyệt lại**
     (tương tác: owner; tự động: product-owner) → `lock-tests` lại. Không được
     sửa kịch bản mà không qua duyệt, để kịch bản không bị nới cho dễ pass.
   - **Brief mơ hồ** (cả hai đều có lý) → câu hỏi (qua `ask`) → cập nhật brief →
     sửa bên sai theo câu trả lời.
   - `qc` không tự sửa code hay kịch bản.
   Rồi vòng `k+1`: chạy lại **toàn bộ** kịch bản đã khóa, để bắt lỗi hồi quy.
   Mỗi vòng ghi vào `test-results.md` → "Rounds": case fail, xếp loại, ai sửa,
   kết quả vòng sau.
6. Hết số vòng mà chưa khớp:
   - tương tác → hỏi: thêm 2 vòng nữa · dừng và báo cáo phần chưa khớp;
   - tự động → dừng, báo cáo phần chưa khớp lên đầu `final-report.md` (không
     chặn), owner thấy ở vòng "đạt chưa".
- "Code tới khi test xanh" của khung được bảo đảm ở đây: **điều kiện xong là bộ
  kịch bản QA đã khóa đều đạt** ở converge. Bước implement giữ nguyên; khi
  project bật `writeTests: yes`, `dev` lấy các kịch bản đã khóa làm nguồn để viết
  test tự động (TDD) trước khi code — chỉ là phần thêm, không thay điều kiện xong.
  Script Playwright/API chạy được do `qa` viết sẵn để dev tự chạy: để sau.
  *(Quyết định của Claude.)*
- Chỉ review code (`testMode=review`): "đạt" = `qc` kết luận đạt bằng review
  code; vòng lặp như trên.
- Mỗi vòng ghi vào `test-results.md` → "Rounds" (vòng nào, gì thiếu, sửa gì).

### 5.7 Graphify: đồ thị code luôn mới (bắt buộc cài)

Owner: "trước khi bắt đầu ticket thì chạy graphify 1 lần để đảm bảo luôn luôn có
kết quả mới nhất, nó là 1 yếu tố bổ sung để giảm khả năng bỏ sót thông tin".

- **Bắt buộc cài như superpowers**: `start` kiểm tra `graphify --version`; thiếu
  → `MISSING graphify` kèm lệnh cài, dừng.
- **Dựng ở bước Setup** mỗi ticket, và **dựng lại một lần trước Review** (code đã
  bị dev sửa; đây là lúc cần biết ai gọi hàm vừa sửa). Kết quả ở
  `DATA/work/<project>/_graph/` (ngoài repo; đặt biến
  `GRAPHIFY_OUT` nên Graphify ghi thẳng ra đó, không đụng gì tới project).
- **Không dựng lại khi code y hệt**: đồ thị lưu kèm `HEAD` và dấu của các thay
  đổi chưa commit (`git status --porcelain` + hash nội dung các file đó). Giống
  hệt lần dựng trước → dùng lại; khác → dựng lại. *(Quyết định của Claude.)*
- **Agent không gọi Graphify trực tiếp.** Các script `impact` (chuỗi gọi trong
  `walkCallers`), `radius`, `siblings`, `risk-signals` **cộng** kết quả từ đồ thị
  vào kết quả tìm theo chữ (hợp hai nguồn); chỗ chỉ đồ thị thấy được gắn nguồn
  `graph` và code-tracer vẫn phải xác nhận như mọi ứng viên. Hưởng lợi chính:
  code-tracer, risk-analyst, reviewer, qa, plan-checker, architect,
  system-explainer.
- **Dựng lỗi không chặn ticket**: ghi vào **Not scanned**, báo owner một dòng, đi
  tiếp bằng tìm theo chữ.
- **Kiểm trước tiên (task đầu của plan)**: chạy Graphify thật trên fixture để
  (1) xác định định dạng đầu ra thật và sửa `graphify.mjs` (định dạng
  `graph.json` hiện chỉ là giả định), (2) đo thời gian dựng, (3) xác nhận có
  chế độ **chỉ đọc code trên máy, không gửi code ra ngoài qua API**. Không bảo
  đảm được (3) → dừng và báo owner trước khi bắt buộc dùng.
- `project.md` → `graphify: on|off` bỏ đi (luôn bật). *(Quyết định của Claude.)*

## 6. Agent QA và QC

- **`qa`**: chỉ còn chế độ soạn test case (`MODE=design` cũ), ghi
  `test-scenarios.md`. Bỏ toàn bộ phần chạy test khỏi prompt.
- **`qc`** (mới, `agents/qc.md`, model sonnet): nhận `test-scenarios.md` **đã
  khóa** và `testMode`; chạy từng case đúng cách đã gắn, **không sửa kịch bản**
  (kịch bản sai → báo lại, lead đưa về qa); thu bằng chứng; viết
  `qa-report.md` (như `MODE=run` cũ) và `summary/test-results.md` (5.3), chép ảnh
  vào `summary/img/`.
- **Khóa kịch bản** bằng hash (mục 5.6). Kịch bản bổ sung sau khi có plan (hiện
  `qa` chế độ run tự thêm, ghi "added after design") nay do **`qa` MODE=update**
  thêm, chạy **sau plan-check, trước implement**, chỉ khi spec/plan đổi so với
  lúc soạn test; rồi duyệt lại và `lock-tests` lại. `qc` không bao giờ sửa kịch
  bản. *(Quyết định của Claude.)*
- **`ui-checker`**: giữ nguyên, chạy song song với `qc` khi `testMode=run` và
  ticket có UI; `qc` gộp phần UI của nó vào `test-results.md` khi viết file —
  nếu ui-checker xong sau, lead gọi `nqt.mjs summary` (mục 7) để gộp lại.

## 7. Thay đổi ở script

- `nqt.mjs start`: in thêm `choices: <mode> · <testMode> · <ticketSystem>` hoặc
  `choices: missing` để skill biết có phải hỏi 3 câu không.
- `nqt.mjs state --flag mode=… testMode=… ticketSystem=…` (cơ chế `--flag` đã có).
- `nqt.mjs ticket-auth --system gitlab|github` (mới): chạy `glab|gh auth status`,
  in `ok`, `not-logged-in` (kèm lệnh đăng nhập) hoặc `missing-tool`.
- `nqt.mjs ask` (mới, mục 5.3) ghi câu hỏi; `answer [--by …]` và
  `state --clear-wait --answer "…" [--by …]` ghi câu trả lời vào
  `summary/qa-log.md`.
- `nqt.mjs summary <WORK>` (mới): dựng `summary/index.md`, chép ảnh, gộp phần UI
  vào `test-results.md`; chạy được nhiều lần.
- `check-work --step report` (mới): kiểm `qa-log.md` đầy đủ (5.3),
  `test-results.md` có đủ mọi TC, và khóa test còn nguyên.
- `check-work --step checklist` (mới): `spec-check.md` có kết luận (`complete`
  hoặc danh sách câu hỏi theo đúng định dạng).
- `check-work --step converge` (mới, thay `--step qa`): khóa test còn nguyên,
  mọi kịch bản có kết quả, có bảng đối chiếu TC ↔ code.
- `nqt.mjs lock-tests <WORK>` (mới): lưu hash, ghi log.
- `state.mjs` → `STEPS`: thứ tự mới (5.6): thêm `checklist`, `converge`; bỏ `qa`;
  dời `test-design` sau `checklist`; `fast-path` và tiến độ của runner theo danh
  sách mới. Ticket đang dở ở phiên bản cũ có bước `qa` → `start` đổi sang
  `converge` (state cũ vẫn mở được).
- `config`/`project.md`: `converge.maxRounds` (mặc định 3).
- Graphify (5.7): `start` kiểm tra cài đặt; `nqt.mjs graph-build --project p
  --root dir` (mới) dựng hoặc dùng lại đồ thị theo dấu code, in `built` /
  `reused` / `failed: …`; `graphify.mjs` sửa theo định dạng thật và thêm hàm
  đọc callers/imports; `trace.mjs` (`walkCallers`), `radius.mjs`,
  `siblings.mjs`, `risk.mjs` cộng thêm kết quả từ đồ thị khi có.
- `autopilot`: session prompt gọi `nqt:task-assistant` thay cho
  `nqt:work-ticket`; nhận `--feedback <file>`; các thông báo dừng nói
  `/nqt:task-assistant` thay cho `/nqt:work-ticket`. Red line không còn là lý
  do dừng (`needs-owner` chỉ còn dùng cho lỗi môi trường cần owner).

## 8. Thay đổi ở skill, agent, tài liệu

- `skills/task-assistant/` mới: `SKILL.md` = nội dung `work-ticket/SKILL.md` +
  mục 5 ở trên + phần khởi động runner của `auto-ticket`;
  `references/flow.md`, `references/superpowers-bridge.md` chuyển từ
  `work-ticket/references/` (git mv).
- Xóa `skills/work-ticket/` và `skills/auto-ticket/`.
- `docs.mjs`: đường dẫn `GUIDES`; `BRIEFS` và `AGENT_FILES` thêm `qc`, sửa `qa`.
- `flow.md`: thứ tự bước mới; mục mới `checklist`, `converge`; test-design gọi
  `qa` kèm `testMode`, rồi duyệt + `lock-tests`; plan-check thêm duyệt plan và
  `qa` MODE=update khi cần; bỏ mục `qa`; bước report gọi `nqt.mjs summary`,
  `check-work --step report`, rồi vòng 5.4; mục autopilot đổi cách xử lý red
  line; `fast-path` cập nhật theo 5.6.
- Agent mới `spec-checker.md` + checklist `shared/checklists/spec-quality.md`;
  `docs.mjs` thêm brief và danh sách file cho `spec-checker`.
- `product-owner.md`: red line → quyết định phương án hẹp nhất, gắn `[RED LINE]`
  thay cho trả `owner-decides`.
- `formats.md`: `state.json` flags mới, thư mục `summary/`, định dạng `qa-log.md`
  và `test-results.md`, `feedback-<n>.md`.
- `retro/SKILL.md`, `setup.md`, `system-explainer.md`, `config.mjs` (chú thích),
  `README.md`, `tests/e2e/checklist.md`: đổi tên lệnh.
- Tests: `agents.test.mjs` (danh sách skill, agent `qc`), `autopilot.test.mjs`
  (session prompt), thêm test cho `ticket-auth`, ghi `qa-log`, `summary`,
  `check-work --step report`.
- Bump version `0.17.0`.

## 9. Kiểm thử

- `ask` + `answer` + `--clear-wait --answer` ghi đúng mục vào `qa-log.md`, giữ
  nguyên văn câu hỏi (cả từ `--text-file` UTF-8 tiếng Việt và từ `--from`
  file làm việc), đúng người trả lời; chạy lại không ghi trùng; `ba-Q1` và
  `architecture-Q1` là hai mục khác nhau.
- `check-work --step report`: một mục đã `ask` chưa có trả lời → báo; đủ → qua;
  `Q<n>` có trong file mà chưa từng `ask` → không báo; thiếu TC trong
  `test-results.md` → báo.
- `check-work --step test-design` với `testMode=review` chấp nhận `P1` dạng lập
  luận.
- `summary`: ảnh được chép và đường dẫn nhúng trỏ đúng file; chạy hai lần không
  nhân đôi.
- `ticket-auth`: ba kết quả `ok` / `not-logged-in` / `missing-tool` (giả lập
  bằng biến môi trường trỏ tới lệnh giả, như các test hiện có dùng
  `NQT_CLAUDE_CMD`).
- `autopilot`: session prompt gọi `nqt:task-assistant`; red line không dừng.
- `agents.test.mjs`: có `qc`, `spec-checker`, không còn
  `work-ticket`/`auto-ticket`.
- `lock-tests`: lưu hash; sửa `test-scenarios.md` sau đó → `check-work --step
  converge` báo; khóa lại sau khi duyệt → hết báo.
- `check-work --step checklist` và `--step converge`: trường hợp đủ / thiếu.
- `state`: thứ tự bước mới; state cũ có bước `qa` được đổi sang `converge`.
- `autopilot`: tiến độ đếm theo danh sách bước mới.
- Graphify: `graph-build` dùng lại khi code y hệt, dựng lại khi có thay đổi
  chưa commit; Graphify lỗi → `failed`, không ném lỗi; `walkCallers`/`radius`
  có thêm caller chỉ đồ thị thấy (đồ thị giả trong fixture, theo định dạng thật
  đo được ở task đầu); `start` báo `MISSING graphify` khi lệnh không có (giả lập
  bằng PATH).
- `npm test` toàn bộ pass.

## 10. Để builder quyết

- Bố cục chi tiết của `SKILL.md` mới (miễn đủ nội dung mục 5 và các quy tắc cũ).
- Cách chống ghi trùng trong `qa-log.md` (theo mã câu hỏi + thời điểm).
- Tên ảnh trong `summary/img/`.
- Nội dung `summary/index.md` ngoài các mục bắt buộc.

## 11. Bổ sung 2026-12-20: model theo độ khó, unit test và lint chạy cuối

Owner yêu cầu để tiết kiệm chi phí.

- **Model:** việc dễ dùng haiku (`setup`, `ui-checker`), việc cần chính xác cao
  dùng opus (`code-tracer`, `architect`, `reviewer`, `product-owner`), còn lại
  sonnet, kể cả lead của runner tự động và subagent do superpowers gọi.
  `agentModels` vẫn ghi đè được. *(Agent nào vào nhóm nào: Claude quyết.)*
- **Unit test:** project quy định thì viết lúc implement, **không chạy**. Lint và
  check kiểu cũng không chạy lúc implement và review.
- **Bước `final-checks`** (mới, sau report): chỉ chạy khi owner đã xác nhận
  "đạt", ở cả hai chế độ. Chạy toàn bộ `runTests` và `runChecks` bằng script.
  Lỗi do ticket gây ra thì dev sửa; lỗi có sẵn thì hỏi owner. Bản sửa đổi hành vi
  thì chạy lại toàn bộ kịch bản QC. Cổng kiểm báo lỗi nếu code đổi sau khi chạy.

## 12. Bổ sung 2026-12-20: luồng clarify ticket

- `/nqt:clarify-ticket <ticket>` (hoặc `/nqt:task-assistant clarify <ticket>`),
  chạy riêng, không đổi code và không đổi bước của ticket.
- Agent `clarifier` (sonnet) soạn `WORK/clarify/clarify.md`: cách hiểu ticket, đầu
  ra, ngoài phạm vi, luồng cần thêm, luồng cần đổi, danh sách mockup, điểm còn mở.
  `screen-designer` `MODE=clarify` vẽ mockup vào `clarify/mockups/`. Lời owner lưu
  nguyên văn ở `clarify/notes.md`.
- Luồng chính: `start` in dòng `clarify guide:` khi có; không có thì chạy như cũ.
  Guide là **tham khảo**: `ba` phải ghi kết luận cho từng điểm `G<n>` (giữ, chỉnh,
  bác, hỏi) kèm lý do, `check-work --step analysis` kiểm. Câu trả lời của owner
  (`clarify-Q<n>`) là quyết định, không hỏi lại.
- **Mục đích (owner nói rõ sau):** cho ticket phức tạp, phân tích tương tác đầy đủ
  context trước khi cho AI chạy, dùng đủ agent, tool, skill, không giới hạn. Các
  agent phân tích chạy với `WORK=clarify/study/`, nên dùng được nguyên vẹn mà không
  đụng file, mã câu hỏi hay bước của luồng chính. `clarifier` gộp kết quả và câu hỏi
  của mọi agent vào guide. Luồng chính lấy bản study làm điểm xuất phát và kiểm lại.
- **Hỏi trước khi bắt đầu:** luồng chính không thấy tài liệu clarify nào thì hỏi một
  lần (`start-0`) có muốn tương tác 1-1 để clarify trước không. Có: chạy clarify rồi
  quay lại luồng chính. Script `start` quyết định lúc nào hỏi.

## 13. Bổ sung 2026-12-20: runner và session không chồng nhau

- Mỗi session của runner mang một mã riêng (`--session-id`), ghi trong
  `autopilot.lock`. Runner chết mà session còn chạy thì tìm lại được theo mã đó:
  `start` báo, `autopilot` từ chối chạy thêm, `autopilot --stop` dừng cả hai.
- Session quá 2 giờ, hoặc runner bị ngắt, thì cả cây tiến trình bị dừng.
- Số vòng converge và checklist đếm trong `state.json` (`--next-round`).

## 14. Bổ sung 2026-12-20: note hướng dẫn thực thi

- Cuối buổi clarify, owner và AI thống nhất **chiến lược thực thi** và ghi vào
  `clarify/execution.md`. Note tự do, không khung, không mục bắt buộc, script không
  kiểm hình thức. Chỉ là lời khuyên: luồng chính đọc, nói sẽ làm thế nào, và được
  phép làm khác nếu có lý do. Owner: epic, chia nhỏ, thứ tự chỉ là ví dụ.
