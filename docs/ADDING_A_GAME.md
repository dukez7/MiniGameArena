# Thêm game mới vào MiniGame Arena

Tài liệu này dành cho người muốn tự làm game rồi đưa vào Arena. Nên đọc [README.vi.md](../README.vi.md) trước để nắm luật
chơi của một giải.

## Dự án dùng gì

- TypeScript toàn bộ (TS 7, bật `erasableSyntaxOnly`: không dùng `enum`, không dùng parameter properties; import ghi
  rõ đuôi `.ts`).
- Client build bằng Vite. Mỗi game là một trang HTML riêng, chạy trong iframe cùng origin với trang Arena.
- Đồ hoạ chọn tuỳ game: PixiJS, Three.js, Canvas 2D hay DOM thuần đều được.
- Server: Node 26 (chạy thẳng file `.ts`), Fastify, WebSocket.
- Kiểm thử: Vitest (`npm test`), Playwright với Edge (`npm run e2e`).

Cài đặt và chạy thử: `npm install`, rồi `npm run dev` và mở http://localhost:5173.

## Có hai cách gửi game

Cách 1: gửi game như nó đang có. Viết bằng gì cũng được (JS thuần, framework khác). Chủ repo sẽ chuyển sang khuôn
bên dưới. Hai game Cyber Liquid Tubes và Nut Sort đã được đưa vào theo cách này. Nên gửi kèm:

- mã nguồn và tài nguyên (hình, âm thanh) có quyền sử dụng;
- luật chơi, cách tính điểm, thế nào là thắng hay xong màn;
- có độ khó không, mỗi mức khác nhau ở đâu.

Cách 2: tự làm theo khuôn của Arena để merge được luôn. Xem phần còn lại của tài liệu. Hai game nhỏ gọn nhất để làm
mẫu là [games/stack/](../games/stack/) (Block Drop) và [games/hook/](../games/hook/) (Gold Claw). Muốn làm game 3D thì
xem [games/tower/](../games/tower/) (Sky Tower, Three.js): phần vẽ nằm riêng trong `scene.ts`, còn `main.ts` vẫn theo
đúng khuôn của Block Drop.

## Server tự chấm điểm

Trình duyệt chỉ gửi danh sách thao tác. Server chạy lại các thao tác đó
bằng chính logic của game rồi mới xếp hạng. Từ đó có ba yêu cầu:

1. Logic game tách riêng trong `core/`, không đụng DOM, `window` hay thư viện đồ hoạ, vì server import thư mục
   này.
2. Logic phải tất định: cùng seed và cùng chuỗi thao tác thì ra đúng cùng một kết quả, trên mọi máy. Không dùng
   `Math.random()` hay `Date.now()` trong `core/`. Muốn ngẫu nhiên thì dùng bộ sinh số có seed (ví dụ `mulberry32`
   trong `games/liquid/core/`). Game theo thời gian chạy theo tick cố định (60 Hz), không theo thời gian thực. Nên tránh
   cả `Math.sin` hay `Math.cos` nếu kết quả của chúng ảnh hưởng tới luật chơi, vì mỗi engine JS có thể lệch ở chữ số
   cuối (Neon Runner tự viết hàm `dsin` vì lý do này).
3. Thao tác là cặp hai số nguyên không âm `[a, b]`. Game giải đố: `[từ, đến]`. Game theo thời gian:
   `[tick, hành động]`.

## Chọn loại game

Mỗi game thuộc một trong ba loại, khai báo trong [games/registry.ts](../games/registry.ts):

| Loại | Dùng cho | Phải viết | Ví dụ |
|---|---|---|---|
| `puzzle` | Giải đố từng nước | `create(diff, seed)`, `apply(state, move, cap)`, `doneCount(state, cap)` | liquid, nut, jigsaw |
| `survival` | Chơi theo thời gian, mỗi người một bàn | `createSession`, `advance`, `status`, `goal`, `maxAction` | runner, whack, stack, hook, tower, drift |
| `fight` | Cả phòng chung một sân, server chạy trận | `createMatch`, `step`, `aliveCount`, `tick`, `blob`, `snapshot` | sumo |

