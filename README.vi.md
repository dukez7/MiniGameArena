# MiniGame Arena

[English](README.md) | Tiếng Việt

Giải đấu loại trực tiếp gồm các mini game chơi trên trình duyệt. Chủ phòng tạo phòng, gửi mã 6 số cho bạn bè rồi chọn
các màn (game, độ khó, thời gian). Sau khi đếm ngược, cả phòng chơi cùng một đề, cùng lúc. Người cuối bảng mỗi màn bị
loại, đến chung kết thì phân định bục vinh quang.

Phòng có từ 2 đến 16 người, mỗi giải tối đa 10 màn. Giao diện có tiếng Việt và tiếng Anh (nút VI/EN); tên game giữ
tiếng Anh.

## Game

| Game | Cách chơi | Độ khó |
|---|---|---|
| Cyber Liquid Tubes | Rót nước qua lại cho đến khi mỗi ống chỉ còn một màu. | Dễ, Trung bình, Khó |
| Nut Sort | Chuyển đai ốc 3D giữa các bu lông cho đến khi mỗi bu lông chỉ còn một màu. | Dễ, Trung bình, Khó |
| Neon Runner | Chạy vô tận: nhảy và cúi để né drone, cột, cổng laser, đường hầm và cối xay laser. | Dễ, Trung bình, Khó |
| Rat Smash | Đập chuột khi chúng ngóc đầu khỏi lỗ. Chuột vàng được nhiều điểm, bom bị trừ điểm. | Dễ, Trung bình, Khó |
| Jigsaw | Ghép lại ảnh của chủ phòng từ 25 mảnh. Mảnh khớp nhau sẽ tự dính lại. | Một mức |
| Neon Bumpers | Cả phòng trên một sàn đấu co dần. Húc người khác văng ra ngoài và né bom. | Dễ, Trung bình, Khó |
| Block Drop | Xếp khối rơi, xoá hàng để đạt điểm mục tiêu trước người khác. | Dễ, Trung bình, Khó |
| Gold Claw | Thả móc đung đưa để kéo vàng và kim cương lên. Ai đủ điểm mục tiêu trước thì thắng. | Một mức |
| Sky Tower | Thả các tấm khối đang trượt để xây tháp 3D, phần thò ra bị cắt mất. Ai đủ số tầng mục tiêu trước thì thắng. | Dễ, Trung bình, Khó |
| Sunset Drift | Đua kart với các bạn thú bông, trên bờ biển hoàng hôn hoặc đường đua ngoài không gian. Drift để lấy tăng tốc, nhặt đồ để cản đối thủ. | Chỉ có Khó |

## Luật chơi

- Mỗi màn chỉ chơi một lần. Nút "Chơi lại" đưa bàn chơi về đầu, nhưng đồng hồ vẫn chạy.
- Có người xong trước thì đồng hồ vẫn chạy đủ: màn kết thúc khi mọi người xong hoặc hết giờ.
- Xếp hạng: ai xong trước đứng trên. Người chưa xong xếp theo phần đã hoàn thành; bằng nhau thì ai đạt sớm hơn đứng
  trước.
- Hết giờ mà chưa xong thì bị loại. Sau mỗi màn, những người cuối bảng cũng bị loại để chung kết còn 3 người, hoặc
  đúng số người nhận giải mà chủ phòng chọn.
- Neon Runner: ở các màn trước chung kết, chạy một mạch không ngã đến đích; ngã thì chạy lại từ đầu. Chung kết chỉ có
  một mạng, người trụ lại cuối cùng vô địch.
- Rat Smash: đập trúng chuột +1, đập trượt −1, điểm không xuống dưới 0. Từ độ Trung bình có chuột vàng (+3, thụt xuống
  nhanh gấp đôi) và bom (−3); ở độ Khó một quả bom có thể kích nổ các quả bom bên cạnh. Đủ điểm mục tiêu là về đích, kể
  cả ở chung kết. Chủ phòng đặt điểm mục tiêu, để trống thì game lấy 60% số chuột thường xuất hiện trong màn.
- Jigsaw: chủ phòng tải ảnh lên cho từng màn (không tải thì dùng ảnh mẫu). Kéo mảnh từ khay lên khung; không xoay mảnh.
- Neon Bumpers: rơi khỏi sàn là hết màn. Bom rơi xuống suốt trận, độ Khó có thêm bom hút kéo người chơi lại gần cho đến
  khi nổ. Chỉ có lướt mới thoát ra được.
- Block Drop: ai đủ điểm mục tiêu trước thì về đích, kể cả ở chung kết. Xoá 1, 2, 3, 4 hàng cùng lúc được 1, 3, 5, 8
  điểm. Khối chạm đỉnh là hết màn, ai chạm đỉnh sớm nhất xếp cuối. Tốc độ rơi tuỳ độ khó và cố định suốt màn.
- Gold Claw: mọi người đào trên cùng một bãi, vật phẩm xuất hiện rồi biến mất theo thời gian. Vàng nhỏ 2 điểm, vàng to
  6 (kéo chậm), kim cương 8, chuột ôm kim cương 10, đá 0. Rương bí ẩn ra trang sức (+15) hoặc đầu lâu (−5). TNT trừ 5
  điểm, nổ lan sang TNT gần đó và làm dây kéo cực chậm trong 6 giây. Cắt dây để bỏ món đang kéo thì mất 1 điểm. 20 giây
  cuối móc quay nhanh dần. Ai đủ điểm mục tiêu trước thì về đích, kể cả ở chung kết.
