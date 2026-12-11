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
    leaves: getTeacherLeaves_(),
    holidays: Object.keys(hol).sort().map(function (d) { return { date: d, name: hol[d] }; }),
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
    const rows = readTeacherDayRows_(sh, dateStr, fullName);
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

// ================== v1.19 ตรวจรูปซ้ำ ==================
const DUP_DHASH_DISTANCE = 4;     // บิตที่ต่างกันได้ จาก 64 บิต (ยิ่งน้อยยิ่งเข้มงวด)
const DUP_TIME_BUDGET_MS = 240000;
const DUP_MAX_GROUPS = 200;

function adminFindDuplicateImages(token) {
  requireAdmin_(token);
  const images = [];
  readObjects_(SHEET.ONLINE).forEach(function (r) {
    const prints = parsePrints_(r.Image_Hashes);
    parseUrlList_(r.Image_URLs).forEach(function (url, i) {
      const p = prints[i] || {};
      const date = clean_(r.Report_Date);
      images.push({ url: url, id: extractDriveId_(url), m: p.m || '', d: p.d || '',
        name: clean_(r.Full_Name), date: date, period: clean_(r.Period), room: clean_(r.Class_Room) });
    });
  });
  const unchecked = fillMissingMd5_(images);
  const result = groupDuplicates_(images);
  const labels = {};
  buildDateList_().forEach(function (d) { labels[d.value] = d.label; });
  result.groups.forEach(function (g) { g.items.forEach(function (x) { x.dateLabel = labels[x.date] || x.date; }); });
  return { checked: images.length - unchecked, unchecked: unchecked, groups: result.groups, truncated: result.truncated };
}

/**
 * รูปที่ส่งก่อน v1.19 ยังไม่มี MD5 → ถามจาก Drive (จำไว้ 6 ชม.) คืนจำนวนที่ยังหาไม่ได้
 * budgetMs/allowBlob: หน้าผู้ดูแลใช้ค่าเริ่มต้น · ตอนครูบันทึก (v1.20.1) ใช้เวลาสั้นและไม่อ่านไฟล์ทั้งไฟล์ กันหน้าเว็บค้าง
 */
function fillMissingMd5_(images, budgetMs, allowBlob) {
  const budget = budgetMs || DUP_TIME_BUDGET_MS;
  const cache = CacheService.getScriptCache();
  const need = images.filter(function (x) { return !x.m && x.id; });
  if (!need.length) return 0;
  const started = Date.now();
  const found = {};
  const cached = cache.getAll(need.map(function (x) { return 'md5:' + x.id; })) || {};
  let todo = need.filter(function (x) { x.m = cached['md5:' + x.id] || ''; return !x.m; });
  const token = fastDriveToken_();
  for (let i = 0; token && i < todo.length && Date.now() - started < budget; i += 50) {
    const part = todo.slice(i, i + 50);
    try {
      const res = UrlFetchApp.fetchAll(part.map(function (x) {
        return { url: 'https://www.googleapis.com/drive/v3/files/' + x.id + '?fields=md5Checksum&supportsAllDrives=true',
          headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true };
      }));
      res.forEach(function (response, k) {
        if (response.getResponseCode() !== 200) return;
        const md5 = JSON.parse(response.getContentText()).md5Checksum;
        if (md5) { part[k].m = md5; found['md5:' + part[k].id] = md5; }
      });
    } catch (e) { break; }
  }
  // สำรอง: อ่านไฟล์ผ่าน DriveApp ทีละรูป (ช้ากว่า จึงมีเวลาจำกัด กดตรวจซ้ำเพื่อทำต่อ)
  todo = allowBlob === false ? [] : todo.filter(function (x) { return !x.m; });
  for (let i = 0; i < todo.length && Date.now() - started < budget; i++) {
    try {
      todo[i].m = md5Hex_(DriveApp.getFileById(todo[i].id).getBlob().getBytes());
      found['md5:' + todo[i].id] = todo[i].m;
      cache.put('md5:' + todo[i].id, todo[i].m, 21600);
    } catch (e) { /* ไฟล์ถูกลบ/ไม่มีสิทธิ์ */ }
  }
  try { cache.putAll(found, 21600); } catch (e) { /* ignore */ }
  return need.filter(function (x) { return !x.m; }).length;
}

