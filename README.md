# MiniGame Arena

Web đấu giải mini game theo phòng, chơi trên trình duyệt. Một người tạo phòng, gửi mã 6 số cho bạn bè, xếp các màn chơi
(game + độ khó + giới hạn thời gian) rồi bấm bắt đầu. Cả phòng chơi cùng một đề, cùng lúc, sau 5 giây đếm ngược.

- Game hiện có: **Cyber Liquid Tubes** (rót nước) và **Nut Sort** (xếp ốc 3D). Mỗi game có 3 độ khó: Dễ, Trung bình, Khó.
- Mỗi màn chơi một lần. "Chơi lại" đưa màn về đầu nhưng đồng hồ vẫn chạy.
- Xếp hạng trong màn: ai giải xong nhanh hơn đứng trên. Người chưa xong xếp theo % hoàn thành, ai đạt % đó sớm hơn đứng trước.
- Hết giờ mà chưa xong thì bị loại. Ngoài ra mỗi màn loại thêm người chậm nhất, chia đều để màn chung kết còn khoảng 3 người
  (phòng nhỏ còn 2). Nếu không ai giải xong, chỉ loại những người có % thấp nhất.
- Người bị loại vẫn ở lại xem bảng xếp hạng cập nhật trực tiếp đến khi có người vô địch.

**Stack:** TypeScript · Vite · PixiJS · Three.js · GSAP · Fastify + WebSocket. Cần Node.js ≥ 26 (server chạy `.ts` trực tiếp).

## Chạy

```bash
npm install
npm run dev        # web http://localhost:5173, API :3000
npm test
npm run build && npm start   # bản production trên PORT (mặc định 3000)
```

Link mời có dạng `/?room=123456`. Thêm `?debug` để các game gắn hook kiểm thử (`window.__clt`, `window.__nut`).

## Deploy

`Dockerfile` + `render.yaml` (Render Blueprint, một instance). Phòng chỉ lưu trong RAM: server khởi động lại thì các giải đang chơi mất.
