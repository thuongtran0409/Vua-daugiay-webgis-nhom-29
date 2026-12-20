// Nguồn: https://code.earthengine.google.com/ee61c3a0e908d05aabce24dd3485f92e
// =====================================================================
// CHỌN "THÁNG HẠN NHẤT" CHO XÃ DẦU GIÂY - toàn bộ trong GEE
//
// ĐỊNH NGHĨA: tháng hạn nhất = tháng lịch có mức thiếu hụt nước tuyệt đối lớn nhất
//   trung bình nhiều năm (1981 đến năm cuối có đủ dữ liệu), đo bằng 6 chỉ tiêu:
//     1. Mưa tháng (CHIRPS)                    thấp = hạn
//     2. Mưa tích lũy 3 tháng                  thấp = hạn
//     3. P - PET tháng (cân bằng nước)         thấp = hạn
//     4. P - PET tích lũy 3 tháng              thấp = hạn   <- chỉ tiêu quan trọng nhất
//     5. Thiếu hụt nước khí hậu (TerraClimate) cao  = hạn
//     6. Độ ẩm đất mô hình (TerraClimate)      thấp = hạn
//   Xếp hạng 12 tháng theo từng chỉ tiêu, lấy trung bình hạng (hạng 1 = hạn nhất).
//   Độ tin cậy: bootstrap theo năm (xác suất mỗi tháng là tháng hạn nhất).
//   Ràng buộc thực tế: tháng chọn phải có đủ ảnh Landsat sạch mây trong 2016-2025.
//
// VÌ SAO KHÔNG DÙNG SPI ĐỂ CHỌN THÁNG: SPI chuẩn hóa riêng từng tháng lịch nên trên
//   cả chuỗi mọi tháng đều có SPI trung bình = 0 và tần suất hạn như nhau.
//   SPI dùng để chọn NĂM hạn điển hình và kiểm chứng TVDI sau này.
// =====================================================================

// ---------- 0. THAM SỐ ----------
var ranhgioi = 'projects/giaidoananh/assets/Ranh_DauGiay';  // đổi nếu asset của bạn khác
var START_YEAR = 1981;
var END_YEAR   = 2025;          // CHIRPS; phân tích dùng giai đoạn chung với TerraClimate
var PATH = 124, ROW = 52;       // WRS-2 của Dầu Giây
var INCLUDE_L9 = true;          // gộp cả Landsat 9 (từ 2021) để có thêm ảnh; false = chỉ Landsat 8
var LS_START = '2016-01-01';
var LS_END   = '2026-01-01';    // loại trừ ngày cuối
var CLEAR_MIN = 80;             // % diện tích xã sạch mây để tính là "ảnh dùng được"
var MIN_YEARS_OK = 7;           // tháng được chọn phải có ảnh dùng được ở ít nhất ngần này năm (trong 10 năm)
var N_BOOT = 2000;              // số lần bootstrap
var FOLDER = 'GEE_DauGiay';

var aoi = ee.FeatureCollection(ranhgioi).geometry();
Map.centerObject(aoi, 12);
Map.addLayer(aoi, {color: 'red', fillColor: '00000000', width: 2}, 'Ranh Dầu Giây');

var CRS = 'EPSG:4326';
var CT  = [0.05, 0, -180, 0, -0.05, 50];     // lưới CHIRPS

// ---------- 1. MƯA THÁNG CHIRPS (trung bình có trọng số diện tích) ----------
var daily = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
var nMonths = (END_YEAR - START_YEAR + 1) * 12;

var pSeries = ee.FeatureCollection(
  ee.List.sequence(0, nMonths - 1).map(function (i) {
    var start = ee.Date.fromYMD(START_YEAR, 1, 1).advance(i, 'month');
    var img = daily.filterDate(start, start.advance(1, 'month')).sum().rename('precipitation');
    var v = img.reduceRegion({
      reducer: ee.Reducer.mean(), geometry: aoi, crs: CRS, crsTransform: CT, maxPixels: 1e9
    });
    return ee.Feature(null, {date: start.format('YYYY-MM'), pr_mm: v.get('precipitation')});
  })
).sort('date');

