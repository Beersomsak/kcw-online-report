/**
 * SystemLocks.gs : การล็อกระบบ + ปลดล็อกโดยผู้ดูแล
 *
 * ล็อกที่ผู้ดูแลเปิด/ปิดได้ (Script Property SYSTEM_LOCKS)
 *   systemOpen     เปิดรับรายงาน (false = ปิดทั้งระบบ ครูบันทึก/ส่งไม่ได้)
 *   closedMessage  ข้อความที่แสดงตอนปิดรับรายงาน
 *   blockFuture    ห้ามรายงานล่วงหน้า (วันที่ยังไม่ถึง)
 *   maxBackDays    รายงานย้อนหลังได้ไม่เกินกี่วัน (0 = ไม่จำกัด)
 *   blockHolidays  ห้ามรายงานวันหยุดตามชีต Holidays
 *
 * ปลดล็อกรายบุคคล (Script Property LOCK_EXCEPTIONS)
 *   [{ name, date: 'yyyy-MM-dd' | '*', note, at }]  → ครูคนนั้นข้ามล็อกวันที่ทั้งหมดในวันที่กำหนด
 *
 * ล็อกที่คงที่ (ไม่ให้ปลดผ่านหน้าเว็บ): ช่วงวันที่ 9–21 ธ.ค. 2569, จำนวนรูป 2–3 รูป,
 * รายงานที่ยืนยันส่งแล้ว (ปลดเป็นรายฉบับในแท็บจัดการรายงาน)
 */
const LOCKS_PROP = 'SYSTEM_LOCKS';
const LOCK_EX_PROP = 'LOCK_EXCEPTIONS';
const LOCK_DEFAULTS = { systemOpen: true, closedMessage: '', blockFuture: true, maxBackDays: 0, blockHolidays: true };

function getLocks_() {
  let s = {};
  try { s = JSON.parse(PropertiesService.getScriptProperties().getProperty(LOCKS_PROP) || '{}'); } catch (e) { s = {}; }
  const o = {};
  Object.keys(LOCK_DEFAULTS).forEach(function (k) { o[k] = k in s ? s[k] : LOCK_DEFAULTS[k]; });
  o.maxBackDays = Math.max(0, Math.min(30, parseInt(o.maxBackDays, 10) || 0));
  o.systemOpen = o.systemOpen !== false; o.blockFuture = o.blockFuture !== false; o.blockHolidays = o.blockHolidays !== false;
  o.closedMessage = String(o.closedMessage || '').slice(0, 300);
  return o;
}

function getLockExceptions_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(LOCK_EX_PROP) || '[]'); } catch (e) { return []; }
}

function hasLockException_(fullName, dateStr) {
  return getLockExceptions_().some(function (x) {
    return sameName_(x.name, fullName) && (x.date === '*' || x.date === dateStr);
  });
}

/** วันที่ห่างกัน (วัน) b - a */
function daysBetween_(a, b) { return Math.round((parseYmd_(b) - parseYmd_(a)) / 86400000); }

/** ตรวจทุกล็อกก่อนครูเปิดฟอร์ม/บันทึก/ส่ง */
function assertCanReport_(dateStr, fullName) {
  validateDate_(dateStr);
  if (hasLockException_(fullName, dateStr)) return;
  const L = getLocks_();
  if (!L.systemOpen) throw new Error('ระบบปิดรับรายงานชั่วคราว' + (L.closedMessage ? ' · ' + L.closedMessage : '') + ' (ติดต่อผู้ดูแลระบบ)');
  if (L.blockHolidays) assertNotHoliday_(dateStr);
  const today = todayStr_();
  if (L.blockFuture && dateStr > today) {
    throw new Error('ยังรายงาน' + thaiDateLabel_(dateStr) + ' ล่วงหน้าไม่ได้ · รายงานได้เฉพาะวันนี้หรือย้อนหลังเท่านั้น');
  }
  if (L.maxBackDays && dateStr < today && daysBetween_(dateStr, today) > L.maxBackDays) {
    throw new Error('รายงานย้อนหลังได้ไม่เกิน ' + L.maxBackDays + ' วัน · ' + thaiDateLabel_(dateStr) + ' เลยกำหนดแล้ว (ติดต่อผู้ดูแลเพื่อขอปลดล็อก)');
  }
}

/** ส่งไปหน้าเว็บครู (ไม่มีข้อมูลลับ) */
function getLocksPublic_() {
  const L = getLocks_();
  L.exceptions = getLockExceptions_().map(function (x) { return { name: x.name, date: x.date }; });
  return L;
}

// ================== ADMIN ==================
function adminGetLocks(token) {
  requireAdmin_(token);
  return { locks: getLocks_(), exceptions: getLockExceptions_() };
}

function adminSaveLocks(token, s) {
  requireAdmin_(token);
  s = s || {};
  const back = parseInt(s.maxBackDays, 10) || 0;
  if (back < 0 || back > 30) throw new Error('จำนวนวันย้อนหลังต้องเป็น 0–30');
  const L = {
    systemOpen: s.systemOpen !== false, closedMessage: clean_(s.closedMessage).slice(0, 300),
    blockFuture: s.blockFuture !== false, maxBackDays: back, blockHolidays: s.blockHolidays !== false
  };
  PropertiesService.getScriptProperties().setProperty(LOCKS_PROP, JSON.stringify(L));
  adminLog_('SAVE_LOCKS', 'เปิดรับ=' + L.systemOpen + ' ห้ามล่วงหน้า=' + L.blockFuture + ' ย้อนหลัง=' + (L.maxBackDays || 'ไม่จำกัด') + ' ห้ามวันหยุด=' + L.blockHolidays);
  return adminGetLocks(token);
}