Phần lớn game mới sẽ rơi vào `survival` (đua tới điểm mục tiêu) hoặc `puzzle`. `fight` phức tạp hơn nhiều, nên hỏi
trước khi làm.

Game `survival` có thêm ba tuỳ chọn:

- `hostGoal: true`: chủ phòng được tự đặt mục tiêu trong sảnh (Rat Smash, Block Drop, Gold Claw, Sky Tower, Sunset Drift).
- `byScore: true`: khi `goal` trả về 0 (vòng một mạng), người chơi được xếp theo điểm trước, thời gian trụ sau. Khi
  chỉ còn một người, vòng chỉ kết thúc lúc người đó đã dẫn điểm. Sky Tower dùng tuỳ chọn này để người treo máy không
  thể vô địch chỉ vì trụ lâu hơn.
- `world`: cho game mà người chơi tác động lẫn nhau khi đang chơi (Sunset Drift: tên lửa, vết dầu). Server giữ một
  danh sách sự kiện chung xếp theo tick, gửi input của mỗi người cho mọi người khác (`arena:ghost`) và gửi cả danh sách
  sự kiện (`arena:events`). Sự kiện nào rơi vào quá khứ của một lượt chơi thì lượt đó được chạy lại từ tick 0. Sự kiện
  cần server trả lời sau (Đổi chỗ: hai xe ra ở đâu) khai báo qua `due` và `answer`: ngay trước tick đó, server chạy lại
  lượt chơi của những người liên quan tới tick ấy rồi thêm câu trả lời vào danh sách. Xem `WorldDef` trong [games/registry.ts](../games/registry.ts) và `games/drift/`.

## Cấu trúc thư mục

```
games/<id>/
  core/sim.ts      logic thuần, tất định (server import file này)
  core/sim.test.ts test Vitest cho logic
  index.html       trang game
  main.ts          điều khiển: nhận lệnh từ Arena, vẽ, bắt phím/chạm, gửi thao tác
  style.css        nhớ có [hidden] { display: none !important; }
  sfx.ts           âm thanh (Web Audio), nếu có
```

`<id>` là tên ngắn, chữ thường, không dấu (ví dụ `stack`). Tên hiển thị của game để tiếng Anh.

## Nói chuyện với Arena

Trang game chỉ chạy trong iframe và trao đổi với Arena qua `postMessage`. Mọi hàm cần dùng có sẵn trong
[games/shared/embed.ts](../games/shared/embed.ts):

- `onHostMessage(cb)` để nhận lệnh, `sendToHost(msg)` để gửi đi.
- Ngay khi đã gắn listener, gửi `{ type: 'arena:ready' }`. Arena chỉ gửi `arena:load` sau khi nhận được tin này.
- Dựng xong màn chơi ngay trong lúc xử lý `arena:load`, đừng hoãn sang `setTimeout`. Hai khung hình sau đó `onHostMessage`
  tự gửi `arena:loaded` cho Arena. Đếm ngược chỉ bắt đầu khi trang của mọi người chơi đã gửi tin này, hoặc sau 20 giây
  (`LIMITS.loadWaitMs`).

Arena gửi xuống:

- `arena:load` { diff, seed, goal, limit, image }: dựng màn chơi từ seed. Chưa cho chơi.
- `arena:start` { elapsed }: bắt đầu tính giờ. `elapsed` lớn hơn 0 khi trang tải muộn hoặc vừa tải lại.
- `arena:stop`: khoá bàn chơi, gửi nốt tiến độ.

Game gửi lên:

- `arena:progress` { moves, tick? }: toàn bộ thao tác từ đầu màn, gửi sau mỗi nước (giải đố) hoặc khoảng 100 ms một lần
  (game theo thời gian, kèm `tick` hiện tại).
- `arena:finish` { moves }: khi xong màn.

Lưu ý:

