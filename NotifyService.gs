/**
 * NotifyService.gs : แจ้งเตือนครูที่ยังไม่ส่งรายงาน ผ่าน LINE Messaging API หรือ Telegram Bot
 * (LINE Notify ปิดให้บริการแล้วเมื่อ 31 มี.ค. 2568 จึงใช้ Messaging API แทน)
 *
 * ค่าตั้งค่าเก็บใน Script Properties:
 *   NOTIFY_PROVIDER = '' | 'line' | 'telegram'
 *   LINE_TOKEN, LINE_TO          (Channel access token, groupId/userId)
 *   TG_TOKEN, TG_CHAT_ID         (Bot token, chat id)
 *   NOTIFY_HOUR                  (ชั่วโมงที่ส่งอัตโนมัติ 0–23)
 *   NOTIFY_INCLUDE_DRAFT         ('1' = รวมรายชื่อครูที่กรอกค้าง)
 */

const NOTIFY_KEYS = ['NOTIFY_PROVIDER', 'LINE_TOKEN', 'LINE_TO', 'TG_TOKEN', 'TG_CHAT_ID', 'NOTIFY_HOUR', 'NOTIFY_INCLUDE_DRAFT'];
const SECRET_KEYS = ['LINE_TOKEN', 'TG_TOKEN'];

// ================== SETTINGS ==================
function getNotifySettings_() {
  const props = PropertiesService.getScriptProperties();
  const o = {};
  NOTIFY_KEYS.forEach(function (k) { o[k] = props.getProperty(k) || ''; });
  return o;
}

/** ค่าตั้งที่ส่งไปหน้าเว็บ: token ถูกปิดบัง เหลือ 4 ตัวท้าย */
function getNotifySettingsPublic_() {
  const s = getNotifySettings_();
  const out = {};
  NOTIFY_KEYS.forEach(function (k) {
    out[k] = SECRET_KEYS.indexOf(k) > -1 ? (s[k] ? '••••' + s[k].slice(-4) : '') : s[k];
  });
  out.triggerInstalled = getReminderTriggers_().length > 0;
  out.webAppUrl = webAppUrl_();
  out.lineSources = JSON.parse(PropertiesService.getScriptProperties().getProperty('LINE_SOURCES') || '[]');
  return out;
}

/** บันทึกค่าตั้ง (ช่อง token ที่ว่าง = คงค่าเดิม) + ติดตั้ง/ลบตัวตั้งเวลาอัตโนมัติ */
function adminSaveNotifySettings(token, s) {
  requireAdmin_(token);
  s = s || {};
  const props = PropertiesService.getScriptProperties();
  if (['', 'line', 'telegram'].indexOf(s.NOTIFY_PROVIDER || '') === -1) throw new Error('ช่องทางแจ้งเตือนไม่ถูกต้อง');
  const hour = String(s.NOTIFY_HOUR || '');
  if (hour && !(/^\d{1,2}$/.test(hour) && Number(hour) <= 23)) throw new Error('ชั่วโมงแจ้งเตือนต้องเป็น 0–23');
  NOTIFY_KEYS.forEach(function (k) {
    if (!(k in s)) return;
    const v = clean_(s[k]);
    if (SECRET_KEYS.indexOf(k) > -1 && (!v || v.indexOf('••••') === 0)) return; // ไม่เปลี่ยน
    props.setProperty(k, v);
  });
  setReminderTrigger_(!!(s.autoEnabled && s.NOTIFY_PROVIDER && hour), Number(hour));
  adminLog_('SAVE_NOTIFY', 'provider=' + (s.NOTIFY_PROVIDER || 'off') + ' hour=' + hour + ' auto=' + !!s.autoEnabled);
  return getNotifySettingsPublic_();
}

// ================== TRIGGER ==================
function getReminderTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'dailyReminderJob'; });
}

function setReminderTrigger_(enabled, hour) {
  getReminderTriggers_().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  if (enabled) {
    ScriptApp.newTrigger('dailyReminderJob').timeBased().everyDays(1).atHour(hour).nearMinute(0).inTimezone(TZ).create();
  }
}

