# Bảng liên quan theo độ sâu (`related`): thiết kế

Ngày: 2026-11-30 · Trạng thái: owner đã đồng ý hướng và phạm vi ("ok làm đi")

## 1. Mục đích và lý do

Hiện `impact` chỉ tìm code quanh **bảng gốc** của ticket. Các bảng liên quan
(con, cháu, bảng nối qua junction) chỉ được dùng để gắn nhãn `joins X` cho file
đã tìm thấy ([impact.mjs:82-87](../../../plugin/scripts/lib/impact.mjs)), và
không có gì kiểm tra agent có xét chúng hay không. `check-work` đã bắt agent
giải trình **mọi file** script tìm ra
([workcheck.mjs:34-55](../../../plugin/scripts/lib/workcheck.mjs)), nhưng chưa
làm vậy với **bảng**.

Thêm lệnh `related`: từ một bảng gốc, trả ra các bảng liên quan theo độ sâu và
đánh dấu những bảng **bắt buộc phải xét**. Code-tracer phải giải trình từng
bảng bắt buộc, và `check-work` kiểm tra việc đó. Nhờ vậy lỗi "quên bảng liên
quan" bị bắt ngay ở bước phân tích.

Ví dụ của owner: T1 là cha của T2, T2 là cha của T3, T3 nối với T4 qua junction
J, T4 là cha của T5. Kết quả: `T2: 1, T3: 2, J: 2 (junction), T4: 2, T5: 3`.

Đồ thị chỉ là lưới an toàn cho một loại lỗi sót (quên bảng liên quan), không
phải nguồn sự thật. Quan hệ chỉ có trong code vẫn do agent đọc code phát hiện.

## 2. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Lệnh `nqt.mjs related` dùng schema đọc trực tiếp mỗi lần chạy: FK khai báo
  và quan hệ đoán theo tên cột (`implicitRelations`), từ 3 reader đang có
  (Postgres, MySQL/MariaDB, SQL Server).
- Nhận diện junction, tính độ sâu, đánh dấu hub, đánh dấu chỗ bị cắt do giới
  hạn độ sâu, và đánh dấu bảng bắt buộc.
- `check-work --step analysis` đòi giải trình mọi bảng bắt buộc.
- Code-tracer chạy lệnh và giải trình. Architect và qa đọc kết quả nếu có.
- **Khung pattern Strategy + Registry tối thiểu** (owner: "làm luôn đi"), mô tả ở
  mục 5.5. Đợt này không thêm reader mới.

**Không làm trong đợt này** (ghi lại để làm sau, mục 10)
- Reader ORM/DDL/NoSQL, DB mới, định dạng `nodes/edges` có nguồn và độ tin cậy, recipe
  do agent viết, value-match bằng dữ liệu mẫu, báo bảng chưa có tên trong code,
  chênh lệch DB ↔ ORM.
- Agent tìm chỗ sót (sẽ có thiết kế riêng, dùng `related.json` làm đầu vào).
- Đổi hành vi của `impact`, `schema` và `relatedTables` (API giữ nguyên, test
  hiện có phải pass).

**Phản mục tiêu** (chạy đúng kỹ thuật nhưng vẫn là thất bại)
- Chặn cả lượt làm ticket khi DB tắt.
- Đẩy cho agent một danh sách bắt buộc dài đến mức nó ghi "không liên quan"
  hàng loạt mà không đọc.
- Cài thêm phụ thuộc, hoặc ghi vào DB.
- Đưa dữ liệu thật của project vào plugin.

## 3. Ràng buộc

- Chỉ Node, không thêm phụ thuộc. Driver DB vẫn qua `runtimeRequire`.
- Đọc DB qua `readSchema` có sẵn (đã có guard DB local, chỉ đọc).
- Lệnh in tối đa 10 dòng ra console, chi tiết nằm trong file `--out`.
- Tên mục và nhãn trong file làm việc, cùng `formats.md`, giữ tiếng Anh.
- Fixture test dùng dữ liệu hư cấu đã có (school-a/postgres, school-b/mysql).

## 4. Các hướng đã cân nhắc

