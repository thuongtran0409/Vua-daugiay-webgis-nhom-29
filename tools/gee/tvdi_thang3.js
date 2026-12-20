// Nguồn: https://code.earthengine.google.com/9bd896f5a894d4e337d3f5debb668b3e
// =====================================================================
// NDVI - LST - TVDI THÁNG 3 (2016-2025), XÃ DẦU GIÂY
// BƯỚC 1 : đủ 10 năm, chỉ ảnh tháng 3, ảnh chính L8/L9, ảnh bổ sung + nội suy có đánh dấu (mục 1-9).
// BƯỚC 2 (mục 11): MẶT NẠ ĐẤT NÔNG NGHIỆP bằng Dynamic World (GOOGLE/DYNAMICWORLD/V1, 10 m):
//   - CÂY HÀNG NĂM (CHN) = lớp "crops";  CÂY LÂU NĂM (CLN) = lớp "trees" 
// THANG BẬC XỬ LÝ CHO MỖI NĂM (mỗi bước chỉ chạy khi bước trước chưa phủ kín xã):
//  1. ẢNH CHÍNH = ảnh tháng 3 (Landsat 8/9) có nhiều pixel sạch nhất, gần giữa tháng. Tam giác Ts-NDVI và TVDI
//     tính từ ảnh này (đúng bài báo).
//  2. ẢNH BỔ SUNG = các ảnh còn lại của tháng 3 (L8/L9 trước, L7 sau) lấp vào pixel mây/sọc của ảnh chính,
//     chuẩn hóa theo ảnh chính trên vùng chồng lấn.
//  3. (TÙY CHỌN, mặc định TẮT) EXTEND_DAYS > 0: cho phép ảnh ngoài tháng 3 CHỈ để lấp lỗ cuối cùng.
//  4. NỘI SUY không gian (trung vị lân cận, SPATIAL_FILL_STEPS) cho các lỗ còn sót.
//  Raster SOURCE ghi nguồn từng pixel: 1 = ảnh chính, 2.. = ảnh bổ sung, 99 = nội suy, 0 = thiếu.
//
// LST : nhiệt độ sáng từ band nhiệt TOA, Ts = K2/ln(K1/L+1) (°C).
// =====================================================================

// ---------- 0. THAM SỐ ----------
var ranhgioi = 'projects/giaidoananh/assets/Ranh_DauGiay';   // ranh xã, WGS84
var THANG = 3;
var NAM = ['2016', '2017', '2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025'];

// Chọn ảnh
var PATH = 124, ROW = 52;
var USE_LANDSAT7 = true;      // thêm ảnh Landsat 7 ETM+ (sọc SLC-off, giờ bay sớm hơn) làm ảnh bổ sung, KHÔNG BAO GIỜ làm ảnh chính
var L7_PENALTY = 500;         // cộng vào điểm của ảnh L7 để luôn xếp sau mọi ảnh L8/L9 của cùng tháng
var EXTEND_DAYS = 0;          // 0 = CHỈ tháng THANG. >0 = cho phép ảnh ngoài tháng làm lớp lấp CUỐI CÙNG (ghi cờ anh_ngoai_thang)
var DAY_PENALTY = 0.3;        // điểm ảnh = % pixel KHÔNG sạch trong xã + DAY_PENALTY x số ngày lệch giữa tháng (+ L7_PENALTY nếu là L7)
var MAX_SCENES = 6;           // tối đa số ảnh dùng cho 1 năm
var COVER_TARGET = 99.5;      // % xã đã có dữ liệu thật thì dừng bổ sung ảnh
var MIN_BINS = 6;             // ảnh dùng được phải có >= số khoảng NDVI đủ pixel để dựng cạnh khô
var MIN_R2 = 0.6;             // ... và hồi quy cạnh khô phải dốc xuống với R2 >= giá trị này
var PRIMARY_MAX_R = -0.4;     // cổng chất lượng: r(LST,NDVI) trên pixel của ảnh CHÍNH phải <= giá trị này
var FILL_MAX_R = -0.5;        // ... của ảnh BỔ SUNG (chặt hơn, vì ảnh nhiễu sẽ tạo đường nối)
var MIN_OVERLAP_PX = 2000;    // vùng chồng lấn tối thiểu để chuẩn hóa ảnh bổ sung theo ảnh chính (2000 pixel = 180 ha)

// Mặt nạ mây và mặt nước
var BLUE_MAX = 0.25;          // chỉ coi là mây sáng nếu Blue > ngưỡng này VÀ NDVI < BRIGHT_NDVI_MAX
var BRIGHT_NDVI_MAX = 0.3;
var CLOUD_DILATE_PX = 1;      // nở vùng mây/bóng mây của ảnh chính (pixel)
var FILL_CLOUD_DILATE_PX = 2; // nở vùng mây của ảnh bổ sung: thận trọng hơn vì dùng để lấp lỗ
var WATER_MNDWI = 0.1;        // nước: MNDWI > ngưỡng và NDVI < 0.2
var WATER_TVDI = 'wet';       // 'wet' = TVDI = 0 (ẩm ướt) trên mặt nước; 'mask' = để NoData
var FILL_SMALL_HOLES = true;  // lấp lỗ nhỏ trong từng ảnh bằng trung vị lân cận
var FILL_RADIUS = 2;          // pixel (2 = 60 m)
var SPATIAL_FILL_STEPS = [2, 4, 8, 16, 32];   // nội suy lỗ còn sót, bán kính cộng dồn (pixel); [] = không nội suy
var SRC_SPATIAL = 99;         // mã nguồn của pixel nội suy

// LST
var LST_METHOD = 'BT';        // 'BT' = nhiệt độ sáng TOA ; 'ST' = ST_B10 Level 2
var LST_VALID = [10, 60];     // °C
var LST_VIS = [22, 36];
var LST_ELEV_CORR = false;    // true: đưa LST về độ cao tham chiếu, gradient 6.5 °C/km

// Tam giác Ts-NDVI
var BUFFER_KM = 10;           // vùng đệm dựng tam giác (0 = chỉ trong ranh xã)
var NDVI_LO = 0.10, NDVI_HI = 0.90, BIN_W = 0.05, MIN_COUNT = 30;
var DRY_EDGE_PCT = 99;        // 100 = cực đại tuyệt đối như bài báo
var TSMIN_PCT = 5;            // Tsmin = phân vị này của LST trên pixel thực vật ...
var TSMIN_NDVI_MIN = 0.5;     // ... có NDVI >= giá trị này

// DEM (bài báo dùng SRTM 90 m)
var DEM_SOURCE = 'CGIAR/SRTM90_V4';

// Xuất
var EXPORT_LAYERS = ['NDVI', 'LST', 'TVDI', 'TVDI_CLASS', 'SOURCE'];   // thêm 'TVDI_REF' nếu cần
var EXPORT_DEM = true;
var CRS = 'EPSG:32648';       // lưới Landsat (UTM 48N)
var FOLDER = 'GEE_DauGiay_TVDI_v8';

// BƯỚC 2: mặt nạ đất nông nghiệp bằng Dynamic World
var DW_COL = 'GOOGLE/DYNAMICWORLD/V1';
var DW_CHN_CLASSES = [4];     // chỉ số nhãn DW cho CÂY HÀNG NĂM: 4 = crops (thêm 3 = flooded_vegetation nếu muốn tính lúa nước ngập)
var DW_CLN_CLASSES = [1];     // chỉ số nhãn DW cho CÂY LÂU NĂM (xấp xỉ): 1 = trees
var DW_MIN_PROB = 0.4;        // xác suất trung bình năm của lớp thắng phải >= ngưỡng này (loại pixel mơ hồ)
var DW_PURE_FRAC = 0.5;       // pixel 30 m giữ lại khi >= tỷ lệ này diện tích 10 m thuộc nhóm
var DW_STABLE_MIN_YEARS_CLN = 7;  // chế độ 'on_dinh': CLN phải là 'trees' ít nhất từng ấy năm (trên số năm trong NAM)
var DW_STABLE_MIN_YEARS_CHN = 3;  // CHN phải là 'crops' ít nhất từng ấy năm (thấp hơn vì đất cây hàng năm luân canh/bỏ hoá) và chưa là CLN ổn định
var DW_MIN_GROUP_HA = 300;    // nhóm nhỏ hơn ngưỡng này (ha) thì gắn cờ mau_nho: TVDI trung bình kém tin cậy
var DW_RETRY = 2;             // số lần thử lại một phép thống kê Bước 2 khi gặp lỗi tính
var DW_VIEW_MODE = 'on_dinh'; // chế độ mặt nạ khi xem trên bản đồ
var DW_EXPORT_MODE = 'on_dinh';  // chế độ mặt nạ khi xuất raster đã mặt nạ
var DW_EXPORT_BOTH_MODES = false; // true: xuất cả hai chế độ (gấp đôi số task)
var DW_EXPORT_RASTERS = ['TVDI', 'TVDI_CLASS'];   // raster đã mặt nạ xuất cho từng năm và từng nhóm (CHN, CLN)

// SPI-3 tháng 3 từ spi_DauGiay_1981_2025.csv (chỉ đúng khi THANG = 3)
var SPI3 = {2016: -0.641, 2017: 1.247, 2018: -0.231, 2019: 0.698, 2020: -0.454,
            2021: -0.151, 2022: 2.806, 2023: 0.498, 2024: -0.415, 2025: 0.229};

var aoi = ee.FeatureCollection(ranhgioi).geometry();
var fitRegion = BUFFER_KM > 0 ? aoi.bounds().buffer(BUFFER_KM * 1000) : aoi;
Map.centerObject(aoi, 12);

