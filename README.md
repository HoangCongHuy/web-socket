# Game server

Máy chủ WebSocket dùng chung cho các trò chơi nhiều người (hiện phục vụ trang Tết 2027, dự án `tet2027`). Đây là dự án riêng, không phụ thuộc mã nguồn trang web. Viết bằng Node.js (thư viện `ws`),
một tiến trình, phòng chơi giữ trong RAM, không lưu gì xuống đĩa.

- **Lõi** (`src/core/`, `src/server.js`): kết nối, phòng chơi, ghép phòng, phòng chờ, đồng hồ, kết quả. Không biết gì về game.
- **Mỗi game là một mô-đun** trong `src/games/`, khai báo ở `src/games/index.js`. Địa chỉ socket là `/ws/<id game>`.
- Hiện có: `cho-bo-ve-que` (đua xe chở bồ về quê), `keo-co` (kéo co Đội Đào với Đội Mai), `lia-lon` (lia dép đổ lon, 4 đứa một sân).

## Chạy

Cần Node.js 22+.

```sh
npm install
npm start          # ws://127.0.0.1:8020/ws/cho-bo-ve-que, kiểm tra sống: http://127.0.0.1:8020/up
npm run dev        # tự khởi động lại khi sửa code
npm test
```

Trang game chạy ở `localhost`/`127.0.0.1` tự nối tới `ws://<host>:8020`; ở tên miền thật nó nối tới
`wss://<tên miền>/ws/cho-bo-ve-que` (nginx chuyển tiếp). Khi phát triển có thể đổi bằng `?ws=ws://...` trên URL trang game.

| Biến môi trường | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT` | `8020` | Cổng lắng nghe |
| `HOST` | `127.0.0.1` | Địa chỉ lắng nghe (trong Docker là `0.0.0.0`) |
| `ALLOWED_ORIGINS` | rỗng (cho mọi nguồn) | Danh sách `Origin` được phép, cách nhau bằng dấu phẩy. **Production phải đặt**, ví dụ `https://tet2027.site` |
| `MAX_CONNECTIONS` | `500` | Số kết nối tối đa |
| `CHO_BO_TRACK` | `tracks/cho-bo-ve-que.json` | File đường đua của game đua xe |

## Triển khai

```sh
docker compose up -d --build
```

Container chỉ mở cổng trên `127.0.0.1:8020`. nginx chuyển tiếp `/ws/` tới đó: xem khối `location /ws/` trong
`deploy/nginx/tet2027.site.conf` của dự án `tet2027`. Nếu dùng Cloudflare, bật WebSockets trong mục Network.

`tracks/cho-bo-ve-que.json` là bản sao của `public/games/cho-bo-ve-que/track.json` bên dự án `tet2027`. Hai file phải
giống nhau, nếu không đèn và vạch đích lệch nhau giữa trình duyệt và server. Sau khi sửa đường đua bên trang web, chạy
`npm run sync-track` (mặc định tìm `../tet2027`, đổi bằng `TET2027_DIR`) rồi dựng lại image.

Tương tự, `src/games/keo-co/sim.js` (luật kéo co) là bản sao của `public/games/keo-co/sim.js` bên `tet2027`: trình duyệt
chạy file đó khi chơi với máy, server chạy bản sao khi chơi online. Sửa luật thì sửa bên trang web, chạy
`npm run sync-keo-co` rồi dựng lại image; `npm test` báo lỗi khi hai file khác nhau. `src/games/lia-lon/sim.js` và
`config.js` cũng vậy, với `npm run sync-lia-lon`.

## Giao thức chung

Mỗi tin nhắn là một đối tượng JSON, trường `t` là loại tin. Tối đa 2 KB một tin và 60 tin mỗi giây.