- Chỉ xử lý những loại `arena:*` mà game biết, bỏ qua phần còn lại. Đừng gọi `stop()` cho mọi tin lạ.
- Undo và chơi lại chỉ thay đổi bàn chơi trên máy, đồng hồ của server vẫn chạy.
- Xem trực tiếp: người đã xong hoặc đã bị loại có thể xem người khác chơi. Khi đó Arena mở trang với `#watch`
  (`watchMode()` trả về `true`), trang không nhận thao tác mà phát lại những gì nhận được qua `arena:feed`. Xem
  `watchPace` và cách `games/stack/main.ts` xử lý `feed`.
- Mở trang với `?debug` để bật công cụ gỡ lỗi, ví dụ `window.__stack`. Các test e2e dùng chúng để tự chơi.

## Chữ trên giao diện

Mọi chữ người chơi nhìn thấy nằm trong [games/shared/i18n.ts](../games/shared/i18n.ts), đủ cả tiếng Việt và tiếng Anh
(thiếu một khoá tiếng Anh là `tsc` báo lỗi). Trong code dùng `t('khoá')`; trong HTML tĩnh dùng `data-i18n`. Gọi
`followLang()` để trang đổi ngôn ngữ theo Arena. Mỗi game cần ít nhất khoá `blurb.<id>` (một câu giới thiệu trong bảng
chọn game) và luật chơi ngắn.

## Danh sách việc khi đăng ký game

- [ ] `games/registry.ts`: thêm `<id>` vào `GameId`, `GAMES` và `isGameId`.
- [ ] `vite.config.ts`: thêm `games/<id>/index.html` vào `rollupOptions.input`.
- [ ] `public/thumbs/<id>.jpg`: ảnh thu nhỏ cho bảng chọn game.
- [ ] `games/shared/i18n.ts`: `blurb.<id>` và các chữ của game, cả VI lẫn EN.
- [ ] `src/main.ts`: dòng hướng dẫn phím trong bảng bên trái và phần hướng dẫn hiện lúc đếm ngược (xem các dòng có
  `stack` hoặc `hook`).
