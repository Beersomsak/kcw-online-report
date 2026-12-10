/**
 * ============================================================
 * JSON API — ให้หน้าเว็บที่โฮสต์ภายนอก (GitHub Pages) เรียกใช้ได้
 * ------------------------------------------------------------
 * หน้าเว็บส่ง POST (Content-Type: text/plain) มาที่ URL /exec ของ Web App
 *   body = {"fn":"getInitData","args":[...]}
 * ตอบกลับ JSON: {"ok":true,"result":...} หรือ {"ok":false,"error":"..."}
 *
 * เรียกได้เฉพาะฟังก์ชันใน API_ALLOW เท่านั้น
 * (ฟังก์ชันที่ต้องยืนยันตัวตน ตรวจ token เองภายในอยู่แล้ว)
 * ============================================================
 */
const API_ALLOW = [
  // สาธารณะ
  'getInitData', 'getReportList', 'getTrackingData',
  // ยืนยันตัวตนครู
  'getTeacherAuthStatus', 'setTeacherPin', 'verifyTeacherPin',
  'getOnlineReportData', 'saveOnlinePeriod', 'saveOnlineAll', 'submitOnlineReport',
  // ผู้ดูแลระบบ (ตรวจ token admin ภายในทุกฟังก์ชัน)
  'adminGetStatus', 'adminLogin', 'adminGetData', 'adminUnlockOnline', 'adminFindDuplicateImages', 'adminAddLeave', 'adminRemoveLeave',
  'adminResetPin', 'adminSaveHolidays', 'adminGetDailySummary', 'adminGenerateDailyPdf',
  'adminPreviewReminder',
  'adminGetLocks', 'adminSaveLocks', 'adminAddLockException', 'adminRemoveLockException', 'adminClearPinLock'
];

function isApiRequest_(body) {
  return body && typeof body.fn === 'string';
}

function handleApi_(body) {
  let out;
  try {
    const fn = body.fn;
    if (API_ALLOW.indexOf(fn) === -1) throw new Error('ไม่รู้จักคำสั่ง: ' + fn);
    const f = globalThis[fn];
    if (typeof f !== 'function') throw new Error('ไม่พบฟังก์ชัน: ' + fn);
    const args = Array.isArray(body.args) ? body.args : [];
    out = { ok: true, result: f.apply(null, args) };
  } catch (err) {
    let msg = String((err && err.message) || err);
    // v1.17 โควตา/บริการ Google ไม่ว่างชั่วคราว → ติดป้าย BUSY ให้หน้าเว็บลองใหม่อัตโนมัติ
    if (!/^BUSY:/.test(msg) && /too many|simultaneous|invoked too many|timed out|try again later|rate limit|Service Spreadsheets|Service error|Lock/i.test(msg)) {
      msg = BUSY_MSG;
    }
    out = { ok: false, error: msg };
  }
  return ContentService.createTextOutput(JSON.stringify(out === undefined ? { ok: true } : out))
    .setMimeType(ContentService.MimeType.JSON);
}

/** GET ?ping=1 → ใช้ทดสอบว่า URL ของ Web App ถูกต้อง */
function apiPing_() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, result: { app: 'kcw-online-report', time: new Date().toISOString() } }))
    .setMimeType(ContentService.MimeType.JSON);
}