/** จัดกลุ่มรูปซ้ำ: MD5 ตรงกัน = ไฟล์เดียวกัน, dHash ใกล้กัน = รูปคล้ายกันมาก */
function groupDuplicates_(images) {
  const parent = images.map(function (_, i) { return i; });
  function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
  function union(a, b) { parent[find(a)] = find(b); }
  function bits(v) {
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }

  const byMd5 = {};
  images.forEach(function (x, i) {
    if (!x.m) return;
    if (byMd5[x.m] === undefined) byMd5[x.m] = i; else union(i, byMd5[x.m]);
  });

  const hashed = [];
  images.forEach(function (x, i) {
    if (!x.d) return;
    const hi = parseInt(x.d.slice(0, 8), 16) | 0, lo = parseInt(x.d.slice(8), 16) | 0;
    const ones = bits(hi) + bits(lo);
    // รูปเรียบมาก (จอดำ/กระดาษเปล่า) dHash แยกไม่ได้ → ไม่เทียบแบบคล้าย กันแจ้งผิด
    if (ones >= 8 && ones <= 56) hashed.push({ i: i, hi: hi, lo: lo });
  });
  for (let a = 0; a < hashed.length; a++) {
    for (let b = a + 1; b < hashed.length; b++) {
      const n = bits(hashed[a].hi ^ hashed[b].hi);
      if (n <= DUP_DHASH_DISTANCE && n + bits(hashed[a].lo ^ hashed[b].lo) <= DUP_DHASH_DISTANCE) union(hashed[a].i, hashed[b].i);
    }
  }

  const sets = {};
  images.forEach(function (x, i) { const root = find(i); (sets[root] = sets[root] || []).push(x); });
  const groups = Object.keys(sets).map(function (k) { return sets[k]; })
    .filter(function (list) { return list.length > 1; })
    .map(function (list) {
      const uniq = function (f) { const o = {}; list.forEach(function (x) { o[f(x)] = 1; }); return Object.keys(o).length; };
      const teachers = uniq(function (x) { return x.name; });
      const dates = uniq(function (x) { return x.date; });
      return {
        exact: !!list[0].m && uniq(function (x) { return x.m; }) === 1,
        teachers: teachers,
        dates: dates,
        pairClass: teachers === 1 && dates === 1 && uniq(function (x) { return x.room; }) === 1
          && uniq(function (x) { return x.period; }) === list.length,
        items: list.map(function (x) { return { url: x.url, name: x.name, date: x.date, period: x.period, room: x.room }; })
      };
    });
  const rank = function (g) { return (g.pairClass ? 0 : 100) + (g.teachers > 1 ? 40 : 0) + (g.dates > 1 ? 20 : 0) + (g.exact ? 10 : 0); };
  groups.sort(function (a, b) { return rank(b) - rank(a); });
  return { groups: groups.slice(0, DUP_MAX_GROUPS), truncated: groups.length > DUP_MAX_GROUPS };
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

  const depts = {}, missing = [], drafts = [], onLeave = [];
  const totals = { teachers: 0, done: 0, draft: 0, missing: 0, periods: 0, present: 0, absent: 0, sick: 0, leave: 0, trip: 0 };
  const modes = {};
  TEACHING_MODES.forEach(function (m) { modes[m] = 0; });

  maps.teachers.forEach(function (t) {
    const c = dayCellStatus_(maps, t.name, d, today);
    if (c.s === 'LEAVE') { // v1.21 ครูลา: ไม่นับในยอดครู/ยังไม่ส่ง
      onLeave.push({ name: t.name, dept: t.dept, type: LEAVE_TYPES[findLeave_(maps.leaves, t.name, dateStr).type] || 'ลา' });
      return;
    }
    if (['DONE', 'DRAFT', 'MISSING', 'UPCOMING'].indexOf(c.s) === -1) return; // ไม่มีคาบ/วันหยุด
    const g = depts[t.dept] = depts[t.dept] || { dept: t.dept, teachers: 0, done: 0, draft: 0, missing: 0, periods: 0, present: 0, absent: 0, sick: 0, leave: 0 };
    g.teachers++; totals.teachers++;
    if (c.s === 'DONE') { g.done++; totals.done++; }
    const note = c.sub ? 'มีครูสอนแทน' : ''; // v1.22
    if (c.s === 'DRAFT') { g.draft++; totals.draft++; drafts.push({ name: t.name, dept: t.dept, saved: c.saved, total: c.total, note: note }); }
    else if (c.s !== 'DONE') { g.missing++; totals.missing++; missing.push({ name: t.name, dept: t.dept, total: c.total, note: note }); }
  });

  // จำนวนนักเรียน/รูปแบบ นับเฉพาะรายงานที่ส่งฉบับสมบูรณ์
  readObjects_(SHEET.ONLINE).forEach(function (r) {
    if (clean_(r.Report_Date) !== dateStr || clean_(r.Report_Status) !== 'COMPLETED') return;
    const g = depts[clean_(r.Department)];
    const add = function (k, v) { totals[k] += v; if (g) g[k] += v; };
    // v1.16 คาบที่นักเรียนไปทัศนศึกษา: ไม่มีการสอน → นับแยก ไม่รวมคาบ/นักเรียน/รูปแบบ
    if (!clean_(r.Teaching_Mode) && Number(r.Trip_Count) > 0) { totals.trip += Number(r.Trip_Count); return; }
    add('periods', 1);
    add('present', Number(r.Present_Count) || 0);
    add('absent', Number(r.Absent_Count) || 0);
    add('sick', Number(r.Sick_Count) || 0);
    add('leave', Number(r.Leave_Count) || 0);
    normalizeModes_(r.Teaching_Mode).forEach(function (m) { modes[m] = (modes[m] || 0) + 1; }); // 1 คาบนับได้หลายรูปแบบ
  });

  const deptList = Object.keys(depts).sort(naturalCompare_).map(function (k) { return depts[k]; });
  const byDept = function (a, b) { return naturalCompare_(a.dept, b.dept) || naturalCompare_(a.name, b.name); };
  return {
    date: dateStr, dateLabel: thaiDateLabel_(dateStr), isHoliday: !!(d && d.isHoliday), holidayName: d ? d.holidayName : '',
    isWeekend: !!(d && d.isWeekend), isFuture: dateStr > today,
    tripDay: !!FIELD_TRIPS[dateStr], tripTitle: FIELD_TRIP_TITLE,
    totals: totals, modes: modes, depts: deptList, missing: missing.sort(byDept), drafts: drafts.sort(byDept), onLeave: onLeave.sort(byDept)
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
