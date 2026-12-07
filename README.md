# MiniGame Arena

Giải đấu loại trực tiếp gồm các mini game chơi trên trình duyệt. Chủ phòng tạo phòng, gửi mã 6 số cho bạn bè, chọn các
màn (game, độ khó, thời gian) rồi bắt đầu. Cả phòng chơi cùng một đề, cùng lúc, sau khi đếm ngược.

## Game

- Cyber Liquid Tubes: rót nước, gom mỗi màu vào một ống.
- Nut Sort: xếp đai ốc 3D, gom mỗi màu vào một bu lông.
- Neon Runner: chạy vô tận, nhảy và cúi để né chướng ngại vật.
- Rat Smash: đập chuột khi chúng ngóc đầu lên khỏi lỗ.
- Jigsaw: ghép lại bức ảnh chủ phòng tải lên, cắt thành 20 mảnh.

Bốn game đầu có ba độ khó: Dễ, Trung bình, Khó. Jigsaw chỉ có một mức.

Giao diện có tiếng Việt và tiếng Anh, đổi bằng nút VI/EN cạnh nút âm thanh. Tên game giữ tiếng Anh ở cả hai ngôn ngữ.

## Luật chơi

- Mỗi màn chỉ chơi một lần. Nút "Chơi lại" đưa bàn chơi về đầu, nhưng đồng hồ vẫn chạy.
- Xếp hạng trong màn: ai xong trước đứng trên. Người chưa xong xếp theo % hoàn thành; cùng % thì ai đạt sớm hơn đứng trước.
- Hết giờ mà chưa xong thì bị loại. Sau mỗi màn, người cuối bảng cũng bị loại để chung kết còn 3 người (2 người nếu phòng
  có dưới 4 người). Chủ phòng có thể chọn số người nhận giải; khi đó chung kết giữ đúng số người này.
- Ở các màn Neon Runner trước chung kết, người chơi phải chạy một mạch không ngã đến đích; ngã thì chạy lại từ đầu.
  Chung kết Neon Runner chỉ có một mạng, người trụ lại cuối cùng vô địch.
- Rat Smash: đập trúng chuột +1 điểm, đập trượt −1 điểm (điểm không xuống dưới 0). Đủ điểm mục tiêu là về đích, kể cả
  ở chung kết. Chủ phòng đặt điểm mục tiêu cho từng màn ở cột "Mục tiêu"; để trống thì game lấy 60% số chuột thường
  xuất hiện trong màn. Từ độ Trung bình có chuột vàng Juejue: +3 điểm, nhưng thụt xuống nhanh gấp đôi. Độ Khó có thêm
  bom: đập trúng −3 điểm.
- Jigsaw: chủ phòng tải ảnh lên cho từng màn (không tải thì dùng ảnh mẫu). Kéo mảnh từ khay lên khung; hai mảnh
  cạnh nhau đặt đúng chỗ sẽ dính lại và sáng xanh. Không xoay mảnh.
- Người bị loại vẫn xem được bảng xếp hạng trực tiếp đến hết giải.
- Nếu chủ phòng rời phòng, phòng đóng và mọi người quay về màn hình chính.

Phòng tối đa 16 người, cần ít nhất 2 người để bắt đầu, mỗi giải tối đa 10 màn.

## Chạy

Cần Node.js 26 trở lên (server chạy thẳng file `.ts`).

```bash
npm install
npm run dev                  # web http://localhost:5173, API :3000
npm test
npm run e2e                  # kiểm thử end-to-end bằng Edge
npm run build && npm start   # bản production trên PORT (mặc định 3000)
```

Link mời có dạng `/?room=123456`. Thêm `?debug` để các game mở hook kiểm thử (`window.__clt`, `window.__nut`,
`window.__runner`, `window.__whack`).

Công nghệ: TypeScript, Vite, PixiJS, Three.js, GSAP, Fastify và WebSocket.

## Bot thử nghiệm

Bot là các trình duyệt Edge ẩn vào phòng như người chơi thật và tự chơi cả năm game. Chạy trong thư mục dự án:

```bash
node e2e/bots.mjs <link server> <mã phòng> [số bot] [tiền tố tên]
node e2e/bots.mjs http://localhost:3000 123456 15 Bot
node e2e/bots.mjs "https://minigame-arena.onrender.com/?room=123456" 15 Bot   # hoặc dán nguyên link mời
```

Bot chạy đến khi tắt lệnh (Ctrl+C). Độ mạnh của bot chỉnh trong `e2e/bots-tune.json`, bot đọc lại file này mỗi màn.