| Hướng | Đánh đổi | Kết quả |
|---|---|---|
| A. Viết sẵn mọi reader (DB, DDL, ~10 ORM) | Chạy chắc, nhưng rất nhiều code | Loại cho đợt này |
| B. Lõi tối thiểu, agent viết recipe đọc cho từng project | Phủ mọi nguồn, nhưng phụ thuộc chất lượng agent | Để sau |
| C. Công cụ ngoài (SchemaSpy, tbls) | Phải cài Java hoặc binary | Loại |
| D. Pattern Strategy + Registry, thêm reader dần | Lõi viết một lần, dễ mở rộng | Owner đồng ý; để đợt sau |
| **E. Bản nhỏ: lệnh `related` trên reader đang có, cộng junction, danh sách bắt buộc và `check-work`** | Có phần lớn giá trị với ít code nhất. Chỉ dùng được với 3 DB đang hỗ trợ | **Làm đợt này** (owner: "ok làm đi") |

E được thiết kế để lên D sau này mà không phải viết lại: thuật toán chỉ nhận
một danh sách bảng/cột/cạnh, không phụ thuộc DB đến từ đâu.

## 5. Thuật toán

### 5.1 Đầu vào
`schema` từ `readSchema` gồm `tables` (có cột), `fks`, `implicit`. Mỗi cạnh nối
`con.cột → cha.cột`.
- FK: `source: 'fk'`, `confidence: 1.0`.
- Implicit (đoán theo tên): `source: 'naming'`, `confidence: 0.5`.
- Cạnh trùng (cùng con.cột → cha) giữ bản có confidence cao nhất.

### 5.2 Junction
Một bảng là junction khi **cả hai** điều kiện đúng:
- có ít nhất 2 cạnh đi ra (nó là con) tới ít nhất 2 bảng cha **khác nhau**;
- số cột "dữ liệu" ≤ `junctionMaxExtraColumns` (mặc định 2). Cột dữ liệu là
  cột không phải cột của cạnh đi ra, không phải `id`, và không khớp
  `created_at|updated_at|deleted_at|created_by|updated_by` (kể cả biến thể
  camelCase và PascalCase).

Junction có thêm nhiều cột dữ liệu (vd. `enrollments` có điểm số) là **thực
thể**, được tính cấp như bảng thường. Bảng có 2 cạnh cùng trỏ về một bảng cha
(tự tham chiếu) không phải junction theo quy tắc trên.

### 5.3 Độ sâu
BFS từ bảng gốc trên đồ thị vô hướng. Hướng của mỗi bước:
- **down**: đi từ cha xuống con.
- **up**: đi từ con lên cha.

Quy tắc tính:
- Mỗi bước thường: +1 cấp.
- **Junction không tính cấp**: bước vào junction J (từ một bảng cha của J) thì
  J nhận **cùng cấp** với bảng đứng trước. Bước từ J sang một bảng cha khác của
  J cũng không tăng cấp. J vẫn có trong kết quả, với `junction: true`.
- Ví dụ T1…T5: `T2: 1, T3: 2, J: 2, T4: 2, T5: 3`.
- Chỉ **lần đi qua junction đầu tiên** trên một đường là miễn cấp; từ junction
  thứ hai trở đi, bước vào junction tính +1. Nếu không, một chuỗi bảng nối
  (`students ⇄ student_tags ⇄ tags ⇄ post_tags ⇄ posts …`) dồn hết về một cấp
  và vượt giới hạn độ sâu. *(Quyết định của Claude, sau review cuối.)*
- `depth` mặc định **3**.
- Confidence của một bảng = confidence của **cạnh yếu nhất** trên đường đi.
  Đường ngắn nhất thắng; hòa cấp thì đường có cạnh yếu nhất cao hơn thắng.
- `via`: chuỗi các bước, ví dụ `T1 → T2.t1_id`, `T3 ⇄ J ⇄ T4`. Định dạng chính
  xác để builder quyết.
- **Hub**: bảng (khác bảng gốc) có số cạnh ≥ `max(10, 15 % số bảng)`, hoặc nằm
  trong `graph.hubs`. `graph.notHubs` bỏ đánh dấu. Hub có trong kết quả với
  `hub: true`, nhưng BFS **không đi tiếp** qua nó.
- `more: true` cho bảng ở cấp cuối vẫn còn hàng xóm chưa thăm.

