/**
 * ระบบรายงานการจัดการเรียนการสอนออนไลน์ / การนำนักเรียนไปทัศนศึกษา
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
const FIELDTRIP_ENABLED = false;       // v1.5: ปิดเมนูรายงานทัศนศึกษา
// ผู้ลงนามท้ายรายงาน PDF (นอกจากผู้รายงาน)
const PDF_SIGNER_NAME = 'นางสุกัญญา สัมปันโณ';
const PDF_SIGNER_TITLE = 'รองผู้อำนวยการกลุ่มบริหารวิชาการ';
const FT_MIN_IMAGES = 1;
const FT_MAX_IMAGES = 2;

const SHEET = {
  TEACHERS: 'Teachers',
  TIMETABLE: 'Timetable',
  CLASSROOMS: 'Classrooms',
  ONLINE: 'Online_Reports',
  FIELDTRIP: 'FieldTrip_Reports',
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
  Classrooms: ['Grade_Level', 'Room'],
  Online_Reports: ['Report_ID', 'Report_Date', 'Department', 'Full_Name', 'Period', 'Subject_Code',
    'Subject_Name', 'Class_Room', 'Present_Count', 'Absent_Count', 'Sick_Count', 'Leave_Count',
    'Teaching_Mode', 'Image_URLs', 'Period_Status', 'Report_Status', 'PDF_URL', 'Updated_At'],
  FieldTrip_Reports: ['Report_ID', 'Report_Date', 'Department', 'Full_Name', 'Grade_Level', 'Room',
    'Student_Count', 'Locations_JSON', 'Report_Status', 'PDF_URL', 'Updated_At']
};

/** คอลัมน์ที่ต้องเก็บเป็นข้อความล้วน (กัน Sheets แปลง 2026-12-09 / 1/2 เป็นวันที่) */
const TEXT_COLUMNS = {
  Teachers: ['Teacher_ID', 'Department', 'Full_Name', 'PIN_Hash', 'PIN_Set_At'],
  Holidays: ['Holiday_Date', 'Holiday_Name'],
  Timetable: ['Full_Name', 'Day_Of_Week', 'Period', 'Subject_Code', 'Subject_Name', 'Class_Room'],
  Classrooms: ['Grade_Level', 'Room'],
  Online_Reports: ['Report_ID', 'Report_Date', 'Period', 'Subject_Code', 'Class_Room', 'Updated_At'],
  FieldTrip_Reports: ['Report_ID', 'Report_Date', 'Grade_Level', 'Room', 'Updated_At']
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
  const clsSh = ss.getSheetByName(SHEET.CLASSROOMS);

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

  if (clsSh.getLastRow() <= 1) {
    const rows = [];
    for (let g = 1; g <= 6; g++) {
      for (let r = 1; r <= 4; r++) rows.push(['ม.' + g, String(r)]);
    }
    clsSh.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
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

  const classMap = {};
  readObjects_(SHEET.CLASSROOMS).forEach(function (c) {
    const g = clean_(c.Grade_Level), r = clean_(c.Room);
    if (!g || !r) return;
    (classMap[g] = classMap[g] || []);
    if (classMap[g].indexOf(r) === -1) classMap[g].push(r);
  });
  Object.keys(classMap).forEach(function (g) { classMap[g].sort(naturalCompare_); });
  const grades = Object.keys(classMap).sort(naturalCompare_);

  return {
    school: SCHOOL_NAME,
    periodLabel: REPORT_PERIOD_LABEL,
    dates: buildDateList_(),
    departments: departments,
    teachers: teachers,
    grades: grades,
    rooms: classMap,
    teachingModes: TEACHING_MODES,
    limits: {
      onlineMin: ONLINE_MIN_IMAGES, onlineMax: ONLINE_MAX_IMAGES,
      ftMin: FT_MIN_IMAGES, ftMax: FT_MAX_IMAGES
    }
  };
}

// ================== API: ONLINE TEACHING ==================
/** API: ดึงตารางสอนของครูในวันนั้น + ข้อมูลที่เคยบันทึกไว้ (ต้องยืนยันรหัสก่อน) */
function getOnlineReportData(dateStr, fullName, token) {
  requireAuth_(fullName, token);
  validateDate_(dateStr);
  assertNotHoliday_(dateStr);
  return buildOnlineReportData_(dateStr, fullName);
}

function buildOnlineReportData_(dateStr, fullName) {
  validateDate_(dateStr);
  fullName = clean_(fullName);
  if (!fullName) throw new Error('กรุณาเลือกชื่อครู');

  const dayName = thaiDayName_(dateStr);
  const timetable = getTimetableFor_(fullName, dayName);
  const existing = readObjects_(SHEET.ONLINE).filter(function (r) {
    return clean_(r.Report_Date) === dateStr && sameName_(r.Full_Name, fullName);
  });
  const byPeriod = {};
  existing.forEach(function (r) { byPeriod[clean_(r.Period)] = r; });

  const periods = timetable.map(function (t) {
    const e = byPeriod[t.period];
    const saved = !!e && ['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(e.Period_Status)) > -1;
    return {
      period: t.period,
      subjectCode: t.subjectCode,
      subjectName: t.subjectName,
      classRoom: t.classRoom,
      saved: saved,
      present: e ? clean_(e.Present_Count) : '',
      absent: e ? clean_(e.Absent_Count) : '',
      sick: e ? clean_(e.Sick_Count) : '',
      leave: e ? clean_(e.Leave_Count) : '',
      mode: e ? clean_(e.Teaching_Mode) : '',
      images: e ? parseUrlList_(e.Image_URLs) : [],
      updatedAt: e ? clean_(e.Updated_At) : ''
    };
  });

  const completed = existing.some(function (r) { return clean_(r.Report_Status) === 'COMPLETED'; });
  const pdfUrl = (existing.filter(function (r) { return clean_(r.PDF_URL); })[0] || {}).PDF_URL || '';
  const pdfId = extractDriveId_(pdfUrl);

  return {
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
  requireAuth_(p.fullName, p.token);
  validateDate_(p.date);
  assertNotHoliday_(p.date);
  const fullName = clean_(p.fullName);
  const period = clean_(p.period);
  if (!fullName || !period) throw new Error('ข้อมูลครูหรือคาบไม่ครบ');

  const counts = {
    present: toCount_(p.present, 'เข้าเรียน'),
    absent: toCount_(p.absent, 'ขาดเรียน'),
    sick: toCount_(p.sick, 'ลาป่วย'),
    leave: toCount_(p.leave, 'ลากิจ')
  };
  if (TEACHING_MODES.indexOf(p.mode) === -1) throw new Error('กรุณาเลือกรูปแบบการจัดการเรียนการสอน');

  const dayName = thaiDayName_(p.date);
  const dayTT = getTimetableFor_(fullName, dayName);
  const tt = dayTT.filter(function (t) { return t.period === period; })[0];
  if (!tt) throw new Error('ไม่พบคาบที่ ' + period + ' ในตารางสอนวัน' + dayName);

  const keep = Array.isArray(p.keepImages) ? p.keepImages.map(String) : [];
  const newImages = Array.isArray(p.newImages) ? p.newImages : [];
  const totalImages = keep.length + newImages.length;
  if (totalImages < ONLINE_MIN_IMAGES || totalImages > ONLINE_MAX_IMAGES) {
    throw new Error('ต้องมีรูปภาพ ' + ONLINE_MIN_IMAGES + '–' + ONLINE_MAX_IMAGES + ' รูป (ปัจจุบัน ' + totalImages + ' รูป)');
  }

  // อัปโหลดรูปใหม่ (นอก Lock เพื่อไม่บล็อกผู้ใช้อื่นนาน)
  const folder = getFolderPath_(['Images', 'Online', p.date]);
  const stamp = Utilities.formatDate(new Date(), TZ, 'HHmmss');
  const uploaded = newImages.map(function (b64, i) {
    return uploadImage_(b64, folder, safeName_(fullName) + '_P' + period + '_' + stamp + '_' + (i + 1) + '.jpg');
  });

  const department = getTeacherDept_(fullName) || clean_(p.dept);
  const reportId = makeOnlineReportId_(p.date, fullName);
  let removed = [];
  let finalUrls = [];
  let savedPeriods = {};

  try {
    withLock_(function () {
      const sh = getSheet_(SHEET.ONLINE);
      const rows = readObjects_(SHEET.ONLINE).filter(function (r) {
        return clean_(r.Report_Date) === p.date && sameName_(r.Full_Name, fullName);
      });
      if (rows.some(function (r) { return clean_(r.Report_Status) === 'COMPLETED'; })) {
        throw new Error('รายงานวันนี้ถูกส่งฉบับสมบูรณ์แล้ว ไม่สามารถแก้ไขได้');
      }
      const existing = rows.filter(function (r) { return clean_(r.Period) === period; })[0];
      const oldUrls = existing ? parseUrlList_(existing.Image_URLs) : [];
      const keptValid = keep.filter(function (u) { return oldUrls.indexOf(u) > -1; });
      finalUrls = keptValid.concat(uploaded);
      if (finalUrls.length < ONLINE_MIN_IMAGES || finalUrls.length > ONLINE_MAX_IMAGES) {
        throw new Error('จำนวนรูปภาพไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง');
      }
      removed = oldUrls.filter(function (u) { return finalUrls.indexOf(u) === -1; });

      const record = {
        Report_ID: reportId,
        Report_Date: p.date,
        Department: department,
        Full_Name: fullName,
        Period: period,
        Subject_Code: tt.subjectCode,
        Subject_Name: tt.subjectName,
        Class_Room: tt.classRoom,
        Present_Count: counts.present,
        Absent_Count: counts.absent,
        Sick_Count: counts.sick,
        Leave_Count: counts.leave,
        Teaching_Mode: p.mode,
        Image_URLs: JSON.stringify(finalUrls),
        Period_Status: 'SAVED_DRAFT',
        Report_Status: 'DRAFT',
        PDF_URL: '',
        Updated_At: nowStr_()
      };
      writeRecord_(sh, existing ? existing._row : null, record);
      rows.forEach(function (r) {
        if (['SAVED_DRAFT', 'COMPLETED'].indexOf(clean_(r.Period_Status)) > -1) savedPeriods[clean_(r.Period)] = true;
      });
      savedPeriods[period] = true;
    });
  } catch (err) {
    trashUrls_(uploaded);
    throw err;
  }

  trashUrls_(removed);
  // นับจากข้อมูลที่อ่านไว้แล้วใน Lock (ไม่ต้องอ่านชีตซ้ำ → เร็วขึ้น)
  return {
    images: finalUrls,
    savedCount: dayTT.filter(function (x) { return savedPeriods[x.period]; }).length,
    total: dayTT.length,
    updatedAt: nowStr_()
  };
}

/** ยืนยันส่งรายงานฉบับสมบูรณ์ + สร้าง PDF */
function submitOnlineReport(dateStr, fullName, token) {
  requireAuth_(fullName, token);
  assertNotHoliday_(dateStr);
  const data = buildOnlineReportData_(dateStr, fullName);
  if (!data.periods.length) throw new Error('ไม่พบคาบสอนในวันนี้');
  const notSaved = data.periods.filter(function (x) { return !x.saved; });
  if (notSaved.length) {
    throw new Error('ยังบันทึกไม่ครบ: คาบที่ ' + notSaved.map(function (x) { return x.period; }).join(', '));
  }
  if (data.reportStatus === 'COMPLETED' && data.pdf) {
    return { reportId: data.reportId, pdf: data.pdf, already: true };
  }

  const pdfFile = createOnlinePdf_(data); // PdfService.gs
  const pdfUrl = pdfLinks_(pdfFile.getId()).view;

  withLock_(function () {
    const sh = getSheet_(SHEET.ONLINE);
    const rows = readObjects_(SHEET.ONLINE).filter(function (r) {
      return clean_(r.Report_Date) === dateStr && sameName_(r.Full_Name, data.fullName);
    });
    const ts = nowStr_();
    rows.forEach(function (r) {
      r.Period_Status = 'COMPLETED';
      r.Report_Status = 'COMPLETED';
      r.PDF_URL = pdfUrl;
      r.Updated_At = ts;
      writeRecord_(sh, r._row, r);
    });
  });

  return { reportId: data.reportId, pdf: pdfLinks_(pdfFile.getId()) };
}

// ================== API: FIELD TRIP ==================
/**
 * payload: {date, dept, fullName, grade, room, studentCount, locations:[{name, images:[base64]}]}
 */
function saveFieldTrip(payload) {
  if (!FIELDTRIP_ENABLED) throw new Error('เมนูรายงานทัศนศึกษาถูกปิดใช้งานแล้ว');
  const p = payload || {};
  requireAuth_(p.fullName, p.token);
  validateDate_(p.date);
  const fullName = clean_(p.fullName);
  const dept = clean_(p.dept);
  const grade = clean_(p.grade);
  const room = clean_(p.room);
  if (!dept) throw new Error('กรุณาเลือกกลุ่มสาระการเรียนรู้');
  if (!fullName) throw new Error('กรุณาเลือกชื่อครู');
  if (!grade || !room) throw new Error('กรุณาเลือกระดับชั้นและห้อง');

  const validRoom = readObjects_(SHEET.CLASSROOMS).some(function (c) {
    return clean_(c.Grade_Level) === grade && clean_(c.Room) === room;
  });
  if (!validRoom) throw new Error('ไม่พบห้อง ' + grade + '/' + room + ' ในระบบ');

  const studentCount = Number(p.studentCount);
  if (!Number.isInteger(studentCount) || studentCount <= 0) throw new Error('จำนวนนักเรียนต้องเป็นจำนวนเต็มมากกว่า 0');

  const locations = Array.isArray(p.locations) ? p.locations : [];
  if (!locations.length) throw new Error('ต้องมีสถานที่อย่างน้อย 1 แห่ง');
  locations.forEach(function (loc, i) {
    if (!clean_(loc.name)) throw new Error('กรุณากรอกชื่อสถานที่ลำดับที่ ' + (i + 1));
    const n = Array.isArray(loc.images) ? loc.images.length : 0;
    if (n < FT_MIN_IMAGES || n > FT_MAX_IMAGES) {
      throw new Error('สถานที่ลำดับที่ ' + (i + 1) + ' ต้องมีรูป ' + FT_MIN_IMAGES + '–' + FT_MAX_IMAGES + ' รูป');
    }
  });

  const reportId = 'FT-' + p.date.replace(/-/g, '') + '-' +
    Utilities.formatDate(new Date(), TZ, 'HHmmss') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const folder = getFolderPath_(['Images', 'FieldTrip', p.date, reportId]);

  const uploadedAll = [];
  try {
    const locs = locations.map(function (loc, i) {
      const urls = loc.images.map(function (b64, j) {
        const u = uploadImage_(b64, folder, 'L' + (i + 1) + '_' + (j + 1) + '.jpg');
        uploadedAll.push(u);
        return u;
      });
      return { name: clean_(loc.name), images: urls };
    });

    const record = {
      Report_ID: reportId,
      Report_Date: p.date,
      Department: getTeacherDept_(fullName) || dept,
      Full_Name: fullName,
      Grade_Level: grade,
      Room: room,
      Student_Count: studentCount,
      Locations_JSON: JSON.stringify(locs),
      Report_Status: 'COMPLETED',
      PDF_URL: '',
      Updated_At: nowStr_()
    };

    const pdfFile = createFieldTripPdf_(record, locs); // PdfService.gs
    record.PDF_URL = pdfLinks_(pdfFile.getId()).view;

    withLock_(function () {
      writeRecord_(getSheet_(SHEET.FIELDTRIP), null, record);
    });

    return { reportId: reportId, pdf: pdfLinks_(pdfFile.getId()) };
  } catch (err) {
    trashUrls_(uploadedAll);
    throw err;
  }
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

  readObjects_(SHEET.FIELDTRIP).forEach(function (r) {
    if (!clean_(r.Report_ID)) return;
    let locs = [];
    try { locs = JSON.parse(r.Locations_JSON || '[]'); } catch (e) { /* ignore */ }
    const pdfId = extractDriveId_(r.PDF_URL);
    items.push({
      type: 'FIELDTRIP',
      reportId: clean_(r.Report_ID),
      date: clean_(r.Report_Date),
      dateLabel: safeThaiDate_(clean_(r.Report_Date)),
      department: clean_(r.Department),
      fullName: clean_(r.Full_Name),
      detail: clean_(r.Grade_Level) + '/' + clean_(r.Room) + ' · ' + clean_(r.Student_Count) + ' คน · ' +
        locs.length + ' สถานที่',
      savedCount: null,
      total: null,
      status: clean_(r.Report_Status) || 'COMPLETED',
      pdf: pdfId ? pdfLinks_(pdfId) : null,
      updatedAt: clean_(r.Updated_At)
    });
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
 * DONE = ส่งฉบับสมบูรณ์, FIELDTRIP = มีรายงานทัศนศึกษา (นับว่าส่งแล้ว), DRAFT = กรอกค้าง,
 * MISSING = มีคาบสอนแต่ยังไม่ส่ง (ถึงกำหนดแล้ว), UPCOMING = ยังไม่ถึงวัน, NONE = ไม่มีคาบสอน, HOLIDAY = วันหยุด
 */
function getTrackingData() {
  const today = todayStr_();
  const dates = buildDateList_().filter(function (d) { return !d.isWeekend; });
  const maps = buildStatusMaps_();

  const rows = maps.teachers.map(function (t) {
    return {
      name: t.name, dept: t.dept,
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
  const ft = {};
  readObjects_(SHEET.FIELDTRIP).forEach(function (r) {
    const key = clean_(r.Report_Date) + '|' + normName_(r.Full_Name);
    ft[key] = (ft[key] || 0) + 1;
  });
  const teachers = readObjects_(SHEET.TEACHERS)
    .filter(function (t) { return clean_(t.Full_Name); })
    .map(function (t) { return { name: clean_(t.Full_Name), dept: clean_(t.Department) }; });
  return { ttCount: ttCount, online: online, ft: ft, teachers: teachers };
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
  else if (maps.ft[key]) s = 'FIELDTRIP';
  else if (o) s = 'DRAFT';
  else if (!total) s = 'NONE';
  else s = d.value > today ? 'UPCOMING' : 'MISSING';
  return { s: s, saved: o ? o.saved : 0, total: total };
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

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('ระบบกำลังมีผู้ใช้งานจำนวนมาก กรุณาลองใหม่อีกครั้ง');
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

function uploadImage_(base64, folder, fileName) {
  const raw = String(base64 || '');
  const m = raw.match(/^data:([^;]+);base64,(.*)$/);
  const mime = m ? m[1] : 'image/jpeg';
  if (!/^image\//.test(mime)) throw new Error('ไฟล์ต้องเป็นรูปภาพเท่านั้น');
  const bytes = Utilities.base64Decode(m ? m[2] : raw);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('ไฟล์รูปใหญ่เกินไป');
  const file = folder.createFile(Utilities.newBlob(bytes, mime, fileName));
  // ไม่ต้อง setSharing รายไฟล์: โฟลเดอร์แม่แชร์ "ทุกคนที่มีลิงก์" แล้ว (getFolderPath_)
  return imageUrl_(file.getId());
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
  (urls || []).forEach(function (u) {
    const id = extractDriveId_(u);
    if (!id) return;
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