// ---------- 1. KHO ẢNH LANDSAT 8/9 (+7): Level 2 (phản xạ) + TOA (nhiệt độ sáng) ----------
function wrsFilter(col) {
  return col.filter(ee.Filter.eq('WRS_PATH', PATH)).filter(ee.Filter.eq('WRS_ROW', ROW)).filterBounds(aoi);
}
function joinToa(l2c, toac) {
  return ee.ImageCollection(ee.Join.saveFirst('toa_image').apply({
    primary: l2c, secondary: toac,
    condition: ee.Filter.equals({leftField: 'system:index', rightField: 'system:index'})
  }));
}
// Landsat 7: đổi tên band về cùng hệ với Landsat 8/9 để dùng chung toàn bộ quy trình
function harmL7(im) {
  var toa = ee.Image(im.get('toa_image')).select(['B6_VCID_1'], ['B10']);
  return im.select(['SR_B1', 'SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B7', 'ST_B6', 'QA_PIXEL'],
                   ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'ST_B10', 'QA_PIXEL'])
           .set('toa_image', toa);
}
var allCol = joinToa(
  wrsFilter(ee.ImageCollection('LANDSAT/LC08/C02/T1_L2').merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))),
  wrsFilter(ee.ImageCollection('LANDSAT/LC08/C02/T1_TOA').merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_TOA'))));
if (USE_LANDSAT7) {
  allCol = allCol.merge(joinToa(
    wrsFilter(ee.ImageCollection('LANDSAT/LE07/C02/T1_L2')),
    wrsFilter(ee.ImageCollection('LANDSAT/LE07/C02/T1_TOA'))).map(harmL7));
}

var BANDS = ['B2_Blue', 'B3_Green', 'B4_Red', 'B5_NIR', 'B6_SWIR1', 'B7_SWIR2'];

// Mặt nạ mây/bóng mây/mây ti; `dil` = số pixel nở thêm quanh vùng mây
function badMask(img, dil) {
  var qa = img.select('QA_PIXEL');
  var flag = qa.bitwiseAnd(1 << 1).neq(0)
    .or(qa.bitwiseAnd(1 << 2).neq(0))
    .or(qa.bitwiseAnd(1 << 3).neq(0))
    .or(qa.bitwiseAnd(1 << 4).neq(0));
  var cloudConf  = qa.rightShift(8).bitwiseAnd(3).gte(2);
  var shadowConf = qa.rightShift(10).bitwiseAnd(3).gte(2);
  var cirrusConf = qa.rightShift(14).bitwiseAnd(3).gte(2);
  var blue = img.select('SR_B2').multiply(0.0000275).add(-0.2);
  var nirQ = img.select('SR_B5').multiply(0.0000275).add(-0.2);
  var redQ = img.select('SR_B4').multiply(0.0000275).add(-0.2);
  var ndviQ = nirQ.subtract(redQ).divide(nirQ.add(redQ));
  var bright = blue.gt(BLUE_MAX).and(ndviQ.lt(BRIGHT_NDVI_MAX));   // mây mỏng QA bỏ sót
  var bad = flag.or(cloudConf).or(shadowConf).or(cirrusConf).or(bright);
  return bad.focalMax({radius: dil, units: 'pixels'});
}

function scaleBands(img) {
  return img.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7'])
    .multiply(0.0000275).add(-0.2).toFloat().rename(BANDS);
}

// LST: 'BT' = nhiệt độ sáng từ TOA (Kelvin -> °C) như công thức (2),(3) của bài báo
//      'ST' = nhiệt độ bề mặt Level 2 (ST_B10 x 0.00341802 + 149.0, Kelvin -> °C)
function lstBands(img) {
  var toa = ee.Image(img.get('toa_image')).select('B10');
  var bt = toa.subtract(273.15).toFloat().updateMask(toa.gt(0));
  var st0 = img.select('ST_B10');
  var st = st0.multiply(0.00341802).add(149.0).subtract(273.15).toFloat().updateMask(st0.gt(0));
  var main = LST_METHOD === 'ST' ? st : bt;
  var alt = LST_METHOD === 'ST' ? bt : st;
  return main.rename('LST').addBands(alt.rename('LST_ALT'));
}

function maskedScaled(img, dil) {
  return scaleBands(img).addBands(lstBands(img)).updateMask(badMask(img, dil).not());
}

// CLOUD_AOI: % pixel bị mây/bóng mây theo QA. CLEAR_AOI: % pixel trong xã có dữ liệu SẠCH THẬT
// (không mây, không sọc SLC-off, không NoData). Dùng CLEAR_AOI để chọn ảnh.
function addCloudAoi(img) {
  var ms = maskedScaled(img, CLOUD_DILATE_PX);
  var valid = ms.select('B5_NIR').mask().and(ms.select('LST').mask());
  var st = ee.Image.cat([badMask(img, CLOUD_DILATE_PX).rename('bad'), valid.rename('valid')]).reduceRegion({
    reducer: ee.Reducer.mean(), geometry: aoi, scale: 30, maxPixels: 1e9
  });
  var isL7 = ee.Algorithms.IsEqual(img.get('SPACECRAFT_ID'), 'LANDSAT_7');
  return img.set({'CLOUD_AOI': ee.Number(st.get('bad')).multiply(100),
                  'CLEAR_AOI': ee.Number(st.get('valid')).multiply(100),
                  'IS_L7': ee.Number(ee.Algorithms.If(isL7, 1, 0)),
                  'DATE_STR': img.date().format('YYYY-MM-dd')});
}

// Các ảnh ứng viên của năm `year`, xếp theo điểm tăng dần. Ảnh ngoài tháng (nếu EXTEND_DAYS > 0) và ảnh L7
// luôn xếp sau ảnh L8/L9 trong tháng.
function candidates(year) {
  var ms = ee.Date.fromYMD(Number(year), THANG, 1);
  var me = ms.advance(1, 'month');
  var center = ms.advance(15, 'day');
  return allCol.filterDate(ms.advance(-EXTEND_DAYS, 'day'), me.advance(EXTEND_DAYS, 'day'))
    .map(addCloudAoi)
    .map(function (im) {
      var off = im.date().difference(center, 'day').abs();
      var inM = im.date().get('month').eq(THANG);
      var score = ee.Number(100).subtract(ee.Number(im.get('CLEAR_AOI'))).add(off.multiply(DAY_PENALTY))
        .add(ee.Number(1).subtract(inM).multiply(1000))
        .add(ee.Number(im.get('IS_L7')).multiply(L7_PENALTY));
      return im.set({'DAY_OFF': off, 'IN_MONTH': inM, 'SCORE': score});
    })
    .sort('SCORE');
}

// ---------- 2. DEM (SRTM) ----------
var dem = ee.Image(DEM_SOURCE).select('elevation').resample('bilinear');
var hRef = ee.Number(dem.reduceRegion({
  reducer: ee.Reducer.mean(), geometry: aoi, scale: 90, maxPixels: 1e9}).values().get(0));
var demStats = null;
dem.reduceRegion({
  reducer: ee.Reducer.minMax().combine(ee.Reducer.mean(), '', true),
  geometry: aoi, scale: 90, maxPixels: 1e9
}).evaluate(function (r) {
  if (r) { demStats = r; print('DEM ' + DEM_SOURCE + ' trong xã (m):', r); refreshMap(); }
});

// ---------- 3. SẢN PHẨM TỪNG ẢNH: NDVI (công thức 1), LST, mặt nước ----------
// Đất (land): NDVI > -0.1 và không phải nước, dùng để dựng tam giác và tính TVDI.
// Nước: giữ NDVI/LST thực trong sản phẩm, TVDI = 0 (hoặc NoData tùy WATER_TVDI).
function sceneProducts(img) {
  var nir = img.select('B5_NIR'), red = img.select('B4_Red');
  var grn = img.select('B3_Green'), sw1 = img.select('B6_SWIR1');
  var ndviRaw = nir.subtract(red).divide(nir.add(red)).rename('NDVI');
  var mndwi = grn.subtract(sw1).divide(grn.add(sw1));
  var lst = img.select('LST'), alt = img.select('LST_ALT');
  if (LST_ELEV_CORR) {
    var corr = dem.subtract(hRef).multiply(0.0065);
    lst = lst.add(corr).rename('LST'); alt = alt.add(corr).rename('LST_ALT');
  }
  var okBase = lst.gt(LST_VALID[0]).and(lst.lt(LST_VALID[1])).and(nir.gt(0)).and(red.gt(0));
  var water = mndwi.gt(WATER_MNDWI).and(ndviRaw.lt(0.2)).and(okBase);   // 1 = nước có dữ liệu
  var land = okBase.and(water.not()).and(ndviRaw.gt(-0.1)).and(ndviRaw.lte(1));
  var ndviL = ndviRaw.updateMask(land), lstL = lst.updateMask(land), altL = alt.updateMask(land);
  if (FILL_SMALL_HOLES) {
    var keep = water.unmask(0).not();                       // không lấp lỗ nhỏ vào mặt nước
    var k = {radius: FILL_RADIUS, units: 'pixels', kernelType: 'circle'};
    ndviL = ndviL.unmask(ndviL.focalMedian(k)).updateMask(keep);
    lstL = lstL.unmask(lstL.focalMedian(k)).updateMask(keep);
    altL = altL.unmask(altL.focalMedian(k)).updateMask(keep);
  }
  return {
    ndviL: ndviL.rename('NDVI'), lstL: lstL.rename('LST'),
    ndviP: ndviL.unmask(ndviRaw.updateMask(water)).rename('NDVI'),
    lstP: lstL.unmask(lst.updateMask(water)).rename('LST'),
    altP: altL.unmask(alt.updateMask(water)).rename('ALT'),
    water: water.rename('WATER')
  };
}

// TVDI (công thức 4) trên đất; nước theo WATER_TVDI
function tvdiFrom(ndvi, lst, water, a, b, tsmin) {
  var ndviC = ndvi.clamp(NDVI_LO, NDVI_HI);
  var denom = ndviC.multiply(b).add(a).subtract(tsmin);
  var w = water.unmask(0);
  var land = lst.subtract(tsmin).divide(denom)
    .updateMask(denom.gt(0.5)).updateMask(w.not()).clamp(0, 1);
  var out = land;
  if (WATER_TVDI === 'wet') out = land.unmask(ee.Image(0).updateMask(w).updateMask(ndvi.mask()));
  return out.rename('TVDI');
}

function tvdiToClass(tvdi) {   // Bảng 2
  return tvdi.multiply(5).floor().min(4).add(1).int().rename('TVDI_CLASS');
}

// Sản phẩm của một ảnh (NDVI, LST, TVDI, ALT, WATER, SRC).
// Ảnh chính: LST gốc, TVDI theo tam giác của nó.
// Ảnh bổ sung, cách 1 (ưu tiên): chuẩn hóa LST theo ảnh chính trên vùng chồng lấn (khớp phân vị 10/50/90),
//   rồi TVDI theo tam giác của ảnh chính -> liền mạch với ảnh chính ở chỗ nối.
// Ảnh bổ sung, cách 2 (khi vùng chồng lấn quá nhỏ): TVDI từ tam giác riêng, LST quy về tam giác ảnh chính.
function makeProduct(sp, tri, ref, srcId, norm) {
  var tvdi, lst = sp.lstP;
  if (tri === ref) {
    tvdi = tvdiFrom(sp.ndviP, sp.lstP, sp.water, tri.a, tri.b, tri.tsmin);
  } else if (norm) {
    lst = sp.lstP.subtract(norm.li50).multiply(norm.beta).add(norm.lr50);
    tvdi = tvdiFrom(sp.ndviP, lst, sp.water, ref.a, ref.b, ref.tsmin);
  } else {
    tvdi = tvdiFrom(sp.ndviP, sp.lstP, sp.water, tri.a, tri.b, tri.tsmin);
    var tmax = sp.ndviP.clamp(NDVI_LO, NDVI_HI).multiply(ref.b).add(ref.a);
    var land = tvdi.multiply(tmax.subtract(ref.tsmin)).add(ref.tsmin)
      .updateMask(sp.water.unmask(0).not());
    var shift = sp.lstP.add(ref.tsmin - tri.tsmin);
    lst = land.unmask(shift);
  }
  var m = sp.ndviP.mask();
  var src = ee.Image.constant(srcId).rename('SRC');
  return ee.Image.cat([sp.ndviP.rename('NDVI'), lst.rename('LST'), tvdi, sp.altP.rename('ALT'),
                       sp.water.rename('WATER'), src]).toFloat().updateMask(m);
}

// Ghép: ảnh đầu danh sách (ảnh chính) ưu tiên cao nhất
function compositeOf(products) {
  return ee.ImageCollection(products.slice().reverse()).mosaic()
    .setDefaultProjection({crs: CRS, scale: 30});
}

// Nội suy các lỗ còn sót (không phải mây lớn kéo dài) bằng trung vị lân cận, đánh dấu SRC = SRC_SPATIAL
function spatialFill(comp) {
  var f = comp.select(['NDVI', 'LST', 'TVDI', 'ALT']);
  var before = f.select('NDVI').mask();
  for (var i = 0; i < SPATIAL_FILL_STEPS.length; i++) {
    f = f.unmask(f.focalMedian({radius: SPATIAL_FILL_STEPS[i], units: 'pixels', kernelType: 'circle'}));
  }
  var after = f.select('NDVI').mask();
  var src = comp.select('SRC').unmask(0).where(after.and(before.not()), SRC_SPATIAL);
  return f.addBands(src.rename('SRC')).addBands(comp.select('WATER'));
}

// ---------- 4. TOÁN PHÍA CLIENT (JavaScript thuần) ----------
// BEGIN_PURE
var CLS_NAMES = ['Ẩm ướt', 'Không hạn', 'Hạn nhẹ', 'Hạn trung bình', 'Hạn nặng'];
var CLS_PAL   = ['00AEEF', '8DC63F', 'FFF200', 'F4A460', 'FF0000'];

function linReg(pts) {
  var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0, i;
  for (i = 0; i < n; i++) {
    sx += pts[i].x; sy += pts[i].y;
    sxx += pts[i].x * pts[i].x; sxy += pts[i].x * pts[i].y;
  }
  var den = n * sxx - sx * sx;
  var b = (n * sxy - sx * sy) / den;
  var a = (sy - b * sx) / n;
  var my = sy / n, ssTot = 0, ssRes = 0;
  for (i = 0; i < n; i++) {
    ssTot += Math.pow(pts[i].y - my, 2);
    ssRes += Math.pow(pts[i].y - (a + b * pts[i].x), 2);
  }
  return {a: a, b: b, r2: ssTot > 0 ? 1 - ssRes / ssTot : NaN, n: n};
}

function edgePoints(groups, ndviLo, binW, minCount) {
  var pts = [];
  (groups || []).forEach(function (g) {
    var key = null;
    Object.keys(g).forEach(function (k) { if (k !== 'bin' && k !== 'count') key = k; });
    if (key === null || g[key] === null || g.count < minCount) return;
    pts.push({x: ndviLo + (g.bin + 0.5) * binW, y: g[key], count: g.count});
  });
  pts.sort(function (p, q) { return p.x - q.x; });
  return pts;
}

function parseAreas(groups) {
  var out = [0, 0, 0, 0, 0];
  (groups || []).forEach(function (g) {
    var k = Math.round(g.cls) - 1;
    if (k >= 0 && k < 5) out[k] = g.sum;
  });
  return out;
}

function median(arr) {
  var s = arr.slice().sort(function (p, q) { return p - q; });
  var n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function pearson(x, y) {
  var n = x.length, sx = 0, sy = 0, i;
  for (i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
  var mx = sx / n, my = sy / n, sxy = 0, sxx = 0, syy = 0;
  for (i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += Math.pow(x[i] - mx, 2); syy += Math.pow(y[i] - my, 2);
  }
  return sxy / Math.sqrt(sxx * syy);
}

function ranks(v) {
  var idx = v.map(function (q, i) { return i; });
  idx.sort(function (p, q) { return v[p] - v[q]; });
  var r = new Array(v.length), i = 0;
  while (i < idx.length) {
    var j = i;
    while (j + 1 < idx.length && v[idx[j + 1]] === v[idx[i]]) j++;
    for (var k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}

function spearman(x, y) { return pearson(ranks(x), ranks(y)); }

function rhoCrit(n) {
  var t = {5: 1.0, 6: 0.886, 7: 0.786, 8: 0.738, 9: 0.700, 10: 0.648, 11: 0.618, 12: 0.587};
  return t[n] === undefined ? null : t[n];
}

// Bảng dữ liệu tán xạ như Hình 5: điểm cạnh khô + đường Tsmax (+ đám pixel mẫu)
function triangleTable(xs, ys, pts, fit, ndviLo, ndviHi, edgeLabel) {
  var cols = [
    {id: 'x', label: 'NDVI', type: 'number'},
    {id: 'p', label: 'Pixel (mẫu)', type: 'number'},
    {id: 'e', label: edgeLabel, type: 'number'},
    {id: 'l', label: 'Tsmax = ' + fit.a.toFixed(2) + (fit.b < 0 ? ' - ' : ' + ') +
                     Math.abs(fit.b).toFixed(2) + ' x NDVI (R2 = ' + fit.r2.toFixed(3) + ')',
     type: 'number'}
  ];
  var rows = [], i;
  for (i = 0; i < xs.length; i++) {
    if (xs[i] === null || ys[i] === null) continue;
    rows.push({c: [{v: xs[i]}, {v: ys[i]}, {v: null}, {v: null}]});
  }
  pts.forEach(function (p) { rows.push({c: [{v: p.x}, {v: null}, {v: p.y}, {v: null}]}); });
  rows.push({c: [{v: ndviLo}, {v: null}, {v: null}, {v: fit.a + fit.b * ndviLo}]});
  rows.push({c: [{v: ndviHi}, {v: null}, {v: null}, {v: fit.a + fit.b * ndviHi}]});
  return {cols: cols, rows: rows};
}

// Bảng các đường Tsmax của mọi năm (so sánh cạnh khô giữa các năm)
function edgeLinesTable(summaryRows, ndviLo, ndviHi) {
  var cols = [{id: 'x', label: 'NDVI', type: 'number'}];
  summaryRows.forEach(function (r) {
    cols.push({id: 'y' + r.nam, label: r.nam + ' (R2 = ' + r.r2.toFixed(2) + ')', type: 'number'});
  });
  var rows = [];
  [ndviLo, ndviHi].forEach(function (x) {
    summaryRows.forEach(function (r, k) {
      var c = [{v: x}];
      for (var q = 0; q < summaryRows.length; q++) {
        c.push({v: q === k ? r.a + r.b * x : null});
      }
      rows.push({c: c});
    });
  });
  return {cols: cols, rows: rows};
}
// END_PURE

// ---------- 5. THỐNG KÊ ----------
function areasOf(clsA) {
  return ee.Image.pixelArea().divide(10000).addBands(clsA).reduceRegion({
    reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'cls'}),
    geometry: aoi, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
  }).get('groups');
}

function meanOf(img) {
  return img.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: aoi, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
  }).values().get(0);
}

// % pixel trong xã đã có dữ liệu thật của các ảnh đã ghép (chưa nội suy)
function coverOf(products) {
  return meanOf(compositeOf(products).select('NDVI').mask().clip(aoi));
}

// Đánh giá một ảnh: cạnh khô (phân vị cao nhất của LST theo khoảng NDVI), Tsmin, tương quan pixel r(LST,NDVI),
// và (với ảnh bổ sung) phân vị LST trên vùng chồng lấn với ảnh chính.
function fitScene(sp, refSp) {
  var bin = sp.ndviL.subtract(NDVI_LO).divide(BIN_W).floor().int().rename('bin');
  var inRange = sp.ndviL.gte(NDVI_LO).and(sp.ndviL.lt(NDVI_HI));
  var edgeReducer = (DRY_EDGE_PCT >= 100 ? ee.Reducer.max() : ee.Reducer.percentile([DRY_EDGE_PCT]))
    .combine({reducer2: ee.Reducer.count(), outputPrefix: '', sharedInputs: true});
  var groups = ee.Image.cat([sp.lstL, bin]).updateMask(inRange).reduceRegion({
    reducer: edgeReducer.group({groupField: 1, groupName: 'bin'}),
    geometry: fitRegion, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
  }).get('groups');
  var tsmin = sp.lstL.updateMask(sp.ndviL.gte(TSMIN_NDVI_MIN)).reduceRegion({
    reducer: ee.Reducer.percentile([TSMIN_PCT]),
    geometry: fitRegion, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
  }).values().get(0);
  var corr = ee.Image.cat([sp.ndviL.rename('NDVI'), sp.lstL.rename('LST')]).reduceRegion({
    reducer: ee.Reducer.pearsonsCorrelation(),
    geometry: fitRegion, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
  }).get('correlation');
  var d = {groups: groups, tsmin: tsmin, corr: corr};
  if (refSp) {
    var both = ee.Image.cat([sp.lstL.rename('li'), refSp.lstL.rename('lr')]);
    both = both.updateMask(both.select('li').mask().and(both.select('lr').mask()));
    d.ov = both.reduceRegion({
      reducer: ee.Reducer.percentile([10, 50, 90])
        .combine({reducer2: ee.Reducer.count(), outputPrefix: '', sharedInputs: true}),
      geometry: fitRegion, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
    });
  }
  return ee.Dictionary(d);
}

// Lấy giá trị thống kê chồng lấn theo band ('li' hoặc 'lr') và hậu tố ('p10', 'p50', 'p90', 'count')
function ovGet(ov, band, tag) {
  var v = null;
  Object.keys(ov || {}).forEach(function (k) {
    if (k.indexOf(band) === 0 && k.length >= tag.length && k.indexOf(tag, k.length - tag.length) !== -1) v = ov[k];
  });
  return v;
}

// Hệ số chuẩn hóa LST của ảnh bổ sung theo ảnh chính (khớp phân vị), hoặc null nếu không đủ tin cậy
function makeNorm(ov) {
  if (!ov) return null;
  var cnt = ovGet(ov, 'li', 'count');
  var li10 = ovGet(ov, 'li', 'p10'), li50 = ovGet(ov, 'li', 'p50'), li90 = ovGet(ov, 'li', 'p90');
  var lr10 = ovGet(ov, 'lr', 'p10'), lr50 = ovGet(ov, 'lr', 'p50'), lr90 = ovGet(ov, 'lr', 'p90');
  if ([cnt, li10, li50, li90, lr10, lr50, lr90].some(function (v) { return v === null || v === undefined; })) return null;
  if (cnt < MIN_OVERLAP_PX || li90 - li10 <= 0.5) return null;
  var beta = (lr90 - lr10) / (li90 - li10);
  if (!(beta >= 0.4 && beta <= 2.5)) return null;
  return {beta: beta, li50: li50, lr50: lr50, n: cnt};
}

// ---------- 6. XỬ LÝ MỘT NĂM (thang bậc: ảnh chính -> ảnh bổ sung -> nội suy) ----------
var store = {};
var summary = [];

function failYear(msg, cb) { status.setValue(msg); if (cb) cb(false); }

function processYear(year, cb) {
  status.setValue('⏳ ' + year + ': liệt kê các ảnh Landsat tháng ' + THANG + '...');
  var top = candidates(year).limit(MAX_SCENES);
  ee.Dictionary({
    ts: top.aggregate_array('system:time_start'), dates: top.aggregate_array('DATE_STR'),
    cloud: top.aggregate_array('CLOUD_AOI'), clear: top.aggregate_array('CLEAR_AOI'),
    off: top.aggregate_array('DAY_OFF'),
    sensor: top.aggregate_array('SPACECRAFT_ID'), inm: top.aggregate_array('IN_MONTH')
  }).evaluate(function (L, err) {
    if (err || !L || !L.dates || L.dates.length === 0) {
      failYear('❌ ' + year + ': không có ảnh Landsat nào trong tháng ' + THANG + (err ? ' (' + err + ')' : ''), cb);
      return;
    }
    var scenes = L.dates.map(function (d, i) {
      return {ts: L.ts[i], date: d, cloud: L.cloud[i], clear: L.clear[i], off: L.off[i],
              sensor: String(L.sensor[i]).replace('LANDSAT_', 'L'), inMonth: L.inm[i] === 1};
    });
    var st = {ref: null, refSp: null, refScene: null, products: [], used: [], cover: 0, notes: [], norms: []};

    function step(k) {
      if (k >= scenes.length || (st.ref && st.cover >= COVER_TARGET)) { finish(); return; }
      var sc = scenes[k];
      status.setValue('⏳ ' + year + ': ảnh ' + (k + 1) + '/' + scenes.length + ' (' + sc.date + ' ' + sc.sensor +
        ', sạch ' + Math.round(sc.clear) + '% xã)' + (st.ref ? ' - bổ sung, đã phủ ' + st.cover.toFixed(1) + '% xã' : ''));
      var im = ee.Image(allCol.filter(ee.Filter.eq('system:time_start', sc.ts)).first());
      var sp = sceneProducts(maskedScaled(im, st.ref ? FILL_CLOUD_DILATE_PX : CLOUD_DILATE_PX).clip(fitRegion));
      fitScene(sp, st.refSp).evaluate(function (r, e) {
        if (e || !r) { st.notes.push(sc.date + ': lỗi tính'); step(k + 1); return; }
        var pts = edgePoints(r.groups, NDVI_LO, BIN_W, MIN_COUNT);
        if (pts.length < MIN_BINS || r.tsmin === null || r.tsmin === undefined) {
          st.notes.push(sc.date + ': thiếu điểm cạnh khô'); step(k + 1); return;
        }
        var fit = linReg(pts);
        var maxR = st.ref ? FILL_MAX_R : PRIMARY_MAX_R;
        var corr = (r.corr === null || r.corr === undefined) ? null : r.corr;
        if (!(fit.b < 0) || !(fit.r2 >= MIN_R2) || corr === null || !(corr <= maxR)) {   // ảnh nhiễu: bỏ
          st.notes.push(sc.date + ': loại (r=' + (corr === null ? 'NA' : corr.toFixed(2)) + ', R2=' + fit.r2.toFixed(2) + ')');
          step(k + 1); return;
        }
        var tri = {a: fit.a, b: fit.b, tsmin: r.tsmin, fit: fit, pts: pts, corr: corr};
        if (!st.ref) { st.ref = tri; st.refSp = sp; st.refScene = sc; }
        var norm = st.ref === tri ? null : makeNorm(r.ov);
        st.norms.push(st.ref === tri ? 'chinh' : (norm ? 'chong_lan' : 'tam_giac'));
        st.products.push(makeProduct(sp, tri, st.ref, st.products.length + 1, norm));
        st.used.push(sc);
        coverOf(st.products).evaluate(function (c) {
          st.cover = (c === null || c === undefined) ? 0 : c * 100;
          step(k + 1);
        });
      });
    }

    function finish() {
      if (!st.ref) {
        failYear('❌ ' + year + ': không ảnh tháng ' + THANG + ' nào dựng được tam giác Ts-NDVI đủ tin cậy ' +
          '(thử giảm MIN_R2/MIN_BINS hoặc đặt EXTEND_DAYS > 0).', cb);
        return;
      }
      status.setValue('⏳ ' + year + ': ghép ' + st.used.length + ' ảnh, nội suy lỗ còn sót, thống kê...');
      var filled = spatialFill(compositeOf(st.products)).clip(aoi);
      var ndviA = filled.select('NDVI'), lstA = filled.select('LST'), tvdiA = filled.select('TVDI');
      var altA = filled.select('ALT'), srcA = filled.select('SRC').toInt(), waterA = filled.select('WATER');
      var clsA = tvdiToClass(tvdiA);

      var stats = ee.Image.cat([ndviA, lstA, tvdiA, altA]).reduceRegion({
        reducer: ee.Reducer.min().combine(ee.Reducer.max(), '', true).combine(ee.Reducer.mean(), '', true),
        geometry: aoi, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
      });
      var srcHist = srcA.reduceRegion({
        reducer: ee.Reducer.frequencyHistogram(),
        geometry: aoi, crs: CRS, scale: 30, maxPixels: 1e9, tileScale: 4
      }).get('SRC');
      // Thống kê "chỉ pixel đo thực" (bỏ pixel nội suy) và độ nhảy TVDI tại đường nối giữa các nguồn ảnh
      var measured = srcA.gt(0).and(srcA.lt(SRC_SPATIAL));
      var tvdiM = tvdiA.updateMask(measured), clsM = clsA.updateMask(measured);
      var srcM = srcA.updateMask(measured);
      var bnd = srcM.focalMax(1).neq(srcM.focalMin(1));
      var rng = tvdiM.focalMax(1).subtract(tvdiM.focalMin(1));
      var smp = ee.Image.cat([st.refSp.ndviL, st.refSp.lstL]).sample({
        region: fitRegion, scale: 30, projection: ee.Projection(CRS),
        numPixels: 6000, seed: 7, tileScale: 4
      });

      ee.Dictionary({
        areas: areasOf(clsA), stats: stats, src: srcHist, water: meanOf(waterA.unmask(0)),
        areasReal: areasOf(clsM), tvdiReal: meanOf(tvdiM),
        seam: meanOf(rng.updateMask(bnd)), inner: meanOf(rng.updateMask(bnd.not())),
        xs: smp.aggregate_array('NDVI'), ys: smp.aggregate_array('LST')
      }).evaluate(function (r2, err2) {
        if (err2 || !r2) { failYear('⚠️ ' + year + ': ' + err2, cb); return; }
        var ha = parseAreas(r2.areas);
        var haR = parseAreas(r2.areasReal);
        var totalR = haR.reduce(function (s, v) { return s + v; }, 0);
        var total = ha.reduce(function (s, v) { return s + v; }, 0);
        var s = r2.stats || {};
        var pc = ha.map(function (v) { return total > 0 ? Math.round(v / total * 10000) / 100 : 0; });
        var counts = {};
        Object.keys(r2.src || {}).forEach(function (kk) { counts[String(Math.round(parseFloat(kk)))] = r2.src[kk]; });
        var tot = Object.keys(counts).reduce(function (a, kk) { return a + counts[kk]; }, 0);
        function pct(kk) { return tot > 0 ? Math.round((counts[kk] || 0) / tot * 1000) / 10 : 0; }
        var ref = st.refScene, rLN = pearson(r2.xs, r2.ys);
        var fillShare = pct(String(SRC_SPATIAL)) + pct('0');
        var grade = (fillShare <= 2 && pct('1') >= 90) ? 'A' : (fillShare <= 10 && pct('1') >= 60 ? 'B' : 'C');
        var seamRatio = (r2.seam !== null && r2.seam !== undefined && r2.inner > 0) ? r2.seam / r2.inner : null;
        var row = {
          nam: Number(year), ngay_anh: ref.date, lech_ngay: ref.off, cam_bien_chinh: ref.sensor,
          may_trong_xa_pct: Math.round(ref.cloud * 10) / 10,
          sach_anh_chinh_pct: Math.round(ref.clear * 10) / 10,
          do_tin_cay: grade,
          seam_ratio: seamRatio === null ? null : Math.round(seamRatio * 100) / 100,
          ds_chuan_hoa: st.norms.join(';'),
          ghi_chu_loai_anh: st.notes.join(' | '),
          thang_anh: Number(ref.date.substring(5, 7)),
          so_anh_ghep: st.used.length,
          ds_ngay_anh: st.used.map(function (q) { return q.date; }).join(';'),
          ds_cam_bien: st.used.map(function (q) { return q.sensor; }).join(';'),
          anh_ngoai_thang: st.used.some(function (q) { return !q.inMonth; }) ? 1 : 0,
          pixel_hop_le_pct: Math.round((100 - pct('0')) * 10) / 10,
          pct_nguon_1: pct('1'), pct_nguon_2: pct('2'), pct_nguon_3: pct('3'),
          pct_nguon_4: pct('4'), pct_nguon_5: pct('5'), pct_nguon_6: pct('6'),
          pct_noi_suy: pct(String(SRC_SPATIAL)), pct_thieu: pct('0'),
          pct_nuoc: Math.round(r2.water * 1000) / 10,
          lst_phuong_phap: LST_METHOD,
          a: st.ref.fit.a, b: st.ref.fit.b, r2: st.ref.fit.r2, so_khoang_ndvi: st.ref.fit.n,
          tvdi_mean_thuc: r2.tvdiReal,
          ha_thuc_am_uot: haR[0], ha_thuc_khong_han: haR[1], ha_thuc_han_nhe: haR[2], ha_thuc_han_tb: haR[3],
          ha_thuc_han_nang: haR[4], ha_thuc_tong: totalR,
          tsmin: st.ref.tsmin, r_lst_ndvi: rLN,
          ndvi_min: s.NDVI_min, ndvi_max: s.NDVI_max, ndvi_mean: s.NDVI_mean,
          lst_min: s.LST_min, lst_max: s.LST_max, lst_mean: s.LST_mean,
          lst_doi_chieu_mean: s.ALT_mean, tvdi_mean: s.TVDI_mean,
          ha_am_uot: ha[0], ha_khong_han: ha[1], ha_han_nhe: ha[2], ha_han_tb: ha[3], ha_han_nang: ha[4],
          ha_tong: total,
          pct_am_uot: pc[0], pct_khong_han: pc[1], pct_han_nhe: pc[2], pct_han_tb: pc[3], pct_han_nang: pc[4]
        };
        store[year] = {
          ndviA: ndviA, lstA: lstA, tvdiA: tvdiA, clsA: clsA, srcA: srcA, waterA: waterA,
          fit: st.ref.fit, pts: st.ref.pts, tsmin: st.ref.tsmin, xs: r2.xs, ys: r2.ys, ha: ha,
          row: row, warn: ''
        };
        summary = summary.filter(function (q) { return q.nam !== row.nam; });
        summary.push(row);
        summary.sort(function (p, q) { return p.nam - q.nam; });
        status.setValue('✅ ' + year + ' xong [độ tin cậy ' + grade + ']: ' + st.used.length + ' ảnh (' + row.ds_ngay_anh + '), ảnh chính ' +
          row.pct_nguon_1 + '% xã, bổ sung ' + Math.round((row.pixel_hop_le_pct - row.pct_nguon_1 - row.pct_noi_suy) * 10) / 10 +
          '%, nội suy ' + row.pct_noi_suy + '%, thiếu ' + row.pct_thieu + '% | Tsmax = ' + row.a.toFixed(2) +
          (row.b < 0 ? ' - ' : ' + ') + Math.abs(row.b).toFixed(2) + '·NDVI, R2 = ' + row.r2.toFixed(3));
        renderCharts();
        refreshMap();
        if (cb) cb(true);
      });
    }

    step(0);
  });
}

// TVDI "cạnh chung" (tùy chọn): cùng a, b, Tsmin (trung vị các năm) để so sánh giữa các năm
var refEdge = null;
function processRef() {
  var ys = Object.keys(store).sort();
  if (ys.length < 3) { status.setValue('⚠️ Cần chạy ít nhất 3 năm trước khi tính TVDI cạnh chung.'); return; }
  refEdge = {
    a: median(ys.map(function (y) { return store[y].fit.a; })),
    b: median(ys.map(function (y) { return store[y].fit.b; })),
    tsmin: median(ys.map(function (y) { return store[y].tsmin; }))
  };
  var i = 0;
  function next() {
    if (i >= ys.length) {
      status.setValue('✅ Xong TVDI cạnh chung: Tsmax = ' + refEdge.a.toFixed(2) + ' - ' +
        Math.abs(refEdge.b).toFixed(2) + '·NDVI, Tsmin = ' + refEdge.tsmin.toFixed(2) + ' °C');
      showSummary(); return;
    }
    var y = ys[i++];
    status.setValue('⏳ TVDI cạnh chung: năm ' + y + '...');
    var tA = tvdiFrom(store[y].ndviA, store[y].lstA, store[y].waterA, refEdge.a, refEdge.b, refEdge.tsmin).clip(aoi);
    var cA = tvdiToClass(tA);
    ee.Dictionary({areas: areasOf(cA), mean: meanOf(tA)}).evaluate(function (r, err) {
      if (err || !r) { status.setValue('⚠️ ' + y + ': ' + err); return; }
      var ha = parseAreas(r.areas);
      store[y].refTvdiA = tA; store[y].refClsA = cA;
      var row = store[y].row;
      row.ref_tvdi_mean = r.mean;
      row.ha_ref_am_uot = ha[0]; row.ha_ref_khong_han = ha[1]; row.ha_ref_han_nhe = ha[2];
      row.ha_ref_han_tb = ha[3]; row.ha_ref_han_nang = ha[4];
      next();
    });
  }
  next();
}

// ---------- 7. BẢN ĐỒ: RANH + TVDI CÁC NĂM + DEM ----------
var NDVI_PAL = ['A52A2A', 'D2B48C', 'FFFFBF', 'A6D96A', '1A9641', '006400'];
var LST_PAL  = ['313695', '74ADD1', 'FFFFBF', 'F46D43', 'A50026'];
var TYPE_LAYER = 'TVDI theo loại cây (CHN sáng | CLN tối)';
var MAP_TYPES = ['TVDI 5 cấp', 'TVDI liên tục', 'NDVI', 'LST (°C)', 'Nguồn dữ liệu',
  'TVDI 5 cấp - cây hàng năm (DW)', 'TVDI 5 cấp - cây lâu năm (DW)', TYPE_LAYER, 'Nhãn Dynamic World (năm)'];
// Bảng màu 10 mã: 1-5 = cây hàng năm (cấp TVDI 1-5, màu sáng), 6-10 = cây lâu năm (cấp TVDI 1-5, màu tối)
var TYPE_PAL = ['00AEEF', '8DC63F', 'FFF200', 'F4A460', 'FF0000', '006D9C', '4F7A1F', 'B3A800', 'B0652E', '8B0000'];
var selectedYear = NAM[0];

function pickKey(obj, suffix) {
  var v = null;
  Object.keys(obj || {}).forEach(function (k) {
    if (k.length >= suffix.length && k.indexOf(suffix, k.length - suffix.length) !== -1) v = obj[k];
  });
  return v;
}

function yearLayer(r, type, year) {
  if (type === 'TVDI 5 cấp - cây hàng năm (DW)') {
    return [r.clsA.updateMask(lcMask(year, LC_GROUPS[0], DW_VIEW_MODE)), {min: 1, max: 5, palette: CLS_PAL}];
  }
  if (type === 'TVDI 5 cấp - cây lâu năm (DW)') {
    return [r.clsA.updateMask(lcMask(year, LC_GROUPS[1], DW_VIEW_MODE)), {min: 1, max: 5, palette: CLS_PAL}];
  }
  if (type === 'Nhãn Dynamic World (năm)') return [dwYear(year).label, {min: 0, max: 8, palette: DW_PAL}];
  if (type === TYPE_LAYER) return [typeCoded(r, year, DW_VIEW_MODE), {min: 1, max: 10, palette: TYPE_PAL}];
  if (type === 'TVDI 5 cấp') return [r.clsA, {min: 1, max: 5, palette: CLS_PAL}];
  if (type === 'TVDI liên tục') return [r.tvdiA, {min: 0, max: 1, palette: CLS_PAL}];
  if (type === 'NDVI') return [r.ndviA, {min: 0, max: 0.9, palette: NDVI_PAL}];
  if (type === 'Nguồn dữ liệu') {
    return [r.srcA.where(r.srcA.eq(SRC_SPATIAL), 7), {min: 0, max: 7,
      palette: ['FFFFFF', '2E7D32', '1E88E5', '8E24AA', 'FB8C00', 'D81B60', '6D4C41', '000000']}];
  }
  return [r.lstA, {min: LST_VIS[0], max: LST_VIS[1], palette: LST_PAL}];
}

function refreshMap() {
  var type = typeSelect.getValue();
  var dMin = demStats ? pickKey(demStats, 'min') : 0;
  var dMax = demStats ? pickKey(demStats, 'max') : 400;
  Map.layers().reset();
  // DEM SRTM và bóng địa hình chỉ trong ranh xã (bóng địa hình tắt sẵn)
  Map.addLayer(dem.clip(aoi), {min: dMin, max: dMax,
    palette: ['006400', '9ACD32', 'FFFFBF', 'DEB887', '8B4513']}, 'DEM SRTM (m)', true);
  Map.addLayer(ee.Terrain.hillshade(dem).clip(aoi), {min: 150, max: 255}, 'Bóng địa hình (DEM)', false);
  Object.keys(store).sort().forEach(function (y) {
    if (type === TYPE_LAYER) return;          // lớp này được thêm ở nhóm 10 lớp bên dưới
    var vl = yearLayer(store[y], type, y);
    Map.addLayer(vl[0], vl[1], type + ' ' + y + '-' + (THANG < 10 ? '0' + THANG : THANG), y === selectedYear);
  });
  // 10 lớp (mỗi năm 1 lớp) TVDI theo loại cây: luôn có trong danh sách lớp; chỉ bật khi chọn kiểu này và đúng năm
  Object.keys(store).sort().forEach(function (y) {
    Map.addLayer(typeCoded(store[y], y, DW_VIEW_MODE), {min: 1, max: 10, palette: TYPE_PAL},
      'TVDI loại cây ' + y, type === TYPE_LAYER && y === selectedYear);
  });
  Map.addLayer(aoi, {color: 'black', fillColor: '00000000', width: 2}, 'Ranh Dầu Giây');
}

// ---------- 8. BIỂU ĐỒ TƯƠNG QUAN CỦA TẤT CẢ CÁC NĂM ----------
function scatterChart(year, compact) {
  var r = store[year];
  var edgeLabel = 'Cạnh khô: ' + (DRY_EDGE_PCT >= 100 ? 'max' : 'phân vị ' + DRY_EDGE_PCT) + ' theo khoảng NDVI';
  var table = triangleTable(r.xs, r.ys, r.pts, r.fit, NDVI_LO, NDVI_HI, edgeLabel);
  return ui.Chart(table, 'ScatterChart', {
    title: 'Tương quan LST - NDVI, tháng ' + year + '-' + (THANG < 10 ? '0' + THANG : THANG) +
           ' (ảnh ' + r.row.ngay_anh + ')',
    hAxis: {title: 'NDVI', viewWindow: {min: 0, max: 1}},
    vAxis: {title: 'Nhiệt độ bề mặt (°C)'},
    legend: {position: 'bottom'},
    series: {
      0: {pointSize: 1, color: 'BBBBBB'},
      1: {pointSize: 6, color: 'D7191C'},
      2: {pointSize: 0, lineWidth: 2, color: '000000'}
    },
    chartArea: {width: compact ? '75%' : '80%'},
    height: compact ? 260 : 380
  });
}

function infoText(year) {
  var r = store[year];
  var lines = [year + ' [độ tin cậy ' + r.row.do_tin_cay + ']: ảnh chính ' + r.row.ngay_anh + ' (' + r.row.cam_bien_chinh +
               '), lệch ' + Math.round(r.row.lech_ngay) + ' ngày so với giữa tháng, pixel sạch ' + r.row.sach_anh_chinh_pct + '%',
    'Tsmin = ' + r.tsmin.toFixed(2) + ' °C | r(LST, NDVI) = ' + r.row.r_lst_ndvi.toFixed(2),
    'Ghép ' + r.row.so_anh_ghep + ' ảnh: ' + r.row.ds_ngay_anh + (r.row.anh_ngoai_thang ? '  (CÓ ảnh ngoài tháng)' : ''),
    'Nguồn pixel: ảnh chính ' + r.row.pct_nguon_1 + '%, nội suy ' + r.row.pct_noi_suy + '%, thiếu ' + r.row.pct_thieu +
    '% | chuẩn hóa: ' + r.row.ds_chuan_hoa + (r.row.seam_ratio === null ? '' : ' | seam_ratio = ' + r.row.seam_ratio) +
    (r.row.ghi_chu_loai_anh ? '\nẢnh bị loại: ' + r.row.ghi_chu_loai_anh : '')];
  for (var k = 0; k < 5; k++) {
    var pct = r.row.ha_tong > 0 ? r.ha[k] / r.row.ha_tong * 100 : 0;
    lines.push('  ' + CLS_NAMES[k] + ': ' + r.ha[k].toFixed(0) + ' ha (' + pct.toFixed(1) + '%)');
  }
  return lines.join('\n');
}

// Dựng lại panel bên trái: mỗi năm đã chạy một đồ thị + thông tin
function renderCharts() {
  chartPanel.clear();
  Object.keys(store).sort().forEach(function (y) {
    chartPanel.add(scatterChart(y, true));
    chartPanel.add(ui.Label(infoText(y), {whiteSpace: 'pre', fontSize: '11px', margin: '0 0 14px 8px'}));
  });
}

function printAllScatter() {
  Object.keys(store).sort().forEach(function (y) { print(scatterChart(y, false)); });
  if (summary.length > 1) {
    print(ui.Chart(edgeLinesTable(summary, NDVI_LO, NDVI_HI), 'ScatterChart', {
      title: 'Đường Tsmax (cạnh khô) của các năm',
      hAxis: {title: 'NDVI', viewWindow: {min: 0, max: 1}},
      vAxis: {title: 'Nhiệt độ bề mặt (°C)'},
      legend: {position: 'right'}, pointSize: 0, lineWidth: 2
    }));
  }
}

function colChart(fc, series, title, yTitle) {
  return ui.Chart.feature.byFeature(fc, 'nam', series).setChartType('ColumnChart').setOptions({
    title: title, hAxis: {title: 'Năm'}, vAxis: {title: yTitle},
    legend: {position: series.length > 1 ? 'right' : 'none'}
  });
}

function showSummary() {
  if (summary.length === 0) return;
  print('BẢNG TỔNG HỢP TVDI THÁNG ' + THANG + ' (các năm đã chạy):', summary);
  var fc = ee.FeatureCollection(summary.map(function (r) {
    var p = {nam: String(r.nam), r2: r.r2, lst_mean: r.lst_mean, lst_alt: r.lst_doi_chieu_mean,
             tvdi_mean: r.tvdi_mean, tsmin: r.tsmin, r_lst_ndvi: r.r_lst_ndvi,
             ref_tvdi_mean: r.ref_tvdi_mean || 0};
    p[CLS_NAMES[0]] = r.ha_am_uot; p[CLS_NAMES[1]] = r.ha_khong_han; p[CLS_NAMES[2]] = r.ha_han_nhe;
    p[CLS_NAMES[3]] = r.ha_han_tb; p[CLS_NAMES[4]] = r.ha_han_nang;
    p['% ' + CLS_NAMES[0]] = r.pct_am_uot; p['% ' + CLS_NAMES[1]] = r.pct_khong_han;
    p['% ' + CLS_NAMES[2]] = r.pct_han_nhe; p['% ' + CLS_NAMES[3]] = r.pct_han_tb;
    p['% ' + CLS_NAMES[4]] = r.pct_han_nang;
    p['R_' + CLS_NAMES[0]] = r.ha_ref_am_uot || 0; p['R_' + CLS_NAMES[1]] = r.ha_ref_khong_han || 0;
    p['R_' + CLS_NAMES[2]] = r.ha_ref_han_nhe || 0; p['R_' + CLS_NAMES[3]] = r.ha_ref_han_tb || 0;
    p['R_' + CLS_NAMES[4]] = r.ha_ref_han_nang || 0;
    p['Ảnh chính'] = r.pct_nguon_1;
    p['Ảnh bổ sung'] = Math.round((r.pct_nguon_2 + r.pct_nguon_3 + r.pct_nguon_4 + r.pct_nguon_5 + r.pct_nguon_6) * 10) / 10;
    p['Nội suy'] = r.pct_noi_suy; p['Thiếu'] = r.pct_thieu;
    p.seam_ratio = r.seam_ratio === null || r.seam_ratio === undefined ? 0 : r.seam_ratio;
    p.tvdi_mean_thuc = r.tvdi_mean_thuc;
    return ee.Feature(null, p);
  }));
  var colors = CLS_PAL.map(function (c) { return '#' + c; });
  print(ui.Chart.feature.byFeature(fc, 'nam', ['Ảnh chính', 'Ảnh bổ sung', 'Nội suy', 'Thiếu'])
    .setChartType('ColumnChart').setOptions({
    title: 'Nguồn dữ liệu của bản đồ mỗi năm (% diện tích xã): càng nhiều "ảnh chính" càng tin cậy',
    isStacked: true, colors: ['#2E7D32', '#1E88E5', '#FB8C00', '#D32F2F'],
    hAxis: {title: 'Năm'}, vAxis: {title: '%'}}));
  print(ui.Chart.feature.byFeature(fc, 'nam', CLS_NAMES).setChartType('ColumnChart').setOptions({
    title: 'Diện tích theo cấp hạn TVDI, tháng ' + THANG + ' (ha, tính trên pixel hợp lệ)',
    isStacked: true, colors: colors, hAxis: {title: 'Năm'}, vAxis: {title: 'ha'}}));
  print(ui.Chart.feature.byFeature(fc, 'nam', CLS_NAMES.map(function (c) { return '% ' + c; }))
    .setChartType('ColumnChart').setOptions({
    title: 'Tỷ lệ diện tích theo cấp hạn TVDI (% pixel hợp lệ, so sánh giữa các năm)',
    isStacked: 'percent', colors: colors, hAxis: {title: 'Năm'}, vAxis: {title: '%'}}));
  if (refEdge) {
    var rn = CLS_NAMES.map(function (c) { return 'R_' + c; });
    print(ui.Chart.feature.byFeature(fc, 'nam', rn).setChartType('ColumnChart').setOptions({
      title: 'Diện tích theo cấp hạn TVDI CẠNH CHUNG (so sánh giữa các năm, ha)',
      isStacked: true, colors: colors, hAxis: {title: 'Năm'}, vAxis: {title: 'ha'}}));
  }
  print(colChart(fc, ['lst_mean', 'lst_alt'],
    'LST trung bình của xã (°C): LST chính (' + LST_METHOD + ') và LST đối chiếu', '°C'));
  print(colChart(fc, ['r2'], 'R2 của hồi quy cạnh khô (độ khớp của các điểm cạnh khô, không phải kiểm chứng)', 'R2'));
  print(colChart(fc, ['r_lst_ndvi'], 'Tương quan Pearson r(LST, NDVI) trên pixel (chỉ báo chất lượng ảnh)', 'r'));
  print(colChart(fc, ['tsmin'], 'Tsmin (°C): lệch mạnh giữa các năm là dấu hiệu nhiễu mây/bóng mây', '°C'));
  print(colChart(fc, ['tvdi_mean', 'tvdi_mean_thuc'], 'TVDI trung bình của xã: tất cả pixel và chỉ pixel đo thực (bỏ nội suy)', 'TVDI'));
  print(colChart(fc, ['seam_ratio'], 'seam_ratio: độ nhảy TVDI tại đường nối giữa các ảnh / trong cùng ảnh (1 = không có đường nối; > 2 = đáng ngờ)', 'tỷ số'));
  validation(true);
}

var valRows = [];   // kết quả kiểm chứng (để xuất CSV)

// Kiểm chứng với SPI-3 tháng 3 (Spearman). Cách đọc:
//  SPI-3 thấp = thiếu mưa = khô. Nếu LST/TVDI phản ánh đúng mức khô thì năm SPI-3 thấp phải có
//  LST/TVDI cao, tức hệ số Spearman (rho) giữa SPI-3 và chỉ số phải ÂM (càng gần -1 càng tốt).
//  Phải đạt |rho| >= giá trị tới hạn (phụ thuộc số năm n) thì mới kết luận có ý nghĩa thống kê 5%.
function validation(doPrint) {
  valRows = [];
  if (THANG !== 3) return;
  var rows = summary.filter(function (r) { return SPI3[r.nam] !== undefined; });
  var n = rows.length;
  if (n < 5) { if (doPrint) print('Kiểm chứng SPI: cần >= 5 năm (hiện có ' + n + ').'); return; }
  var spi = rows.map(function (r) { return SPI3[r.nam]; });
  var crit = rhoCrit(n);
  var nDry = spi.filter(function (v) { return v <= -1; }).length;
  var tests = [
    ['LST trung bình (' + LST_METHOD + ', phương pháp chính)', rows.map(function (r) { return r.lst_mean; })],
    ['LST trung bình đối chiếu (' + (LST_METHOD === 'BT' ? 'ST Level 2' : 'nhiệt độ sáng') + ')',
      rows.map(function (r) { return r.lst_doi_chieu_mean; })],
    ['TVDI trung bình, cạnh riêng từng năm (theo bài báo)', rows.map(function (r) { return r.tvdi_mean; })],
    ['% diện tích hạn trung bình + nặng, cạnh riêng từng năm',
      rows.map(function (r) { return r.ha_tong > 0 ? (r.ha_han_tb + r.ha_han_nang) / r.ha_tong * 100 : 0; })]
  ];
  tests.push(['TVDI trung bình, chỉ pixel đo thực (bỏ nội suy)', rows.map(function (r) { return r.tvdi_mean_thuc; })]);
  tests.push(['% diện tích hạn trung bình + nặng, chỉ pixel đo thực',
    rows.map(function (r) { return r.ha_thuc_tong > 0 ? (r.ha_thuc_han_tb + r.ha_thuc_han_nang) / r.ha_thuc_tong * 100 : 0; })]);
  if (refEdge && rows.every(function (r) { return r.ref_tvdi_mean !== undefined; })) {
    tests.push(['TVDI trung bình, cạnh chung nhiều năm', rows.map(function (r) { return r.ref_tvdi_mean; })]);
    tests.push(['% diện tích hạn trung bình + nặng, cạnh chung nhiều năm',
      rows.map(function (r) {
        var t = r.ha_ref_am_uot + r.ha_ref_khong_han + r.ha_ref_han_nhe + r.ha_ref_han_tb + r.ha_ref_han_nang;
        return t > 0 ? (r.ha_ref_han_tb + r.ha_ref_han_nang) / t * 100 : 0;
      })]);
  }
  var out = [
    'KIỂM CHỨNG VỚI SPI-3 THÁNG 3 (Spearman), số năm n = ' + n + ' (' + rows.map(function (r) { return r.nam; }).join(', ') + ')',
    'Cách đọc: SPI-3 càng thấp là càng thiếu mưa (khô). Nếu chỉ số phản ánh đúng mức khô thì năm SPI-3 thấp',
    'phải có LST/TVDI cao, nên hệ số rho kỳ vọng là ÂM. Cần |rho| >= ' + crit + ' (n = ' + n + ') mới có ý nghĩa thống kê 5%.',
    'Số năm có hạn khí tượng thật sự (SPI-3 <= -1) trong tháng 3: ' + nDry + ' / ' + n +
      (nDry === 0 ? ' -> độ tương phản về mưa thấp, nên khó đạt ý nghĩa thống kê.' : '.'),
    ''];
  tests.forEach(function (t) {
    var rho = spearman(spi, t[1]);
    var signif = crit !== null && Math.abs(rho) >= crit;
    var dau = Math.abs(rho) < 0.2 ? 'gần như không có quan hệ' : (rho < 0 ? 'đúng dấu (âm)' : 'sai dấu (dương)');
    out.push('  - ' + t[0] + ': rho = ' + rho.toFixed(2) + ' | ' + dau + ' | ' +
             (signif ? 'CÓ ý nghĩa 5%' : 'chưa đủ ý nghĩa 5%'));
    valRows.push({tieu_chi: t[0], so_nam: n, rho_spearman: Math.round(rho * 1000) / 1000,
                  rho_toi_han_5pct: crit, dau_ky_vong: 'am', dau_thuc_te: Math.abs(rho) < 0.2 ? 'khong_ro' : (rho < 0 ? 'am' : 'duong'),
                  co_y_nghia_5pct: signif ? 'co' : 'khong'});
  });
  if (doPrint) print(out.join('\n'));
}

// ---------- 9. XUẤT KẾT QUẢ (MỖI CHỈ SỐ 1 FILE RIÊNG, ĐỦ TẤT CẢ CÁC NĂM ĐÃ CHẠY) ----------
function pickLayer(r, L) {
  if (L === 'NDVI') return r.ndviA;
  if (L === 'LST') return r.lstA;
  if (L === 'TVDI') return r.tvdiA;
  if (L === 'TVDI_CLASS') return r.clsA.toFloat();
  if (L === 'TVDI_REF') return r.refTvdiA || null;
  if (L === 'SOURCE') return r.srcA.toFloat();
  return null;
}

function exportOne(img, name) {
  Export.image.toDrive({
    image: img.toFloat().unmask(-9999),
    description: name, folder: FOLDER, fileNamePrefix: name,
    region: aoi.bounds(), crs: CRS, scale: 30, maxPixels: 1e13,
    fileFormat: 'GeoTIFF', formatOptions: {noData: -9999}
  });
}

function exportAll() {
  var years = Object.keys(store).sort();
  if (years.length === 0) { status.setValue('⚠️ Chưa có kết quả nào để xuất.'); return; }
  var count = 0, mm = (THANG < 10 ? '0' + THANG : String(THANG));
  years.forEach(function (y) {
    EXPORT_LAYERS.forEach(function (L) {
      var img = pickLayer(store[y], L);
      if (!img) return;
      exportOne(img, L + '_DauGiay_' + y + '_' + mm);
      count++;
    });
  });
  if (EXPORT_DEM) { exportOne(dem.clip(aoi), 'DEM_DauGiay_SRTM'); count++; }
  Export.table.toDrive({
    collection: ee.FeatureCollection(summary.map(function (r) { return ee.Feature(null, r); })),
    description: 'TVDI_DauGiay_tong_hop_thang' + THANG, folder: FOLDER,
    fileNamePrefix: 'TVDI_DauGiay_tong_hop_thang' + THANG, fileFormat: 'CSV'
  });
  validation(false);
  var nCsv = 1;
  if (valRows.length) {
    Export.table.toDrive({
      collection: ee.FeatureCollection(valRows.map(function (r) { return ee.Feature(null, r); })),
      description: 'kiem_chung_SPI3_thang' + THANG, folder: FOLDER,
      fileNamePrefix: 'kiem_chung_SPI3_thang' + THANG, fileFormat: 'CSV'
    });
    nCsv++;
  }
  status.setValue('Đã tạo ' + count + ' task ảnh cho ' + years.length + ' năm (' + years.join(', ') +
    ') + ' + nCsv + ' task CSV (bảng tổng hợp' + (valRows.length ? ', kết quả kiểm chứng SPI' : '') +
    '). Mở tab Tasks và bấm RUN.');
}

// ---------- 11. BƯỚC 2: MẶT NẠ ĐẤT NÔNG NGHIỆP (DYNAMIC WORLD) ----------
var DW_BANDS = ['water', 'trees', 'grass', 'flooded_vegetation', 'crops', 'shrub_and_scrub', 'built', 'bare', 'snow_and_ice'];
var DW_NAMES = ['Nước', 'Cây (trees)', 'Cỏ (grass)', 'Thực vật ngập nước', 'Cây trồng (crops)', 'Cây bụi', 'Xây dựng', 'Đất trống', 'Băng tuyết'];
var DW_PAL = ['419BDF', '397D49', '88B053', '7A87C6', 'E49635', 'DFC35A', 'C4281B', 'A59B8F', 'B39FE1'];
var DW_PROJ = ee.Image(ee.ImageCollection(DW_COL).filterBounds(aoi).first()).select('label').projection();
var LC_GROUPS = [
  {id: 'CHN', ten: 'Cây hàng năm (DW: crops)', classes: DW_CHN_CLASSES},
  {id: 'CLN', ten: 'Cây lâu năm (DW: trees, xấp xỉ)', classes: DW_CLN_CLASSES},
  {id: 'NN',  ten: 'Đất nông nghiệp (CHN + CLN)', classes: DW_CHN_CLASSES.concat(DW_CLN_CLASSES)}
];
var LC_MODES = ['theo_nam', 'on_dinh'];

// Nhãn Dynamic World của 12 tháng kết thúc cuối tháng THANG của năm `year`: lớp có XÁC SUẤT TRUNG BÌNH lớn nhất
// (ổn định hơn nhãn "mode" của từng ngày vì không bị ảnh hưởng bởi mây, bóng mây từng cảnh)

var dwCache = {};

function dwYear(year) {
  if (dwCache[year]) return dwCache[year];

  // Lấy dữ liệu từ 01/01 đến hết 31/12 của chính năm đó
  var start = ee.Date.fromYMD(Number(year), 1, 1);
  var end = ee.Date.fromYMD(Number(year) + 1, 1, 1);

  var col = ee.ImageCollection(DW_COL)
    .filterBounds(aoi)
    .filterDate(start, end)
    .select(DW_BANDS);

  // Tính xác suất trung bình của 9 lớp trong năm
  var prob = col.mean().setDefaultProjection(DW_PROJ);

  // Chọn lớp có xác suất trung bình lớn nhất
  var label = prob.toArray()
    .arrayArgmax()
    .arrayGet([0])
    .toInt()
    .rename('label');

  var pmax = prob.reduce(ee.Reducer.max()).rename('pmax');

  var o = {
    label: label.setDefaultProjection(DW_PROJ).clip(aoi),
    pmax: pmax.setDefaultProjection(DW_PROJ).clip(aoi)
  };

  dwCache[year] = o;
  return o;
}

// Mặt nạ 10 m (0/1) của một nhóm lớp trong một năm
function mask10(year, classes) {
  var d = dwYear(year), m = ee.Image(0);
  classes.forEach(function (c) { m = m.or(d.label.eq(c)); });
  return m.and(d.pmax.gte(DW_MIN_PROB)).unmask(0).setDefaultProjection(DW_PROJ);
}

// Số năm (0..N) mỗi pixel thuộc một nhóm lớp
var stableCntCache = {};
function stableCount(key, classes) {
  if (stableCntCache[key]) return stableCntCache[key];
  var ims = NAM.map(function (y) { return mask10(y, classes); });
  stableCntCache[key] = ee.ImageCollection(ims).sum().setDefaultProjection(DW_PROJ);
  return stableCntCache[key];
}

// Mặt nạ ổn định 10 m. CLN: 'trees' >= DW_STABLE_MIN_YEARS_CLN năm. CHN: 'crops' >= DW_STABLE_MIN_YEARS_CHN năm
// và CHƯA là CLN ổn định (CLN được ưu tiên nên hai mặt nạ không chồng nhau). NN = CHN hợp CLN.
function stable10(groupId) {
  var cln = stableCount('CLN', DW_CLN_CLASSES).gte(DW_STABLE_MIN_YEARS_CLN);
  var chn = stableCount('CHN', DW_CHN_CLASSES).gte(DW_STABLE_MIN_YEARS_CHN).and(cln.not());
  var m = groupId === 'CLN' ? cln : (groupId === 'CHN' ? chn : chn.or(cln));
  return m.setDefaultProjection(DW_PROJ);
}

// Gộp 10 m -> 30 m bằng tỷ lệ diện tích thuộc nhóm; giữ pixel 30 m khi >= DW_PURE_FRAC
// Ảnh mã 1..10 của một năm: CHN cấp TVDI 1-5 -> 1..5; CLN cấp TVDI 1-5 -> 6..10 (CHN ưu tiên nếu có chồng)
function typeCoded(r, year, mode) {
  var chn = r.clsA.updateMask(lcMask(year, LC_GROUPS[0], mode));
  var cln = r.clsA.add(5).updateMask(lcMask(year, LC_GROUPS[1], mode));
  return chn.unmask(cln).toInt().rename('TVDI_LOAI');
}

// Ảnh loại đất (1 = CHN, 2 = CLN) theo mặt nạ của một năm/chế độ
function landTypeImage(year, mode) {
  var chn = lcMask(year, LC_GROUPS[0], mode).selfMask();
  var cln = lcMask(year, LC_GROUPS[1], mode).selfMask().multiply(2);
  return chn.unmask(cln).toInt().rename('LOAI_DAT');
}

var lcMaskCache = {};
function lcMask(year, group, mode) {
  var key = group.id + '|' + mode + '|' + (mode === 'on_dinh' ? 'all' : year);   // mặt nạ ổn định dùng chung cho mọi năm
  if (lcMaskCache[key]) return lcMaskCache[key];
  var m10 = mode === 'on_dinh' ? stable10(group.id) : mask10(year, group.classes);
  var frac = m10.reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 64}).reproject({crs: CRS, scale: 30});
  lcMaskCache[key] = frac.gte(DW_PURE_FRAC).rename('M');
  return lcMaskCache[key];
}

