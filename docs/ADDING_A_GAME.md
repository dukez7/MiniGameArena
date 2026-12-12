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
mẫu là [games/stack/](../games/stack/) (Block Drop) và [games/hook/](../games/hook/) (Gold Claw).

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
| `survival` | Chơi theo thời gian, mỗi người một bàn | `createSession`, `advance`, `status`, `goal`, `maxAction` | runner, whack, stack, hook |
| `fight` | Cả phòng chung một sân, server chạy trận | `createMatch`, `step`, `aliveCount`, `tick`, `blob`, `snapshot` | sumo |

Phần lớn game mới sẽ rơi vào `survival` (đua tới điểm mục tiêu) hoặc `puzzle`. `fight` phức tạp hơn nhiều, nên hỏi
trước khi làm.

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
- [ ] Test: `core/*.test.ts` cho logic; một bài trong `server/arena.test.ts` chứng minh server chấm đúng một màn chơi
  thật; một script `e2e/<id>.mjs` nếu game có điều khiển riêng.
- [ ] README.md và README.vi.md: thêm một dòng vào bảng game và luật chơi.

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

Không dùng tài nguyên tải từ domain khác (font, hình, CDN): bản chạy trong Discord chặn mọi origin ngoài server của
Arena. Đóng gói hết vào repo hoặc cài qua npm.