/** ตัวตั้งเวลา: ส่งแจ้งเตือนเฉพาะวันทำการในช่วง 9–21 ธ.ค. 2569 */
function dailyReminderJob() {
  const today = todayStr_();
  if (today < REPORT_START || today > REPORT_END) return;
  const d = buildDateList_().filter(function (x) { return x.value === today; })[0];
  if (!d || d.isWeekend || d.isHoliday) return;
  try {
    sendNotify_(buildReminderText_(today));
    adminLog_('AUTO_REMINDER', today);
  } catch (e) {
    adminLog_('AUTO_REMINDER_ERROR', today + ' | ' + e.message);
  }
}

// ================== ADMIN ACTIONS ==================
function adminTestNotify(token) {
  requireAdmin_(token);
  sendNotify_('✅ ทดสอบการแจ้งเตือนจากระบบรายงานการจัดการเรียนการสอนออนไลน์\n' + SCHOOL_NAME + '\n' + thaiDateTimeNow_());
  adminLog_('TEST_NOTIFY', getNotifySettings_().NOTIFY_PROVIDER);
  return { ok: true };
}

/** ดูข้อความก่อนส่ง */
function adminPreviewReminder(token, dateStr) {
  requireAdmin_(token);
  return { text: buildReminderText_(dateStr || todayStr_()) };
}

function adminSendReminderNow(token, dateStr) {
  requireAdmin_(token);
  const date = dateStr || todayStr_();
  const text = buildReminderText_(date);
  sendNotify_(text);
  adminLog_('SEND_REMINDER', date);
  return { text: text };
}

/** Telegram: ดึง chat ที่บอทได้รับข้อความล่าสุด (ให้พิมพ์อะไรก็ได้ในกลุ่มก่อน) */
function adminTelegramChats(token) {
  requireAdmin_(token);
  const s = getNotifySettings_();
  if (!s.TG_TOKEN) throw new Error('กรุณาบันทึก Bot token ก่อน');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + s.TG_TOKEN + '/getUpdates', { muteHttpExceptions: true });
  const body = JSON.parse(res.getContentText() || '{}');
  if (!body.ok) throw new Error('Telegram: ' + (body.description || res.getResponseCode()));
  const chats = {};
  (body.result || []).forEach(function (u) {
    const m = u.message || u.channel_post || u.my_chat_member || {};
    const c = m.chat;
    if (c) chats[c.id] = { id: String(c.id), title: c.title || [c.first_name, c.last_name].filter(String).join(' ') || c.username || '', type: c.type };
  });
  return Object.keys(chats).map(function (k) { return chats[k]; });
}

// ================== MESSAGE ==================
function buildReminderText_(dateStr) {
  const sum = buildDailySummary_(dateStr); // AdminService.gs
  const s = getNotifySettings_();
  const includeDraft = s.NOTIFY_INCLUDE_DRAFT !== '0';
  const lines = [];
  lines.push('📢 แจ้งเตือนรายงานการจัดการเรียนการสอนออนไลน์');
  lines.push('🗓 ' + sum.dateLabel);
  if (sum.isHoliday) { lines.push('วันนี้เป็นวันหยุด (' + sum.holidayName + ')'); return lines.join('\n'); }
  const t = sum.totals;
  lines.push('✅ ส่งแล้ว ' + t.done + '/' + t.teachers + ' คน (' + (t.teachers ? Math.round(t.done * 100 / t.teachers) : 0) + '%)');

  const pending = sum.missing.map(function (m) { return { name: m.name, dept: m.dept, note: 'ยังไม่ส่ง' }; });
  if (includeDraft) sum.drafts.forEach(function (m) { pending.push({ name: m.name, dept: m.dept, note: 'ร่าง ' + m.saved + '/' + m.total + ' คาบ' }); });

  if (!pending.length) {
    lines.push('🎉 ครูทุกคนที่มีคาบสอนส่งรายงานครบแล้ว ขอบคุณครับ/ค่ะ');
  } else {
    lines.push('⏰ ยังไม่ส่ง/ส่งไม่ครบ ' + pending.length + ' คน');
    const byDept = {};
    pending.forEach(function (p) { (byDept[p.dept] = byDept[p.dept] || []).push(p); });
    Object.keys(byDept).sort(naturalCompare_).forEach(function (dept) {
      lines.push('');
      lines.push('【' + dept + '】');
      byDept[dept].forEach(function (p) { lines.push('• ' + p.name + (p.note !== 'ยังไม่ส่ง' ? ' (' + p.note + ')' : '')); });
    });
    lines.push('');
    lines.push('กรุณาบันทึกรายงานให้เรียบร้อยภายในวันนี้');
  }
  const url = webAppUrl_();
  if (url) lines.push('🔗 ' + url);
  let text = lines.join('\n');
  if (text.length > 3900) text = text.slice(0, 3850) + '\n… (รายชื่อเพิ่มเติมดูในระบบ)';
  return text;
}