// Thành phần các lớp Dynamic World trong xã theo từng năm (để kiểm tra trước khi tin mặt nạ)
function dwQA() {
  var o = {};
  NAM.forEach(function (y) {
    o[y] = ee.Image.pixelArea().divide(10000).addBands(dwYear(y).label).reduceRegion({
      reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'label'}),
      geometry: aoi, scale: 10, maxPixels: 1e9, tileScale: 4
    }).get('groups');
  });
  status.setValue('⏳ Đang tính thành phần các lớp Dynamic World...');
  ee.Dictionary(o).evaluate(function (r, err) {
    if (err || !r) { status.setValue('⚠️ ' + err); return; }
    var lines = ['THÀNH PHẦN DYNAMIC WORLD TRONG XÃ (ha), 12 tháng kết thúc cuối tháng ' + THANG + ':'];
    NAM.forEach(function (y) {
      var a = {};
      (r[y] || []).forEach(function (g) { a[Math.round(g.label)] = g.sum; });
      var tot = Object.keys(a).reduce(function (s, k) { return s + a[k]; }, 0);
      lines.push(y + ': ' + DW_NAMES.map(function (nm, k) {
        return nm + ' ' + (a[k] ? a[k].toFixed(0) : '0') + ' (' + (tot > 0 && a[k] ? (a[k] / tot * 100).toFixed(1) : '0.0') + '%)';
      }).join(' | '));
    });
    print(lines.join('\n'));
    status.setValue('✅ Đã in thành phần Dynamic World ở Console.');
  });
}

