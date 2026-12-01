/**
 * AdminService.gs : หน้าต่างผู้ดูแลระบบ
 * - รหัสผู้ดูแลตั้งได้จากเมนูในชีตเท่านั้น (เฉพาะผู้ที่แก้ไขชีตได้)
 * - ทุก API (ยกเว้น adminGetStatus / adminLogin) ต้องมี admin token
 */

const ADMIN_KEY = '__ADMIN__';
const ADMIN_PROP = 'ADMIN_PASSWORD_HASH';

// ================== ตั้งรหัสจากเมนูชีต ==================
function setAdminPasswordFromSheet() {
  const ui = SpreadsheetApp.getUi();
  const r1 = ui.prompt('ตั้งรหัสผู้ดูแลระบบ', 'กรอกรหัสใหม่ (อย่างน้อย 8 ตัวอักษร)', ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  const p1 = r1.getResponseText();
  if (String(p1).length < 8) { ui.alert('รหัสต้องมีอย่างน้อย 8 ตัวอักษร'); return; }
  const r2 = ui.prompt('ยืนยันรหัสผู้ดูแลระบบ', 'กรอกรหัสอีกครั้ง', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  if (r2.getResponseText() !== p1) { ui.alert('รหัสทั้ง 2 ครั้งไม่ตรงกัน'); return; }
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  PropertiesService.getScriptProperties().setProperty(ADMIN_PROP, salt + '$' + sha256Hex_(salt + ':' + p1));
  adminLog_('SET_ADMIN_PASSWORD', 'ตั้งจากเมนูในชีต');
  ui.alert('ตั้งรหัสผู้ดูแลระบบเรียบร้อย\nเข้าหน้าเว็บ → เมนู "ผู้ดูแลระบบ" แล้วใช้รหัสนี้');
}

// ================== LOGIN ==================
function adminGetStatus() {
  return { hasPassword: !!PropertiesService.getScriptProperties().getProperty(ADMIN_PROP), lockedMinutes: lockRemaining_(ADMIN_KEY) };
}

function adminLogin(password) {
  const remain = lockRemaining_(ADMIN_KEY);
  if (remain) throw new Error('ใส่รหัสผิดหลายครั้ง กรุณารออีก ' + remain + ' นาที');
  const stored = PropertiesService.getScriptProperties().getProperty(ADMIN_PROP);
  if (!stored) throw new Error('ยังไม่ได้ตั้งรหัสผู้ดูแล: เปิด Google Sheet → เมนู ระบบรายงานออนไลน์ → ตั้ง/เปลี่ยนรหัสผู้ดูแลระบบ');
  const parts = stored.split('$');
  if (sha256Hex_(parts[0] + ':' + String(password || '')) !== parts[1]) {
    const left = recordPinFail_(ADMIN_KEY);
    throw new Error(left > 0 ? 'รหัสไม่ถูกต้อง (ใส่ได้อีก ' + left + ' ครั้ง)' : 'ใส่รหัสผิดเกินกำหนด ระบบล็อก ' + AUTH_LOCK_MINUTES + ' นาที');
  }
  CacheService.getScriptCache().remove('pinfail_' + nameKey_(ADMIN_KEY));
  adminLog_('ADMIN_LOGIN', 'web');
  return issueToken_(ADMIN_KEY, stored);
}

function requireAdmin_(token) {
  const stored = PropertiesService.getScriptProperties().getProperty(ADMIN_PROP) || '';
  const s = String(token || '');
  const i = s.indexOf('.');
  const exp = Number(s.slice(0, i));
  if (!stored || i < 1 || !exp || exp < Date.now() || signToken_(ADMIN_KEY, exp, stored) !== s.slice(i + 1)) {
    throw new Error('AUTH: กรุณาเข้าสู่ระบบผู้ดูแลอีกครั้ง');
  }
}

// ================== DASHBOARD DATA ==================
function adminGetData(token) {
  requireAdmin_(token);
  const teachers = readObjects_(SHEET.TEACHERS)
    .filter(function (t) { return clean_(t.Full_Name); })
    .map(function (t) {
      return { id: clean_(t.Teacher_ID), dept: clean_(t.Department), name: clean_(t.Full_Name),
        hasPin: !!clean_(t.PIN_Hash), pinSetAt: clean_(t.PIN_Set_At) };
    });
  const hol = getHolidays_();
  return {
    reports: getReportList(),
    teachers: teachers,
    holidays: Object.keys(hol).sort().map(function (d) { return { date: d, name: hol[d] }; }),
    notify: getNotifySettingsPublic_(),
    dates: buildDateList_(),
    today: todayStr_(),
    logs: readObjects_(SHEET.ADMIN_LOG).slice(-30).reverse().map(function (r) {
      return { at: clean_(r.Timestamp), action: clean_(r.Action), detail: clean_(r.Detail) };
    })
  };
}

// ================== ข้อ 5: ปลดล็อก / ลบรายงาน ==================
/** ปลดล็อกรายงานสอนออนไลน์ที่ส่งสมบูรณ์แล้ว → กลับเป็นร่าง ครูแก้ไขและส่งใหม่ได้ */
function adminUnlockOnline(token, dateStr, fullName, reason) {
  requireAdmin_(token);
  validateDate_(dateStr);
  let pdfUrl = '', count = 0;
  withLock_(function () {
    const sh = getSheet_(SHEET.ONLINE);
    const rows = readObjects_(SHEET.ONLINE).filter(function (r) {
      return clean_(r.Report_Date) === dateStr && sameName_(r.Full_Name, fullName);
    });
    if (!rows.length) throw new Error('ไม่พบรายงานของ ' + fullName + ' วันที่ ' + dateStr);
    const ts = nowStr_();
    rows.forEach(function (r) {
      if (clean_(r.PDF_URL)) pdfUrl = r.PDF_URL;
      writeRecord_(sh, r._row, { Period_Status: 'SAVED_DRAFT', Report_Status: 'DRAFT', PDF_URL: '', Updated_At: ts });
      count++;
    });
  });
  if (pdfUrl) trashUrls_([pdfUrl]);
  adminLog_('UNLOCK_ONLINE', fullName + ' | ' + dateStr + ' | ' + count + ' คาบ' + (reason ? ' | เหตุผล: ' + reason : ''));
  return { unlocked: count };
}

/** ลบรายงานทัศนศึกษา (ย้ายรูปและ PDF ไปถังขยะ) ให้ครูบันทึกใหม่ */
function adminDeleteFieldTrip(token, reportId, reason) {
  requireAdmin_(token);
  let info = '';
  withLock_(function () {
    const sh = getSheet_(SHEET.FIELDTRIP);
    const r = readObjects_(SHEET.FIELDTRIP).filter(function (x) { return clean_(x.Report_ID) === clean_(reportId); })[0];
    if (!r) throw new Error('ไม่พบรายงาน ' + reportId);
    let urls = [];
    try { JSON.parse(r.Locations_JSON || '[]').forEach(function (l) { urls = urls.concat(l.images || []); }); } catch (e) { /* ignore */ }
    if (clean_(r.PDF_URL)) urls.push(r.PDF_URL);
    sh.deleteRow(r._row);
    info = clean_(r.Full_Name) + ' | ' + clean_(r.Report_Date) + ' | ' + clean_(r.Grade_Level) + '/' + clean_(r.Room);
    trashUrls_(urls);
  });
  adminLog_('DELETE_FIELDTRIP', reportId + ' | ' + info + (reason ? ' | เหตุผล: ' + reason : ''));
  return { deleted: reportId };
}

// ================== รหัสครู ==================
function adminResetPin(token, fullName) {
  requireAdmin_(token);
  withLock_(function () {
    const t = findTeacher_(fullName);
    if (!t) throw new Error('ไม่พบชื่อครู');
    writeRecord_(getSheet_(SHEET.TEACHERS), t._row, { PIN_Hash: '', PIN_Set_At: '' });
  });
  adminLog_('RESET_PIN', fullName);
  return { ok: true };
}

// ================== วันหยุด ==================
function adminSaveHolidays(token, list) {
  requireAdmin_(token);
  const clean = (Array.isArray(list) ? list : []).map(function (h) {
    return [clean_(h.date), clean_(h.name) || 'วันหยุด'];
  }).filter(function (h) { return /^\d{4}-\d{2}-\d{2}$/.test(h[0]); });
  const seen = {};
  const rows = clean.filter(function (h) { if (seen[h[0]]) return false; seen[h[0]] = true; return true; }).sort();
  withLock_(function () {
    const ss = getSpreadsheet_();
    let sh = ss.getSheetByName(SHEET.HOLIDAYS);
    if (!sh) { sh = ss.insertSheet(SHEET.HOLIDAYS); sh.getRange(1, 1, 1, 2).setValues([HEADERS.Holidays]); }
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
  });
  adminLog_('SAVE_HOLIDAYS', rows.map(function (r) { return r[0] + ' ' + r[1]; }).join(', ') || '(ว่าง)');
  return { holidays: rows.map(function (r) { return { date: r[0], name: r[1] }; }) };
}

// ================== ข้อ 4: สรุปรายวัน ==================
/** สถิติรวมของวันหนึ่ง (ใช้ทั้งหน้า Admin, PDF สรุปรายวัน และข้อความแจ้งเตือน) */
function buildDailySummary_(dateStr) {
  validateDate_(dateStr);
  const d = buildDateList_().filter(function (x) { return x.value === dateStr; })[0];
  const maps = buildStatusMaps_();
  const today = todayStr_();

  const depts = {}, missing = [], drafts = [];
  const totals = { teachers: 0, done: 0, draft: 0, missing: 0, periods: 0, present: 0, absent: 0, sick: 0, leave: 0 };
  const modes = {};
  TEACHING_MODES.forEach(function (m) { modes[m] = 0; });

  maps.teachers.forEach(function (t) {
    const c = dayCellStatus_(maps, t.name, d, today);
    if (['DONE', 'FIELDTRIP', 'DRAFT', 'MISSING', 'UPCOMING'].indexOf(c.s) === -1) return; // ไม่มีคาบ/วันหยุด
    const g = depts[t.dept] = depts[t.dept] || { dept: t.dept, teachers: 0, done: 0, draft: 0, missing: 0, periods: 0, present: 0, absent: 0, sick: 0, leave: 0 };
    g.teachers++; totals.teachers++;
    if (c.s === 'DONE' || c.s === 'FIELDTRIP') { g.done++; totals.done++; }
    else if (c.s === 'DRAFT') { g.draft++; totals.draft++; drafts.push({ name: t.name, dept: t.dept, saved: c.saved, total: c.total }); }
    else { g.missing++; totals.missing++; missing.push({ name: t.name, dept: t.dept, total: c.total }); }
  });

  // จำนวนนักเรียน/รูปแบบ นับเฉพาะรายงานที่ส่งฉบับสมบูรณ์
  readObjects_(SHEET.ONLINE).forEach(function (r) {
    if (clean_(r.Report_Date) !== dateStr || clean_(r.Report_Status) !== 'COMPLETED') return;
    const g = depts[clean_(r.Department)];
    const add = function (k, v) { totals[k] += v; if (g) g[k] += v; };
    add('periods', 1);
    add('present', Number(r.Present_Count) || 0);
    add('absent', Number(r.Absent_Count) || 0);
    add('sick', Number(r.Sick_Count) || 0);
    add('leave', Number(r.Leave_Count) || 0);
    const m = clean_(r.Teaching_Mode);
    if (m) modes[m] = (modes[m] || 0) + 1;
  });

  const trips = readObjects_(SHEET.FIELDTRIP).filter(function (r) { return clean_(r.Report_Date) === dateStr; }).map(function (r) {
    let locs = [];
    try { locs = JSON.parse(r.Locations_JSON || '[]'); } catch (e) { /* ignore */ }
    return { name: clean_(r.Full_Name), dept: clean_(r.Department), cls: clean_(r.Grade_Level) + '/' + clean_(r.Room),
      students: Number(r.Student_Count) || 0, locations: locs.map(function (l) { return l.name; }) };
  });

  const deptList = Object.keys(depts).sort(naturalCompare_).map(function (k) { return depts[k]; });
  const byDept = function (a, b) { return naturalCompare_(a.dept, b.dept) || naturalCompare_(a.name, b.name); };
  return {
    date: dateStr, dateLabel: thaiDateLabel_(dateStr), isHoliday: !!(d && d.isHoliday), holidayName: d ? d.holidayName : '',
    isWeekend: !!(d && d.isWeekend), isFuture: dateStr > today,
    totals: totals, modes: modes, depts: deptList, missing: missing.sort(byDept), drafts: drafts.sort(byDept), trips: trips
  };
}

function adminGetDailySummary(token, dateStr) {
  requireAdmin_(token);
  return buildDailySummary_(dateStr);
}

function adminGenerateDailyPdf(token, dateStr) {
  requireAdmin_(token);
  const sum = buildDailySummary_(dateStr);
  if (sum.isHoliday || sum.isWeekend) throw new Error(sum.dateLabel + ' เป็นวันหยุด ไม่มีข้อมูลสรุป');
  const file = createDailySummaryPdf_(sum); // PdfService.gs
  adminLog_('DAILY_PDF', dateStr);
  return { summary: sum, pdf: pdfLinks_(file.getId()) };
}
