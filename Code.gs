/**
 * ระบบรายงานการจัดการเรียนการสอนออนไลน์
 * ระหว่างวันที่ 9–21 ธันวาคม 2569  โรงเรียนกุดชุมวิทยาคม
 *
 * Code.gs : Routing, API endpoints, Sheet CRUD, LockService
 */

// ================== CONFIG ==================
/** Folder ID ของโฟลเดอร์หลักใน Google Drive (เว้นว่าง = ระบบสร้างโฟลเดอร์ให้อัตโนมัติ) */
const ROOT_FOLDER_ID = '';
/** Spreadsheet ID (เว้นว่าง = ใช้ชีตที่ผูกกับสคริปต์นี้ / container-bound) */
const SPREADSHEET_ID = '';

const SCHOOL_NAME = 'โรงเรียนกุดชุมวิทยาคม';
const REPORT_PERIOD_LABEL = 'ระหว่างวันที่ 9–21 ธันวาคม 2569';
const REPORT_START = '2026-12-09';
const REPORT_END = '2026-12-21';
const TZ = 'Asia/Bangkok';
const AUTO_ROOT_FOLDER_NAME = 'ระบบรายงานการสอนออนไลน์_กุดชุมวิทยาคม';

const TEACHING_MODES = ['On Line', 'On Hand', 'On Demand'];
const ONLINE_MIN_IMAGES = 2;
const ONLINE_MAX_IMAGES = 3;
// ผู้ลงนามท้ายรายงาน PDF (นอกจากผู้รายงาน)
const PDF_SIGNER_NAME = 'นางสุกัญญา สัมปันโณ';
const PDF_SIGNER_TITLE = 'รองผู้อำนวยการกลุ่มบริหารวิชาการ';

const SHEET = {
  TEACHERS: 'Teachers',
  TIMETABLE: 'Timetable',
  ONLINE: 'Online_Reports',
  HOLIDAYS: 'Holidays',
  ADMIN_LOG: 'Admin_Log'
};

/** อายุ token หลังใส่รหัสถูก (ชั่วโมง) / จำนวนครั้งที่ใส่ผิดได้ก่อนล็อก / เวลาล็อก (นาที) */
const AUTH_TOKEN_HOURS = 8;
const AUTH_MAX_FAILS = 5;
const AUTH_LOCK_MINUTES = 10;

const HEADERS = {
  Teachers: ['Teacher_ID', 'Department', 'Full_Name', 'PIN_Hash', 'PIN_Set_At'],
  Holidays: ['Holiday_Date', 'Holiday_Name'],
  Admin_Log: ['Timestamp', 'Action', 'Detail'],
  Timetable: ['Full_Name', 'Day_Of_Week', 'Period', 'Subject_Code', 'Subject_Name', 'Class_Room'],
  Online_Reports: ['Report_ID', 'Report_Date', 'Department', 'Full_Name', 'Period', 'Subject_Code',
    'Subject_Name', 'Class_Room', 'Present_Count', 'Absent_Count', 'Sick_Count', 'Leave_Count',
    'Teaching_Mode', 'Image_URLs', 'Period_Status', 'Report_Status', 'PDF_URL', 'Updated_At', 'Trip_Count', 'Image_Hashes', 'Substitute_Name']
};

/** คอลัมน์ที่ต้องเก็บเป็นข้อความล้วน (กัน Sheets แปลง 2026-12-09 / 1/2 เป็นวันที่) */
const TEXT_COLUMNS = {
  Teachers: ['Teacher_ID', 'Department', 'Full_Name', 'PIN_Hash', 'PIN_Set_At'],
  Holidays: ['Holiday_Date', 'Holiday_Name'],
  Timetable: ['Full_Name', 'Day_Of_Week', 'Period', 'Subject_Code', 'Subject_Name', 'Class_Room'],
  Online_Reports: ['Report_ID', 'Report_Date', 'Period', 'Subject_Code', 'Class_Room', 'Updated_At']
};

const THAI_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const THAI_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