var lcRows = [], lcValRows = [], lcErrors = [];

function runLandcover() {
  var ys = Object.keys(store).sort();
  if (ys.length === 0) { status.setValue('⚠️ Hãy chạy các năm ở Bước 1 trước.'); return; }
  lcRows = []; lcValRows = []; lcErrors = [];
  var jobs = [];
  LC_MODES.forEach(function (mode) {
    ys.forEach(function (y) { LC_GROUPS.forEach(function (g) { jobs.push({y: y, mode: mode, g: g}); }); });
  });
  var i = 0;

  function runJob(j, attempt) {
    var r = store[j.y];
    status.setValue('⏳ Dynamic World ' + j.mode + ' | ' + j.y + ' | ' + j.g.id + ' (' + i + '/' + jobs.length + ')' +
      (attempt > 0 ? ' - thử lại lần ' + attempt : ''));
    var M = lcMask(j.y, j.g, j.mode);
    var realM = M.and(r.srcA.gt(0)).and(r.srcA.lt(SRC_SPATIAL));
    var tv = r.tvdiA.updateMask(M), tvR = r.tvdiA.updateMask(realM);
    ee.Dictionary({
      areas: areasOf(r.clsA.updateMask(M)), areasReal: areasOf(r.clsA.updateMask(realM)),
      mean: meanOf(tv), meanReal: meanOf(tvR),
      median: tv.reduceRegion({reducer: ee.Reducer.median(), geometry: aoi, crs: CRS, scale: 30,
                               maxPixels: 1e9, tileScale: 4}).values().get(0)
    }).evaluate(function (res, err) {
      if (err || !res) {
        if (attempt < DW_RETRY) { runJob(j, attempt + 1); return; }
        lcErrors.push(j.mode + ' | ' + j.y + ' | ' + j.g.id + ': ' + String(err));
        next(); return;
      }
      var ha = parseAreas(res.areas), haR = parseAreas(res.areasReal);
      var tot = ha.reduce(function (a, v) { return a + v; }, 0), totR = haR.reduce(function (a, v) { return a + v; }, 0);
      function p(v, t) { return t > 0 ? Math.round(v / t * 1000) / 10 : 0; }
      lcRows.push({
        nam: Number(j.y), che_do: j.mode, nhom: j.g.id, do_tin_cay: r.row.do_tin_cay,
        pct_noi_suy_nam: r.row.pct_noi_suy, ha_nhom: Math.round(tot * 10) / 10,
        mau_nho: tot < DW_MIN_GROUP_HA ? 'co' : 'khong',
        pct_xa: p(tot, r.row.ha_tong),
        ha_c1: ha[0], ha_c2: ha[1], ha_c3: ha[2], ha_c4: ha[3], ha_c5: ha[4],
        pct_c1: p(ha[0], tot), pct_c2: p(ha[1], tot), pct_c3: p(ha[2], tot), pct_c4: p(ha[3], tot), pct_c5: p(ha[4], tot),
        pct_han_tb_nang: p(ha[3] + ha[4], tot),
        tvdi_mean: res.mean, tvdi_median: res.median,
        tvdi_xa: r.row.tvdi_mean, tvdi_chenh_xa: Math.round((res.mean - r.row.tvdi_mean) * 1000) / 1000,
        ha_thuc: Math.round(totR * 10) / 10, tvdi_mean_thuc: res.meanReal,
        pct_han_tb_nang_thuc: p(haR[3] + haR[4], totR)
      });
      next();
    });
  }
  function next() {
    if (i >= jobs.length) { lcDone(ys); return; }
    runJob(jobs[i++], 0);
  }
  next();
}