## Triển khai

### Trên VPS (Ubuntu, systemd + Caddy)

Bản đang chạy ở https://minigame-arena.dukethebot.xyz. Thư mục `deploy/` có sẵn file cấu hình:

- `minigame-arena.service`: chạy server bằng Node 26 dưới user `arena`, chỉ nghe ở `127.0.0.1:4100`, tự khởi động lại khi lỗi hoặc khi máy reboot.
- `Caddyfile`: Caddy đứng trước, tự lấy chứng chỉ HTTPS và chuyển tiếp cả WebSocket.
- `update.sh`: kéo code mới, build, khởi động lại rồi kiểm tra `/api/health`.

Cài lần đầu (bằng root, sau khi trỏ bản ghi A `minigame-arena` về IP của VPS):

```bash
useradd -r -m -d /opt/minigame-arena -s /bin/bash arena
rm -rf /opt/minigame-arena && mkdir /opt/minigame-arena && chown arena:arena /opt/minigame-arena
sudo -u arena git clone https://github.com/dukez7/MiniGameArena.git /opt/minigame-arena
cd /opt/minigame-arena && sudo -u arena npm ci && sudo -u arena npm run build
cp deploy/minigame-arena.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now minigame-arena
apt install -y caddy && cp deploy/Caddyfile /etc/caddy/Caddyfile && systemctl reload caddy
```

Mỗi lần có code mới trên `main`: `bash /opt/minigame-arena/deploy/update.sh` (bằng root). Giải đang chơi sẽ mất khi server khởi động lại.

### Trên Render

Dùng `Dockerfile` và `render.yaml` (Render Blueprint, một instance, vùng Singapore):

1. Trên Render chọn New → Blueprint, kết nối GitHub và chọn repo này.
2. Render đọc `render.yaml`, build image Docker và cho link dạng `https://minigame-arena.onrender.com`.

Phòng chỉ lưu trong RAM, nên mỗi lần server khởi động lại thì mọi giải đang chơi sẽ mất. Điều này xảy ra cả khi deploy:
`autoDeploy` đang bật, nên mỗi lần push lên `main` là Render deploy lại. Gói free ngủ sau khoảng 15 phút không có ai
vào, lần mở tiếp theo mất chừng 30 đến 60 giây để server dậy. Khi thêm game mới, nhớ thêm thư mục `games/<game>/core` vào
`Dockerfile`, vì server cần logic của từng game để chấm điểm.

## Discord Activity

Arena chạy được như một Activity trong kênh voice Discord. Mọi người mở Activity trong cùng một lần khởi chạy sẽ vào chung một phòng, ai bấm "Vào phòng" trước làm chủ phòng. Nếu server có client secret, mỗi người bấm Authorize một lần là tên Discord tự điền vào.

Cài đặt trên Discord Developer Portal (app đã tạo sẵn):

1. Activities → Settings: bật Activities.
2. Activities → URL Mappings: Prefix `/`, Target `minigame-arena.dukethebot.xyz`.
3. OAuth2 → Redirects: thêm `https://127.0.0.1`. Discord bắt buộc có ít nhất một redirect, Activity không dùng đến nó.
4. Lấy Client ID và Client Secret ở mục OAuth2, ghi vào `/etc/minigame-arena.env` trên VPS:

   ```bash
   printf 'DISCORD_CLIENT_ID=...\nDISCORD_CLIENT_SECRET=...\n' > /etc/minigame-arena.env && chmod 600 /etc/minigame-arena.env
   cp /opt/minigame-arena/deploy/minigame-arena.service /etc/systemd/system/
   systemctl daemon-reload && systemctl restart minigame-arena
   ```

   Thiếu secret thì vẫn chơi được, người chơi tự gõ tên. Thiếu Client ID thì Activity đứng mãi ở màn hình chờ.
5. Thêm app vào server Discord, vào kênh voice, bấm nút Activities và chọn app.

Muốn thử trước khi lên production thì tạm đổi URL mapping sang host của devtunnel và chạy server ở máy mình với hai biến môi trường trên.

Discord chặn mọi request ra ngoài domain đã map, vì vậy font Be Vietnam Pro nằm sẵn trong `public/fonts/`.

## Âm thanh

CC0, không cần ghi công. Nhạc nền `public/bgm.mp3`: "Chill lofi inspired" của omfgdude (https://opengameart.org/content/chill-lofi-inspired). Hiệu ứng trong `public/sfx/`: gói Digital Audio và Impact Sounds của Kenney (https://kenney.nl).