// ================== ROUTING ==================
function doGet(e) {
  if (e && e.parameter && e.parameter.ping) return apiPing_();
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('ระบบรายงานการจัดการเรียนการสอนออนไลน์ | ' + SCHOOL_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ระบบรายงานออนไลน์')
    .addItem('สร้าง/ตรวจสอบฐานข้อมูล (setupDatabase)', 'setupDatabase')
    .addSeparator()
    .addItem('รีเซ็ตรหัสครู (แถวที่เลือกในชีต Teachers)', 'resetSelectedTeacherPin')
    .addSeparator()
    .addItem('ตั้ง/เปลี่ยนรหัสผู้ดูแลระบบ (หน้าเว็บ Admin)', 'setAdminPasswordFromSheet')
    .addSeparator()
    .addItem('ล้างแคชตารางสอน (หลังแก้ชีต Timetable)', 'clearCacheFromSheet')
    .addToUi();
}

/** เมนู: หลังแก้ชีต Timetable / Teachers ด้วยมือ ให้หน้าเว็บเห็นข้อมูลใหม่ทันที */
function clearCacheFromSheet() {
  clearTimetableCache_();
  try { SpreadsheetApp.getUi().alert('ล้างแคชเรียบร้อย — หน้าเว็บจะใช้ตารางสอนล่าสุด'); } catch (e) { /* run from editor */ }
}

// ================== SETUP ==================
/**
 * สร้างชีต + หัวตาราง (ถ้ายังไม่มี) และใส่ Mock Data ในชีตข้อมูลพื้นฐานที่ยังว่าง
 */
function setupDatabase() {
  const ss = getSpreadsheet_();
  Object.keys(HEADERS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const headers = HEADERS[name];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else {
      // เติมหัวคอลัมน์ที่ขาด (ต่อท้าย)
      const current = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0];
      headers.forEach(function (h) {
        if (current.indexOf(h) === -1) {
          sh.getRange(1, sh.getLastColumn() + 1).setValue(h);
        }
      });
    }
    const lastCol = sh.getLastColumn();
    sh.getRange(1, 1, 1, lastCol).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    // ตั้งคอลัมน์ข้อความ
    const hdr = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    (TEXT_COLUMNS[name] || []).forEach(function (col) {
      const idx = hdr.indexOf(col);
      if (idx > -1 && sh.getMaxRows() > 1) sh.getRange(2, idx + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });

  seedMockData_(ss);
  getRootFolder_(); // สร้าง/ตรวจโฟลเดอร์

  const msg = 'ตั้งค่าฐานข้อมูลเรียบร้อย\nRoot Folder: ' + getRootFolder_().getUrl();
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
  return msg;
}

function seedMockData_(ss) {
  const teachersSh = ss.getSheetByName(SHEET.TEACHERS);
  const ttSh = ss.getSheetByName(SHEET.TIMETABLE);

  const mockTeachers = [
    ['T001', 'ภาษาไทย', 'นางสาวกานดา ใจงาม', 'ท', 'ภาษาไทย'],
    ['T002', 'ภาษาไทย', 'นายวีระ สุขสันต์', 'ท', 'ภาษาไทย'],
    ['T003', 'คณิตศาสตร์', 'นางสมพร ศรีสุข', 'ค', 'คณิตศาสตร์'],
    ['T004', 'คณิตศาสตร์', 'นายประเสริฐ มั่นคง', 'ค', 'คณิตศาสตร์เพิ่มเติม'],
    ['T005', 'วิทยาศาสตร์และเทคโนโลยี', 'นางสาวพิมพ์ใจ แสงทอง', 'ว', 'วิทยาศาสตร์'],
    ['T006', 'วิทยาศาสตร์และเทคโนโลยี', 'นายธนา ก้าวหน้า', 'ว', 'วิทยาการคำนวณ'],
    ['T007', 'สังคมศึกษา ศาสนาและวัฒนธรรม', 'นางรัตนา บุญมา', 'ส', 'สังคมศึกษา'],
    ['T008', 'สุขศึกษาและพลศึกษา', 'นายสมศักดิ์ แข็งแรง', 'พ', 'พลศึกษา'],
    ['T009', 'ศิลปะ', 'นางสาวอรุณี สีสวย', 'ศ', 'ศิลปะ'],
    ['T010', 'การงานอาชีพ', 'นายบุญมี ขยันดี', 'ง', 'การงานอาชีพ'],
    ['T011', 'ภาษาต่างประเทศ', 'นางสาวจันทร์เพ็ญ อินทร์แก้ว', 'อ', 'ภาษาอังกฤษ']
  ];

  if (teachersSh.getLastRow() <= 1) {
    const rows = mockTeachers.map(function (t) { return [t[0], t[1], t[2]]; });
    teachersSh.getRange(2, 1, rows.length, 3).setNumberFormat('@').setValues(rows);
  }

  const holSh = ss.getSheetByName(SHEET.HOLIDAYS);
  if (holSh && holSh.getLastRow() <= 1) {
    holSh.getRange(2, 1, 1, 2).setNumberFormat('@').setValues([['2026-12-10', 'วันรัฐธรรมนูญ']]);
  }

  if (ttSh.getLastRow() <= 1) {
    const days = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'];
    const rows = [];
    mockTeachers.forEach(function (t, ti) {
      days.forEach(function (day, di) {
        // 2–4 คาบต่อวัน แตกต่างกันตามครู/วัน
        const n = 2 + ((ti + di) % 3);
        const used = {};
        for (let k = 0; k < n; k++) {
          let period = ((ti + di * 2 + k * 3) % 8) + 1;
          while (used[period]) period = (period % 8) + 1;
          used[period] = true;
          const grade = ((ti + k) % 6) + 1;
          const room = ((di + k) % 4) + 1;
          const level = grade <= 3 ? 2 : 3;
          const code = t[3] + level + (grade <= 3 ? grade : grade - 3) + '10' + (k + 1);
          rows.push([t[2], day, String(period), code, t[4] + ' ' + (grade <= 3 ? grade : grade - 3),
            'ม.' + grade + '/' + room]);
        }
      });
    });
    rows.sort(function (a, b) {
      return a[0] === b[0] ? (days.indexOf(a[1]) - days.indexOf(b[1]) || Number(a[2]) - Number(b[2]))
        : (a[0] < b[0] ? -1 : 1);
    });
    ttSh.getRange(2, 1, rows.length, 6).setNumberFormat('@').setValues(rows);
  }
}

// ================== API: INIT ==================
function getInitData() {
  const teachers = readObjects_(SHEET.TEACHERS)
    .filter(function (t) { return clean_(t.Full_Name); })
    .map(function (t) {
      return { id: clean_(t.Teacher_ID), dept: clean_(t.Department), name: clean_(t.Full_Name) };
    });
  const departments = unique_(teachers.map(function (t) { return t.dept; }).filter(String));

  return {
    school: SCHOOL_NAME,
    periodLabel: REPORT_PERIOD_LABEL,
    dates: buildDateList_(),
    today: todayStr_(),
    locks: getLocksPublic_(),
    departments: departments,
    teachers: teachers,
    teachingModes: TEACHING_MODES,
    limits: {
      onlineMin: ONLINE_MIN_IMAGES, onlineMax: ONLINE_MAX_IMAGES
    }
  };
}

// ================== API: ONLINE TEACHING ==================
/** API: ดึงตารางสอนของครูในวันนั้น + ข้อมูลที่เคยบันทึกไว้ (ต้องยืนยันรหัสก่อน) */
function getOnlineReportData(dateStr, fullName, token) {
  requireAuth_(fullName, token);
  assertCanReport_(dateStr, fullName);
  return buildOnlineReportData_(dateStr, fullName);
}

function buildOnlineReportData_(dateStr, fullName) {
  validateDate_(dateStr);
  fullName = clean_(fullName);
  if (!fullName) throw new Error('กรุณาเลือกชื่อครู');

  const dayName = thaiDayName_(dateStr);
  const timetable = getTimetableFor_(fullName, dayName);
  const existing = readTeacherDayRows_(getSheet_(SHEET.ONLINE), dateStr, fullName);
  const byPeriod = {};
  existing.forEach(function (r) { byPeriod[clean_(r.Period)] = r; });

  const periods = timetable.map(function (t) {
    const e = byPeriod[t.period];
    const saved = !!e && ['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(e.Period_Status)) > -1;
    const trip = fieldTripFor_(dateStr, t.classRoom); // FieldTrip.gs (null = วันปกติ)
    // v1.16 คาบที่นักเรียนไปทัศนศึกษา: แสดงข้อมูลอย่างเดียว ไม่ต้องกรอก → นับว่าบันทึกแล้วเสมอ
    if (trip) {
      return {
        period: t.period, subjectCode: t.subjectCode, subjectName: t.subjectName, classRoom: t.classRoom,
        trip: trip, saved: true, present: '', absent: '', sick: '', leave: '', mode: '', modes: [], images: [],
        updatedAt: e ? clean_(e.Updated_At) : ''
      };
    }
    return {
      trip: null,
      period: t.period,
      subjectCode: t.subjectCode,
      subjectName: t.subjectName,
      classRoom: t.classRoom,
      saved: saved,
      present: e ? clean_(e.Present_Count) : '',
      absent: e ? clean_(e.Absent_Count) : '',
      sick: e ? clean_(e.Sick_Count) : '',
      leave: e ? clean_(e.Leave_Count) : '',
      mode: e ? normalizeModes_(e.Teaching_Mode).join(', ') : '',
      modes: e ? normalizeModes_(e.Teaching_Mode) : [],
      images: e ? parseUrlList_(e.Image_URLs) : [],
      substitute: e ? clean_(e.Substitute_Name) : '',
      updatedAt: e ? clean_(e.Updated_At) : ''
    };
  });

  const completed = existing.some(function (r) { return clean_(r.Report_Status) === 'COMPLETED'; });
  const pdfUrl = (existing.filter(function (r) { return clean_(r.PDF_URL); })[0] || {}).PDF_URL || '';
  const pdfId = extractDriveId_(pdfUrl);

  const leave = findLeave_(getTeacherLeaves_(), fullName, dateStr); // เรียกได้หลังยืนยันรหัสของครูเจ้าของชื่อแล้ว

  return {
    leave: leave ? LEAVE_TYPES[leave.type] || 'ลา' : '',
    leaveSub: !!(leave && leave.sub), // v1.22 ครูสอนแทนกรอกในชื่อครูท่านนี้
    date: dateStr,
    dayName: dayName,
    dateLabel: thaiDateLabel_(dateStr),
    fullName: fullName,
    department: getTeacherDept_(fullName),
    reportId: makeOnlineReportId_(dateStr, fullName),
    reportStatus: completed ? 'COMPLETED' : (existing.length ? 'DRAFT' : 'NEW'),
    pdf: pdfId ? pdfLinks_(pdfId) : null,
    periods: periods
  };
}

/**
 * บันทึกทีละคาบ (Save Draft)
 * payload: {date, dept, fullName, period, present, absent, sick, leave, mode, keepImages:[url], newImages:[base64]}
 */
function saveOnlinePeriod(payload) {
  const p = payload || {};
  const res = saveOnlinePeriods_(p, [p]);
  return {
    images: res.periods[0].images,
    savedCount: res.savedCount,
    total: res.total,
    updatedAt: res.updatedAt
  };
}

/**
 * v1.13 บันทึกทุกคาบในครั้งเดียว (ครูที่กรอกรอบเดียวหลังสอนครบทุกคาบ)
 * payload: {date, dept, fullName, token, periods:[{period, present, absent, sick, leave, modes, keepImages, newImages}]}
 * ทั้งชุดสำเร็จหรือไม่บันทึกเลย (ตรวจครบก่อน → อัปโหลดรูปพร้อมกัน → เขียนชีตใน Lock ครั้งเดียว)
 */
function saveOnlineAll(payload) {
  const p = payload || {};
  const list = Array.isArray(p.periods) ? p.periods : [];
  if (!list.length) throw new Error('ไม่มีคาบที่ต้องบันทึก');
  if (list.length > 20) throw new Error('จำนวนคาบมากเกินไป');
  return saveOnlinePeriods_(p, list);
}

/** แกนกลางการบันทึก 1..n คาบ */
function saveOnlinePeriods_(p, list) {
  requireAuth_(p.fullName, p.token);
  assertCanReport_(p.date, p.fullName);
  const fullName = clean_(p.fullName);
  if (!fullName) throw new Error('ข้อมูลครูไม่ครบ');

  const dayName = thaiDayName_(p.date);
  const dayTT = getTimetableFor_(fullName, dayName);
  const seen = {};
  const subLeave = findLeave_(getTeacherLeaves_(), fullName, p.date);
  const needSub = !!(subLeave && subLeave.sub); // v1.22 ต้องระบุชื่อครูผู้สอนแทนทุกคาบ

  // 1) ตรวจข้อมูลทุกคาบก่อน (ผิดคาบไหน แจ้งคาบนั้น ยังไม่อัปโหลดอะไร)
  const items = list.map(function (x) {
    x = x || {};
    const period = clean_(x.period);
    if (!period) throw new Error('ข้อมูลคาบไม่ครบ');
    if (seen[period]) throw new Error('คาบที่ ' + period + ' ซ้ำกัน');
    seen[period] = true;
    const pre = list.length > 1 ? 'คาบที่ ' + period + ': ' : '';
    try {
      const counts = {
        present: toCount_(x.present, 'เข้าเรียน'),
        absent: toCount_(x.absent, 'ขาดเรียน'),
        sick: toCount_(x.sick, 'ลาป่วย'),
        leave: toCount_(x.leave, 'ลากิจ')
      };
      const modes = normalizeModes_(x.modes || x.mode);
      if (!modes.length) throw new Error('กรุณาเลือกรูปแบบการจัดการเรียนการสอนอย่างน้อย 1 แบบ');
      const tt = dayTT.filter(function (t) { return t.period === period; })[0];
      if (!tt) throw new Error('ไม่พบคาบที่ ' + period + ' ในตารางสอนวัน' + dayName);
      // v1.16 คาบที่นักเรียนไปทัศนศึกษา ไม่ต้องบันทึก (ระบบบันทึกให้เอง)
      if (fieldTripFor_(p.date, tt.classRoom)) throw new Error('คาบนี้นักเรียนไปทัศนศึกษา ไม่ต้องกรอกข้อมูล');
      const keep = Array.isArray(x.keepImages) ? x.keepImages.map(String) : [];
      const newImages = Array.isArray(x.newImages) ? x.newImages : [];
      const totalImages = keep.length + newImages.length;
      if (totalImages < ONLINE_MIN_IMAGES || totalImages > ONLINE_MAX_IMAGES) {
        throw new Error('ต้องมีรูปภาพ ' + ONLINE_MIN_IMAGES + '–' + ONLINE_MAX_IMAGES + ' รูป (ปัจจุบัน ' + totalImages + ' รูป)');
      }
      const newHashes = (Array.isArray(x.newHashes) ? x.newHashes : []).map(cleanDHash_);
      const newFine = (Array.isArray(x.newFine) ? x.newFine : []).map(cleanFineHash_);
      const substitute = clean_(x.substitute).slice(0, 100);
      if (needSub && !substitute) throw new Error('กรุณาระบุชื่อครูผู้สอนแทน');
      return { period: period, counts: counts, modes: modes, tt: tt, keep: keep, newImages: newImages, newHashes: newHashes, newFine: newFine, substitute: substitute };
    } catch (e) {
      throw new Error(pre + String(e.message || e).replace(/^Error:\s*/, ''));
    }
  });

  // 2) อัปโหลดรูปใหม่ทุกคาบพร้อมกัน (นอก Lock เพื่อไม่บล็อกผู้ใช้อื่น)
  const folder = getFolderPath_(['Images', 'Online', p.date]);
  const stamp = Utilities.formatDate(new Date(), TZ, 'HHmmss');
  const jobs = [];
  items.forEach(function (it, k) {
    it.newImages.forEach(function (b64, i) {
      jobs.push({ item: k, b64: b64, name: safeName_(fullName) + '_P' + it.period + '_' + stamp + '_' + (i + 1) + '.jpg' });
    });
  });
  // v1.19 ลายนิ้วมือรูปสำหรับตรวจรูปซ้ำ: m = MD5 ของไฟล์, d = dHash จากเบราว์เซอร์
  items.forEach(function (it) {
    it.newPrints = it.newImages.map(function (b64, i) {
      return { m: md5Hex_(decodeImage_(b64).bytes), d: it.newHashes[i] || '', f: it.newFine[i] || '' };
    });
  });

  // v1.20 ห้ามใช้รูปเดิมข้ามวันในห้องเดิม (ตรวจก่อนอัปโหลด)
  assertPhotosNotReused_(fullName, p.date, items.map(function (it) {
    return { period: it.period, room: it.tt.classRoom, keep: it.keep, fresh: it.newPrints };
  }));
  const urls = uploadImagesFast_(jobs, folder);
  items.forEach(function (it) { it.uploaded = []; });
  jobs.forEach(function (j, n) { items[j.item].uploaded.push(urls[n]); });

  const department = getTeacherDept_(fullName) || clean_(p.dept);
  const reportId = makeOnlineReportId_(p.date, fullName);
  let removed = [];
  const savedPeriods = {};
  const ts = nowStr_();

  // 3) เขียนชีตใน Lock ครั้งเดียว
  try {
    withLock_(function () {
      const sh = getSheet_(SHEET.ONLINE);
      ensureHeader_(sh, 'Image_Hashes');
      if (items.some(function (it) { return it.substitute; })) ensureHeader_(sh, 'Substitute_Name');
      const rows = readTeacherDayRows_(sh, p.date, fullName); // v1.17 อ่านเฉพาะแถวของครู/วันนี้ (lock สั้นลง)
      if (rows.some(function (r) { return clean_(r.Report_Status) === 'COMPLETED'; })) {
        throw new Error('รายงานวันนี้ถูกส่งฉบับสมบูรณ์แล้ว ไม่สามารถแก้ไขได้');
      }
      const updates = [], appends = [];
      items.forEach(function (it) {
        const existing = rows.filter(function (r) { return clean_(r.Period) === it.period; })[0];
        const oldUrls = existing ? parseUrlList_(existing.Image_URLs) : [];
        const keptValid = it.keep.filter(function (u) { return oldUrls.indexOf(u) > -1; });
        it.finalUrls = keptValid.concat(it.uploaded);
        const oldPrints = existing ? parsePrints_(existing.Image_Hashes) : [];
        const prints = keptValid.map(function (u) { return oldPrints[oldUrls.indexOf(u)] || {}; }).concat(it.newPrints);
        if (it.finalUrls.length < ONLINE_MIN_IMAGES || it.finalUrls.length > ONLINE_MAX_IMAGES) {
          throw new Error('คาบที่ ' + it.period + ': จำนวนรูปภาพไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง');
        }
        removed = removed.concat(oldUrls.filter(function (u) { return it.finalUrls.indexOf(u) === -1; }));
        const record = {
          Report_ID: reportId,
          Report_Date: p.date,
          Department: department,
          Full_Name: fullName,
          Period: it.period,
          Subject_Code: it.tt.subjectCode,
          Subject_Name: it.tt.subjectName,
          Class_Room: it.tt.classRoom,
          Present_Count: it.counts.present,
          Absent_Count: it.counts.absent,
          Sick_Count: it.counts.sick,
          Leave_Count: it.counts.leave,
          Teaching_Mode: it.modes.join(', '),
          Image_URLs: JSON.stringify(it.finalUrls),
          Image_Hashes: JSON.stringify(prints),
          Substitute_Name: it.substitute,
          Period_Status: 'SAVED_DRAFT',
          Report_Status: 'DRAFT',
          PDF_URL: '',
          Updated_At: ts
        };
        if (existing) updates.push({ row: existing._row, record: record });
        else appends.push(record);
      });
      updates.forEach(function (u) { writeRecord_(sh, u.row, u.record); });
      // คาบทัศนศึกษาที่ยังไม่มีแถว → เพิ่มให้อัตโนมัติ (นับเป็นบันทึกแล้วในหน้าติดตาม)
      const trips = tripRecords_(p.date, fullName, dayTT, rows, reportId, department, ts, 'SAVED_DRAFT', 'DRAFT');
      if (trips.length) ensureHeader_(sh, 'Trip_Count');
      appendRecords_(sh, appends.concat(trips));
      trips.forEach(function (r) { savedPeriods[r.Period] = true; });
      rows.forEach(function (r) {
        if (['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(r.Period_Status)) > -1) savedPeriods[clean_(r.Period)] = true;
      });
      items.forEach(function (it) { savedPeriods[it.period] = true; });
    });
  } catch (err) {
    trashUrls_([].concat.apply([], items.map(function (it) { return it.uploaded; })));
    throw err;
  }

  trashUrls_(removed);
  // นับจากข้อมูลที่อ่านไว้แล้วใน Lock (ไม่ต้องอ่านชีตซ้ำ → เร็วขึ้น)
  return {
    periods: items.map(function (it) { return { period: it.period, images: it.finalUrls }; }),
    savedCount: dayTT.filter(function (x) { return savedPeriods[x.period]; }).length,
    total: dayTT.length,
    updatedAt: ts
  };
}

/** ยืนยันส่งรายงานฉบับสมบูรณ์ + สร้าง PDF */
function submitOnlineReport(dateStr, fullName, token) {
  requireAuth_(fullName, token);
  assertCanReport_(dateStr, fullName);
  const data = buildOnlineReportData_(dateStr, fullName);
  if (!data.periods.length) throw new Error('ไม่พบคาบสอนในวันนี้');
  const notSaved = data.periods.filter(function (x) { return !x.saved; });
  if (notSaved.length) {
    throw new Error('ยังบันทึกไม่ครบ: คาบที่ ' + notSaved.map(function (x) { return x.period; }).join(', '));
  }
  if (data.reportStatus === 'COMPLETED' && data.pdf) {
    return { reportId: data.reportId, pdf: data.pdf, already: true };
  }
  // v1.20 ร่างที่บันทึกไว้ก่อนมีการตรวจ ก็ต้องไม่ใช้รูปจากวันก่อนหน้า
  assertPhotosNotReused_(data.fullName, dateStr, data.periods.filter(function (x) { return !x.trip; }).map(function (x) {
    return { period: x.period, room: x.classRoom, keep: x.images, fresh: [] };
  }));

  const pdfFile = createOnlinePdf_(data); // PdfService.gs
  const pdfUrl = pdfLinks_(pdfFile.getId()).view;

  withLock_(function () {
    const sh = getSheet_(SHEET.ONLINE);
    const rows = readTeacherDayRows_(sh, dateStr, data.fullName);
    // v1.16 คาบทัศนศึกษาที่ยังไม่มีแถว (เช่น ทั้งวันมีแต่คาบทัศนศึกษา) → เพิ่มก่อนปิดรายงาน
    const trips = tripRecords_(dateStr, data.fullName, getTimetableFor_(data.fullName, data.dayName), rows,
      data.reportId, data.department, nowStr_(), 'COMPLETED', 'COMPLETED');
    if (trips.length) {
      ensureHeader_(sh, 'Trip_Count');
      trips.forEach(function (r) { r.PDF_URL = pdfUrl; });
      appendRecords_(sh, trips);
    }
    // v1.13 เขียนทีละคอลัมน์ (4 ครั้ง) แทนทีละแถว
    patchRows_(sh, rows.map(function (r) { return r._row; }), {
      Period_Status: 'COMPLETED', Report_Status: 'COMPLETED', PDF_URL: pdfUrl, Updated_At: nowStr_()
    });
  });

  return { reportId: data.reportId, pdf: pdfLinks_(pdfFile.getId()) };
}

// ================== API: REPORT LIST ==================
function getReportList() {
  // นับจำนวนคาบในตารางสอนต่อ ครู|วัน
  const ttCount = {};
  readObjects_(SHEET.TIMETABLE).forEach(function (t) {
    const key = normName_(t.Full_Name) + '|' + normDay_(t.Day_Of_Week);
    ttCount[key] = (ttCount[key] || 0) + 1;
  });

  const groups = {};
  readObjects_(SHEET.ONLINE).forEach(function (r) {
    const date = clean_(r.Report_Date);
    if (!date) return;
    const key = date + '|' + normName_(r.Full_Name);
    (groups[key] = groups[key] || []).push(r);
  });

  const items = Object.keys(groups).map(function (key) {
    const rows = groups[key];
    const f = rows[0];
    const date = clean_(f.Report_Date);
    const completed = rows.some(function (r) { return clean_(r.Report_Status) === 'COMPLETED'; });
    const saved = rows.filter(function (r) {
      return ['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(r.Period_Status)) > -1;
    }).length;
    let total = saved;
    try { total = Math.max(ttCount[normName_(f.Full_Name) + '|' + thaiDayName_(date)] || 0, saved); } catch (e) { /* ignore */ }
    const pdfRow = rows.filter(function (r) { return clean_(r.PDF_URL); })[0];
    const pdfId = pdfRow ? extractDriveId_(pdfRow.PDF_URL) : '';
    const updated = rows.map(function (r) { return clean_(r.Updated_At); }).sort().pop() || '';
    return {
      type: 'ONLINE',
      reportId: clean_(f.Report_ID),
      date: date,
      dateLabel: safeThaiDate_(date),
      department: clean_(f.Department),
      fullName: clean_(f.Full_Name),
      detail: rows.map(function (r) { return clean_(r.Class_Room); }).filter(String).filter(onlyUnique_).join(', '),
      savedCount: saved,
      total: total,
      status: completed ? 'COMPLETED' : 'DRAFT',
      pdf: pdfId ? pdfLinks_(pdfId) : null,
      updatedAt: updated
    };
  });

  items.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.updatedAt < b.updatedAt ? 1 : -1;
  });
  return items;
}

// ================== API: TRACKING (ติดตามการส่ง) ==================
/**
 * ตารางครู × วันทำการ สถานะต่อช่อง:
 * DONE = ส่งฉบับสมบูรณ์, DRAFT = กรอกค้าง,
 * MISSING = มีคาบสอนแต่ยังไม่ส่ง (ถึงกำหนดแล้ว), LEAVE = ลา (ไม่ต้องรายงาน), UPCOMING = ยังไม่ถึงวัน, NONE = ไม่มีคาบสอน, HOLIDAY = วันหยุด
 */
function getTrackingData() {
  const today = todayStr_();
  const dates = buildDateList_().filter(function (d) { return !d.isWeekend; });
  const maps = buildStatusMaps_();

  const rows = maps.teachers.map(function (t) {
    return {
      name: t.name, dept: t.dept,
      sub: maps.leaves.some(function (x) { return x.sub && sameName_(x.name, t.name); }),
      cells: dates.map(function (d) { return dayCellStatus_(maps, t.name, d, today); })
    };
  });

  return {
    today: today,
    dates: dates.map(function (d) {
      return { value: d.value, label: d.label, shortLabel: d.shortLabel, isHoliday: d.isHoliday,
        holidayName: d.holidayName, isFuture: d.value > today };
    }),
    rows: rows
  };
}

/** อ่านข้อมูลที่ใช้คำนวณสถานะการส่งครั้งเดียว (ใช้ร่วมกัน: หน้าติดตาม, สรุปรายวัน, แจ้งเตือน) */
function buildStatusMaps_() {
  const ttCount = {};
  readObjects_(SHEET.TIMETABLE).forEach(function (t) {
    const key = normName_(t.Full_Name) + '|' + normDay_(t.Day_Of_Week);
    ttCount[key] = (ttCount[key] || 0) + 1;
  });
  const online = {};
  readObjects_(SHEET.ONLINE).forEach(function (r) {
    const key = clean_(r.Report_Date) + '|' + normName_(r.Full_Name);
    const o = online[key] = online[key] || { saved: 0, completed: false };
    if (['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(r.Period_Status)) > -1) o.saved++;
    if (clean_(r.Report_Status) === 'COMPLETED') o.completed = true;
  });
  const teachers = readObjects_(SHEET.TEACHERS)
    .filter(function (t) { return clean_(t.Full_Name); })
    .map(function (t) { return { name: clean_(t.Full_Name), dept: clean_(t.Department) }; });
  return { ttCount: ttCount, online: online, teachers: teachers, leaves: getTeacherLeaves_() };
}

/** สถานะของครู 1 คนใน 1 วัน (d = รายการจาก buildDateList_) */
function dayCellStatus_(maps, name, d, today) {
  if (d.isHoliday) return { s: 'HOLIDAY', saved: 0, total: 0 };
  const nm = normName_(name);
  const key = d.value + '|' + nm;
  const total = maps.ttCount[nm + '|' + d.dayName] || 0;
  const o = maps.online[key];
  let s;
  if (o && o.completed) s = 'DONE';
  const lv = total ? findLeave_(maps.leaves, name, d.value) : null;
  if (s) { /* DONE */ }
  else if (lv && !lv.sub) s = 'LEAVE'; // v1.21 ลา → ไม่ต้องรายงาน (v1.22 ลาแบบมีครูสอนแทน ยังต้องรายงาน)
  else if (o) s = 'DRAFT';
  else if (!total) s = 'NONE';
  else s = d.value > today ? 'UPCOMING' : 'MISSING';
  const c = { s: s, saved: o ? o.saved : 0, total: total };
  if (lv && lv.sub) c.sub = 1; // v1.22 ครูลา มีครูสอนแทนกรอก
  return c;
}

function todayStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

/** บันทึกการกระทำของผู้ดูแลลงชีต Admin_Log */
function adminLog_(action, detail) {
  try {
    const sh = getSpreadsheet_().getSheetByName(SHEET.ADMIN_LOG);
    if (sh) writeRecord_(sh, null, { Timestamp: nowStr_(), Action: action, Detail: detail });
  } catch (e) { Logger.log('adminLog_ ' + e); }
}

// ================== API: AUTH (รหัสผ่านครู) ==================
/** ครูคนนี้ตั้งรหัสแล้วหรือยัง */
function getTeacherAuthStatus(fullName) {
  const t = findTeacher_(fullName);
  if (!t) throw new Error('ไม่พบชื่อครูในระบบ');
  return { hasPin: !!clean_(t.PIN_Hash), lockedMinutes: lockRemaining_(fullName) };
}

/** ตั้งรหัสครั้งแรก (ตั้งได้ครั้งเดียว ลืมรหัสให้ผู้ดูแลรีเซ็ต) → คืน token */
function setTeacherPin(fullName, pin, pinConfirm) {
  pin = String(pin == null ? '' : pin).trim();
  if (!/^\d{4,6}$/.test(pin)) throw new Error('รหัสต้องเป็นตัวเลข 4–6 หลัก');
  if (pin !== String(pinConfirm == null ? '' : pinConfirm).trim()) throw new Error('รหัสทั้ง 2 ช่องไม่ตรงกัน');
  let stored = '';
  withLock_(function () {
    ensureColumns_(getSheet_(SHEET.TEACHERS), ['PIN_Hash', 'PIN_Set_At']);
    const t = findTeacher_(fullName);
    if (!t) throw new Error('ไม่พบชื่อครูในระบบ');
    if (clean_(t.PIN_Hash)) throw new Error('ครูท่านนี้ตั้งรหัสไว้แล้ว กรุณาใส่รหัสเดิม (ลืมรหัสติดต่อผู้ดูแลระบบ)');
    const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    stored = salt + '$' + sha256Hex_(salt + ':' + pin);
    writeRecord_(getSheet_(SHEET.TEACHERS), t._row, { PIN_Hash: stored, PIN_Set_At: nowStr_() });
  });
  return issueToken_(fullName, stored);
}

/** ตรวจรหัส → คืน token (ใส่ผิดเกินกำหนด ล็อกชั่วคราว) */
function verifyTeacherPin(fullName, pin) {
  const remain = lockRemaining_(fullName);
  if (remain) throw new Error('ใส่รหัสผิดหลายครั้ง กรุณารออีก ' + remain + ' นาที');
  const t = findTeacher_(fullName);
  if (!t) throw new Error('ไม่พบชื่อครูในระบบ');
  const stored = clean_(t.PIN_Hash);
  if (!stored) throw new Error('ครูท่านนี้ยังไม่ได้ตั้งรหัส');
  const parts = stored.split('$');
  if (parts.length !== 2 || sha256Hex_(parts[0] + ':' + String(pin == null ? '' : pin).trim()) !== parts[1]) {
    const left = recordPinFail_(fullName);
    throw new Error(left > 0 ? 'รหัสไม่ถูกต้อง (ใส่ได้อีก ' + left + ' ครั้ง)'
      : 'ใส่รหัสผิดเกินกำหนด ระบบล็อก ' + AUTH_LOCK_MINUTES + ' นาที');
  }
  CacheService.getScriptCache().remove('pinfail_' + nameKey_(fullName));
  return issueToken_(fullName, stored);
}

/** เมนูในชีต: ล้างรหัสของครูในแถวที่เลือก (ชีต Teachers) ให้ครูตั้งใหม่ */
function resetSelectedTeacherPin() {
  const ui = SpreadsheetApp.getUi();
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== SHEET.TEACHERS) { ui.alert('กรุณาเปิดชีต Teachers แล้วเลือกแถวของครูก่อน'); return; }
  const range = sh.getActiveRange();
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const nameCol = headers.indexOf('Full_Name') + 1;
  const first = Math.max(range.getRow(), 2), last = range.getLastRow();
  if (last < first) { ui.alert('กรุณาเลือกแถวข้อมูลครู (ไม่ใช่แถวหัวตาราง)'); return; }
  const names = sh.getRange(first, nameCol, last - first + 1, 1).getDisplayValues().map(function (r) { return r[0]; }).filter(String);
  if (ui.alert('ล้างรหัสของครู ' + names.length + ' คน?\n' + names.join('\n'), ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  withLock_(function () {
    for (let r = first; r <= last; r++) writeRecord_(sh, r, { PIN_Hash: '', PIN_Set_At: '' });
  });
  ui.alert('ล้างรหัสเรียบร้อย ครูต้องตั้งรหัสใหม่เมื่อเข้าใช้งานครั้งถัดไป');
}

/** เพิ่มคอลัมน์ที่ขาด (เช่น หลังนำเข้า Teachers.csv ทับ) */
function ensureColumns_(sh, cols) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  cols.forEach(function (c) {
    if (headers.indexOf(c) === -1) {
      const col = sh.getLastColumn() + 1;
      sh.getRange(1, col).setValue(c).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#ffffff');
      if (sh.getMaxRows() > 1) sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat('@');
      headers.push(c);
    }
  });
}

function findTeacher_(fullName) {
  return readObjects_(SHEET.TEACHERS).filter(function (x) { return sameName_(x.Full_Name, fullName); })[0] || null;
}

function issueToken_(fullName, stored) {
  const exp = Date.now() + AUTH_TOKEN_HOURS * 3600 * 1000;
  return { token: exp + '.' + signToken_(fullName, exp, stored), expiresAt: exp };
}

/** ใช้ในทุก API ที่อ่าน/เขียนรายงานของครู — ข้อความขึ้นต้น AUTH: ให้หน้าเว็บถามรหัสใหม่ */
function requireAuth_(fullName, token) {
  const s = String(token || '');
  const i = s.indexOf('.');
  const exp = Number(s.slice(0, i));
  if (!clean_(fullName) || i < 1 || !exp || exp < Date.now()) throw new Error('AUTH: กรุณายืนยันรหัสผ่านอีกครั้ง');
  const t = findTeacher_(fullName);
  const stored = t ? clean_(t.PIN_Hash) : '';
  if (!stored || signToken_(fullName, exp, stored) !== s.slice(i + 1)) {
    throw new Error('AUTH: รหัสยืนยันตัวตนไม่ถูกต้องหรือหมดอายุ กรุณาใส่รหัสอีกครั้ง');
  }
}

function signToken_(fullName, exp, stored) {
  const sig = Utilities.computeHmacSha256Signature(normName_(fullName) + '|' + exp + '|' + stored,
    getAuthSecret_(), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}

function getAuthSecret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('AUTH_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('AUTH_SECRET', s); }
  return s;
}

function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function nameKey_(fullName) { return sha256Hex_(normName_(fullName)).slice(0, 24); }

function lockRemaining_(fullName) {
  const until = Number(CacheService.getScriptCache().get('pinlock_' + nameKey_(fullName)) || 0);
  return until > Date.now() ? Math.ceil((until - Date.now()) / 60000) : 0;
}

/** นับครั้งที่ใส่ผิด → คืนจำนวนครั้งที่เหลือ (0 = ล็อกแล้ว) */
function recordPinFail_(fullName) {
  const cache = CacheService.getScriptCache();
  const key = nameKey_(fullName);
  const n = Number(cache.get('pinfail_' + key) || 0) + 1;
  if (n >= AUTH_MAX_FAILS) {
    cache.put('pinlock_' + key, String(Date.now() + AUTH_LOCK_MINUTES * 60000), AUTH_LOCK_MINUTES * 60);
    cache.remove('pinfail_' + key);
    return 0;
  }
  cache.put('pinfail_' + key, String(n), AUTH_LOCK_MINUTES * 60);
  return AUTH_MAX_FAILS - n;
}

// ================== SHEET HELPERS ==================
function getSpreadsheet_() {
  const ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('ไม่พบ Spreadsheet: กรุณาใส่ SPREADSHEET_ID ใน Code.gs');
  return ss;
}

function getSheet_(name) {
  const sh = getSpreadsheet_().getSheetByName(name);
  if (!sh) throw new Error('ไม่พบชีต "' + name + '" กรุณารัน setupDatabase() ก่อน');
  return sh;
}

/** อ่านชีตเป็น array ของ object (ค่าเป็น string ตามที่แสดง) + _row = เลขแถวจริง */
// ---- memo ต่อ 1 คำขอ: ชีตที่ไม่ค่อยเปลี่ยน อ่านครั้งเดียวพอ (เร็วขึ้น — requireAuth_/ตารางสอน/กลุ่มสาระ ใช้ซ้ำ) ----
var READ_MEMO_ = {};
function memoable_(name) { return name === SHEET.TEACHERS || name === SHEET.TIMETABLE; }
function clearReadMemo_(name) { if (name) delete READ_MEMO_[name]; else READ_MEMO_ = {}; }

function readObjects_(name) {
  if (memoable_(name)) {
    if (!READ_MEMO_[name]) READ_MEMO_[name] = readObjectsRaw_(name);
    return READ_MEMO_[name].map(function (o) { return Object.assign({}, o); });
  }
  return readObjectsRaw_(name);
}

function readObjectsRaw_(name) {
  const sh = getSheet_(name);
  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  const values = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const headers = values[0].map(function (h) { return String(h).trim(); });
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(function (v) { return v === ''; })) continue;
    const o = { _row: i + 1 };
    headers.forEach(function (h, j) { if (h) o[h] = row[j]; });
    out.push(o);
  }
  return out;
}

/** เขียน record ลงแถว (rowIndex=null → append) โดยจับคู่ตามชื่อหัวคอลัมน์ */
function writeRecord_(sh, rowIndex, record) {
  const lastCol = sh.getLastColumn();
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const target = rowIndex || (sh.getLastRow() + 1);
  if (target > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  const range = sh.getRange(target, 1, 1, lastCol);
  const current = rowIndex ? range.getValues()[0] : headers.map(function () { return ''; });
  const textCols = TEXT_COLUMNS[sh.getName()] || [];
  const formats = range.getNumberFormats()[0].map(function (f, i) {
    return textCols.indexOf(headers[i]) > -1 ? '@' : f;
  });
  const row = headers.map(function (h, i) {
    return Object.prototype.hasOwnProperty.call(record, h) ? record[h] : current[i];
  });
  range.setNumberFormats([formats]).setValues([row]);
  clearReadMemo_(sh.getName());
  if (sh.getName() === SHEET.TIMETABLE) clearTimetableCache_();
}

/** v1.13 ต่อท้ายหลาย record ในครั้งเดียว (1 setValues แทนทีละแถว → เร็วกว่ามากเมื่อบันทึกหลายคาบ) */
function appendRecords_(sh, records) {
  if (!records || !records.length) return;
  const lastCol = sh.getLastColumn();
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const start = sh.getLastRow() + 1;
  const need = start + records.length - 1;
  if (need > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), Math.max(200, need - sh.getMaxRows()));
  const textCols = TEXT_COLUMNS[sh.getName()] || [];
  const range = sh.getRange(start, 1, records.length, lastCol);
  const formats = range.getNumberFormats().map(function (row) {
    return row.map(function (f, i) { return textCols.indexOf(headers[i]) > -1 ? '@' : f; });
  });
  const values = records.map(function (rec) {
    return headers.map(function (h) { return Object.prototype.hasOwnProperty.call(rec, h) ? rec[h] : ''; });
  });
  range.setNumberFormats(formats).setValues(values);
  clearReadMemo_(sh.getName());
  if (sh.getName() === SHEET.TIMETABLE) clearTimetableCache_();
}

/** v1.16 แถวของคาบที่นักเรียนไปทัศนศึกษา (ไม่มีข้อมูลให้กรอก · เก็บจำนวนที่ไปใน Trip_Count) */
function tripRecords_(dateStr, fullName, dayTT, existingRows, reportId, department, ts, periodStatus, reportStatus) {
  const have = {};
  (existingRows || []).forEach(function (r) { have[clean_(r.Period)] = true; });
  return dayTT.map(function (t) {
    const trip = fieldTripFor_(dateStr, t.classRoom);
    if (!trip || have[t.period]) return null;
    return {
      Report_ID: reportId, Report_Date: dateStr, Department: department, Full_Name: fullName, Period: t.period,
      Subject_Code: t.subjectCode, Subject_Name: t.subjectName, Class_Room: t.classRoom,
      Present_Count: '', Absent_Count: '', Sick_Count: '', Leave_Count: '',
      Teaching_Mode: '', Image_URLs: '[]', Trip_Count: trip.students,
      Period_Status: periodStatus, Report_Status: reportStatus, PDF_URL: '', Updated_At: ts
    };
  }).filter(Boolean);
}

/** v1.15 เพิ่มหัวคอลัมน์ท้ายชีตถ้ายังไม่มี (ชีตเดิมก่อนอัปเดต ไม่ต้องรัน setupDatabase) */
function ensureHeader_(sh, name) {
  const cache = CacheService.getScriptCache();
  const key = 'HDR:' + sh.getName() + ':' + name;
  if (cache.get(key)) return;
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const hdr = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  if (hdr.indexOf(name) < 0) {
    if (lastCol + 1 > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
    sh.getRange(1, lastCol + 1).setValue(name).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#ffffff');
    clearReadMemo_(sh.getName());
  }
  cache.put(key, '1', 21600);
}

/** v1.13 ใส่ค่าเดียวกันให้หลายแถว: อ่าน/เขียนช่วงแถวที่เกี่ยวข้องทีละคอลัมน์ */
function patchRows_(sh, rowNums, patch) {
  if (!rowNums || !rowNums.length) return;
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const top = Math.min.apply(null, rowNums), bottom = Math.max.apply(null, rowNums);
  const n = bottom - top + 1;
  Object.keys(patch).forEach(function (h) {
    const c = headers.indexOf(h);
    if (c < 0) return;
    const range = sh.getRange(top, c + 1, n, 1);
    const vals = range.getValues();
    rowNums.forEach(function (r) { vals[r - top][0] = patch[h]; });
    range.setValues(vals);
  });
  clearReadMemo_(sh.getName());
}

/**
 * v1.17 อ่านเฉพาะแถวของครู 1 คน 1 วัน จากชีตรายงาน
 * อ่าน 2 คอลัมน์ (วันที่/ชื่อ) เพื่อหาแถว แล้วอ่านเฉพาะช่วงแถวที่เจอ → เร็วแม้ชีตมีหลายพันแถว
 * คืนรูปแบบเดียวกับ readObjects_ (มี _row)
 */
function readTeacherDayRows_(sh, dateStr, fullName) {
  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const cDate = headers.indexOf('Report_Date'), cName = headers.indexOf('Full_Name');
  if (cDate < 0 || cName < 0) {
    return readObjectsRaw_(sh.getName()).filter(function (r) {
      return (!dateStr || clean_(r.Report_Date) === dateStr) && sameName_(r.Full_Name, fullName);
    });
  }
  const n = lastRow - 1;
  const dates = sh.getRange(2, cDate + 1, n, 1).getDisplayValues(); // dateStr ว่าง = ทุกวันของครูคนนี้
  const names = sh.getRange(2, cName + 1, n, 1).getDisplayValues();
  const hit = [];
  for (let i = 0; i < n; i++) {
    if ((!dateStr || clean_(dates[i][0]) === dateStr) && sameName_(names[i][0], fullName)) hit.push(i + 2);
  }
  if (!hit.length) return [];
  const top = hit[0], bottom = hit[hit.length - 1];
  // แถวอยู่ใกล้กัน → อ่านเป็นก้อนเดียว · อยู่ห่างกันมาก (บันทึกคนละเวลา) → อ่านทีละแถว (ปกติไม่เกิน ~10 แถว)
  const near = bottom - top + 1 <= 200 || hit.length > 20;
  const block = near ? sh.getRange(top, 1, bottom - top + 1, lastCol).getDisplayValues() : null;
  return hit.map(function (r) {
    const row = near ? block[r - top] : sh.getRange(r, 1, 1, lastCol).getDisplayValues()[0];
    const o = { _row: r };
    headers.forEach(function (h, j) { if (h) o[h] = row[j]; });
    return o;
  });
}

const LOCK_WAIT_MS = 90000; // v1.17 รอคิวเขียนชีตได้นานขึ้น (เดิม 30 วิ) · ยังต่ำกว่าเวลารอของหน้าเว็บ 180 วิ
const BUSY_MSG = 'BUSY: ระบบมีผู้ใช้งานพร้อมกันจำนวนมาก กรุณาลองใหม่อีกครั้ง';

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error(BUSY_MSG);
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * ตารางสอนของครู 1 คน 1 วัน
 * เก็บแคชรายครู (CacheService 10 นาที) → ไม่ต้องอ่านชีต Timetable ~2,000 แถวทุกครั้งที่บันทึก
 * แก้ชีต Timetable เองแล้วอยากเห็นผลทันที: เมนู ระบบรายงานออนไลน์ → ล้างแคชตารางสอน
 */
const TT_CACHE_SEC = 600;
const TT_CACHE_VER_KEY = 'TT_CACHE_VER';

function ttCacheKey_(fullName, ver) {
  return 'tt' + ver + ':' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, normName_(fullName), Utilities.Charset.UTF_8));
}

function getTeacherTimetable_(fullName) {
  const cache = CacheService.getScriptCache();
  const ver = PropertiesService.getScriptProperties().getProperty(TT_CACHE_VER_KEY) || '1';
  const key = ttCacheKey_(fullName, ver);
  try {
    const hit = cache.get(key);
    if (hit) return JSON.parse(hit);
  } catch (e) { /* ignore */ }
  const groups = {}, keyOf = {};
  readObjects_(SHEET.TIMETABLE).forEach(function (t) {
    const n = normName_(t.Full_Name);
    const k = keyOf[n] || (keyOf[n] = ttCacheKey_(t.Full_Name, ver));
    (groups[k] = groups[k] || []).push({
      day: normDay_(t.Day_Of_Week),
      period: clean_(t.Period),
      subjectCode: clean_(t.Subject_Code),
      subjectName: clean_(t.Subject_Name),
      classRoom: clean_(t.Class_Room)
    });
  });
  const mine = groups[key] || [];
  if (!groups[key]) groups[key] = [];
  try {
    const put = {};
    Object.keys(groups).forEach(function (k) { put[k] = JSON.stringify(groups[k]); });
    cache.putAll(put, TT_CACHE_SEC);
  } catch (e) { /* แคชเต็ม/ใหญ่เกิน → ใช้แบบอ่านชีตตามปกติ */ }
  return mine;
}

function clearTimetableCache_() {
  PropertiesService.getScriptProperties().setProperty(TT_CACHE_VER_KEY, String(Date.now()));
}

function getTimetableFor_(fullName, dayName) {
  return getTeacherTimetable_(fullName)
    .filter(function (t) { return t.day === dayName; })
    .map(function (t) {
      return { period: t.period, subjectCode: t.subjectCode, subjectName: t.subjectName, classRoom: t.classRoom };
    })
    .sort(function (a, b) { return naturalCompare_(a.period, b.period); });
}

function getTeacherDept_(fullName) {
  const t = readObjects_(SHEET.TEACHERS).filter(function (x) { return sameName_(x.Full_Name, fullName); })[0];
  return t ? clean_(t.Department) : '';
}

// ================== DRIVE HELPERS ==================
function getRootFolder_() {
  if (ROOT_FOLDER_ID) return DriveApp.getFolderById(ROOT_FOLDER_ID);
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* ถูกลบ → สร้างใหม่ */ }
  }
  const folder = DriveApp.createFolder(AUTO_ROOT_FOLDER_NAME);
  props.setProperty('ROOT_FOLDER_ID', folder.getId());
  return folder;
}

/**
 * โฟลเดอร์ตามเส้นทาง เช่น ['Images','Online','2026-12-09']
 * จำ ID ไว้ใน CacheService (6 ชม.) → ไม่ต้องไล่ค้นหา 3–4 ชั้นทุกครั้ง (ประหยัด ~1–2 วินาที/ครั้ง)
 * โฟลเดอร์ Images ถูกแชร์ "ทุกคนที่มีลิงก์" ครั้งเดียว ไฟล์ข้างในได้สิทธิ์ตาม → ไม่ต้องแชร์ทีละรูป
 */
function getFolderPath_(parts) {
  const cache = CacheService.getScriptCache();
  const key = 'FOLDER:' + parts.join('/');
  const id = cache.get(key);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { cache.remove(key); }
  }
  let folder = getRootFolder_();
  parts.forEach(function (name, i) {
    const it = folder.getFoldersByName(name);
    if (it.hasNext()) { folder = it.next(); return; }
    folder = folder.createFolder(name);
    if (parts[0] === 'Images') shareAnyone_(folder);
  });
  if (parts[0] === 'Images' && !cache.get('SHARED:' + parts.join('/'))) {
    shareAnyone_(folder);  // โฟลเดอร์เดิมที่สร้างก่อน v1.5 → แชร์ครั้งเดียว
    cache.put('SHARED:' + parts.join('/'), '1', 21600);
  }
  cache.put(key, folder.getId(), 21600);
  return folder;
}

function cleanDHash_(v) {
  const s = String(v || '').toLowerCase();
  return /^[0-9a-f]{16}$/.test(s) ? s : '';
}

function cleanFineHash_(v) {
  const s = String(v || '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(s) ? s : '';
}

// ================== v1.20 ห้ามใช้รูปเดิมข้ามวัน ==================
const REUSE_FINE_DISTANCE = 3; // บิตที่ต่างได้ จาก 256 บิต (เข้มงวด เพื่อไม่บล็อกรูปที่ถ่ายใหม่)
const REUSE_MD5_BUDGET_MS = 15000; // v1.20.1 หา MD5 ของรูปเก่าได้ไม่เกิน 15 วิ ไม่ทันก็ข้าม (ไม่บล็อก)

function hexDistance_(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    for (let v = parseInt(a.charAt(i), 16) ^ parseInt(b.charAt(i), 16); v; v >>= 1) n += v & 1;
  }
  return n;
}

/** รูปเรียบ (จอดำ/กระดาษเปล่า) แยกด้วย dHash ไม่ได้ → เทียบเฉพาะไฟล์ตรงกัน */
function samePhoto_(a, b) {
  if (a.m && a.m === b.m) return true;
  if (!a.f || !b.f) return false;
  const ones = hexDistance_(a.f, '0000000000000000000000000000000000000000000000000000000000000000');
  return ones >= 24 && ones <= 232 && hexDistance_(a.f, b.f) <= REUSE_FINE_DISTANCE;
}

/**
 * ครูคนเดิม + ห้องเดิม + คนละวัน ใช้รูปเดิม → throw
 * periods: [{period, room, keep:[url ที่บันทึกไว้ของวันนี้], fresh:[ลายนิ้วมือรูปใหม่]}]
 * รูปใหม่เทียบกับทุกวันอื่น · รูปที่บันทึกไว้แล้วเทียบเฉพาะวันก่อนหน้า (ต้นฉบับจะไม่ถูกบล็อกเพราะมีคนละวันมาใช้ซ้ำ)
 */
function assertPhotosNotReused_(fullName, dateStr, periods) {
  // v1.20.1 ผู้ดูแลปลดล็อกวันที่ให้ครูรายบุคคล (แท็บ ล็อก/ปลดล็อก) = ข้ามการตรวจรูปซ้ำของวันนั้น ใช้เมื่อระบบบล็อกผิด
  if (hasLockException_(fullName, dateStr)) return;
  const rooms = {};
  periods.forEach(function (p) { rooms[clean_(p.room)] = true; });
  const mine = [], others = [], byUrl = {};
  readTeacherDayRows_(getSheet_(SHEET.ONLINE), '', fullName).forEach(function (r) {
    const date = clean_(r.Report_Date), room = clean_(r.Class_Room);
    const prints = parsePrints_(r.Image_Hashes);
    parseUrlList_(r.Image_URLs).forEach(function (url, i) {
      const p = prints[i] || {};
      const x = { id: extractDriveId_(url), m: p.m || '', f: p.f || '', date: date, room: room, period: clean_(r.Period) };
      if (date === dateStr) byUrl[url] = x;
      else if (rooms[room]) others.push(x);
    });
  });
  if (!others.length) return;
  periods.forEach(function (p) {
    p.keep.forEach(function (url, i) {
      if (byUrl[url]) mine.push({ period: p.period, room: clean_(p.room), no: i + 1, print: byUrl[url], earlierOnly: true });
    });
    p.fresh.forEach(function (print, i) {
      mine.push({ period: p.period, room: clean_(p.room), no: p.keep.length + i + 1, print: print, earlierOnly: false });
    });
  });
  fillMissingMd5_(others.concat(mine.filter(function (x) { return x.earlierOnly; }).map(function (x) { return x.print; })),
    REUSE_MD5_BUDGET_MS, false);
  mine.forEach(function (x) {
    const hit = others.filter(function (o) {
      return o.room === x.room && (!x.earlierOnly || o.date < dateStr) && samePhoto_(x.print, o);
    })[0];
    if (!hit) return;
    const label = (buildDateList_().filter(function (d) { return d.value === hit.date; })[0] || {}).label || hit.date;
    throw new Error('คาบที่ ' + x.period + ': รูปที่ ' + x.no + ' เคยใช้รายงานห้อง ' + x.room + ' ' + label +
      ' (คาบ ' + hit.period + ') แล้ว กรุณาเปลี่ยนเป็นรูปของการสอนวันนี้ก่อนบันทึก/ส่งรายงาน');
  });
}

function md5Hex_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

/** คอลัมน์ Image_Hashes: [{m, d}] เรียงตรงกับ Image_URLs */
function parsePrints_(value) {
  try {
    const arr = JSON.parse(String(value || '[]'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function decodeImage_(base64) {
  const raw = String(base64 || '');
  const m = raw.match(/^data:([^;]+);base64,(.*)$/);
  const mime = m ? m[1] : 'image/jpeg';
  if (!/^image\//.test(mime)) throw new Error('ไฟล์ต้องเป็นรูปภาพเท่านั้น');
  const bytes = Utilities.base64Decode(m ? m[2] : raw);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('ไฟล์รูปใหญ่เกินไป');
  return { mime: mime, bytes: bytes };
}

function uploadImage_(base64, folder, fileName) {
  const img = decodeImage_(base64);
  const file = folder.createFile(Utilities.newBlob(img.bytes, img.mime, fileName));
  // ไม่ต้อง setSharing รายไฟล์: โฟลเดอร์แม่แชร์ "ทุกคนที่มีลิงก์" แล้ว (getFolderPath_)
  return imageUrl_(file.getId());
}

/**
 * v1.13 อัปโหลดหลายรูปพร้อมกัน ผ่าน Drive REST API + UrlFetchApp.fetchAll (ขนานกัน แทนทีละไฟล์)
 * รูปที่อัปโหลดแบบขนานไม่สำเร็จ → ใช้ DriveApp ทีละไฟล์แทน (ผลลัพธ์เหมือนเดิมเสมอ)
 * jobs: [{b64, name}] → คืน URL ตามลำดับเดิม
 */
const FAST_DRIVE_OFF_KEY = 'FAST_DRIVE_OFF';

function fastDriveToken_() {
  try {
    if (CacheService.getScriptCache().get(FAST_DRIVE_OFF_KEY)) return '';
    if (typeof UrlFetchApp.fetchAll !== 'function' || typeof ScriptApp.getOAuthToken !== 'function') return '';
    return ScriptApp.getOAuthToken() || '';
  } catch (e) { return ''; }
}

function fastDriveFailed_(code) {
  // ไม่มีสิทธิ์/ปิด API → ปิดโหมดขนาน 6 ชม. (ไม่ต้องลองซ้ำทุกครั้ง)
  if (code === 401 || code === 403) {
    try { CacheService.getScriptCache().put(FAST_DRIVE_OFF_KEY, '1', 21600); } catch (e) { /* ignore */ }
  }
}

function uploadImagesFast_(jobs, folder) {
  if (!jobs.length) return [];
  const imgs = jobs.map(function (j) { return decodeImage_(j.b64); });
  const urls = jobs.map(function () { return ''; });
  const token = jobs.length > 1 ? fastDriveToken_() : '';
  if (token) {
    try {
      const folderId = folder.getId();
      const reqs = jobs.map(function (j, i) {
        const boundary = 'kcw' + Utilities.getUuid().replace(/-/g, '');
        const meta = JSON.stringify({ name: j.name, parents: [folderId], mimeType: imgs[i].mime });
        const head = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
          '\r\n--' + boundary + '\r\nContent-Type: ' + imgs[i].mime + '\r\n\r\n').getBytes();
        const tail = Utilities.newBlob('\r\n--' + boundary + '--\r\n').getBytes();
        return {
          url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id',
          method: 'post',
          contentType: 'multipart/related; boundary=' + boundary,
          payload: head.concat(imgs[i].bytes, tail),
          headers: { Authorization: 'Bearer ' + token },
          muteHttpExceptions: true
        };
      });
      UrlFetchApp.fetchAll(reqs).forEach(function (res, i) {
        const code = res.getResponseCode();
        if (code === 200) {
          try { const id = JSON.parse(res.getContentText()).id; if (id) urls[i] = imageUrl_(id); } catch (e) { /* fallback */ }
        } else {
          fastDriveFailed_(code);
        }
      });
    } catch (e) {
      Logger.log('uploadImagesFast_ fallback: ' + e);
    }
  }
  try {
    urls.forEach(function (u, i) {
      if (!u) urls[i] = imageUrl_(folder.createFile(Utilities.newBlob(imgs[i].bytes, imgs[i].mime, jobs[i].name)).getId());
    });
  } catch (e) {
    trashUrls_(urls.filter(String));
    throw e;
  }
  return urls;
}

function shareAnyone_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    // บางโดเมน (Workspace) ห้ามแชร์สาธารณะ → ใช้สิทธิ์ภายในโดเมนแทน
    try { file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW); } catch (e2) { /* ignore */ }
  }
}

function trashUrls_(urls) {
  const ids = (urls || []).map(extractDriveId_).filter(String);
  if (!ids.length) return;
  const token = ids.length > 1 ? fastDriveToken_() : '';
  let left = ids;
  if (token) {
    try {
      const res = UrlFetchApp.fetchAll(ids.map(function (id) {
        return {
          url: 'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true&fields=id',
          method: 'patch', contentType: 'application/json', payload: JSON.stringify({ trashed: true }),
          headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
        };
      }));
      left = ids.filter(function (id, i) {
        const code = res[i].getResponseCode();
        if (code !== 200) fastDriveFailed_(code);
        return code !== 200;
      });
    } catch (e) { left = ids; }
  }
  left.forEach(function (id) {
    try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* ignore */ }
  });
}

function imageUrl_(id) { return 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1024'; }

function pdfLinks_(id) {
  return {
    id: id,
    view: 'https://drive.google.com/file/d/' + id + '/view',
    download: 'https://drive.google.com/uc?export=download&id=' + id
  };
}

function extractDriveId_(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  let m = s.match(/[?&]id=([-\w]{20,})/) || s.match(/\/d\/([-\w]{20,})/);
  if (m) return m[1];
  return /^[-\w]{20,}$/.test(s) ? s : '';
}

function parseUrlList_(value) {
  const s = String(value || '').trim();
  if (!s) return [];
  try {
    const arr = JSON.parse(s);
    if (Array.isArray(arr)) return arr.map(String).filter(String);
  } catch (e) { /* comma separated */ }
  return s.split(',').map(function (x) { return x.trim(); }).filter(String);
}

// ================== DATE / STRING HELPERS ==================
function validateDate_(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) throw new Error('กรุณาเลือกวันที่รายงาน');
  if (d < REPORT_START || d > REPORT_END) throw new Error('วันที่ต้องอยู่ระหว่าง 9–21 ธันวาคม 2569');
}

function parseYmd_(d) {
  const p = String(d).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function thaiDayName_(d) { return THAI_DAYS[parseYmd_(d).getDay()]; }

function thaiDateLabel_(d) {
  const dt = parseYmd_(d);
  return 'วัน' + THAI_DAYS[dt.getDay()] + 'ที่ ' + dt.getDate() + ' ' + THAI_MONTHS[dt.getMonth()] + ' ' + (dt.getFullYear() + 543);
}

function safeThaiDate_(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? thaiDateLabel_(d) : d;
}

function buildDateList_() {
  const out = [];
  const holidays = getHolidays_();
  const end = parseYmd_(REPORT_END);
  for (let dt = parseYmd_(REPORT_START); dt <= end; dt.setDate(dt.getDate() + 1)) {
    const value = dt.getFullYear() + '-' + ('0' + (dt.getMonth() + 1)).slice(-2) + '-' + ('0' + dt.getDate()).slice(-2);
    const dow = dt.getDay();
    out.push({
      value: value,
      dayName: THAI_DAYS[dow],
      label: thaiDateLabel_(value),
      shortLabel: THAI_DAYS_SHORT[dow] + ' ' + dt.getDate(),
      isWeekend: dow === 0 || dow === 6,
      isHoliday: !!holidays[value],
      holidayName: holidays[value] || ''
    });
  }
  return out;
}

/** วันหยุดจากชีต Holidays → { 'yyyy-MM-dd': 'ชื่อวันหยุด' } (รองรับทั้งข้อความและค่าวันที่ของ Sheets) */
function getHolidays_() {
  const ss = getSpreadsheet_();
  const sh = ss.getSheetByName(SHEET.HOLIDAYS);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  const tz = ss.getSpreadsheetTimeZone() || TZ;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    let d = r[0];
    if (d instanceof Date) d = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    d = clean_(d);
    const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // 10/12/2569 หรือ 10/12/2026
    if (m) {
      let y = Number(m[3]); if (y > 2400) y -= 543;
      d = y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out[d] = clean_(r[1]) || 'วันหยุด';
  });
  return out;
}

/** รูปแบบการสอน (เลือกได้หลายแบบ) → array ตามลำดับ TEACHING_MODES · รับทั้ง array และข้อความคั่นด้วย , */
function normalizeModes_(v) {
  const arr = (Array.isArray(v) ? v : String(v == null ? '' : v).split(',')).map(function (x) { return clean_(x); });
  return TEACHING_MODES.filter(function (m) { return arr.indexOf(m) > -1; });
}

function assertNotHoliday_(dateStr) {
  const name = getHolidays_()[dateStr];
  if (name) throw new Error(thaiDateLabel_(dateStr) + ' เป็นวันหยุด (' + name + ') ไม่ต้องรายงานการสอน');
}

function makeOnlineReportId_(date, fullName) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, normName_(fullName), Utilities.Charset.UTF_8);
  const hex = digest.slice(0, 4).map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  return 'ON-' + date.replace(/-/g, '') + '-' + hex.toUpperCase();
}