// Kiểm chứng SPI-3 theo từng nhóm (tất cả các năm, và bỏ năm độ tin cậy C) cho 2 chỉ số:
// tvdi_mean (TVDI trung bình nhóm) và tvdi_chenh_xa (TVDI nhóm trừ TVDI cả xã, giảm ảnh hưởng chuẩn hóa từng cảnh ảnh)
function lcValidate(ys) {
  var out = ['KIỂM CHỨNG SPI-3 THEO NHÓM ĐẤT NÔNG NGHIỆP (Spearman; kỳ vọng ÂM; |rho| tối thiểu cho ý nghĩa 5% phụ thuộc n)'];
  LC_MODES.forEach(function (mode) {
    LC_GROUPS.forEach(function (g) {
      ['tvdi_mean', 'tvdi_chenh_xa'].forEach(function (metric) {
        [false, true].forEach(function (dropC) {
          var rows = lcRows.filter(function (r) {
            return r.che_do === mode && r.nhom === g.id && r[metric] !== undefined && r[metric] !== null &&
                   SPI3[r.nam] !== undefined && (!dropC || r.do_tin_cay !== 'C');
          });
          var n = rows.length;
          if (n < 5) return;
          var rho = spearman(rows.map(function (r) { return SPI3[r.nam]; }), rows.map(function (r) { return r[metric]; }));
          var crit = rhoCrit(n), sig = crit !== null && Math.abs(rho) >= crit;
          var mauNho = rows.some(function (r) { return r.mau_nho === 'co'; });
          out.push('  - ' + mode + ' | ' + g.id + ' | ' + metric + ' | ' + (dropC ? 'bỏ năm độ tin cậy C' : 'tất cả các năm') +
                   ' (n = ' + n + '): rho = ' + rho.toFixed(2) + (rho < 0 ? ' (đúng dấu)' : ' (sai dấu)') + ' | ' +
                   (sig ? 'CÓ ý nghĩa 5%' : 'chưa đủ ý nghĩa 5%') + (mauNho ? ' | NHÓM MẪU NHỎ' : ''));
          lcValRows.push({che_do: mode, nhom: g.id, chi_so: metric, bo_nam_C: dropC ? 'co' : 'khong', so_nam: n,
                          rho_spearman: Math.round(rho * 1000) / 1000, rho_toi_han_5pct: crit,
                          co_y_nghia_5pct: sig ? 'co' : 'khong', mau_nho: mauNho ? 'co' : 'khong'});
        });
      });
    });
  });
  print(out.join('\n'));
}

