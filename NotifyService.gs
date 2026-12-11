/**
 * NotifyService.gs : สร้างข้อความแจ้งเตือนครูที่ยังไม่ส่งรายงาน
 * ผู้ดูแลกด "คัดลอกข้อความ" ในหน้า Admin แล้วนำไปวางในกลุ่ม LINE เอง
 * (v1.7 เลิกส่งอัตโนมัติผ่าน LINE Messaging API / Telegram Bot แล้ว)
 */

/** ข้อความแจ้งเตือนของวันที่เลือก (includeDraft = รวมครูที่กรอกค้าง, webUrl = ลิงก์หน้าเว็บที่ผู้ดูแลเปิดอยู่) */
function adminPreviewReminder(token, dateStr, includeDraft, webUrl) {
  requireAdmin_(token);
  cleanupLegacyNotify_();
  return { text: buildReminderText_(dateStr || todayStr_(), includeDraft !== false, webUrl) };
}

// ================== MESSAGE ==================
function buildReminderText_(dateStr, includeDraft, webUrl) {
  const sum = buildDailySummary_(dateStr); // AdminService.gs
  const lines = [];
  lines.push('📢 แจ้งเตือนรายงานการจัดการเรียนการสอนออนไลน์');
  lines.push('🗓 ' + sum.dateLabel);
  if (sum.isHoliday) { lines.push('วันนี้เป็นวันหยุด (' + sum.holidayName + ')'); return lines.join('\n'); }
  const t = sum.totals;
  lines.push('✅ ส่งแล้ว ' + t.done + '/' + t.teachers + ' คน (' + (t.teachers ? Math.round(t.done * 100 / t.teachers) : 0) + '%)');

  const pending = sum.missing.map(function (m) { return { name: m.name, dept: m.dept, note: m.note || '' }; });
  if (includeDraft) sum.drafts.forEach(function (m) { pending.push({ name: m.name, dept: m.dept, note: 'ร่าง ' + m.saved + '/' + m.total + ' คาบ' + (m.note ? ' · ' + m.note : '') }); });

  if (!pending.length) {
    lines.push('🎉 ครูทุกคนที่มีคาบสอนส่งรายงานครบแล้ว ขอบคุณครับ/ค่ะ');
  } else {
    lines.push('⏰ ยังไม่ส่ง/ส่งไม่ครบ ' + pending.length + ' คน');
    const byDept = {};
    pending.forEach(function (p) { (byDept[p.dept] = byDept[p.dept] || []).push(p); });
    Object.keys(byDept).sort(naturalCompare_).forEach(function (dept) {
      lines.push('');
      lines.push('【' + dept + '】');
      byDept[dept].forEach(function (p) { lines.push('• ' + p.name + (p.note ? ' (' + p.note + ')' : '')); });
    });
    lines.push('');
    lines.push('กรุณาบันทึกรายงานให้เรียบร้อยภายในวันนี้');
  }
  const url = /^https:\/\/[^\s]+$/.test(String(webUrl || '')) ? String(webUrl) : webAppUrl_();
  if (url) lines.push('🔗 ' + url);
  return lines.join('\n');
}

function webAppUrl_() {
  // ถ้าตั้ง Script Property "WEB_URL" (เช่น ลิงก์ GitHub Pages) จะใช้ลิงก์นั้นในข้อความ
  const custom = PropertiesService.getScriptProperties().getProperty('WEB_URL');
  if (custom) return custom;
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

// ================== ล้างของเก่า (v1.6 และก่อนหน้า) ==================
const LEGACY_NOTIFY_KEYS = ['NOTIFY_PROVIDER', 'LINE_TOKEN', 'LINE_TO', 'TG_TOKEN', 'TG_CHAT_ID',
  'NOTIFY_HOUR', 'NOTIFY_INCLUDE_DRAFT', 'LINE_SOURCES'];

/** ลบตัวตั้งเวลาส่งอัตโนมัติและ token LINE/Telegram ที่เคยบันทึกไว้ (ทำครั้งเดียว) */
function cleanupLegacyNotify_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('NOTIFY_CLEANED') === '1') return;
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === 'dailyReminderJob') ScriptApp.deleteTrigger(t);
    });
  } catch (e) { /* ignore */ }
  LEGACY_NOTIFY_KEYS.forEach(function (k) { props.deleteProperty(k); });
  props.setProperty('NOTIFY_CLEANED', '1');
}

/** คงชื่อไว้ เผื่อตัวตั้งเวลาเดิมยังค้าง: ทำงานครั้งแรกจะลบตัวเองทิ้ง ไม่ส่งข้อความใด ๆ */
function dailyReminderJob() {
  cleanupLegacyNotify_();
}

// ================== WEB APP POST ==================
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { body = {}; }
  if (isApiRequest_(body)) return handleApi_(body);   // หน้าเว็บ GitHub Pages
  return ContentService.createTextOutput('OK');
}