| Hướng | Tin | Ý nghĩa |
| --- | --- | --- |
| → server | `{ t:'join', name, room?, profile? }` | Vào phòng chờ. Có `room` thì vào phòng riêng mang khóa đó (lấy từ link mời), không có thì được ghép vào một phòng chung đang mở. `profile` là phần riêng của game |
| → server | `{ t:'go' }` | Xuất phát luôn, không chờ hết giờ phòng chờ. Phòng riêng của game có `hostStarts` chỉ nhận từ chủ phòng |
| → server | `{ t:'leave' }` | Rời phòng, giữ kết nối |
| → server | `{ t:'ping', c }` | Đồng bộ đồng hồ; server trả `{ t:'pong', c, now }` |
| ← server | `{ t:'welcome', id, game }` | Ngay khi nối |
| ← server | `{ t:'lobby', room, private, players, host, busy, in, max }` | Mỗi khi phòng chờ thay đổi; `host` là id chủ phòng; `busy`: trận trước của phòng riêng này còn đang chạy; `in` là số giây còn lại, `null` là đang chờ chủ phòng bấm bắt đầu |
| ← server | `{ t:'start', at, players, you, ... }` | Bắt đầu; `at` là giờ server (ms) ứng với thời điểm 0 của game |
| ← server | `{ t:'left', id }` | Có người rời giữa chừng |
| ← server | `{ t:'result', ... }` | Phòng kết thúc; muốn chơi tiếp thì `join` lại |
| ← server | `{ t:'error', code, message }` | |

Mọi tin khác được chuyển cho mô-đun game của phòng.

Vòng đời một phòng: người đầu tiên vào thì bắt đầu đếm `lobbySeconds`; phòng đầy thì còn 3 giây; hết giờ
(hoặc có người bấm `go`) thì gửi `start`, đếm ngược `countdownMs` rồi game chạy; game báo xong thì gửi `result` và đóng phòng.
Game đặt `hostStarts: true` (hiện là `lia-lon`) thì phòng riêng không đếm giờ, kể cả khi đầy: chỉ chủ phòng bấm `go` mới bắt đầu.
Chủ phòng là người vào đầu tiên, rời đi thì tới người vào kế tiếp; đấu lại cùng phòng thì chủ cũ vẫn là chủ. Gửi lại `join` với
cùng khóa phòng khi đang chờ chỉ đổi tên và `profile`, không mất chỗ.

## Thêm một game mới

Tạo `src/games/<id>.js` rồi thêm vào `src/games/index.js`:

```js
export default {
  id: 'o-an-quan',
  minPlayers: 2, maxPlayers: 8,
  lobbySeconds: 15,        // từ lúc người đầu tiên vào đến lúc bắt đầu
  hostStarts: true,        // tùy chọn: phòng riêng chờ chủ phòng bấm bắt đầu, không đếm giờ
  uniqueNames: true,       // tùy chọn: trong phòng không ai trùng tên (huy, huy 2), chưa đặt tên thì là Khách 1, Khách 2…
  countdownMs: 3000,       // từ tin 'start' đến thời điểm 0 của game
  tickHz: 15,
  profile(raw) { return { team: raw?.team === 'b' ? 'b' : 'a' }; },   // làm sạch dữ liệu người chơi gửi lên
  create(room) {           // mỗi phòng một bản, tạo lúc bắt đầu
    return {
      start() { return {}; },                  // trường thêm cho tin 'start'
      message(player, msg) {},                 // tin nhắn riêng của game
      leave(player) {},
      tick(t) {},                              // t: giây của game (âm trong lúc đếm ngược)
      over(t) { return false; },
      result(t) { return {}; },                // trường cho tin 'result'
    };
  },
};
```

Trong mô-đun: `room.players` (mỗi người có `id`, `name`, `profile`, `send(msg)`), `room.time()`,
`room.broadcast(msg, except?)`. Mọi thứ người chơi gửi lên đều phải kiểm tra (xem `num`, `cleanName` trong
`src/core/protocol.js`); lỗi ném ra trong mô-đun chỉ đóng phòng đó, không làm sập server.

## Đua xe `cho-bo-ve-que`