- Sky Tower: một tấm khối trượt qua lại trên đỉnh tháp, bấm để thả. Phần thò ra ngoài bị cắt nên khối nhỏ dần, còn thả
  gần như khít thì giữ nguyên cỡ. Trượt hẳn khỏi tháp thì phải xây lại từ đầu, đồng hồ vẫn chạy. Để yên không thả thì
  sau hai lượt qua lại khối tự rơi. Chủ phòng đặt số tầng mục tiêu, để trống thì game tính theo thời gian màn.
  Chủ phòng chọn map cho từng màn: bờ biển hoặc không gian. Ngoài không gian trọng lực nhẹ hơn, dốc nhảy đưa xe bay qua
  khe hở, ra khỏi đường là xe trôi đi; 2 s sau xe hồi sinh lùi lại một đoạn. Map này có đồ riêng (dịch chuyển, nhảy
  phản lực, tia băng, hố đen, sóng xung kích) và chướng ngại riêng: mảnh thiên thạch, cánh tay vệ tinh quét ngang và
  mưa thiên thạch. Nếu chủ
  phòng không đặt mục tiêu, chung kết chỉ có một mạng: tháp cao hơn xếp trên, cao bằng nhau thì ai trụ lâu hơn xếp
  trên. Khi chỉ còn một người, vòng kết thúc ngay lúc tháp người đó cao nhất.
  Tháp càng cao khối trượt càng nhanh; ở độ Khó tốc độ còn đổi theo từng tầng.
- Sunset Drift: mỗi màn có một đường đua mới sinh từ seed. Xe tự tăng ga; lái bằng ←/→, phanh bằng ↓, giữ Shift qua cua
  để nạp tăng tốc, thả ra là xe vọt đi. Hộp đồ cho tăng tốc, khiên, tên lửa (bay vào người chạy ngay trước) hoặc vết
  dầu thả lại phía sau. Đâm thùng gỗ hay thùng lăn là xe xoay vòng, trừ khi có khiên đỡ; xe đang tăng tốc thì húc vỡ
  thùng gỗ. Xe người khác là bóng mờ, chạy xuyên qua được, nhưng tên lửa và vết dầu của họ vẫn trúng bạn. Ai chạy đủ
  số vòng trước thì thắng, chung kết cũng vậy. Chủ phòng đặt số vòng, để trống thì game tính theo thời gian màn.
  Chủ phòng chọn map cho từng màn: bờ biển hoặc không gian. Ngoài không gian trọng lực nhẹ hơn, dốc hất xe bay qua các
  khe hở, và ra khỏi đường đua (kể cả bay chệch khỏi dốc) là xe trôi ra không gian; 2 giây sau xe quay lại, lùi về phía
  sau một đoạn. Map không gian có đồ riêng (dịch chuyển, nhảy phản lực, tia băng, hố đen, sóng xung kích) và chướng ngại
  riêng: mảnh thiên thạch, cánh tay vệ tinh quét ngang đường và thiên thạch rơi. Cả hai map còn có item Đổi chỗ, người
  dẫn đầu không bao giờ nhận được: xe bạn bay vào cổng dịch chuyển 2 giây rồi hiện ra ở chỗ người ngay phía trước, còn
  họ về chỗ của bạn. Người đó được báo trước 2 giây và chặn được bằng khiên; nếu bạn trúng tên lửa trong 2 giây đó thì
  lượt đổi chỗ bị huỷ. Mỗi cuộc đua, các con vật được chia lại cho người chơi theo thứ tự mới.
- Người đã bị loại hoặc đã xong màn có thể xem trực tiếp người khác chơi; bấm vào tên trong bảng xếp hạng để đổi người.
  Hình chậm khoảng nửa giây. Ở Rat Smash và Jigsaw thấy cả chuột của người chơi, ở hai game xếp màu thấy ống hoặc bu
  lông họ đang nhấc lên.

## Công nghệ

- TypeScript cho toàn bộ dự án, Vite để build client, Vitest để kiểm thử.
- Đồ hoạ: PixiJS (WebGL) cho Cyber Liquid Tubes và Rat Smash, Three.js cho Nut Sort, Sky Tower và Sunset Drift, Canvas 2D API cho Neon Runner,
  Neon Bumpers, Block Drop, Gold Claw và các mảnh Jigsaw. GSAP làm hiệu ứng chuyển động cho Rat Smash.
- Server: Node.js với Fastify, `@fastify/websocket` cho các phòng và `@fastify/static` để phục vụ bản build.
- Server quản lý cả giải: chọn seed cho từng màn, giữ đồng hồ, chạy lại nước đi hoặc thao tác của từng người để kiểm
  tra, rồi xếp hạng và loại. Đề puzzle sinh ra từ seed, còn các game tính giờ là mô phỏng tất định, nên server và trình
  duyệt cho cùng một kết quả từ cùng một chuỗi thao tác.
- Game của mỗi màn chạy trong một iframe cùng origin và trao đổi với trang arena qua `postMessage`.
- API trình duyệt: WebSocket, Web Audio (hiệu ứng âm thanh và nhạc nền), `localStorage` (danh tính người chơi và ngôn
  ngữ), Canvas và WebGL.
- Playwright điều khiển Edge cho các bài kiểm thử end-to-end.

## Thêm game mới

Muốn làm game mới cho Arena thì đọc [docs/ADDING_A_GAME.md](docs/ADDING_A_GAME.md): cấu trúc một game, cách game
trao đổi với Arena, cách viết test và những gì cần để chạy được trong Discord.
