# Giao diện WebGIS Dầu Giây

## Mục tiêu

Theo dõi hạn hán tháng 3 giai đoạn 2016–2025, so sánh số liệu và kiểm tra điểm thực địa. Người dùng yêu cầu giao diện phù hợp công cụ bản đồ, bớt trang trí và bớt cảm giác giao diện do AI tạo.

## Bố cục đã chọn

- Máy tính: đầu trang 52 px, bảng thông tin bên trái 320 px, thanh năm 64 px sát đáy. Bản đồ có vùng hiển thị riêng, không nằm dưới bảng số liệu.
- Điện thoại: đầu trang 64 px, bản đồ ở trên, bảng thông tin có thể thu gọn phía dưới, thanh năm 72 px sát đáy.
- Bảng lớp mở bên phải. Khi chiều rộng không quá 1100 px, chú giải chuyển vào chính bảng lớp để không che số liệu.
- Chú giải trên điện thoại mặc định thu gọn và có nút mở.

## Hình thức

- Nền trắng đặc, đường phân cách mảnh, góc nhỏ 2–3 px. Không dùng thẻ nổi bo góc lớn hoặc nền trong suốt.
- Số TVDI, LST, NDVI là một hàng số liệu chung, không chia thành ba card.
- Tab dùng gạch chân. Nhãn và tiêu đề ngắn, chữ thường. Không thêm khẩu hiệu, logo trang trí, badge nguồn dữ liệu hoặc card chỉ để lấp chỗ trống.
- Font giữ hệ Segoe UI / Roboto / Arial. Màu xanh lá hiện có dùng cho hành động và lựa chọn; số liệu dùng màu chữ chính.
- Màu phân cấp hạn và điểm thực địa là dữ liệu chuyên môn, giữ nguyên.
- Không có dark mode. Không thêm thư viện UI cho các thay đổi hình thức.

## Thành phần và chức năng

HTML/CSS/JavaScript thuần và Leaflet trong `index.html`. Token bố cục ở `:root`: `--sidebar`, `--header`, `--timeline`; màu ở cùng khối; font tại `html,body`.

Giữ khả năng điều khiển bằng bàn phím và vòng focus hiện có. Vùng bấm điểm thực địa 32 × 32 px; biểu tượng 18 × 18 px.

Khi tải lớp lỗi, thông báo phân biệt năm/lớp đang hiển thị và năm số liệu được chọn. Khi thay đổi vùng bản đồ, kiểm tra lại khung in và thao tác thu gọn/toàn màn hình.

Bảng và bản đồ đọc từ `data/`. Bộ khảo sát có 80 phiếu: 29 vị trí giữ GPS gốc, 51 vị trí được ước tính theo mẫu thiết kế. Giữ nguồn tọa độ trong CSV/JSON; không coi vị trí ước tính là GPS thực đo. Không thay ảnh, ngày khảo sát hay đánh giá phân loại.

Mục Điểm thực địa có hai ô tick Cây hàng năm và Cây lâu năm, mặc định chọn cả hai. Bộ lọc nhóm cây kết hợp với bộ lọc đánh giá và mặt nạ đang xem. Tắt Điểm thực địa giữ lại lựa chọn nhóm cho lần bật sau.

Lớp “Phân cấp hạn – cả cây hàng năm và lâu năm (ổn định)” gộp pixel hợp lệ của CLASS_CHN và CLASS_CLN cho từng năm. Bảng số liệu vùng gộp tính trực tiếp từ raster; chú giải có lựa chọn Cả hai. Tạo lại lớp và số liệu bằng `python tools/gop_mat_na_cay.py` sau khi thay raster nguồn.

Ghi âm bổ sung lưu cùng web tại `data/ghi_am/`, đối chiếu STT theo sheet Đức và Hoan. Popup mẫu thiết kế và điểm thực địa đang tham chiếu STT đó hiển thị trình nghe kèm nhãn “Ghi âm mẫu thiết kế #…”. Giữ riêng ghi âm gốc của phiếu khảo sát; không suy ra số phiếu từ số mẫu trong tên file. Trình nghe có nhãn hỗ trợ tiếp cận và liên kết mở file.

Phần nghe bổ sung đặt ở đầu popup. Chiều cao và vùng tự dịch bản đồ của popup mẫu được tính lại khi mở, chừa bảng thông tin phía dưới và chú giải thu gọn trên điện thoại.