### 5.4 Bảng bắt buộc
`required: true` khi bảng đó **không phải hub**, có confidence ≥ 0.5, và thuộc
một trong các loại:
1. **Con cháu**: mọi bước trên đường đi đều là `down`. Bước qua junction
   (xuống J rồi lên bảng cha bên kia) được coi là trung tính.
2. **Cha trực tiếp** của bảng gốc (cấp 1, bước `up`).
3. **Junction** nằm trên đường đi của loại 1.

Các bảng khác (anh em qua bảng cha chung, đường lên rồi xuống) vẫn có trong
kết quả với `required: false`, chỉ để tham khảo.

Nếu số bảng bắt buộc > `requiredMax` (mặc định 12), kết quả có
`tooMany: true`. Code-tracer khi đó trả `split-suggestion` (quy tắc đang có ở
bước 8 của prompt), kèm các điểm bắt đầu theo nhánh. `check-work` vẫn kiểm đủ.

### 5.5 Khung reader (Strategy + Registry)
- Mỗi reader là **một file** trong `plugin/scripts/lib/readers/`, export mặc
  định một object:
  ```js
  export default {
    id: 'catalog-postgres',      // duy nhất
    kind: 'catalog',             // đợt này chỉ có 'catalog'; sau này: orm | ddl | heuristic | recipe
    detect(ctx) { return { applies: ctx.engine === 'postgres', why: '…' }; },  // không ném lỗi
    async read(ctx) { return raw; },  // ctx = { dbUrl, dataDir, engine }
  };
  ```
  `raw` giữ **đúng định dạng** mà `schema-pg/mysql/mssql.mjs` đang trả
  (`engine, columns, fks, views, triggers, procedures?`), để `readSchema` và mọi
  thứ phía sau không đổi.
- `plugin/scripts/lib/registry.mjs` tự nạp mọi file `.mjs` trong `readers/`
  (theo thứ tự tên file), kiểm tra hợp đồng (reader sai hợp đồng thì báo lỗi rõ
  tên file), và chọn reader theo `kind` + `detect`.
- `readSchema` gọi registry thay cho chuỗi `if/else`. Thông báo lỗi khi không
  có reader cho engine giữ nguyên như hiện nay.
- 3 bộ đọc hiện có được chuyển vào `readers/` (`catalog-postgres.mjs`,
  `catalog-mysql.mjs`, `catalog-sqlserver.mjs`); các file `schema-*.mjs` cũ bị
  xóa (chỉ `schema.mjs` import chúng).
- Thêm DB mới sau này = thêm một file trong `readers/` + test, không sửa lõi.
- Định dạng `nodes/edges` có nguồn và độ tin cậy cho từng reader để tới khi có
  reader thứ tư. *(Quyết định của Claude, để task không phình to.)*

## 6. Lệnh và file kết quả

```
nqt.mjs related --project <p> [--root <dir>] --table <t> [--depth 3] [--out WORK/trace/related.json]
```
Console (≤ 10 dòng), ví dụ:
```
related to T1 (depth 3, postgres): 5 tables, 4 required, 1 junction, 0 hubs
  required: T2 (1), T3 (2), J (2, junction), T4 (2)
  reference only: T5 (3, naming 0.5)
  cut at depth 3: none
```
`related.json`:
```json
{ "start": "T1", "depth": 3, "engine": "postgres",
  "related": {
    "T2": { "depth": 1, "dir": "down", "confidence": 1.0, "sources": ["fk"],
            "via": ["T1 → T2.t1_id"], "junction": false, "hub": false,
            "more": false, "required": true } },
  "required": ["T2", "T3", "J", "T4"],
  "junctions": ["J"], "hubs": [], "tooMany": false, "notes": [] }
```
- Mỗi mục còn có `names`: `nameVariants` của bảng cộng alias trong adapter.
  `check-work` dùng trường này nên không phải tự đọc adapter.
  *(Quyết định của Claude.)*
- Bảng gốc không có trong schema → note, `related` rỗng, mã thoát 1.
- DB không kết nối được → note `schema unavailable (…)`, `related` rỗng, vẫn
  ghi file, mã thoát 0 (không chặn lượt chạy).
- Không có DB trong project → như trên.

`impact`, `schema` và `relatedTables` giữ nguyên.