// Kiểm tra tính hợp lý vật lý: cây hàng năm (hay trống/bỏ hoá trong mùa khô) nên khô hơn cây lâu năm (tán kín)
function lcPhysical(ys) {
  var out = ['KIỂM TRA HỢP LÝ: TVDI cây hàng năm (CHN) so với cây lâu năm (CLN) trong cùng năm'];
  LC_MODES.forEach(function (mode) {
    var diffs = [];
    ys.forEach(function (y) {
      var a = lcRows.filter(function (q) { return q.nam === Number(y) && q.che_do === mode && q.nhom === 'CHN'; })[0];
      var b = lcRows.filter(function (q) { return q.nam === Number(y) && q.che_do === mode && q.nhom === 'CLN'; })[0];
      if (a && b && a.tvdi_mean !== undefined && b.tvdi_mean !== undefined) diffs.push(a.tvdi_mean - b.tvdi_mean);
    });
    if (diffs.length === 0) return;
    var pos = diffs.filter(function (d) { return d > 0; }).length;
    var mean = diffs.reduce(function (s, d) { return s + d; }, 0) / diffs.length;
    out.push('  - ' + mode + ': CHN khô hơn CLN ở ' + pos + '/' + diffs.length + ' năm; chênh TVDI trung bình (CHN - CLN) = ' + mean.toFixed(3));
  });
  print(out.join('\n'));
}

