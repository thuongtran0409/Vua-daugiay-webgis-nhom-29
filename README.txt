BẢN ĐỒ HẠN HÁN PHƯỜNG DẦU GIÂY – PHIÊN BẢN 2
Chạy: bấm đúp "chay_web.bat"  (hoặc: python -m http.server 8000 rồi mở http://localhost:8000)
Không mở trực tiếp index.html. Cần Internet (thư viện, nền bản đồ, ảnh/ghi âm Epicollect).

Thanh công cụ bên phải: Về trung tâm | Các lớp bản đồ (mở/đóng bảng) | In bản đồ | Nguồn (hai tập lệnh Google Earth Engine) | Phóng to / Thu nhỏ | Toàn màn hình.
In bản đồ: chọn khổ giấy, hướng, định dạng (PNG/JPEG/PDF), DPI -> "Tạo bản in". Vùng in là khung nét đứt trên bản đồ.
Ảnh in lấy từ khung nhìn hiện tại: phóng to bản đồ trước khi in để ảnh nét hơn.

Cập nhật điểm thực địa: lưu bản xuất Epicollect vào data/form-1__nhom-29.csv ở dạng CSV
UTF-8 có BOM, phân cách bằng dấu phẩy, rồi chạy các bước tái tạo bên dưới.
Cập nhật raster: thay data/<LỚP>/<năm>.tif (CLASS, CLASS_CHN, CLASS_CLN, TVDI, LST, NDVI) và data/thong_ke.json.

Hiệu chỉnh vị trí hiển thị theo file chia mẫu:
  Cần Python và các gói rasterio, openpyxl, shapely.
  Chạy thử: python tools/hieu_chinh_toa_do.py data/chia_mau_DAGIS.xlsx
  Áp dụng: python tools/hieu_chinh_toa_do.py data/chia_mau_DAGIS.xlsx --apply
Chỉ điểm đã có GPS nằm ngoài mặt nạ đúng nhóm được đưa về mẫu thiết kế cùng nhóm gần nhất.
Đây là tọa độ tham chiếu để hiển thị, không phải GPS đã xác minh hay xác nhận ghép mẫu.
GPS của điểm được hiệu chỉnh lưu trong toa_do_goc. Khi áp dụng, công cụ tạo bản sao
data/thuc_dia_truoc_hieu_chinh.json và báo cáo data/bao_cao_hieu_chinh_toa_do.csv tại máy chạy.
Công cụ giữ nguyên các điểm thiếu GPS và các vị trí đã được đánh dấu ước tính trong CSV.

Bổ sung tọa độ ước tính vào CSV (gồm cả mẫu thiếu GPS):
  Chạy thử: python tools/bo_sung_toa_do_csv.py data/form-1__nhom-29.csv data/chia_mau_DAGIS.xlsx
  Áp dụng: python tools/bo_sung_toa_do_csv.py data/form-1__nhom-29.csv data/chia_mau_DAGIS.xlsx --apply
  Sau đó tạo dữ liệu web: python tools/tao_du_lieu_thuc_dia.py data/form-1__nhom-29.csv
File CSV được thêm các cột toa_do_nguon, toa_do_phuong_phap, gps_goc_* và mẫu tham chiếu.
Bản sao CSV và báo cáo tạo tại máy chạy: data/form-1__nhom-29_gps_goc.csv và data/bao_cao_toa_do_csv.csv.
Phiếu không tiếp cận tâm mẫu mà biết chỗ đứng: thêm ec5_uuid,lat,lon,nguon vào data/vi_tri_dung.csv.
Công cụ suy ra tâm mẫu từ chỗ đứng + góc phương vị (cột 8) + khoảng cách (cột 9), ghi nhãn suy_ra.
Chỗ đứng hiện có lấy từ GPS trong EXIF ảnh Epicollect, coi nơi chụp là nơi đứng.
Không coi tọa độ ước tính là GPS thực đo. Mẫu thiếu GPS được phân bổ ở vị trí thiết kế
chưa dùng cùng nhóm, ưu tiên phân công khi có; đây không xác nhận vị trí đã khảo sát.
Khi bản xuất mới lặp lại tọa độ ước tính, giữ các cột nguồn của phiếu có cùng UUID và tọa độ.
Các trường gốc của bản xuất được giữ trong CSV. Dữ liệu web giữ nhãn ước tính và chỉ hiển thị
độ chính xác GPS cho vị trí GPS tương ứng.

Tái tạo dữ liệu từ các tệp đã lưu trong repository:
  python -m pip install -r tools/requirements.txt
  python tools/bo_sung_toa_do_csv.py data/form-1__nhom-29.csv data/chia_mau_DAGIS.xlsx --apply
  python tools/tao_du_lieu_thuc_dia.py data/form-1__nhom-29.csv
  python tools/hieu_chinh_toa_do.py data/chia_mau_DAGIS.xlsx --apply
  python -m unittest discover -s tools -p 'test_*.py'
CSV khảo sát và Excel chia mẫu nằm trong data/. Git bỏ qua các bản sao và báo cáo do công cụ tạo.
Bộ hiện tại có 80 phiếu, gồm 29 vị trí GPS gốc, 6 vị trí suy ra từ góc/khoảng cách và 45 vị trí ước tính có nhãn nguồn.
20 phiếu có GPS lệch khỏi mặt nạ được gán về mẫu thiết kế gần nhất. Cột 6, 8 và 9 của các phiếu này được xác định khi xử lý dữ liệu theo khoảng cách từ GPS gốc đến tâm mẫu, không phải ghi tại thực địa.

Lớp gộp cây hàng năm và lâu năm: sau khi thay raster nguồn, chạy python tools/gop_mat_na_cay.py để cập nhật data/CLASS_CROPS/ và nhóm CROPS trong data/thong_ke.json.

Ghi âm bổ sung từ Drive nằm trong data/ghi_am/. manifest.json lưu tên gốc, Drive ID,
SHA-256 và STT đối chiếu với sheet Đức/Hoan trong chia_mau_DAGIS.xlsx.
Ba ghi âm gắn với mẫu thiết kế 32, 85 (Đức) và 64 (Hoan). Popup điểm thực địa
hiển thị thêm ghi âm khi đang tham chiếu STT đó; không thay liên kết ghi âm gốc
trong CSV/JSON khảo sát và không dùng số “mẫu” trong tên file làm số phiếu.