// ---------- 2. TERRACLIMATE: PET, thiếu hụt nước, độ ẩm đất ----------
var tcSeries = ee.FeatureCollection(
  ee.ImageCollection('IDAHO_EPSCOR/TERRACLIMATE')
    .filterDate(START_YEAR + '-01-01', (END_YEAR + 1) + '-01-01')
    .map(function (img) {
      var v = img.select(['pet', 'def', 'soil']).reduceRegion({
        reducer: ee.Reducer.mean(), geometry: aoi, scale: 4638.3, maxPixels: 1e9
      });
      return ee.Feature(null, {
        date: ee.Date(img.get('system:time_start')).format('YYYY-MM'),
        pet_mm:  ee.Number(v.get('pet')).multiply(0.1),    // theo mô tả dataset: nhân 0.1
        def_mm:  ee.Number(v.get('def')).multiply(0.1),
        soil_mm: ee.Number(v.get('soil')).multiply(0.1)
      });
    })
).sort('date');

// ---------- 3. ẢNH LANDSAT SẠCH MÂY TRONG XÃ (2016-2025) ----------
var l8 = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2');
if (INCLUDE_L9) l8 = l8.merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'));
l8 = l8.filter(ee.Filter.eq('WRS_PATH', PATH)).filter(ee.Filter.eq('WRS_ROW', ROW))
       .filterBounds(aoi).filterDate(LS_START, LS_END);

function clearInfo(img) {
  var qa = img.select('QA_PIXEL');
  var fill = qa.bitwiseAnd(1 << 0).neq(0);
  var bad = qa.bitwiseAnd(1 << 1).neq(0).or(qa.bitwiseAnd(1 << 2).neq(0))
              .or(qa.bitwiseAnd(1 << 3).neq(0)).or(qa.bitwiseAnd(1 << 4).neq(0));
  var clear = bad.not().and(fill.not()).unmask(0).rename('clear');
  var pct = clear.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: aoi, scale: 30, maxPixels: 1e9, tileScale: 4
  }).get('clear');
  var d = img.date();
  return ee.Feature(null, {
    date: d.format('YYYY-MM-dd'), year: d.get('year'), month: d.get('month'),
    clear_pct: ee.Number(pct).multiply(100)
  });
}
var sceneFc = l8.map(clearInfo);

// ---------- 4. LOGIC CHỌN THÁNG (JavaScript thuần, chạy phía client) ----------
// BEGIN_SELECT
var IND_NAMES = ['P_mean', 'P_acc3', 'WB_mean', 'WB_acc3', 'Def_mean', 'Soil_mean'];
var IND_ASC   = [true, true, true, true, false, true];   // true: giá trị THẤP = hạn hơn

// Bộ sinh số ngẫu nhiên Park-Miller (không dùng Math.imul vì trình soạn thảo GEE không hỗ trợ)
function makeRng(seed) {
  var s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return function () {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483647;          // thuộc [0, 1)
  };
}

// Hạng 1 = hạn nhất theo 1 chỉ tiêu (trung bình hạng nếu bằng nhau)
function rankVec(vals, ascending) {
  var idx = vals.map(function (v, i) { return i; });
  idx.sort(function (a, b) { return ascending ? vals[a] - vals[b] : vals[b] - vals[a]; });
  var ranks = new Array(vals.length), i = 0;
  while (i < idx.length) {
    var j = i;
    while (j + 1 < idx.length && vals[idx[j + 1]] === vals[idx[i]]) j++;
    var avg = (i + j) / 2 + 1;
    for (var k = i; k <= j; k++) ranks[idx[k]] = avg;
    i = j + 1;
  }
  return ranks;
}

// ind[yi][m] = [P, acc3P, WB, acc3WB, DEF, SOIL] (phần tử có thể null)
function monthMeans(ind, yearIdx) {
  var out = [];
  for (var m = 0; m < 12; m++) {
    var row = [];
    for (var k = 0; k < 6; k++) {
      var s = 0, n = 0;
      for (var q = 0; q < yearIdx.length; q++) {
        var v = ind[yearIdx[q]][m][k];
        if (v !== null && v !== undefined) { s += v; n++; }
      }
      row.push(n > 0 ? s / n : NaN);
    }
    out.push(row);
  }
  return out;
}

function compositeRank(means) {        // means: 12 x 6 -> mảng 12 hạng tổng hợp
  var rk = [];
  for (var k = 0; k < 6; k++) {
    rk.push(rankVec(means.map(function (r) { return r[k]; }), IND_ASC[k]));
  }
  var comp = [];
  for (var m = 0; m < 12; m++) {
    var s = 0;
    for (var kk = 0; kk < 6; kk++) s += rk[kk][m];
    comp.push(s / 6);
  }
  return comp;
}

function argmin(a) {
  var b = 0;
  for (var i = 1; i < a.length; i++) if (a[i] < a[b]) b = i;
  return b;
}