## 7. Cấu hình

Trong frontmatter của `project.md` (không có thì dùng mặc định):
```yaml
graph:
  depth: 3
  requiredMax: 12
  junctionMaxExtraColumns: 2
  hubs: [users, tenants]
  notHubs: []
```
Chỉ đọc từ `project.md`, không đọc `config.md`: hub là chuyện của từng DB.
*(Quyết định của Claude.)*

## 8. Thay đổi ở agent và kiểm tra

- **code-tracer**
  - Bước 1: chạy thêm `related --table <t> --out "WORK/trace/related.json"` cho
    mỗi bảng gốc (nhiều bảng thì `related-<t>.json`).
  - Chỉ đọc mục `required` trong file, không mở cả file.
  - Bước 4 ("Both directions"): giải trình từng bảng bắt buộc. Bảng đó hoặc là
    một chỗ trong map, hoặc nằm trong **Checked and rejected** với lý do cụ thể
    (vd. "T5 chỉ đọc cột `name`, ticket đổi cột `status`").
  - `tooMany` → `split-suggestion`.
  - Kết quả rỗng vì DB tắt → ghi vào **Not scanned**.
- **check-work --step analysis**: với mỗi `trace/related*.json`, mỗi bảng trong
  `required` phải được nhắc trong `impact.md`.
  - Nhận tên bảng, `nameVariants` của nó, hoặc alias trong adapter.
  - So **nguyên từ**, không phân biệt hoa thường (để `user` không khớp nhầm
    trong `users`).
  - Thiếu → tối đa 6 dòng, cộng "…and N more".
  - Không có `related*.json`, hoặc `required` rỗng → không kiểm (tương thích
    ngược).
- **architect, qa**: đọc `WORK/trace/related.json` nếu có. Architect dùng cho
  cascade, ràng buộc, dữ liệu cũ của bảng con. Qa dùng để biết bảng cần chuẩn
  bị dữ liệu. Chỉ thêm dòng vào prompt.
- **formats.md / brief-for**: thêm định dạng `related.json` và mục `graph` của
  `project.md`, đưa vào brief của code-tracer, architect và qa.

## 9. Kiểm thử

- **Unit, không cần DB** (schema dựng trong bộ nhớ):
  - Ví dụ T1…T5 ra đúng `T2:1, T3:2, J:2, T4:2, T5:3`.
  - Junction có thêm cột dữ liệu được tính như bảng thường.
  - Hub chặn lan; `notHubs` bỏ chặn; `more` ở cấp cuối.
  - Bảng bắt buộc theo 3 loại ở 5.4; bảng anh em không bắt buộc; `tooMany`.
  - Confidence theo cạnh yếu nhất; cạnh trùng FK và naming giữ FK.
  - Bảng gốc không có trong schema.
- **Fixture DB** (skip khi DB fixture không chạy, như `schema.test.mjs`):
  school-a (postgres) và school-b (mysql) có các bảng liên quan đúng theo FK và
  `attendance.enrollment_ref`.
- **check-work**:
  - impact.md thiếu một bảng bắt buộc → báo.
  - Có trong Checked and rejected → không báo.
  - Chỉ nhắc `users` khi bảng bắt buộc là `user` → báo.
  - Không có related.json → không báo.
- Toàn bộ `npm test` vẫn pass.

## 10. Để làm sau (không thuộc đợt này)

1. Agent tìm chỗ sót, chạy sau code-tracer (thiết kế riêng).
2. Mở rộng khung reader: Graph chuẩn `nodes/edges` có nguồn và độ tin cậy, rồi
   dần dần thêm: reader ORM (EF Core
   quan hệ, Prisma, TypeORM, …), DDL/migrations, DB mới (SQLite, Oracle),
   recipe do agent viết, value-match bằng dữ liệu mẫu, báo bảng chưa có tên
   trong code, chênh lệch DB ↔ ORM.
3. Log query khi chạy thật trong bước QA; LSP hoặc compiler làm nguồn tham
   chiếu.

## 11. Để builder quyết

- Đặt thuật toán trong file mới (vd. `lib/related.mjs`) hay thêm vào
  `schema.mjs`.
- Định dạng chuỗi `via`.
- Thông điệp console cụ thể (trong giới hạn 10 dòng).