function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function clean_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
function normName_(v) { return clean_(v).replace(/\s/g, ''); }
function sameName_(a, b) { return normName_(a) === normName_(b); }
function normDay_(v) {
  let s = clean_(v).replace(/^วัน/, '').replace(/\s/g, '');
  if (s === 'พฤหัส' || s === 'พฤ' || s === 'พฤหัสฯ') s = 'พฤหัสบดี';
  const short = { 'จ': 'จันทร์', 'อ': 'อังคาร', 'พ': 'พุธ', 'ศ': 'ศุกร์', 'ส': 'เสาร์', 'อา': 'อาทิตย์' };
  return short[s] || s;
}
function unique_(arr) { return arr.filter(onlyUnique_); }
function onlyUnique_(v, i, a) { return a.indexOf(v) === i; }
function naturalCompare_(a, b) {
  return String(a).localeCompare(String(b), 'th', { numeric: true });
}
function safeName_(s) { return clean_(s).replace(/[\\/:*?"<>|\s]+/g, '_'); }

function toCount_(v, label) {
  const s = String(v == null ? '' : v).trim();
  if (s === '') throw new Error('กรุณากรอกจำนวน' + label);
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0) throw new Error('จำนวน' + label + 'ต้องเป็นจำนวนเต็ม ≥ 0');
  return n;
}