/** ปลดล็อกให้ครูรายบุคคล: date = 'yyyy-MM-dd' หรือ '*' (ทุกวัน) */
function adminAddLockException(token, name, date, note) {
  requireAdmin_(token);
  name = clean_(name);
  if (!findTeacher_(name)) throw new Error('ไม่พบชื่อครู: ' + name);
  date = clean_(date) || '*';
  if (date !== '*') validateDate_(date);
  const list = getLockExceptions_().filter(function (x) { return !(sameName_(x.name, name) && x.date === date); });
  list.push({ name: name, date: date, note: clean_(note).slice(0, 200), at: nowStr_() });
  if (list.length > 200) throw new Error('รายการปลดล็อกมากเกินไป กรุณาลบรายการเก่าก่อน');
  PropertiesService.getScriptProperties().setProperty(LOCK_EX_PROP, JSON.stringify(list));
  adminLog_('ADD_LOCK_EXCEPTION', name + ' | ' + (date === '*' ? 'ทุกวัน' : date) + (note ? ' | ' + note : ''));
  return adminGetLocks(token);
}

function adminRemoveLockException(token, name, date) {
  requireAdmin_(token);
  const list = getLockExceptions_().filter(function (x) { return !(sameName_(x.name, name) && x.date === date); });
  PropertiesService.getScriptProperties().setProperty(LOCK_EX_PROP, JSON.stringify(list));
  adminLog_('REMOVE_LOCK_EXCEPTION', clean_(name) + ' | ' + (date === '*' ? 'ทุกวัน' : date));
  return adminGetLocks(token);
}

// ================== v1.21 ครูลา (ไม่ต้องรายงาน) ==================
// Script Property TEACHER_LEAVES: [{ name, type, from, to, sub, at }]
// v1.22 sub = true → มีครูสอนแทนกรอกรายงานในชื่อครูที่ลา (ยังต้องรายงานตามปกติ) · ประเภทการลาส่งให้เฉพาะผู้ดูแลและครูเจ้าของชื่อ
const LEAVE_PROP = 'TEACHER_LEAVES';
const LEAVE_TYPES = { MATERNITY: 'ลาคลอด', PATERNITY: 'ลาช่วยภริยาดูแลบุตร', OTHER: 'ลาอื่น ๆ' };

function getTeacherLeaves_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(LEAVE_PROP) || '[]'); } catch (e) { return []; }
}

/** การลาที่ครอบวันที่นั้น (ไม่มี = null) */
function findLeave_(leaves, fullName, dateStr) {
  return leaves.filter(function (x) { return x.from <= dateStr && dateStr <= x.to && sameName_(x.name, fullName); })[0] || null;
}

function saveTeacherLeaves_(list) {
  const json = JSON.stringify(list);
  // Script Property เก็บได้ 9 KB ต่อค่า (อักษรไทย 3 ไบต์)
  if (Utilities.newBlob(json).getBytes().length > 8500) throw new Error('รายการลามากเกินไป กรุณาลบรายการที่หมดอายุก่อน');
  PropertiesService.getScriptProperties().setProperty(LEAVE_PROP, json);
}

function adminAddLeave(token, name, type, from, to, sub) {
  requireAdmin_(token);
  name = clean_(name);
  if (!findTeacher_(name)) throw new Error('ไม่พบชื่อครู: ' + name);
  if (!Object.prototype.hasOwnProperty.call(LEAVE_TYPES, type)) throw new Error('กรุณาเลือกประเภทการลา');
  validateDate_(from);
  validateDate_(to);
  if (from > to) throw new Error('วันเริ่มลาต้องไม่เกินวันสิ้นสุด');
  let list;
  withLock_(function () {
    list = getTeacherLeaves_().filter(function (x) { return !(sameName_(x.name, name) && x.from === from && x.to === to); });
    list.push({ name: name, type: type, from: from, to: to, sub: sub === true, at: nowStr_() });
    saveTeacherLeaves_(list);
  });
  adminLog_('ADD_LEAVE', name + ' | ' + LEAVE_TYPES[type] + (sub === true ? ' (มีครูสอนแทน)' : '') + ' | ' + from + ' ถึง ' + to);
  return { leaves: list };
}

function adminRemoveLeave(token, name, from, to) {
  requireAdmin_(token);
  let list;
  withLock_(function () {
    list = getTeacherLeaves_().filter(function (x) { return !(sameName_(x.name, name) && x.from === from && x.to === to); });
    saveTeacherLeaves_(list);
  });
  adminLog_('REMOVE_LEAVE', clean_(name) + ' | ' + from + ' ถึง ' + to);
  return { leaves: list };
}

/** ปลดล็อกครูที่ใส่รหัสผิดเกินกำหนด (ไม่ต้องรอ 10 นาที) */
function adminClearPinLock(token, name) {
  requireAdmin_(token);
  name = clean_(name);
  if (!findTeacher_(name)) throw new Error('ไม่พบชื่อครู: ' + name);
  const key = nameKey_(name);
  const cache = CacheService.getScriptCache();
  cache.remove('pinfail_' + key);
  cache.remove('pinlock_' + key);
  adminLog_('CLEAR_PIN_LOCK', name);
  return { ok: true };
}