// res: {pDate, pVal, tDate, tPet, tDef, tSoil, sMonth, sYear, sClear}
function analyze(res, P) {
  // 4.1 Ghép chuỗi theo ngày (giao của CHIRPS và TerraClimate)
  var tc = {};
  for (var i = 0; i < res.tDate.length; i++) {
    tc[res.tDate[i]] = {pet: res.tPet[i], def: res.tDef[i], soil: res.tSoil[i]};
  }
  var mg = [];
  for (var j = 0; j < res.pDate.length; j++) {
    var t = tc[res.pDate[j]];
    if (t && res.pVal[j] !== null && t.pet !== null) {
      mg.push({date: res.pDate[j], y: +res.pDate[j].substring(0, 4), m: +res.pDate[j].substring(5, 7),
               P: res.pVal[j], PET: t.pet, DEF: t.def, SOIL: t.soil});
    }
  }
  var gapWarn = false;
  for (var g = 1; g < mg.length; g++) {
    if ((mg[g].y * 12 + mg[g].m) - (mg[g - 1].y * 12 + mg[g - 1].m) !== 1) gapWarn = true;
  }
  // 4.2 Chỉ tiêu tích lũy 3 tháng
  for (var a = 0; a < mg.length; a++) {
    mg[a].WB = mg[a].P - mg[a].PET;
    if (a >= 2) {
      mg[a].acc3P  = mg[a].P  + mg[a - 1].P  + mg[a - 2].P;
      mg[a].acc3WB = mg[a].WB + mg[a - 1].WB + mg[a - 2].WB;
    } else { mg[a].acc3P = null; mg[a].acc3WB = null; }
  }
  // 4.3 Gom theo năm (chỉ năm đủ 12 tháng)
  var byYear = {};
  mg.forEach(function (r) { (byYear[r.y] = byYear[r.y] || []).push(r); });
  var years = Object.keys(byYear).filter(function (y) { return byYear[y].length === 12; })
                    .map(Number).sort(function (a, b) { return a - b; });
  var ind = years.map(function (y) {
    return byYear[y].map(function (r) { return [r.P, r.acc3P, r.WB, r.acc3WB, r.DEF, r.SOIL]; });
  });
  var allIdx = years.map(function (y, i) { return i; });

  // 4.4 Ước lượng chính
  var means = monthMeans(ind, allIdx);
  var comp = compositeRank(means);

  // Số năm mà tháng đó có (P-PET) 3 tháng thấp nhất trong năm
  var nMinWb3 = []; for (var z = 0; z < 12; z++) nMinWb3.push(0);
  ind.forEach(function (yr) {
    var best = -1, bv = Infinity;
    for (var m = 0; m < 12; m++) {
      var v = yr[m][3];
      if (v !== null && v < bv) { bv = v; best = m; }
    }
    if (best >= 0) nMinWb3[best]++;
  });

  // 4.5 Bootstrap theo năm: xác suất mỗi tháng là tháng hạn nhất (hạng tổng hợp thấp nhất)
  var rnd = makeRng(12345), wins = []; for (var w = 0; w < 12; w++) wins.push(0);
  for (var b = 0; b < P.N_BOOT; b++) {
    var sample = [];
    for (var s = 0; s < years.length; s++) sample.push(Math.floor(rnd() * years.length));
    wins[argmin(compositeRank(monthMeans(ind, sample)))]++;
  }

  // 4.6 Ảnh Landsat dùng được theo tháng
  var nOk = [], yrsOk = [];
  for (var q = 0; q < 12; q++) { nOk.push(0); yrsOk.push({}); }
  for (var u = 0; u < res.sMonth.length; u++) {
    if (res.sClear[u] !== null && res.sClear[u] >= P.CLEAR_MIN) {
      nOk[res.sMonth[u] - 1]++;
      yrsOk[res.sMonth[u] - 1][res.sYear[u]] = true;
    }
  }

  var rows = [];
  for (var mo = 0; mo < 12; mo++) {
    rows.push({
      month: mo + 1,
      P_mean: means[mo][0], P_acc3: means[mo][1], WB_mean: means[mo][2], WB_acc3: means[mo][3],
      Def_mean: means[mo][4], Soil_mean: means[mo][5],
      PET_mean: means[mo][0] - means[mo][2],
      n_year_wb3_min: nMinWb3[mo],
      rank_composite: comp[mo],
      boot_prob_driest: wins[mo] / P.N_BOOT,
      n_scenes_ok: nOk[mo],
      n_years_ok: Object.keys(yrsOk[mo]).length
    });
  }
  var sorted = rows.slice().sort(function (x, y) { return x.rank_composite - y.rank_composite; });
  var eligible = sorted.filter(function (r) { return r.n_years_ok >= P.MIN_YEARS_OK; });
  return {
    rows: sorted, best: sorted[0],
    bestEligible: eligible.length ? eligible[0] : null,
    period: years[0] + '-' + years[years.length - 1], nYears: years.length, gapWarn: gapWarn
  };
}
// END_SELECT