Mỗi trình duyệt tự mô phỏng xe của mình và báo vị trí khoảng 12 lần mỗi giây. Server giữ những thứ không thể
giao cho trình duyệt: đồng hồ, đèn, ai vượt đèn đỏ (phạt nguội chỉ lộ ở bảng kết quả), ai về đích lúc nào, và
bảng xếp hạng. Không có bot: vào phòng một mình thì đua một mình. Tối đa 8 xe một phòng.

| Hướng | Tin | Ý nghĩa |
| --- | --- | --- |
| → server | `join.profile = { bo, bike, color }` | Tên bồ, loại xe (`ga`/`so`/`con`), màu xe |
| → server | `{ t:'pos', s, d, v, h, y, hp, cut, fall }` | Vị trí dọc đường, lệch ngang, tốc độ, hướng, độ cao, ❤️ còn lại, đang đi đường tắt, đang ngã |
| → server | `{ t:'honk' }` | Bấm còi |
| ← server | `start: { seed, offsets, slots }` | Hạt giống xe cộ, pha của từng đèn, vị trí xuất phát |
| ← server | `{ t:'snap', at, r:[[id, s, d, v, h, y, flags]] }` | 12 lần mỗi giây; `flags`: 1 đang ngã, 2 đã về đích |
| ← server | `{ t:'honk', id }` | |
| ← server | `result: { rows:[{ id, name, bo, time, dnf, fines, hp, total }] }` | Xếp từ nhất đến bét |

Luật server áp dụng (`RULES` trong `src/games/cho-bo-ve-que.js`):

- Một báo cáo nhảy quá xa so với tốc độ tối đa (40 m/s) bị bỏ qua; về đích trước 45 giây không được tính.
- Vượt vạch khi đèn đỏ bị phạt, tính theo lúc qua vạch chứ không theo lúc tin tới. Đi đường tắt thì không bị phạt
  ở đèn mà đường tắt đó vòng qua.
- Cuộc đua kết thúc khi mọi xe đã về, hoặc 60 giây sau xe đầu tiên, hoặc sau 8 phút. Xe chưa về ghi "chưa về đích".
- ❤️ do trình duyệt báo (server chỉ giới hạn 0–100), nên người chơi sửa code vẫn gian lận được phần này.

## Kéo co `keo-co`

Đội Đào (`a`, kéo khăn về phía −x) đấu Đội Mai (`b`). Server chơi cả trận: trình duyệt chỉ gửi lần bấm, mọi thứ còn lại
(lực kéo, nhịp trống, thể lực, bùa, máy kéo thay, thắng thua, danh hiệu) nằm trong `src/games/keo-co/sim.js`. Mỗi đội
3–4 người; thiếu người thì máy (id âm) vào thay, kể cả khi có người rời giữa trận. Vào phòng một mình vẫn chơi được.

| Hướng | Tin | Ý nghĩa |
| --- | --- | --- |
| → server | `join.profile = { team }` | `'a'`, `'b'`, hoặc `''` để server xếp. Đội đã đủ 4 thì sang đội kia |
| → server | `{ t:'pull', at }` | Một lần kéo; `at` là giờ game (giây) lúc bấm theo đồng hồ đã đồng bộ, server chỉ nhận lùi tối đa 0,35 giây |
| → server | `{ t:'cast' }` | Tung bùa khi đã nạp đầy |
| → server | `{ t:'emo', e }` | Biểu cảm trên đầu (0–3), tối đa một cái mỗi 1,2 giây |
| ← server | `start: { team:[{ id, name, team, bot, slot }] }` | Đội hình hai bên, kể cả máy; `slot` 0 đứng gần khăn nhất |
| ← server | `{ t:'snap', at, x, s, p, fx, ev }` | 20 lần mỗi giây: vị trí khăn (m), chuỗi "đồng lòng" của hai đội, từng người `[id, lực×10, thể lực %, bùa %, chuỗi chuẩn, bùa đang cầm, số lần kéo mod 256, lần kéo gần nhất + 1]`, bùa đang hiệu lực `[bùa, đội, người tung, giây còn lại]`, sự kiện (`cast`, `sync`, `emo`, `end`) |
| ← server | `result: { winner, x, time, rows:[{ id, name, team, bot, pulls, perfect, best, casts, work, title }] }` | `winner` rỗng là hoà; `rows` xếp theo công sức |