function lcDone(ys) {
  status.setValue('✅ Xong Bước 2: ' + lcRows.length + ' dòng thống kê. Xem bảng và biểu đồ ở Console, bấm "Xuất" để lưu CSV và raster.');
  print('THỐNG KÊ TVDI THEO NHÓM ĐẤT NÔNG NGHIỆP (Dynamic World):', lcRows);
  if (lcErrors.length) print('CÁC PHÉP TÍNH LỖI SAU ' + (DW_RETRY + 1) + ' LẦN THỬ (thiếu trong bảng): ' + lcErrors.join(' ; '));
  var small = lcRows.filter(function (r) { return r.mau_nho === 'co' && r.nhom !== 'NN'; })
    .map(function (r) { return r.che_do + '/' + r.nhom + '/' + r.nam + ' (' + r.ha_nhom + ' ha)'; });
  if (small.length) print('NHÓM MẪU NHỎ (< ' + DW_MIN_GROUP_HA + ' ha, TVDI trung bình kém tin cậy): ' + small.join(', '));
  LC_MODES.forEach(function (mode) {
    var fcs = ys.map(function (y) {
      var p = {nam: y};
      LC_GROUPS.forEach(function (g) {
        var r = lcRows.filter(function (q) { return q.nam === Number(y) && q.che_do === mode && q.nhom === g.id; })[0];
        p[g.id] = r && r.tvdi_mean !== undefined && r.tvdi_mean !== null ? r.tvdi_mean : 0;
        p['% ' + g.id] = r && r.pct_han_tb_nang !== undefined ? r.pct_han_tb_nang : 0;
        p['d_' + g.id] = r && r.tvdi_chenh_xa !== undefined ? r.tvdi_chenh_xa : 0;
      });
      return ee.Feature(null, p);
    });
    var fc = ee.FeatureCollection(fcs);
    print(ui.Chart.feature.byFeature(fc, 'nam', ['CHN', 'CLN', 'NN']).setChartType('LineChart').setOptions({
      title: 'TVDI trung bình theo nhóm đất nông nghiệp, chế độ ' + mode + ' (năm độ tin cậy C: 2022, 2025 nếu có)',
      hAxis: {title: 'Năm'}, vAxis: {title: 'TVDI'}, pointSize: 5, legend: {position: 'right'}}));
    print(ui.Chart.feature.byFeature(fc, 'nam', ['d_CHN', 'd_CLN']).setChartType('ColumnChart').setOptions({
      title: 'TVDI nhóm trừ TVDI cả xã (chế độ ' + mode + '): dương = khô hơn mức trung bình của xã',
      hAxis: {title: 'Năm'}, vAxis: {title: 'chênh TVDI'}, legend: {position: 'right'}}));
    print(ui.Chart.feature.byFeature(fc, 'nam', ['% CHN', '% CLN', '% NN']).setChartType('ColumnChart').setOptions({
      title: '% diện tích hạn trung bình + nặng (TVDI >= 0,6) theo nhóm, chế độ ' + mode,
      hAxis: {title: 'Năm'}, vAxis: {title: '%'}, legend: {position: 'right'}}));
  });
  lcPhysical(ys);
  lcValidate(ys);
}

function lcExportAll() {
  if (lcRows.length === 0) { status.setValue('⚠️ Chưa có thống kê Bước 2. Bấm "Bước 2" trước.'); return; }
  var ys = Object.keys(store).sort(), mm = (THANG < 10 ? '0' + THANG : String(THANG)), count = 0;
  var modes = DW_EXPORT_BOTH_MODES ? LC_MODES : [DW_EXPORT_MODE];
  modes.forEach(function (mode) {
    ys.forEach(function (y) {
      // (a) MỖI NĂM 1 ẢNH RIÊNG: TVDI theo loại cây, mã 1-5 = CHN cấp TVDI 1-5, mã 6-10 = CLN cấp TVDI 1-5
      exportOne(typeCoded(store[y], y, mode), 'TVDI_LOAI_' + mode + '_DauGiay_' + y + '_' + mm);
      count++;
      // (b) TVDI (liên tục) và cấp TVDI đã mặt nạ riêng cho từng nhóm
      [LC_GROUPS[0], LC_GROUPS[1]].forEach(function (g) {
        var M = lcMask(y, g, mode);
        DW_EXPORT_RASTERS.forEach(function (L) {
          var base = L === 'TVDI' ? store[y].tvdiA : store[y].clsA.toFloat();
          exportOne(base.updateMask(M), L + '_' + g.id + '_' + mode + '_DauGiay_' + y + '_' + mm);
          count++;
        });
      });
      // (c) loại đất của chế độ theo năm (1 = CHN, 2 = CLN)
      if (mode === 'theo_nam') { exportOne(landTypeImage(y, mode).clip(aoi), 'LOAI_DAT_theo_nam_DauGiay_' + y); count++; }
    });
    if (mode === 'on_dinh') {
      exportOne(landTypeImage(ys[0], mode).clip(aoi), 'LOAI_DAT_on_dinh_DauGiay'); count++;
      [LC_GROUPS[0], LC_GROUPS[1]].forEach(function (g) {
        exportOne(lcMask(ys[0], g, 'on_dinh').clip(aoi), 'MASK_' + g.id + '_on_dinh_DauGiay'); count++;
      });
    }
  });
  Export.table.toDrive({
    collection: ee.FeatureCollection(lcRows.map(function (r) { return ee.Feature(null, r); })),
    description: 'DW_TVDI_thong_ke_theo_nhom', folder: FOLDER, fileNamePrefix: 'DW_TVDI_thong_ke_theo_nhom', fileFormat: 'CSV'
  });
  if (lcValRows.length) {
    Export.table.toDrive({
      collection: ee.FeatureCollection(lcValRows.map(function (r) { return ee.Feature(null, r); })),
      description: 'DW_kiem_chung_SPI3_theo_nhom', folder: FOLDER, fileNamePrefix: 'DW_kiem_chung_SPI3_theo_nhom', fileFormat: 'CSV'
    });
  }
  status.setValue('Đã tạo ' + count + ' task raster (gồm ' + ys.length + ' ảnh TVDI_LOAI, mỗi năm 1 ảnh) + ' +
    (lcValRows.length ? 2 : 1) + ' task CSV. Mở tab Tasks và bấm RUN.');
}

// =====================================================================
// 12. CHỌN ĐIỂM MẪU THỰC ĐỊA TRONG VÙNG HẠN NHẤT CỦA MẶT NẠ (CHN / CLN)  -  v2
// THAY TOÀN BỘ khối cũ (từ dòng "// 12. CHỌN ĐIỂM MẪU..." đến trước dòng
// "// ---------- 10. GIAO DIỆN ----------") bằng khối này.
// Yêu cầu: đã chạy Bước 1 (các năm có trong `store`). Không cần chạy Bước 2.
//
// SỬA SO VỚI v1 (lỗi "Earth Engine capacity exceeded"):
//  - v1 bắt Earth Engine tính cả xã trong một lượt, 3 lần (phân vị, diện tích, lấy mẫu + sắp xếp).
//  - v2 chia xã thành lưới SMP_GRID x SMP_GRID ô; mỗi ô chỉ lấy MỘT lượt các pixel ứng viên.
//    Ô nào vẫn lỗi thì tự chia thành 4 ô nhỏ (tối đa SMP_MAX_SPLIT lần chia).
//  - Phân vị TVDI, chọn ngẫu nhiên, kiểm tra khoảng cách đều làm trên trình duyệt (client).
//
// LOGIC:
//  1. TVDI xếp hạng = TVDI trung bình các năm đủ tin cậy (bỏ năm độ tin cậy C), chỉ pixel đo thực
//     (bỏ pixel nội suy), pixel phải có >= SMP_MIN_YEARS năm đo thực. Hoặc SMP_YEAR = '2024' (một năm).
//  2. Mặt nạ 'on_dinh' của CHN và CLN; tùy chọn chỉ giữ pixel nằm trong lòng mảng (8 pixel lân cận cùng nhóm).
//  3. "Vùng hạn nhất" = top SMP_DRY_TOP_PCT % TVDI trong từng nhóm.
//  4. Xáo trộn ngẫu nhiên (có seed) các pixel trong vùng đó, chọn lần lượt sao cho hai điểm cách nhau
//     >= SMP_MIN_DIST_M mét, cho đến đủ SMP_PLAN[nhóm] điểm.
//  5. Sắp thứ tự đi kiểu "điểm gần nhất tiếp theo" (xấp xỉ).
//  6. Xuất CSV: stt, nhom, lat, lon, toa_do ("lat, lon" dán vào Google Maps), link, tvdi, nam_tvdi,
//     cùng 2 cột trống loai_dat_thuc_te, ghi_chu để ghi ngoài thực địa.
// =====================================================================
var SMP_MODE = 'on_dinh';          // chế độ mặt nạ (nên dùng 'on_dinh')
var SMP_YEAR = 'all';              // 'all' = TB các năm đủ tin cậy; hoặc một năm, ví dụ '2024' (nhẹ hơn nhiều)
var SMP_MIN_YEARS = 3;             // (khi 'all') pixel phải có TVDI đo thực ít nhất từng ấy năm
var SMP_DRY_TOP_PCT = 10;          // vùng hạn nhất = top x% TVDI trong từng nhóm
var SMP_PLAN = {CHN: 50, CLN: 50}; // số điểm mỗi nhóm (đặt 0 để bỏ nhóm)
var SMP_MIN_DIST_M = 100;          // khoảng cách tối thiểu giữa 2 điểm (m)
var SMP_INTERIOR = true;           // chỉ lấy pixel nằm trong lòng mảng mặt nạ (đặt false nếu quá ít ứng viên)
var SMP_SEED = 42;                 // đổi số này để ra bộ điểm ngẫu nhiên khác
var SMP_GRID = 3;                  // chia xã thành SMP_GRID x SMP_GRID ô (tăng lên 4-5 nếu vẫn lỗi)
var SMP_MAX_SPLIT = 2;             // số lần tự chia nhỏ một ô khi ô đó bị lỗi