// ---------- 5. CHẠY: LẤY DỮ LIỆU TỪ GEE RỒI PHÂN TÍCH ----------
ee.Dictionary({
  pDate: pSeries.aggregate_array('date'),   pVal: pSeries.aggregate_array('pr_mm'),
  tDate: tcSeries.aggregate_array('date'),  tPet: tcSeries.aggregate_array('pet_mm'),
  tDef:  tcSeries.aggregate_array('def_mm'), tSoil: tcSeries.aggregate_array('soil_mm'),
  sMonth: sceneFc.aggregate_array('month'), sYear: sceneFc.aggregate_array('year'),
  sClear: sceneFc.aggregate_array('clear_pct')
}).evaluate(function (res, err) {
  if (err) { print('Lỗi:', err); return; }
  print('Số tháng CHIRPS:', res.pDate.length, '| số tháng TerraClimate:', res.tDate.length,
        '| số ảnh Landsat phủ xã 2016-2025:', res.sMonth.length);

  var out = analyze(res, {N_BOOT: N_BOOT, CLEAR_MIN: CLEAR_MIN, MIN_YEARS_OK: MIN_YEARS_OK});
  if (out.gapWarn) print('CẢNH BÁO: chuỗi ghép bị đứt quãng, chỉ tiêu 3 tháng có thể sai.');
  print('Giai đoạn phân tích (đủ 12 tháng):', out.period, '(' + out.nYears + ' năm)');

  var r1 = function (v) { return Math.round(v * 10) / 10; };
  var table = out.rows.map(function (r) {
    return {
      thang: r.month, hang_tong_hop: r1(r.rank_composite * 100) / 100,
      xac_suat_han_nhat: r.boot_prob_driest,
      mua_mm: r1(r.P_mean), mua3t_mm: r1(r.P_acc3), PET_mm: r1(r.PET_mean),
      WB_mm: r1(r.WB_mean), WB3t_mm: r1(r.WB_acc3), thieu_huyt_mm: r1(r.Def_mean),
      do_am_dat_mm: r1(r.Soil_mean), so_nam_WB3_thap_nhat: r.n_year_wb3_min,
      anh_dung_duoc: r.n_scenes_ok, so_nam_co_anh: r.n_years_ok
    };
  });
  print('BẢNG CHỈ TIÊU THEO THÁNG (xếp từ hạn nhất đến ít hạn nhất):', table);

  print('=== KẾT LUẬN ===');
  print('Tháng hạn nhất theo chỉ tiêu tổng hợp: tháng ' + out.best.month +
        ' (xác suất bootstrap = ' + (out.best.boot_prob_driest * 100).toFixed(0) + '%)');
  if (out.bestEligible) {
    print('Tháng hạn nhất trong các tháng có ảnh dùng được ở >= ' + MIN_YEARS_OK + ' năm: tháng ' +
          out.bestEligible.month + ' (ảnh dùng được: ' + out.bestEligible.n_scenes_ok +
          ' ảnh, ' + out.bestEligible.n_years_ok + ' năm có ảnh)');
  } else {
    print('Không tháng nào có ảnh dùng được ở >= ' + MIN_YEARS_OK + ' năm. Hạ MIN_YEARS_OK hoặc CLEAR_MIN.');
  }

  // Biểu đồ khí hậu theo tháng lịch
  var byMonth = out.rows.slice().sort(function (a, b) { return a.month - b.month; });
  var climFc = ee.FeatureCollection(byMonth.map(function (r) {
    return ee.Feature(null, {thang: String(r.month), 'Mưa': r.P_mean, 'PET': r.PET_mean, 'P - PET': r.WB_mean});
  }));
  print(ui.Chart.feature.byFeature(climFc, 'thang', ['Mưa', 'PET', 'P - PET'])
    .setChartType('ColumnChart')
    .setOptions({title: 'Khí hậu theo tháng, xã Dầu Giây (mm/tháng)', hAxis: {title: 'Tháng'},
                 vAxis: {title: 'mm'}}));

  // Xuất bảng ra Drive
  Export.table.toDrive({
    collection: ee.FeatureCollection(out.rows.map(function (r) { return ee.Feature(null, r); })),
    description: 'chon_thang_han_nhat_DauGiay',
    folder: FOLDER,
    fileNamePrefix: 'chon_thang_han_nhat_DauGiay',
    fileFormat: 'CSV'
  });
});