Luật chính (`RULES`, `SKILLS` trong `sim.js`):

- Trống điểm mỗi 0,64 giây. Kéo lệch nhịp dưới 0,1 giây là "chuẩn" (mạnh gấp 6 lần kéo trật, rẻ thể lực, nạp bùa, cộng
  dồn tới gấp đôi), dưới 0,2 giây là "được"; mỗi nhịp chỉ tính một lần kéo tốt. Hai lần kéo cách nhau dưới 60 ms bị bỏ.
- Cả đội cùng chuẩn hai nhịp liền thì dây giật thêm 0,25 m ("đồng lòng").
- Bùa: trâu thần (kéo hộ 4 giây), đóng băng và vỏ chuối (đội kia hết kéo), mất trọng lực (đội kia kéo còn 35%),
  khổng lồ (người tung khoẻ gấp đôi), bùa lú (đội kia kéo ngược). Đội đang thua nạp bùa nhanh hơn.
- Khăn qua vạch 5 m là thắng; hết 70 giây thì khăn ở bên nào bên đó thắng. 15 giây cuối mọi lần kéo mạnh gấp rưỡi.
- Người chơi tự khai giờ bấm nên sửa code vẫn bấm "chuẩn" mãi được; server chỉ chặn tốc độ bấm và độ lùi giờ.

## Lia lon `lia-lon`

Bốn đứa một sân, thiếu người thì máy chơi thay, vào phòng một mình vẫn chơi được. Server chơi cả trận bằng
`src/games/lia-lon/sim.js` (60 bước mỗi giây): trình duyệt chỉ gửi cần điều khiển và nút bấm, nên không tự khai được vị
trí, điểm hay cú ném. Một trận thắng 2 hiệp (`online_wins` trong `config.js`), mỗi hiệp 75 giây.

| Hướng | Tin | Ý nghĩa |
| --- | --- | --- |
| → server | `join.profile = { kid }` | Chọn đứa nào: 0 Tèo, 1 Bi, 2 Tí, 3 Lan, `-1` ai cũng được. Trùng thì người vào trước được, người sau nhận đứa còn trống |
| → server | `{ t:'in', n, x, y, a }` | 30 lần mỗi giây: cần điều khiển (−1..1 mỗi chiều) và nút (0/1). Mỗi tin dùng cho 2 bước; `n` tăng dần từ 1 |
| ← server | `start: { kids:[{ id, name, bot }], wins }` | Ai chơi đứa nào (theo thứ tự 0–3); máy có id âm |
| ← server | `{ t:'snap', at, a, s, c, k, ev }` | 30 lần mỗi giây, khoảng 1 KB. `a`: tin `n` cuối đã dùng của từng đứa (7,5 là mới dùng nửa tin 8); `s`, `c`, `k`: hiệp, lon, bốn đứa, thứ tự ghi ở `packState()` trong `sim.js`; `ev`: tiếng động và chữ bật lên |
| ← server | `result: { winner, rows:[{ id, name, kid, bot, wins, total }] }` | `winner` là số của đứa vô địch; `total` là tổng phạt |

- Trình duyệt chạy trước phần của đứa mình bằng đúng bộ luật này để bấm là chạy ngay, rồi sửa lại theo từng `snap`
  (`mirror.js` bên `tet2027`). Những đứa khác hiện chậm khoảng 75 ms cộng độ trễ mạng.
- Im lặng quá 3 giây (tắt màn hình, rớt mạng) thì máy chơi hộ tới khi có tin lại; rời phòng thì máy chơi thay tới hết trận.