function haversineM(a, b) {
  var R = 6371000, rad = Math.PI / 180;
  var dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  var h = Math.pow(Math.sin(dLat / 2), 2) +
          Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.pow(Math.sin(dLon / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Sắp thứ tự đi: bắt đầu từ điểm cực tây, mỗi lần đi tới điểm chưa đến gần nhất
function orderRoute(pts) {
  var left = pts.slice(), route = [];
  var cur = left.reduce(function (m, p) { return p.lon < m.lon ? p : m; }, left[0]);
  left.splice(left.indexOf(cur), 1);
  route.push(cur);
  while (left.length) {
    var best = 0, bd = Infinity;
    for (var q = 0; q < left.length; q++) {
      var d = haversineM(cur, left[q]);
      if (d < bd) { bd = d; best = q; }
    }
    cur = left.splice(best, 1)[0];
    route.push(cur);
  }
  return route;
}

// Bộ sinh số ngẫu nhiên có seed (mulberry32) và xáo trộn Fisher-Yates
function makeRng(seed) {
  var s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;   // 1 .. 2147483646
  return function () {
    s = (s * 16807) % 2147483647;                           // Park-Miller, không dùng Math.imul (GEE không có)
    return (s - 1) / 2147483646;
  };
}
function shuffleSeeded(arr, seed) {
  var rng = makeRng(seed), a = arr.slice();
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(rng() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function percentileOf(sortedAsc, p) {
  var n = sortedAsc.length;
  var k = Math.min(n - 1, Math.max(0, Math.ceil(p / 100 * n) - 1));
  return sortedAsc[k];
}
function split4(c) {
  var mx = (c.w + c.e) / 2, my = (c.s + c.n) / 2, d = c.depth + 1;
  return [{w: c.w, e: mx, s: c.s, n: my, depth: d}, {w: mx, e: c.e, s: c.s, n: my, depth: d},
          {w: c.w, e: mx, s: my, n: c.n, depth: d}, {w: mx, e: c.e, s: my, n: c.n, depth: d}];
}

function sampleDriest() {
  var ys = Object.keys(store).sort();
  if (ys.length === 0) { status.setValue('⚠️ Hãy chạy các năm ở Bước 1 trước.'); return; }
  if (SMP_MODE === 'theo_nam' && SMP_YEAR === 'all') {
    status.setValue('⚠️ Chế độ theo_nam cần đặt SMP_YEAR là một năm cụ thể.'); return;
  }
  var useYears = SMP_YEAR === 'all'
    ? ys.filter(function (y) { return store[y].row.do_tin_cay !== 'C'; })
    : [String(SMP_YEAR)];
  if (useYears.length === 0 || !store[useYears[0]]) {
    status.setValue('⚠️ Không có năm nào dùng được (kiểm tra SMP_YEAR hoặc độ tin cậy các năm).'); return;
  }
  var maskYear = SMP_YEAR === 'all' ? ys[0] : String(SMP_YEAR);
  var plan = ['CHN', 'CLN'].filter(function (g) { return SMP_PLAN[g] > 0; });
  if (plan.length === 0) { status.setValue('⚠️ SMP_PLAN không có nhóm nào > 0.'); return; }

  // TVDI chỉ pixel đo thực, trung bình qua các năm được chọn
  var col = ee.ImageCollection(useYears.map(function (y) {
    var s = store[y];
    var measured = s.srcA.gt(0).and(s.srcA.lt(SRC_SPATIAL));
    return s.tvdiA.updateMask(measured).rename('TVDI');
  }));
  var minYears = SMP_YEAR === 'all' ? Math.min(SMP_MIN_YEARS, useYears.length) : 1;
  var tv = col.mean().updateMask(col.count().gte(minYears)).rename('TVDI');

  // Mặt nạ (0/1) của từng nhóm, tùy chọn chỉ giữ pixel trong lòng mảng
  var cores = {};
  ['CHN', 'CLN'].forEach(function (gid) {
    var grp = LC_GROUPS.filter(function (q) { return q.id === gid; })[0];
    var M = lcMask(maskYear, grp, SMP_MODE);
    cores[gid] = SMP_INTERIOR ? M.focalMin({radius: 1, units: 'pixels', kernelType: 'square'}) : M;
  });
  var img = ee.Image.cat([tv, cores.CHN.rename('chn'), cores.CLN.rename('cln'), ee.Image.pixelLonLat()])
    .updateMask(tv.mask().and(cores.CHN.or(cores.CLN)));

  status.setValue('⏳ Xác định khung bao của xã...');
  aoi.bounds().coordinates().evaluate(function (c, err) {
    if (err || !c) { status.setValue('⚠️ Không lấy được khung bao của xã: ' + err); return; }
    var ring = c[0];
    var xs = ring.map(function (p) { return p[0]; }), yv = ring.map(function (p) { return p[1]; });
    var w = Math.min.apply(null, xs), e = Math.max.apply(null, xs);
    var s = Math.min.apply(null, yv), n = Math.max.apply(null, yv);

    var queue = [], G = SMP_GRID;
    for (var a = 0; a < G; a++) {
      for (var b = 0; b < G; b++) {
        queue.push({w: w + (e - w) * a / G, e: w + (e - w) * (a + 1) / G,
                    s: s + (n - s) * b / G, n: s + (n - s) * (b + 1) / G, depth: 0});
      }
    }
    var pool = {CHN: [], CLN: []}, seen = {}, done = 0, failed = [];

    function work() {
      if (queue.length === 0) { selectPoints(); return; }
      var cell = queue.shift();
      done++;
      status.setValue('⏳ Lấy pixel ứng viên: ô ' + done + ' (còn ' + queue.length + ' ô chờ, ' +
                      'đã có ' + (pool.CHN.length + pool.CLN.length) + ' pixel)...');
      var region = ee.Geometry.Rectangle([cell.w, cell.s, cell.e, cell.n], 'EPSG:4326', false);
      var fc = img.sample({region: region, projection: ee.Projection(CRS), scale: 30, tileScale: 8});
      ee.List(fc.reduceColumns({
        reducer: ee.Reducer.toList(5),
        selectors: ['TVDI', 'chn', 'cln', 'longitude', 'latitude']
      }).get('list')).evaluate(function (rows, err2) {
        if (err2 || !rows) {
          if (cell.depth < SMP_MAX_SPLIT) { queue = split4(cell).concat(queue); }
          else { failed.push(cell.w.toFixed(4) + ',' + cell.s.toFixed(4) + ': ' + err2); }
          work(); return;
        }
        rows.forEach(function (r) {
          var key = r[3].toFixed(6) + ',' + r[4].toFixed(6);
          if (seen[key]) return;                       // loại trùng ở biên giữa các ô
          seen[key] = 1;
          var item = {tvdi: r[0], lon: r[3], lat: r[4]};
          if (r[1] >= 0.5) { item.nhom = 'CHN'; pool.CHN.push(item); }
          else if (r[2] >= 0.5) { item.nhom = 'CLN'; pool.CLN.push(item); }
        });
        work();
      });
    }

    function selectPoints() {
      var picked = [], notes = [];
      plan.forEach(function (gid, gi) {
        var arr = pool[gid];
        if (arr.length === 0) { notes.push(gid + ': KHÔNG có pixel ứng viên'); return; }
        var sorted = arr.map(function (v) { return v.tvdi; }).sort(function (p, q) { return p - q; });
        var thr = percentileOf(sorted, 100 - SMP_DRY_TOP_PCT);
        var dry = arr.filter(function (v) { return v.tvdi >= thr; });
        var order = shuffleSeeded(dry, SMP_SEED + gi);
        var chosen = [];
        for (var k = 0; k < order.length && chosen.length < SMP_PLAN[gid]; k++) {
          var far = chosen.every(function (c2) { return haversineM(c2, order[k]) >= SMP_MIN_DIST_M; });
          if (far) chosen.push(order[k]);
        }
        picked = picked.concat(chosen);
        notes.push(gid + ': ứng viên ' + arr.length + ' pixel (' + (arr.length * 0.09).toFixed(0) + ' ha)' +
                   ' | ngưỡng TVDI >= ' + thr.toFixed(3) + ' | vùng hạn nhất ' + dry.length + ' pixel (' +
                   (dry.length * 0.09).toFixed(0) + ' ha) | chọn ' + chosen.length + '/' + SMP_PLAN[gid]);
        Map.addLayer(tv.updateMask(cores[gid]).updateMask(tv.gte(thr)),
                     {min: 0.5, max: 1, palette: ['FFF200', 'F4A460', 'FF0000']}, 'Vùng hạn nhất ' + gid, false);
      });
      if (failed.length) {
        notes.push('CẢNH BÁO: ' + failed.length + ' ô vẫn lỗi sau khi chia nhỏ (vùng đó bị thiếu ứng viên): ' + failed.join(' ; '));
      }
      if (picked.length === 0) { status.setValue('⚠️ Không chọn được điểm nào. ' + notes.join(' ; ')); print(notes.join('\n')); return; }

      var route = orderRoute(picked);
      var yearsLabel = SMP_YEAR === 'all' ? 'TB ' + useYears.join('/') : String(SMP_YEAR);
      var rows = route.map(function (p, k) {
        var lat = Math.round(p.lat * 1e6) / 1e6, lon = Math.round(p.lon * 1e6) / 1e6;
        return {
          stt: k + 1, nhom: p.nhom, lat: lat, lon: lon,
          toa_do: lat + ', ' + lon,
          link_google_maps: 'https://www.google.com/maps?q=' + lat + ',' + lon,
          tvdi: Math.round(p.tvdi * 1000) / 1000, nam_tvdi: yearsLabel,
          loai_dat_thuc_te: '', ghi_chu: ''
        };
      });
      print('ĐIỂM MẪU THỰC ĐỊA (' + rows.length + ' điểm), thứ tự đi gần đúng theo stt:', rows);
      print(notes.join('\n'));

      var pts = ee.FeatureCollection(rows.map(function (r) {
        return ee.Feature(ee.Geometry.Point([r.lon, r.lat]), {nhom: r.nhom, stt: r.stt});
      }));
      Map.addLayer(pts.filter(ee.Filter.eq('nhom', 'CHN')), {color: '0000FF'}, 'Điểm mẫu CHN');
      Map.addLayer(pts.filter(ee.Filter.eq('nhom', 'CLN')), {color: '000000'}, 'Điểm mẫu CLN');

      Export.table.toDrive({
        collection: ee.FeatureCollection(rows.map(function (r) { return ee.Feature(null, r); })),
        description: 'DiemMau_ThucDia_VungHan', folder: FOLDER, fileNamePrefix: 'DiemMau_ThucDia_VungHan',
        fileFormat: 'CSV',
        selectors: ['stt', 'nhom', 'lat', 'lon', 'toa_do', 'link_google_maps', 'tvdi', 'nam_tvdi',
                    'loai_dat_thuc_te', 'ghi_chu']
      });
      status.setValue('✅ Đã chọn ' + rows.length + ' điểm. ' + notes.join(' ; ') +
                      '. Mở tab Tasks và bấm RUN để xuất CSV.');
    }

    work();
  });
}

// ---------- 10. GIAO DIỆN ----------
var yearSelect = ui.Select({items: NAM, value: NAM[0], style: {width: '90px'},
  onChange: function (y) { selectedYear = y; refreshMap(); }});
var typeSelect = ui.Select({items: MAP_TYPES, value: MAP_TYPES[0], style: {width: '150px'},
  onChange: function () { refreshMap(); }});
var status = ui.Label('Bấm "Chạy tất cả các năm".', {whiteSpace: 'pre-wrap', color: '#333'});
var chartPanel = ui.Panel();

var btnRun = ui.Button({
  label: '▶ Chạy năm đang chọn', style: {stretch: 'horizontal'},
  onClick: function () { processYear(yearSelect.getValue(), function () { showSummary(); }); }
});

var btnAll = ui.Button({
  label: '▶▶ Chạy tất cả các năm', style: {stretch: 'horizontal'},
  onClick: function () {
    var i = 0, ok = 0, skipped = [];
    function next() {
      if (i >= NAM.length) {
        status.setValue('✅ Xong: ' + ok + '/' + NAM.length + ' năm có kết quả' +
          (skipped.length ? '. Không dựng được: ' + skipped.join(', ') : '') +
          '. Xem bảng và biểu đồ ở Console.');
        if (skipped.length) {
          print('NĂM KHÔNG DỰNG ĐƯỢC: ' + skipped.join(', ') + ' (không ảnh tháng ' + THANG +
                ' nào dựng được tam giác Ts-NDVI đủ tin cậy). Xem trạng thái ở panel bên trái.');
        }
        printAllScatter(); showSummary(); return;
      }
      var y = NAM[i++];
      processYear(y, function (good) { if (good) ok++; else skipped.push(y); next(); });
    }
    next();
  }
});

var btnRef = ui.Button({
  label: '⚖ Tính TVDI cạnh chung (tùy chọn, so sánh giữa các năm)',
  style: {stretch: 'horizontal'}, onClick: processRef
});

var btnExport = ui.Button({
  label: '⬇ Xuất từng chỉ số thành ảnh riêng + CSV', style: {stretch: 'horizontal'}, onClick: exportAll
});

var btnDwQA = ui.Button({
  label: '🔍 Xem thành phần Dynamic World (kiểm tra mặt nạ)', style: {stretch: 'horizontal'}, onClick: dwQA
});
var btnLC = ui.Button({
  label: '🌱 Bước 2: mặt nạ cây hàng năm / lâu năm (Dynamic World) + thống kê', style: {stretch: 'horizontal'}, onClick: runLandcover
});
var btnLCExport = ui.Button({
  label: '⬇ Xuất Bước 2 (raster đã mặt nạ + CSV)', style: {stretch: 'horizontal'}, onClick: lcExportAll
});

var btnSample = ui.Button({  label: '📍 Chọn điểm mẫu thực địa trong vùng hạn nhất (xuất CSV)',  style: {stretch: 'horizontal'}, onClick: sampleDriest});

var legend = ui.Panel([ui.Label('Chú giải TVDI (Bảng 2)', {fontWeight: 'bold'})]);
for (var li = 0; li < 5; li++) {
  var range = (li * 0.2).toFixed(1) + ' - ' + ((li + 1) * 0.2).toFixed(1);
  legend.add(ui.Panel([
    ui.Label('', {backgroundColor: '#' + CLS_PAL[li], padding: '8px', margin: '2px 6px 2px 0'}),
    ui.Label(CLS_NAMES[li] + ' (' + range + ')', {margin: '4px 0'})
  ], ui.Panel.Layout.flow('horizontal')));
}

var legend2 = ui.Panel([ui.Label('Chú giải "TVDI theo loại cây" (mã 1-10)', {fontWeight: 'bold'})]);
['Cây hàng năm (CHN, màu sáng)', 'Cây lâu năm (CLN, màu tối)'].forEach(function (nm, grp) {
  legend2.add(ui.Label(nm + ': mã ' + (grp * 5 + 1) + '-' + (grp * 5 + 5), {fontSize: '11px', margin: '4px 0 0 0'}));
  var row = ui.Panel([], ui.Panel.Layout.flow('horizontal'));
  for (var q = 0; q < 5; q++) {
    row.add(ui.Label('', {backgroundColor: '#' + TYPE_PAL[grp * 5 + q], padding: '8px', margin: '2px 2px 2px 0'}));
    row.add(ui.Label(CLS_NAMES[q], {fontSize: '10px', margin: '6px 8px 0 0'}));
  }
  legend2.add(row);
});

ui.root.insert(0, ui.Panel([
  ui.Label('NDVI - LST - TVDI tháng ' + THANG + ' | Dầu Giây (v8)', {fontWeight: 'bold', fontSize: '16px'}),
  ui.Panel([ui.Label('Năm hiển thị:'), yearSelect, ui.Label('Lớp:'), typeSelect],
    ui.Panel.Layout.flow('horizontal')),
  btnAll, btnRun, btnRef, btnDwQA, btnLC, btnSample, status, legend, legend2, ui.Label('Tương quan LST - NDVI từng năm:', {fontWeight: 'bold'}),
  chartPanel, btnExport, btnLCExport
], ui.Panel.Layout.flow('vertical'), {width: '440px'}));

refreshMap();