- [ ] `src/net/protocol.ts`: thời gian mặc định riêng trong `LIMITS` nếu game cần.
- [ ] `server/bots.ts`: cho bot chơi được game mới (một hàm `autopilot` trong `core/` là đủ để bắt đầu).
- [ ] `Dockerfile`: thêm dòng `COPY games/<id>/core ./games/<id>/core`.
- [ ] Test: xem mục [Test](#test).
- [ ] README.md và README.vi.md: thêm một dòng vào bảng game và luật chơi.

## Test

Mỗi game mới cần ba lớp test. Hai lớp đầu là bắt buộc.

1. Test logic, `games/<id>/core/sim.test.ts` (Vitest). Tối thiểu phải có:
   - cùng seed thì ra cùng màn chơi, seed khác thì ra màn khác;
   - chạy lại cùng một chuỗi thao tác hai lần, kết quả giống hệt nhau (điểm, tick xong màn);
   - từng luật tính điểm, thắng, thua; mỗi luật một bài test nhỏ;
   - thao tác sai hoặc ngoài phạm vi không làm hỏng trạng thái.

   Mẫu: [games/hook/core/sim.test.ts](../games/hook/core/sim.test.ts).
2. Test server chấm điểm, trong [server/arena.test.ts](../server/arena.test.ts). Tạo phòng có một màn của game mới,
   dùng `autopilot` hoặc `autoplay` trong `core/` để sinh chuỗi thao tác, gửi lên qua `progress`/`finish`, rồi kiểm tra
   server ghi nhận người chơi xong màn và xếp hạng đúng. Nên có thêm một bài cho người chơi đứng yên tới hết giờ (bị
   loại). Tìm `Gold Claw` hoặc `Block Drop` trong file đó để xem mẫu.
3. Test e2e, `e2e/<id>.mjs` (Playwright, Edge). Chơi một giải thật với ba người qua `withTournament` trong
   [e2e/arena.mjs](../e2e/arena.mjs): bấm phím và nút thật ít nhất một lần, cho autopilot của trang chơi nốt qua
   `window.__<id>.auto(ms)` (chỉ có khi mở `?debug`), kiểm tra người đứng yên bị loại và giải kết thúc có bục nhận
   giải. Thêm một hàm `play<Tên>` vào `e2e/arena.mjs` và nối script vào lệnh `e2e` trong `package.json`. Mẫu:
   [e2e/hook.mjs](../e2e/hook.mjs).

Chạy test:

```
npm test                 # Vitest, vài giây
npx vite build
node e2e/<id>.mjs        # chỉ script của game mới, khoảng 1 phút
```

## Chạy được trong Discord

Arena chạy cả trên web lẫn trong Discord dưới dạng Activity. Phần kết nối với Discord (đăng nhập, tên, ảnh đại diện,
những người mở cùng một Activity vào chung một phòng) nằm ở trang Arena, game không phải làm gì thêm. Nhưng Discord mở trang qua proxy của nó và
chạy trong một khung bị giới hạn, nên game phải tuân theo vài điều:

- Chỉ tải tài nguyên từ chính server của Arena. Font, hình, âm thanh, thư viện từ CDN hay domain khác đều bị chặn.
  Đóng gói hết vào repo hoặc cài qua npm để Vite build vào `dist/`.
- Dùng đường dẫn tương đối hoặc bắt đầu bằng `/` (ví dụ `/thumbs/x.jpg`, `/api/...`). Không ghi cứng
  `http://localhost` hay tên miền.
- Không thêm tham số query mới vào URL của trang game. Proxy của Discord cắt kết nối khi gặp `?watch`, nên chế độ xem
  dùng hash `#watch`. Cần truyền gì thì dùng hash, hoặc tốt hơn là truyền qua `arena:load`.
- Không mở cửa sổ mới (`window.open`), không chuyển trang. Liên kết ngoài phải đi qua Arena.
- Khung có thể bị thu nhỏ bất cứ lúc nào, kể cả về 0 px khi người chơi thu Activity thành cửa sổ nhỏ. Vòng vẽ phải bỏ
  qua khung hình khi kích thước bằng 0 (xem `games/runner/main.ts`: một vòng lặp chia cho tỉ lệ 0 từng làm treo trang).
  Luật chơi không được phụ thuộc kích thước màn hình.
- Phải chơi được bằng chạm trên điện thoại: Discord trên mobile không có bàn phím. Mỗi phím cần có nút tương ứng ở
  thanh điều khiển dưới cùng.
- Âm thanh chỉ bật sau lần chạm hoặc bấm phím đầu tiên của người chơi (trình duyệt chặn tự phát).
- Game dùng WebGL: trên điện thoại, chuyển sang app khác có thể làm trang mất WebGL context. Bắt sự kiện
  `webglcontextlost` để ngừng vẽ, và khi có `webglcontextrestored` thì tạo lại những gì là render target (ví dụ
  environment map). Discord cũng có thể giới hạn khung không được focus còn 30 Hz, nên đừng coi đó là máy yếu mà tự
  giảm chất lượng. Xem `games/tower/scene.ts`.

Muốn thử trong Discord thật thì báo chủ repo để deploy lên server thử. Trên máy, kiểm tra trên web ở khung 390×844 là
đủ cho hầu hết lỗi.

## Kiểm tra trước khi gửi

```
npx tsc --noEmit
npm test
npm run build
```

`npm test` nên chạy trong PowerShell hoặc cmd; dưới Git Bash, Vitest báo lỗi "reading 'config'".

Thử bằng tay: mở hai cửa sổ (một cửa sổ ẩn danh), tạo phòng, thêm bot, chơi hết một màn của game mới. Kiểm tra cả màn
hình điện thoại 390×844.

## Gửi code

Tạo nhánh riêng từ `main` (ví dụ `game/<id>`), commit bằng tiếng Anh, rồi mở pull request hoặc gửi nhánh cho chủ repo.
Comment trong code cũng viết bằng tiếng Anh và giữ thật ít.