function webAppUrl_() {
  // ถ้าตั้ง Script Property "WEB_URL" (เช่น ลิงก์ GitHub Pages) จะใช้ลิงก์นั้นในข้อความแจ้งเตือน
  const custom = PropertiesService.getScriptProperties().getProperty('WEB_URL');
  if (custom) return custom;
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

// ================== SENDERS ==================
function sendNotify_(text) {
  const s = getNotifySettings_();
  if (s.NOTIFY_PROVIDER === 'line') return sendLine_(s, text);
  if (s.NOTIFY_PROVIDER === 'telegram') return sendTelegram_(s, text);
  throw new Error('ยังไม่ได้เลือกช่องทางแจ้งเตือน');
}

function sendLine_(s, text) {
  if (!s.LINE_TOKEN || !s.LINE_TO) throw new Error('กรุณากรอก Channel access token และ ID ผู้รับ (กลุ่ม/ผู้ใช้) ของ LINE');
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + s.LINE_TOKEN },
    payload: JSON.stringify({ to: s.LINE_TO, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('LINE ส่งไม่สำเร็จ (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));
  return true;
}

function sendTelegram_(s, text) {
  if (!s.TG_TOKEN || !s.TG_CHAT_ID) throw new Error('กรุณากรอก Bot token และ Chat ID ของ Telegram');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + s.TG_TOKEN + '/sendMessage', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ chat_id: s.TG_CHAT_ID, text: text, disable_web_page_preview: true }),
    muteHttpExceptions: true
  });
  const body = JSON.parse(res.getContentText() || '{}');
  if (!body.ok) throw new Error('Telegram ส่งไม่สำเร็จ: ' + (body.description || res.getResponseCode()));
  return true;
}

// ================== LINE WEBHOOK ==================
/**
 * ตั้ง Webhook URL ของ LINE Official Account = Web app URL นี้
 * เมื่อเชิญบอทเข้ากลุ่มหรือพิมพ์ในกลุ่ม ระบบจะจำ groupId/userId ไว้ให้เลือกในหน้า Admin
 * (Apps Script อ่าน header ลายเซ็น LINE ไม่ได้ จึงเก็บเฉพาะ ID 10 รายการล่าสุด ไม่ทำอย่างอื่น)
 */
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { body = {}; }
  if (isApiRequest_(body)) return handleApi_(body);   // หน้าเว็บ GitHub Pages
  try {                                                 // LINE webhook
    const props = PropertiesService.getScriptProperties();
    const list = JSON.parse(props.getProperty('LINE_SOURCES') || '[]');
    (body.events || []).forEach(function (ev) {
      const src = ev.source || {};
      const id = src.groupId || src.roomId || src.userId;
      if (!id || !/^[CRU][0-9a-f]{32}$/.test(id)) return;
      const idx = list.findIndex(function (x) { return x.id === id; });
      if (idx > -1) list.splice(idx, 1);
      list.unshift({ id: id, type: src.type, at: nowStr_() });
    });
    props.setProperty('LINE_SOURCES', JSON.stringify(list.slice(0, 10)));
  } catch (err) { /* ignore */ }
  return ContentService.createTextOutput('OK');
}
