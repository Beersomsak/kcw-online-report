/* =========================================================
 * Frontend Logic : ระบบรายงานการจัดการเรียนการสอนออนไลน์
 * ========================================================= */
const MAX_IMG_WIDTH = 1024;
const MAX_IMG_HEIGHT = 2048;
const JPEG_QUALITY = 0.72; // v1.5: ไฟล์เล็กลง ~10% อัปโหลดเร็วขึ้นบน 4G (คุณภาพยังคมชัด)

const S = {
  init: null,
  type: null,
  online: null,        // ข้อมูลที่โหลดจาก server + state ของแต่ละคาบ
  reports: [],
  reportsLoaded: false
};

// ---------- utilities ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * เรียกฟังก์ชันฝั่ง server
 *  - เปิดผ่าน Apps Script โดยตรง → ใช้ google.script.run
 *  - เปิดผ่าน GitHub Pages (หรือโฮสต์อื่น) → fetch ไปที่ Web App URL (window.KCW_API_URL ใน config.js)
 */
const HAS_GAS = !!(window.google && google.script && google.script.run);
const API_TIMEOUT_MS = 180000;

/**
 * v1.17 ลองใหม่อัตโนมัติเมื่อเซิร์ฟเวอร์ไม่ว่าง (ครูใช้งานพร้อมกันมาก / โควตา Google ชั่วคราว)
 * ลองซ้ำเฉพาะ BUSY = คำขอยังไม่ถูกบันทึก → ไม่เกิดข้อมูลซ้ำ
 */
const API_RETRY_DELAYS = [2000, 4000, 8000, 12000];
const BUSY_RE = /too many|simultaneous|rate limit|try again later|quota/i;
function isBusyError(e) { return /^(Error:\s*|Exception:\s*)*BUSY:/.test((e && e.message) || String(e)); }

async function api(fn, ...args) {
  try {
    for (let i = 0; ; i++) {
      try {
        return await apiOnce(fn, args);
      } catch (e) {
        if (!isBusyError(e) || i >= API_RETRY_DELAYS.length) throw e;
        setLoadingNote(`มีผู้ใช้งานพร้อมกันจำนวนมาก กำลังเข้าคิว... (ลองใหม่ครั้งที่ ${i + 1}/${API_RETRY_DELAYS.length})`);
        // สุ่มเหลื่อมเวลา ไม่ให้ทุกเครื่องกลับมาพร้อมกัน
        await new Promise(r => setTimeout(r, API_RETRY_DELAYS[i] + Math.floor(Math.random() * 1500)));
      }
    }
  } finally {
    setLoadingNote('');
  }
}

function apiOnce(fn, args) {
  if (HAS_GAS) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(err => {
          const m = (err && err.message) || String(err);
          reject(BUSY_RE.test(m) ? new Error('BUSY: ระบบมีผู้ใช้งานพร้อมกันจำนวนมาก กรุณาลองใหม่อีกครั้ง') : err);
        })[fn](...args);
    });
  }
  return apiFetch(fn, args);
}

async function apiFetch(fn, args) {
  const url = window.KCW_API_URL;
  if (!url || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    throw new Error('ยังไม่ได้ตั้งค่า Web App URL ในไฟล์ config.js');
  }
  if (navigator.onLine === false) throw new Error('อุปกรณ์ไม่ได้เชื่อมต่ออินเทอร์เน็ต กรุณาตรวจสอบ Wi-Fi / 4G แล้วลองใหม่');
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), API_TIMEOUT_MS) : null;
  let res;
  try {
    // text/plain = "simple request" → ไม่มี CORS preflight (Apps Script ไม่รองรับ OPTIONS)
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn, args }),
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('เซิร์ฟเวอร์ตอบช้าเกินไป กรุณาลองใหม่อีกครั้ง');
    throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
  } finally {
    if (timer) clearTimeout(timer);
  }
  // Google ปฏิเสธคำขอก่อนเริ่มทำงาน (เช่น รันพร้อมกันเกินโควตา) → ได้หน้า error แทน JSON → ถือว่าไม่ว่าง ลองใหม่ได้
  if (res.status === 429 || res.status >= 500) throw new Error('BUSY: ระบบมีผู้ใช้งานพร้อมกันจำนวนมาก กรุณาลองใหม่อีกครั้ง');
  let j;
  try { j = await res.json(); }
  catch (e) { throw new Error('BUSY: เซิร์ฟเวอร์ไม่ว่างหรือตอบกลับผิดรูปแบบ กรุณาลองใหม่อีกครั้ง (ถ้าเป็นทุกครั้ง ให้ผู้ดูแลตรวจว่า Deploy Web App แบบ "ทุกคน" แล้ว)'); }
  if (!j || !j.ok) throw new Error((j && j.error) || 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์');
  return j.result;
}

function errMsg(e) {
  const m = (e && e.message) ? e.message : String(e);
  return m.replace(/^Exception:\s*/, '').replace(/^Error:\s*/, '').replace(/^BUSY:\s*/, '');
}

let loadingCount = 0;
function showLoading(text) {
  loadingCount++;
  $('#loading-text').textContent = text || 'กำลังโหลด...';
  $('#loading').classList.remove('hidden');
}
function setLoadingNote(text) {
  const box = $('#loading-text');
  if (!box) return;
  let n = $('#loading-note');
  if (!n) {
    n = document.createElement('div');
    n.id = 'loading-note';
    n.className = 'loading-note';
    box.insertAdjacentElement('afterend', n);
  }
  n.textContent = text || '';
  n.classList.toggle('hidden', !text);
}
function hideLoading() {
  loadingCount = Math.max(0, loadingCount - 1);
  if (!loadingCount) $('#loading').classList.add('hidden');
}

async function withLoading(text, fn) {
  showLoading(text);
  try { return await fn(); }
  finally { hideLoading(); }
}

function alertError(e, title) {
  if (errMsg(e) === 'CANCEL') return Promise.resolve();
  return Swal.fire({ icon: 'error', title: title || 'เกิดข้อผิดพลาด', text: errMsg(e), confirmButtonText: 'ตกลง', confirmButtonColor: '#1d4ed8' });
}
function alertWarn(text, title) {
  return Swal.fire({ icon: 'warning', title: title || 'ข้อมูลไม่ครบถ้วน', html: text, confirmButtonText: 'ตกลง', confirmButtonColor: '#1d4ed8' });
}
const toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 2200, timerProgressBar: true });

function fillSelect(sel, items, placeholder, selected) {
  sel.innerHTML = (placeholder != null ? `<option value="">${esc(placeholder)}</option>` : '') +
    items.map(it => {
      const v = typeof it === 'object' ? it.value : it;
      const l = typeof it === 'object' ? it.label : it;
      const dis = typeof it === 'object' && it.disabled ? ' disabled' : '';
      return `<option value="${esc(v)}"${String(v) === String(selected) ? ' selected' : ''}${dis}>${esc(l)}</option>`;
    }).join('');
}

/** วันนี้ตามเวลาเซิร์ฟเวอร์ (fallback = เวลาเครื่อง) */
function todayYmd() {
  if (S.init && S.init.today) return S.init.today;
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function locks() {
  return Object.assign({ systemOpen: true, closedMessage: '', blockFuture: true, maxBackDays: 0, blockHolidays: true, exceptions: [] }, S.init.locks || {});
}
function daysDiff(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
function hasException(teacher, date) {
  return !!teacher && locks().exceptions.some(x => x.name === teacher && (x.date === '*' || x.date === date));
}

/** forOnline = true → ใช้ล็อกที่ผู้ดูแลตั้ง (ปิดระบบ / ล่วงหน้า / ย้อนหลังเกินกำหนด / วันหยุด) · ครูที่ได้รับปลดล็อกเลือกได้ */
function dateOptions(forOnline, teacher) {
  const today = todayYmd(), L = locks();
  return S.init.dates.map(d => {
    let why = '';
    if (forOnline && !hasException(teacher, d.value)) {
      if (!L.systemOpen) why = 'ปิดรับรายงาน';
      else if (L.blockHolidays && d.isHoliday) why = `หยุด: ${d.holidayName}`;
      else if (L.blockFuture && d.value > today) why = 'ยังไม่ถึงวัน';
      else if (L.maxBackDays && d.value < today && daysDiff(d.value, today) > L.maxBackDays) why = 'เลยกำหนดย้อนหลัง';
    }
    const unlocked = forOnline && hasException(teacher, d.value);
    return {
      value: d.value,
      label: d.label + (why ? ` (${why})` : unlocked ? ' (🔓 ปลดล็อกแล้ว)' : d.isHoliday ? ` (หยุด: ${d.holidayName})` : d.isWeekend ? ' (วันหยุด)' : ''),
      disabled: !!why
    };
  });
}

/** เติมตัวเลือกวันที่ฟอร์มครู (คงค่าที่เลือกไว้ถ้ายังเลือกได้) */
function fillOnlineDates() {
  const teacher = $('#on-teacher').value;
  const opts = dateOptions(true, teacher);
  const cur = $('#on-date').value;
  const keep = opts.find(o => o.value === cur && !o.disabled);
  const todayOpt = opts.find(o => o.value === todayYmd() && !o.disabled);
  fillSelect($('#on-date'), opts, '-- เลือกวันที่ --', keep ? cur : todayOpt ? todayOpt.value : '');
  const L = locks();
  const hint = [];
  if (!L.systemOpen) hint.push('⛔ ระบบปิดรับรายงาน' + (L.closedMessage ? ': ' + L.closedMessage : ''));
  hint.push(L.blockFuture ? 'รายงานได้เฉพาะวันนี้ หรือย้อนหลัง (ลืมรายงาน) · ล่วงหน้าไม่ได้' : 'รายงานล่วงหน้าได้');
  if (L.maxBackDays) hint.push(`ย้อนหลังได้ไม่เกิน ${L.maxBackDays} วัน`);
  if (L.exceptions.length) hint.push('ได้รับปลดล็อกจากผู้ดูแล → เลือกชื่อก่อน วันที่จะเปิดให้');
  $('#on-date-hint').textContent = hint.join(' · ');
  $('#on-date-hint').classList.toggle('text-red-600', !L.systemOpen);
}

// =========================================================
// AUTH : รหัสผ่านครู (ตั้งเองครั้งแรก) — เก็บ token ไว้ 1 คน/ครั้ง
// =========================================================
const AUTH_KEY = 'kcw_auth_v1';
let AUTH = null; // { name, token, expiresAt }
try { AUTH = JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null'); } catch (e) { AUTH = null; }

function sameName(a, b) { return String(a || '').replace(/\s/g, '') === String(b || '').replace(/\s/g, ''); }

function currentToken(name) {
  if (AUTH && sameName(AUTH.name, name) && AUTH.expiresAt > Date.now() + 60000) return AUTH.token;
  return null;
}
function setAuth(name, res) {
  AUTH = { name, token: res.token, expiresAt: res.expiresAt };
  try { sessionStorage.setItem(AUTH_KEY, JSON.stringify(AUTH)); } catch (e) { /* ignore */ }
  renderAuthPill();
}
function clearAuth() {
  AUTH = null;
  try { sessionStorage.removeItem(AUTH_KEY); } catch (e) { /* ignore */ }
  renderAuthPill();
}
function renderAuthPill() {
  const el = $('#auth-pill');
  if (!el) return;
  const ok = AUTH && AUTH.expiresAt > Date.now();
  el.classList.toggle('hidden', !ok);
  el.innerHTML = ok ? `<span class="auth-pill" title="ยืนยันตัวตนแล้ว"><span>🔓 ${esc(AUTH.name)}</span><button type="button" id="auth-logout">ออก</button></span>` : '';
  if (ok) $('#auth-logout').addEventListener('click', logout);
}
async function logout() {
  if (hasUnsaved()) {
    const c = await Swal.fire({ icon: 'warning', title: 'มีข้อมูลที่ยังไม่บันทึก', text: 'ออกจากระบบแล้วข้อมูลที่ยังไม่บันทึกจะหายไป', showCancelButton: true, confirmButtonText: 'ออกจากระบบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#dc2626', reverseButtons: true });
    if (!c.isConfirmed) return;
  }
  clearAuth();
  if (S.online) { S.online.periods.forEach(p => { p.dirty = false; }); }
  if ($('#on-teacher')) showLoggedOut();
  toast.fire({ icon: 'success', title: 'ออกจากระบบแล้ว' });
}

function pinField(id, placeholder) {
  return `<div class="pin-wrap">
      <input id="${id}" type="password" inputmode="numeric" autocomplete="off" maxlength="6" class="swal2-input pin-input" placeholder="${placeholder}">
      <button type="button" class="pin-eye" data-eye="${id}" title="แสดงรหัส" aria-label="แสดงรหัส" aria-pressed="false">👁</button>
    </div>`;
}
function bindPinInputs(lastId) {
  $$('.pin-input').forEach(i => i.addEventListener('input', () => { i.value = i.value.replace(/\D/g, '').slice(0, 6); }));
  $('#' + lastId).addEventListener('keydown', e => { if (e.key === 'Enter') Swal.clickConfirm(); });
  // ปุ่มตา: กดเพื่อดูรหัสที่พิมพ์ (กันพิมพ์เลขผิด) · กดอีกครั้งซ่อน
  $$('.pin-eye').forEach(b => b.addEventListener('click', () => {
    const inp = $('#' + b.dataset.eye);
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    b.textContent = show ? '🙈' : '👁';
    b.title = show ? 'ซ่อนรหัส' : 'แสดงรหัส';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(show));
    b.classList.toggle('on', show);
    inp.focus();
  }));
}

async function promptSetPin(name) {
  const r = await Swal.fire({
    icon: 'info',
    title: 'ตั้งรหัสผ่านครั้งแรก',
    html: `<div class="pin-who">👤 ${esc(name)}</div>
      <p class="text-sm text-slate-600 mt-3">ตั้งรหัสเป็นตัวเลข <b>4–6 หลัก</b> ใช้ยืนยันตัวตนทุกครั้งที่บันทึกรายงาน</p>
      ${pinField('pin1', 'รหัสใหม่')}${pinField('pin2', 'ยืนยันรหัส')}
      <p class="text-xs text-amber-700 mt-2">⚠ จดจำรหัสไว้ หากลืมต้องให้ผู้ดูแลระบบรีเซ็ต</p>`,
    showCancelButton: true, confirmButtonText: 'ตั้งรหัสและเข้าใช้งาน', cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#0d9488', reverseButtons: true, showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    didOpen: () => { bindPinInputs('pin2'); $('#pin1').focus(); },
    preConfirm: async () => {
      const p1 = $('#pin1').value, p2 = $('#pin2').value;
      if (!/^\d{4,6}$/.test(p1)) { Swal.showValidationMessage('รหัสต้องเป็นตัวเลข 4–6 หลัก'); return false; }
      if (p1 !== p2) { Swal.showValidationMessage('รหัสทั้ง 2 ช่องไม่ตรงกัน'); return false; }
      if (/^(\d)\1+$/.test(p1) || '0123456789'.includes(p1) || '9876543210'.includes(p1)) {
        Swal.showValidationMessage('รหัสเดาง่ายเกินไป (เช่น 1111, 1234) กรุณาตั้งใหม่'); return false;
      }
      try { return await api('setTeacherPin', name, p1, p2); }
      catch (e) { Swal.showValidationMessage(errMsg(e)); return false; }
    }
  });
  if (!r.isConfirmed || !r.value) return null;
  setAuth(name, r.value);
  toast.fire({ icon: 'success', title: 'ตั้งรหัสเรียบร้อย' });
  return r.value.token;
}

async function promptVerifyPin(name) {
  const r = await Swal.fire({
    icon: 'question',
    title: 'ยืนยันตัวตน',
    html: `<div class="pin-who">👤 ${esc(name)}</div>
      <p class="text-sm text-slate-600 mt-3">กรอกรหัสผ่านที่ตั้งไว้</p>
      ${pinField('pin1', 'รหัสผ่าน')}
      <p class="text-xs text-slate-400 mt-2">ลืมรหัส? ติดต่อผู้ดูแลระบบให้รีเซ็ต</p>`,
    showCancelButton: true, confirmButtonText: 'เข้าใช้งาน', cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#23399b', reverseButtons: true, showLoaderOnConfirm: true,
    allowOutsideClick: () => !Swal.isLoading(),
    didOpen: () => { bindPinInputs('pin1'); $('#pin1').focus(); },
    preConfirm: async () => {
      const p = $('#pin1').value;
      if (!/^\d{4,6}$/.test(p)) { Swal.showValidationMessage('กรุณากรอกรหัส 4–6 หลัก'); return false; }
      try { return await api('verifyTeacherPin', name, p); }
      catch (e) { $('#pin1').value = ''; Swal.showValidationMessage(errMsg(e)); return false; }
    }
  });
  if (!r.isConfirmed || !r.value) return null;
  setAuth(name, r.value);
  return r.value.token;
}

/** คืน token ของครูคนนี้ (ถามรหัส/ให้ตั้งรหัสถ้ายังไม่มี) หรือ null ถ้ายกเลิก */
async function ensureAuth(name) {
  if (!name) return null;
  const tok = currentToken(name);
  if (tok) return tok;
  let st;
  try { st = await withLoading('กำลังตรวจสอบข้อมูลครู...', () => api('getTeacherAuthStatus', name)); }
  catch (e) { alertError(e); return null; }
  if (st.lockedMinutes) { await alertWarn(`ใส่รหัสผิดหลายครั้ง กรุณารออีก ${st.lockedMinutes} นาที`, 'ถูกล็อกชั่วคราว'); return null; }
  return st.hasPin ? promptVerifyPin(name) : promptSetPin(name);
}

/** เรียก API ที่ต้องใช้ token; ถ้า token หมดอายุ ถามรหัสใหม่แล้วลองอีกครั้ง */
async function apiAuthed(name, loadingText, fn, buildArgs) {
  let token = await ensureAuth(name);
  if (!token) throw new Error('CANCEL');
  try {
    return await withLoading(loadingText, () => api(fn, ...buildArgs(token)));
  } catch (e) {
    if (!/^AUTH:/.test(errMsg(e))) throw e;
    clearAuth();
    token = await ensureAuth(name);
    if (!token) throw new Error('CANCEL');
    return await withLoading(loadingText, () => api(fn, ...buildArgs(token)));
  }
}
function teachersOf(dept) {
  return S.init.teachers.filter(t => t.dept === dept).map(t => t.name);
}

/** v1.19 วาดลง canvas → {src: dataURL JPEG, dh/fh: ลายนิ้วมือรูปแบบหยาบ/ละเอียด} · คืน null ถ้าเบราว์เซอร์สร้างไม่ได้ */
function drawJpeg(img, w, h) {
  const c = document.createElement('canvas');
  try {
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const out = c.toDataURL('image/jpeg', JPEG_QUALITY);
    return /^data:image\/jpeg/.test(out) ? { src: out, dh: dHash(c, 8), fh: dHash(c, 16) } : null;
  } catch (e) {
    return null;
  } finally {
    c.width = c.height = 0; // คืนหน่วยความจำ canvas ทันที (iOS จำกัดหน่วยความจำ canvas รวม)
  }
}

/** v1.19 dHash size×size บิต: รูปเดียวกันที่ย่อ/บีบอัดใหม่ได้ค่าใกล้กัน · 8 = ใช้ในหน้าผู้ดูแล, 16 = ใช้ห้ามส่งรูปซ้ำ (v1.20) */
function dHash(source, size) {
  try {
    // ย่อเป็นสองจังหวะ ให้ค่าเฉลี่ยของพิกเซลคงที่กว่าการย่อรวดเดียว
    const mid = document.createElement('canvas');
    const w = (size + 1) * 8, h = size * 8;
    mid.width = w; mid.height = h;
    mid.getContext('2d').drawImage(source, 0, 0, w, h);
    const d = mid.getContext('2d').getImageData(0, 0, w, h).data;
    mid.width = mid.height = 0;
    const cell = [];
    for (let y = 0; y < size; y++) for (let x = 0; x <= size; x++) {
      let sum = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const k = ((y * 8 + j) * w + x * 8 + i) * 4;
        sum += d[k] * 299 + d[k + 1] * 587 + d[k + 2] * 114;
      }
      cell.push(sum);
    }
    // แบบละเอียด: ต้องสว่างกว่าอย่างน้อย 2 ระดับ พื้นเรียบจะได้ไม่เปลี่ยนค่าตามสัญญาณรบกวนจากการบีบอัด
    const margin = size > 8 ? 2 * 64 * 1000 : 0;
    let hex = '', n = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      n = (n << 1) | (cell[y * (size + 1) + x + 1] - cell[y * (size + 1) + x] > margin ? 1 : 0);
      if (x % 4 === 3) { hex += n.toString(16); n = 0; }
    }
    return hex;
  } catch (e) { return ''; }
}

/** ย่อ + บีบอัดรูปด้วย Canvas → dataURL JPEG */
/**
 * ย่อรูปเป็น JPEG กว้างไม่เกิน MAX_IMG_WIDTH
 * - ใช้ object URL แทน FileReader → ใช้ RAM น้อยกว่า (สำคัญกับ iPhone/Android รุ่นเก่า ที่รูปกล้อง 12–50 MP)
 * - เบราว์เซอร์ปัจจุบันหมุนรูปตาม EXIF ให้อัตโนมัติ (image-orientation: from-image)
 * - บาง Android ส่ง file.type ว่าง → ลองถอดรหัสก่อน ไม่ปฏิเสธทันที
 * - HEIC: Safari (iPhone/iPad/Mac) เปิดได้, Chrome บน Android/PC เปิดไม่ได้ → แจ้งให้เปลี่ยนเป็น JPG
 */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const type = (file.type || '').toLowerCase();
    const name = file.name || 'รูปภาพ';
    if (type && !type.startsWith('image/')) return reject(new Error('ไฟล์ "' + name + '" ไม่ใช่รูปภาพ'));
    const isHeic = /heic|heif/.test(type) || /\.(heic|heif)$/i.test(name);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(isHeic
        ? 'อุปกรณ์นี้เปิดไฟล์ HEIC ไม่ได้ — ตั้งกล้อง iPhone เป็น "เข้ากันได้มากที่สุด" (Most Compatible) หรือแชร์รูปเป็น JPG'
        : 'ไม่รองรับไฟล์รูป "' + name + '" (ลองใช้ JPG/PNG)'));
    };
    img.onload = async () => {
      try {
        const nw = img.naturalWidth, nh = img.naturalHeight;
        if (!nw || !nh) throw new Error('รูป "' + name + '" เสียหาย');
        // v1.19 จำกัดทั้งกว้างและสูง (รูปยาวมาก เช่น แคปหน้าจอยาว) · ถ้าเครื่องหน่วยความจำไม่พอ ลองขนาดเล็กลง
        const fit = Math.min(1, MAX_IMG_WIDTH / nw, MAX_IMG_HEIGHT / nh);
        let result = null;
        for (const step of [1, 0.75, 0.5]) {
          result = drawJpeg(img, Math.max(1, Math.round(nw * fit * step)), Math.max(1, Math.round(nh * fit * step)));
          if (result) break;
          await new Promise(r => setTimeout(r, 400)); // ให้เบราว์เซอร์คืนหน่วยความจำก่อนลองใหม่
        }
        if (!result) throw new Error('ย่อรูปไม่สำเร็จ: หน่วยความจำเครื่องไม่พอ ปิดแอป/แท็บอื่นแล้วเปิดหน้านี้ใหม่ หรือแคปหน้าจอรูปแล้วเลือกรูปที่แคปแทน');
        resolve(result);
      } catch (e) { reject(e); }
      finally { URL.revokeObjectURL(url); }
    };
    img.src = url;
  });
}

/** เปิด file picker แล้วคืน dataURL ที่บีบอัดแล้ว (ไม่เกิน max รูป) */
function pickImages(max) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';          // มือถือ: ให้เลือกได้ทั้ง "ถ่ายรูป" และ "คลังรูปภาพ"
    input.multiple = max > 1;
    // iOS Safari รุ่นเก่าไม่ยิง change ถ้า input ไม่อยู่ใน DOM
    input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(input);
    const cleanup = () => setTimeout(() => input.remove(), 0);
    input.addEventListener('cancel', () => { cleanup(); resolve([]); });
    input.onchange = async () => {
      cleanup();
      const files = Array.from(input.files || []);
      if (!files.length) return resolve([]);
      if (files.length > max) toast.fire({ icon: 'info', title: `เลือกได้อีก ${max} รูป ระบบใช้ ${max} รูปแรก` });
      const out = [];
      showLoading('กำลังย่อขนาดรูปภาพ...');
      try {
        for (const f of files.slice(0, max)) {
          try { out.push(await compressImage(f)); }
          catch (e) { toast.fire({ icon: 'error', title: errMsg(e) }); }
        }
      } finally { hideLoading(); }
      resolve(out);
    };
    input.click();
  });
}

function imgTile(src, label, removable, attrs) {
  return `<div class="img-tile fade-in">
      <img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">
      ${label ? `<span class="tag">${esc(label)}</span>` : ''}
      ${removable ? `<button type="button" class="del" title="ลบรูป" ${attrs}>✕</button>` : ''}
    </div>`;
}

// =========================================================
// NAVIGATION
// =========================================================
function switchPage(page) {
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === page));
  $('#page-record').classList.toggle('hidden', page !== 'record');
  $('#page-check').classList.toggle('hidden', page !== 'check');
  $('#page-track').classList.toggle('hidden', page !== 'track');
  $('#page-admin').classList.toggle('hidden', page !== 'admin');
  $('#page-help').classList.toggle('hidden', page !== 'help');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'check') loadReports(!S.reportsLoaded);
  if (page === 'track') loadTracking(!S.track);
  if (page === 'admin') openAdmin();
}

// =========================================================
// (A) ONLINE TEACHING
// =========================================================
function initOnlineForm() {
  // กล่องคำชี้แจง: จำว่าครูย่อไว้หรือไม่ (เปิดครั้งแรกเสมอ)
  const guide = $('#rec-guide');
  if (guide) {
    try { if (localStorage.getItem('kcw_guide_closed') === '1') guide.open = false; } catch (e) { /* ignore */ }
    guide.addEventListener('toggle', () => { try { localStorage.setItem('kcw_guide_closed', guide.open ? '0' : '1'); } catch (e) { /* ignore */ } });
  }
  fillSelect($('#on-dept'), S.init.departments, '-- เลือกกลุ่มสาระฯ --');
  fillSelect($('#on-teacher'), [], '-- เลือกกลุ่มสาระฯ ก่อน --');

  // v1.18 ขั้นตอน: กลุ่มสาระ → ชื่อ → เข้าสู่ระบบ (ตั้ง/ใส่รหัส) → จึงเลือกวันที่ได้
  $('#on-dept').addEventListener('change', () => {
    const dept = $('#on-dept').value;
    fillSelect($('#on-teacher'), dept ? teachersOf(dept) : [], dept ? '-- เลือกชื่อครู --' : '-- เลือกกลุ่มสาระฯ ก่อน --');
    $('#on-teacher').disabled = !dept;
    $('#on-login').disabled = true;
  });
  $('#on-teacher').addEventListener('change', () => {
    $('#on-login').disabled = !$('#on-teacher').value;
    if ($('#on-teacher').value) teacherLogin();
  });
  $('#on-login').addEventListener('click', teacherLogin);
  $('#on-switch').addEventListener('click', logout);
  $('#on-date').addEventListener('change', () => tryLoadOnline());

  // เคยเข้าสู่ระบบไว้แล้ว (ยังไม่หมดอายุ) → ข้ามขั้นที่ 1
  const t = AUTH && AUTH.expiresAt > Date.now() + 60000 ? S.init.teachers.find(x => sameName(x.name, AUTH.name)) : null;
  if (t) {
    $('#on-dept').value = t.dept;
    fillSelect($('#on-teacher'), teachersOf(t.dept), '-- เลือกชื่อครู --', t.name);
    showLoggedIn(true);
  } else {
    showLoggedOut();
  }
  $('#on-submit').addEventListener('click', submitOnline);
  $('#on-saveall').addEventListener('click', saveAll);

  // event delegation ของการ์ดคาบ
  const box = $('#on-periods');
  box.addEventListener('input', e => {
    const el = e.target;
    const idx = Number(el.dataset.idx);
    if (Number.isNaN(idx) || !S.online) return;
    const p = S.online.periods[idx];
    if (el.dataset.field) {
      if (el.type === 'number') el.value = el.value.replace(/[^\d]/g, '');
      p[el.dataset.field] = el.value;
      el.classList.remove('invalid');
      markDirty(idx);
      updateTotal(idx);
    }
  });
  box.addEventListener('change', e => {
    const el = e.target;
    if (el.name && el.name.startsWith('mode-')) {
      const idx = Number(el.dataset.idx);
      const p = S.online.periods[idx];
      p.modes = $$(`input[name="mode-${idx}"]:checked`).map(x => x.value);
      $('#pmode-' + idx).classList.remove('invalid-group');
      markDirty(idx);
    }
  });
  box.addEventListener('click', async e => {
    const add = e.target.closest('[data-add-img]');
    const del = e.target.closest('[data-del-img]');
    const save = e.target.closest('[data-save]');
    if (add) {
      const idx = Number(add.dataset.addImg);
      const p = S.online.periods[idx];
      const room = S.init.limits.onlineMax - p.images.length;
      if (room <= 0) return;
      const imgs = await pickImages(room);
      if (!imgs.length) return;
      imgs.forEach(d => p.images.push({ kind: 'new', src: d.src, dh: d.dh, fh: d.fh }));
      markDirty(idx);
      renderPeriodImages(idx);
    } else if (del) {
      const [idx, i] = del.dataset.delImg.split(':').map(Number);
      S.online.periods[idx].images.splice(i, 1);
      markDirty(idx);
      renderPeriodImages(idx);
    } else if (save) {
      savePeriod(Number(save.dataset.save));
    }
  });
}

/** ขั้นที่ 1: ยืนยันตัวตนครูที่เลือก (ครั้งแรก = ตั้งรหัส) */
async function teacherLogin() {
  const name = $('#on-teacher').value;
  if (!name) return;
  const token = await ensureAuth(name);
  if (!token) return; // ยกเลิก/รหัสผิด → อยู่ขั้นที่ 1 กด "เข้าสู่ระบบ" ใหม่ได้
  showLoggedIn(true);
}

/** แสดงสถานะเข้าสู่ระบบแล้ว + เปิดขั้นที่ 2 (เลือกวันที่) */
function showLoggedIn(autoLoad) {
  const name = $('#on-teacher').value;
  $('#on-login-form').classList.add('hidden');
  $('#on-who').classList.remove('hidden');
  $('#on-who-name').textContent = name;
  $('#on-who-dept').textContent = 'กลุ่มสาระการเรียนรู้' + ($('#on-dept').value || '-') + ' · เข้าสู่ระบบแล้ว';
  $('#on-date-card').classList.remove('hidden');
  fillOnlineDates();
  if (autoLoad && $('#on-date').value) tryLoadOnline();
}

function showLoggedOut() {
  $('#on-login-form').classList.remove('hidden');
  $('#on-who').classList.add('hidden');
  $('#on-date-card').classList.add('hidden');
  $('#on-teacher').value = '';
  $('#on-login').disabled = true;
  resetOnlineResult();
}

function resetOnlineResult() {
  S.online = null;
  $('#on-result').classList.add('hidden');
  $('#on-empty').classList.add('hidden');
  $('#on-periods').innerHTML = '';
}

function hasUnsaved() {
  return !!(S.online && S.online.periods.some(p => p.dirty));
}

async function tryLoadOnline() {
  const date = $('#on-date').value, teacher = $('#on-teacher').value;
  if (!date || !teacher) { resetOnlineResult(); return; }
  await loadOnline(date, teacher);
}

async function loadOnline(date, teacher) {
  try {
    const data = await apiAuthed(teacher, 'กำลังดึงตารางสอนและข้อมูลที่บันทึกไว้...', 'getOnlineReportData', t => [date, teacher, t]);
    data.periods.forEach(p => {
      p.images = (p.images || []).map(u => ({ kind: 'existing', src: u }));
      p.modes = Array.isArray(p.modes) ? p.modes : String(p.mode || '').split(',').map(x => x.trim()).filter(Boolean);
      p.dirty = false;
    });
    S.online = data;
    renderOnline();
  } catch (e) {
    resetOnlineResult();
    if (errMsg(e) === 'CANCEL' && !currentToken(teacher)) showLoggedOut(); // หมดเวลาแล้วไม่ใส่รหัสใหม่ → กลับขั้นที่ 1
    alertError(e);
  }
}

function isLocked() { return S.online && S.online.reportStatus === 'COMPLETED'; }

function renderOnline() {
  const d = S.online;
  if (!d.periods.length) {
    $('#on-result').classList.add('hidden');
    $('#on-empty').classList.remove('hidden');
    $('#on-empty-text').textContent = `${d.fullName} ไม่มีคาบสอนใน${d.dateLabel} ตามตารางสอน (ชีต Timetable) หากข้อมูลไม่ถูกต้องกรุณาติดต่อผู้ดูแลระบบ`;
    Swal.fire({ icon: 'info', title: 'ไม่มีคาบสอนในวันนี้', text: `ไม่พบตารางสอนของ ${d.fullName} ใน${d.dateLabel}`, confirmButtonText: 'ตกลง', confirmButtonColor: '#1d4ed8' });
    return;
  }
  $('#on-empty').classList.add('hidden');
  $('#on-result').classList.remove('hidden');
  $('#on-day-label').textContent = `${d.dateLabel} · ${d.fullName}`;
  // v1.21 วันลา: แจ้งว่าไม่ต้องรายงาน (ไม่ห้ามบันทึก เผื่อบันทึกการลาผิด)
  $('#on-leave-note').classList.toggle('hidden', !d.leave);
  $('#on-leave-note').innerHTML = !d.leave ? '' : d.leaveSub
    ? `🤱 <b>${esc(d.fullName)} ${esc(d.leave)} · มีครูสอนแทน</b><br>ครูผู้สอนแทนกรอกรายงานในชื่อนี้ให้ครบทุกคาบ และ<b>ระบุชื่อครูผู้สอนแทนในแต่ละคาบ</b> (พิมพ์ลงใน PDF)`
    : `🤱 <b>วันนี้ท่านอยู่ระหว่าง${esc(d.leave)} ไม่ต้องรายงานในระบบ</b><br>ถ้าข้อมูลการลาไม่ถูกต้อง กรุณาแจ้งผู้ดูแลระบบ`;

  $('#on-periods').innerHTML = d.periods.map((p, idx) => periodCardHtml(p, idx)).join('') + (d.leaveSub
    ? `<datalist id="sub-teachers">${S.init.teachers.filter(t => t.dept === d.department && t.name !== d.fullName).map(t => `<option value="${esc(t.name)}">`).join('')}</datalist>` : '');
  d.periods.forEach((p, idx) => { if (!p.trip) { renderPeriodImages(idx); updateTotal(idx); } updateCardStatus(idx); });
  updateProgress();

  if (d.reportStatus === 'DRAFT') {
    const saved = d.periods.filter(p => p.saved).length;
    toast.fire({ icon: 'info', title: `โหลดข้อมูลที่บันทึกไว้แล้ว ${saved}/${d.periods.length} คาบ` });
  }
}

function periodCardHtml(p, idx) {
  if (p.trip) return tripCardHtml(p, idx);
  const locked = isLocked();
  const dis = locked ? 'disabled' : '';
  const num = (field, label) => `
    <label class="count-box ${field}">
      <span class="lbl">${label}</span>
      <input type="number" min="0" step="1" inputmode="numeric" class="input count-input" data-idx="${idx}" data-field="${field}" value="${esc(p[field])}" placeholder="0" ${dis}>
    </label>`;
  const modeIcon = { 'On Line': '📡', 'On Hand': '📚', 'On Demand': '🎬' };
  const modes = S.init.teachingModes.map(m => `
    <label class="mode-option relative">
      <input type="checkbox" name="mode-${idx}" value="${esc(m)}" data-idx="${idx}" ${p.modes.includes(m) ? 'checked' : ''} ${dis}>
      <span><i>${modeIcon[m] || '•'}</i>${esc(m)}</span>
    </label>`).join('');

  return `
  <div class="card period-card p-4 sm:p-5 fade-in" id="pcard-${idx}" style="animation-delay:${idx * 60}ms">
    <div class="flex items-start gap-3">
      <div class="period-no"><small>คาบที่</small><b>${esc(p.period)}</b></div>
      <div class="min-w-0 flex-1">
        <div class="font-bold text-lg text-brand-900 leading-snug">${esc(p.subjectCode)}</div>
        <div class="text-sm text-slate-600 leading-snug">${esc(p.subjectName)}</div>
        <span class="badge blue mt-1">ชั้น ${esc(p.classRoom)}</span>
      </div>
      <div id="pbadge-${idx}" class="shrink-0"></div>
    </div>

    ${S.online.leaveSub ? `
    <label class="field mt-4"><span class="subhead"><span class="dot">✎</span>ครูผู้สอนแทนคาบนี้</span>
      <input type="text" list="sub-teachers" maxlength="100" class="input" data-idx="${idx}" data-field="substitute" value="${esc(p.substitute || '')}" placeholder="พิมพ์/เลือกชื่อครูผู้สอนแทน" ${dis}></label>` : ''}

    <div class="mt-4">
      <div class="subhead"><span class="dot">1</span>จำนวนนักเรียน (คน)</div>
      <div class="grid grid-cols-4 gap-2">
        ${num('present', 'มาเรียน')}
        ${num('absent', 'ขาดเรียน')}
        ${num('sick', 'ลาป่วย')}
        ${num('leave', 'ลากิจ')}
      </div>
      <div class="mt-2 text-right"><span class="total-pill">รวมทั้งหมด <b id="ptotal-${idx}">0</b> คน</span></div>
    </div>

    <div class="mt-3">
      <div class="subhead"><span class="dot">2</span>รูปแบบการจัดการเรียนการสอน <span class="font-normal text-xs text-slate-500">(เลือกได้มากกว่า 1 แบบ)</span></div>
      <div class="grid grid-cols-3 gap-2" id="pmode-${idx}">${modes}</div>
    </div>

    <div class="mt-4">
      <div class="flex justify-between items-center">
        <div class="subhead"><span class="dot">3</span>รูปภาพประกอบ (${S.init.limits.onlineMin}–${S.init.limits.onlineMax} รูป)</div>
        <span id="pimgcount-${idx}" class="text-xs mb-2"></span>
      </div>
      <div id="pimgs-${idx}" class="img-grid"></div>
    </div>

    ${locked ? '' : `
    <div class="mt-4 pt-4 border-t border-dashed border-slate-200 flex justify-end">
      <button type="button" class="btn-save" data-save="${idx}">💾 บันทึกคาบนี้ไว้ก่อน</button>
    </div>`}
  </div>`;
}

/** v1.16 คาบที่นักเรียนไปทัศนศึกษา (ตามคิวรถ) — แสดงข้อมูลอย่างเดียว ไม่ต้องกรอก */
function tripCardHtml(p, idx) {
  const t = p.trip;
  return `
  <div class="card period-card trip-card p-4 sm:p-5 fade-in" id="pcard-${idx}" style="animation-delay:${idx * 60}ms">
    <div class="flex items-start gap-3">
      <div class="period-no"><small>คาบที่</small><b>${esc(p.period)}</b></div>
      <div class="min-w-0 flex-1">
        <div class="font-bold text-lg text-brand-900 leading-snug">${esc(p.subjectCode)}</div>
        <div class="text-sm text-slate-600 leading-snug">${esc(p.subjectName)}</div>
        <span class="badge blue mt-1">ชั้น ${esc(p.classRoom)}</span>
      </div>
      <div id="pbadge-${idx}" class="shrink-0"></div>
    </div>
    <div class="trip-banner mt-3">
      <div class="ti">🚌</div>
      <div class="min-w-0">
        <div class="tt">${esc(t.title)}</div>
        <div class="tdesc">ชั้น ${esc(t.room)} นักเรียนไปทัศนศึกษา <b>${esc(t.students)} คน</b>${t.province ? ` · จ.${esc(t.province)}` : ''}</div>
        <div class="tn">คาบนี้ไม่ต้องกรอกข้อมูล (จำนวนนักเรียน · รูปแบบ · รูปภาพ) · ${esc(t.ref)}</div>
      </div>
    </div>
  </div>`;
}

function renderPeriodImages(idx) {
  const p = S.online.periods[idx];
  const { onlineMin, onlineMax } = S.init.limits;
  const locked = isLocked();
  let html = p.images.map((im, i) =>
    imgTile(im.src, im.kind === 'new' ? 'ใหม่' : '', !locked, `data-del-img="${idx}:${i}"`)).join('');
  if (!locked && p.images.length < onlineMax) {
    html += `<div class="img-add" data-add-img="${idx}"><span class="text-2xl leading-none">＋</span>เพิ่มรูป</div>`;
  }
  $('#pimgs-' + idx).innerHTML = html;
  const n = p.images.length;
  const ok = n >= onlineMin && n <= onlineMax;
  $('#pimgcount-' + idx).innerHTML = `<span class="badge ${ok ? 'green' : 'amber'}">${n}/${onlineMax} รูป</span>`;
}

function updateTotal(idx) {
  const p = S.online.periods[idx];
  const t = ['present', 'absent', 'sick', 'leave'].reduce((s, k) => s + (parseInt(p[k], 10) || 0), 0);
  $('#ptotal-' + idx).textContent = t;
}

function markDirty(idx) {
  S.online.periods[idx].dirty = true;
  updateCardStatus(idx);
  updateProgress();
}

function updateCardStatus(idx) {
  const p = S.online.periods[idx];
  const card = $('#pcard-' + idx);
  card.classList.toggle('saved', p.saved && !p.dirty);
  card.classList.toggle('dirty', p.dirty);
  let badge;
  if (p.trip) badge = '<span class="badge sky">🚌 ไปทัศนศึกษา</span>';
  else if (isLocked()) badge = '<span class="badge blue">✔ ส่งแล้ว</span>';
  else if (p.dirty && p.saved) badge = '<span class="badge amber">✎ แก้ไขแล้ว ยังไม่บันทึก</span>';
  else if (p.dirty) badge = '<span class="badge amber">✎ ยังไม่บันทึก</span>';
  else if (p.saved) badge = '<span class="badge green">✔ กรอกแล้ว</span>';
  else badge = '<span class="badge gray">○ ยังไม่กรอก</span>';
  $('#pbadge-' + idx).innerHTML = badge;
}

function updateProgress() {
  const d = S.online;
  const total = d.periods.length;
  const saved = d.periods.filter(p => p.saved && !p.dirty).length;
  const pct = total ? Math.round(saved * 100 / total) : 0;
  $('#on-progress-text').textContent = `กรอกแล้ว ${saved}/${total} คาบ`;
  $('#on-progress-pct').textContent = pct + '%';
  $('#on-progress-bar').style.width = pct + '%';

  const locked = isLocked();
  $('#on-status-badge').innerHTML = locked
    ? '<span class="badge blue text-sm">📄 บันทึกสมบูรณ์แล้ว</span>'
    : (d.reportStatus === 'DRAFT' || saved > 0 ? '<span class="badge amber text-sm">📝 ร่าง (Draft)</span>' : '<span class="badge gray text-sm">ยังไม่เริ่มกรอก</span>');

  const box = $('#on-completed-box');
  if (locked) {
    box.classList.remove('hidden');
    box.innerHTML = `<div class="font-bold">รายงานวันนี้ส่งฉบับสมบูรณ์แล้ว (แก้ไขไม่ได้)</div>
      ${d.pdf ? `<div class="flex flex-wrap gap-2 mt-2">
        <a class="btn-sm blue" href="${esc(d.pdf.download)}" target="_blank" rel="noopener">⬇ ดาวน์โหลด PDF</a>
        <a class="btn-sm gray" href="${esc(d.pdf.view)}" target="_blank" rel="noopener">👁 เปิดดู PDF</a></div>` : ''}`;
    $('#on-submit-wrap').classList.toggle('hidden', !!d.pdf);
  } else {
    box.classList.add('hidden');
    $('#on-submit-wrap').classList.remove('hidden');
  }

  // แถบ "บันทึกทุกคาบ" (ติดล่างจอ) — แสดงเมื่อยังไม่ส่ง
  const dirty = d.periods.filter(p => p.dirty).length;
  $('#on-saveall-wrap').classList.toggle('hidden', locked || !total);
  $('#on-saveall').disabled = !dirty;
  $('#on-saveall').textContent = dirty ? `💾 บันทึกทุกคาบ (${dirty} คาบ)` : '💾 บันทึกทุกคาบ';
  $('#on-saveall-hint').textContent = dirty
    ? `มี ${dirty} คาบที่กรอก/แก้ไขแล้วยังไม่บันทึก · กดครั้งเดียวบันทึกทั้งหมด`
    : (saved === total ? 'บันทึกครบทุกคาบแล้ว' : 'กรอกข้อมูลทุกคาบด้านบน แล้วกดปุ่มนี้ครั้งเดียว');

  const btn = $('#on-submit');
  const ready = total > 0 && saved === total && !hasUnsaved();
  btn.disabled = !ready;
  btn.textContent = locked ? '📄 สร้างไฟล์ PDF อีกครั้ง' : '✅ ยืนยันส่งรายงานฉบับสมบูรณ์';
  $('#on-submit-hint').textContent = ready
    ? 'บันทึกครบทุกคาบแล้ว กดยืนยันเพื่อส่งรายงานและสร้างไฟล์ PDF'
    : `⚠ ต้องบันทึกให้ครบทุกคาบก่อน (เหลืออีก ${total - saved} คาบ) · กด "💾 บันทึกทุกคาบ" แล้วจึงยืนยันส่งได้`;
  $('#on-submit-hint').className = 'text-sm mb-3 font-semibold ' + (ready ? 'text-teal-700' : 'text-amber-700');
}

function validatePeriod(idx) {
  const p = S.online.periods[idx];
  const errs = [];
  const card = $('#pcard-' + idx);
  [['present', 'เข้าเรียน'], ['absent', 'ขาดเรียน'], ['sick', 'ลาป่วย'], ['leave', 'ลากิจ']].forEach(([k, label]) => {
    const v = String(p[k] == null ? '' : p[k]).trim();
    const ok = v !== '' && /^\d+$/.test(v);
    $(`[data-field="${k}"]`, card).classList.toggle('invalid', !ok);
    if (!ok) errs.push(`จำนวน${label} (ตัวเลข ≥ 0)`);
  });
  if (!p.modes.length) { errs.push('รูปแบบการจัดการเรียนการสอน (อย่างน้อย 1 แบบ)'); $('#pmode-' + idx).classList.add('invalid-group'); }
  const { onlineMin, onlineMax } = S.init.limits;
  if (p.images.length < onlineMin || p.images.length > onlineMax) errs.push(`รูปภาพประกอบ ${onlineMin}–${onlineMax} รูป (ตอนนี้ ${p.images.length} รูป)`);
  if (S.online.leaveSub && !String(p.substitute || '').trim()) { errs.push('ชื่อครูผู้สอนแทน'); $('[data-field="substitute"]', card).classList.add('invalid'); }
  return errs;
}

function periodPayload(p) {
  return {
    period: p.period,
    present: p.present, absent: p.absent, sick: p.sick, leave: p.leave,
    modes: p.modes,
    substitute: String(p.substitute || '').trim(),
    keepImages: p.images.filter(i => i.kind === 'existing').map(i => i.src),
    newImages: p.images.filter(i => i.kind === 'new').map(i => i.src),
    newHashes: p.images.filter(i => i.kind === 'new').map(i => i.dh || ''),
    newFine: p.images.filter(i => i.kind === 'new').map(i => i.fh || '')
  };
}

/** v1.13 บันทึกทุกคาบที่กรอก/แก้ไข ในครั้งเดียว (1 คำขอ · รูปอัปโหลดพร้อมกันที่ server) */
async function saveAll() {
  const d = S.online;
  if (!d || isLocked()) return;
  const idxs = d.periods.map((p, i) => (p.dirty ? i : -1)).filter(i => i > -1);
  if (!idxs.length) return toast.fire({ icon: 'info', title: 'ไม่มีข้อมูลใหม่ที่ต้องบันทึก' });
  const bad = idxs.map(i => ({ i, errs: validatePeriod(i) })).filter(x => x.errs.length);
  if (bad.length) {
    await alertWarn(`<div class="text-left">กรอกยังไม่ครบ ${bad.length} คาบ:${bad.map(b =>
      `<div class="mt-2 font-bold">คาบที่ ${esc(d.periods[b.i].period)}</div><ul class="list-disc pl-6">${b.errs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}
      <div class="mt-3 text-xs text-slate-500">ยังไม่มีคาบไหนถูกบันทึก · แก้ให้ครบแล้วกด "บันทึกทุกคาบ" อีกครั้ง</div></div>`);
    $('#pcard-' + bad[0].i).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const nImg = idxs.reduce((s, i) => s + d.periods[i].images.filter(x => x.kind === 'new').length, 0);
  try {
    const res = await apiAuthed(d.fullName, `กำลังบันทึก ${idxs.length} คาบ${nImg ? ` และอัปโหลดรูป ${nImg} รูป` : ''}...`, 'saveOnlineAll',
      t => [{ date: d.date, dept: $('#on-dept').value, fullName: d.fullName, token: t, periods: idxs.map(i => periodPayload(d.periods[i])) }]);
    res.periods.forEach(r => {
      const idx = d.periods.findIndex(p => String(p.period) === String(r.period));
      if (idx < 0) return;
      const p = d.periods[idx];
      p.images = r.images.map(u => ({ kind: 'existing', src: u }));
      p.saved = true;
      p.dirty = false;
      renderPeriodImages(idx);
      updateCardStatus(idx);
    });
    d.reportStatus = 'DRAFT';
    updateProgress();
    S.reportsLoaded = false;
    const allDone = d.periods.every(x => x.saved && !x.dirty);
    if (!allDone) {
      toast.fire({ icon: 'success', title: `บันทึก ${res.periods.length} คาบแล้ว (${res.savedCount}/${res.total})` });
      return;
    }
    const c = await Swal.fire({
      icon: 'success', title: `บันทึกครบทุกคาบแล้ว (${res.total} คาบ)`,
      html: `ส่งรายงานฉบับสมบูรณ์และสร้าง PDF เลยหรือไม่?<br><span class="text-sm text-red-600">หลังส่งแล้วจะแก้ไขข้อมูลไม่ได้</span>`,
      showCancelButton: true, confirmButtonText: '✅ ส่งรายงานเลย', cancelButtonText: 'ไว้ตรวจก่อน',
      confirmButtonColor: '#059669', reverseButtons: true
    });
    if (c.isConfirmed) submitOnline(true);
    else $('#on-submit-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) {
    alertError(e, 'บันทึกไม่สำเร็จ');
  }
}

async function savePeriod(idx) {
  const d = S.online;
  const p = d.periods[idx];
  const errs = validatePeriod(idx);
  if (errs.length) {
    return alertWarn(`<div class="text-left">คาบที่ ${esc(p.period)} กรุณากรอก:<ul class="list-disc pl-6 mt-2">${errs.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`);
  }
  const payload = Object.assign({ date: d.date, dept: $('#on-dept').value, fullName: d.fullName }, periodPayload(p));
  try {
    const res = await apiAuthed(d.fullName, `กำลังอัปโหลดรูปและบันทึกคาบที่ ${p.period}...`, 'saveOnlinePeriod',
      t => [Object.assign({}, payload, { token: t })]);
    p.images = res.images.map(u => ({ kind: 'existing', src: u }));
    p.saved = true;
    p.dirty = false;
    d.reportStatus = 'DRAFT';
    renderPeriodImages(idx);
    updateCardStatus(idx);
    updateProgress();
    S.reportsLoaded = false;
    const allDone = d.periods.every(x => x.saved && !x.dirty);
    toast.fire({ icon: 'success', title: `บันทึกคาบที่ ${p.period} แล้ว (${res.savedCount}/${res.total})` });
    if (allDone) {
      Swal.fire({
        icon: 'success', title: 'บันทึกครบทุกคาบแล้ว',
        text: 'กดปุ่ม "ยืนยันส่งรายงานฉบับสมบูรณ์" ด้านล่างเพื่อส่งรายงานและสร้าง PDF',
        confirmButtonText: 'ไปที่ปุ่มยืนยัน', confirmButtonColor: '#1d4ed8'
      }).then(() => $('#on-submit-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  } catch (e) {
    alertError(e, 'บันทึกไม่สำเร็จ');
  }
}

async function submitOnline(confirmed) {
  const d = S.online;
  if (!d) return;
  if (hasUnsaved()) return alertWarn('มีคาบที่แก้ไขแต่ยังไม่ได้บันทึก กรุณากด "💾 บันทึกทุกคาบ" ก่อน');
  const ok = confirmed === true ? { isConfirmed: true } : await Swal.fire({
    icon: 'question',
    title: 'ยืนยันส่งรายงานฉบับสมบูรณ์?',
    html: `${esc(d.fullName)}<br>${esc(d.dateLabel)} · ${d.periods.length} คาบ<br><span class="text-sm text-red-600">หลังยืนยันแล้วจะไม่สามารถแก้ไขข้อมูลได้</span>`,
    showCancelButton: true, confirmButtonText: 'ยืนยันส่ง', cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#059669', reverseButtons: true
  });
  if (!ok.isConfirmed) return;
  try {
    const res = await apiAuthed(d.fullName, 'กำลังส่งรายงานและสร้างไฟล์ PDF... (อาจใช้เวลา 10–30 วินาที)', 'submitOnlineReport',
      t => [d.date, d.fullName, t]);
    d.reportStatus = 'COMPLETED';
    d.pdf = res.pdf;
    S.reportsLoaded = false;
    renderOnline();
    showPdfSuccess('ส่งรายงานฉบับสมบูรณ์เรียบร้อย', res.pdf);
  } catch (e) {
    alertError(e, 'ส่งรายงานไม่สำเร็จ');
  }
}

function showPdfSuccess(title, pdf) {
  return Swal.fire({
    icon: 'success',
    title: title,
    html: `<p class="mb-4 text-slate-600">ระบบสร้างไฟล์ PDF เรียบร้อยแล้ว</p>
      <div class="flex flex-col sm:flex-row gap-2 justify-center">
        <a href="${esc(pdf.download)}" target="_blank" rel="noopener" class="btn-primary inline-block">⬇ ดาวน์โหลด PDF</a>
        <a href="${esc(pdf.view)}" target="_blank" rel="noopener" class="inline-block font-bold rounded-xl px-5 py-2.5 bg-slate-200 text-slate-700 hover:bg-slate-300">👁 เปิดดู PDF</a>
      </div>`,
    confirmButtonText: 'ปิด',
    confirmButtonColor: '#64748b'
  });
}

// =========================================================
// PAGE 2 : CHECK REPORTS
// =========================================================
function initCheckPage() {
  fillSelect($('#f-date'), dateOptions(), 'ทั้งหมด');
  fillSelect($('#f-dept'), S.init.departments, 'ทั้งหมด');
  fillSelect($('#f-teacher'), S.init.teachers.map(t => t.name), 'ทั้งหมด');
  $('#f-dept').addEventListener('change', () => {
    const dept = $('#f-dept').value;
    fillSelect($('#f-teacher'), dept ? teachersOf(dept) : S.init.teachers.map(t => t.name), 'ทั้งหมด');
    renderReports();
  });
  ['#f-date', '#f-teacher', '#f-status'].forEach(s => $(s).addEventListener('change', renderReports));
  $('#chk-refresh').addEventListener('click', () => loadReports(true));

  $('#chk-body').addEventListener('click', e => {
    const btn = e.target.closest('[data-continue]');
    if (!btn) return;
    const it = S.reports[Number(btn.dataset.continue)];
    continueOnline(it);
  });
}

async function loadReports(force) {
  if (S.reportsLoaded && !force) return renderReports();
  try {
    S.reports = await withLoading('กำลังโหลดรายการรายงาน...', () => api('getReportList'));
    S.reportsLoaded = true;
    renderReports();
  } catch (e) {
    alertError(e);
  }
}

function renderReports() {
  const f = {
    date: $('#f-date').value, dept: $('#f-dept').value,
    teacher: $('#f-teacher').value, status: $('#f-status').value
  };
  const rows = S.reports.map((it, i) => ({ it, i })).filter(({ it }) =>
    (!f.date || it.date === f.date) &&
    (!f.dept || it.department === f.dept) &&
    (!f.teacher || it.fullName === f.teacher) &&
    (!f.status || it.status === f.status));

  const done = rows.filter(r => r.it.status === 'COMPLETED').length;
  const stat = (icon, bg, color, n, label) => `
    <div class="stat fade-in">
      <span class="stat-icon" style="background:${bg}">${icon}</span>
      <div><div class="stat-num" style="color:${color}">${n}</div><div class="stat-lbl">${label}</div></div>
    </div>`;
  $('#chk-summary').innerHTML =
    stat('🗂️', '#e3e8fb', '#23399b', rows.length, 'รายงานทั้งหมด') +
    stat('✅', '#ccfbf1', '#0f766e', done, 'บันทึกสมบูรณ์') +
    stat('📝', '#fdf1cf', '#9a6700', rows.length - done, 'ร่าง / กำลังกรอก');

  $('#chk-empty').classList.toggle('hidden', rows.length > 0);
  $('#chk-body').innerHTML = rows.map(({ it, i }) => {
    let status, action;
    if (it.status === 'COMPLETED') {
      status = '<span class="badge green">✔ บันทึกสมบูรณ์แล้ว</span>';
      action = it.pdf
        ? `<div class="flex gap-1 justify-center">
             <a class="btn-sm blue" href="${esc(it.pdf.download)}" target="_blank" rel="noopener">⬇ ดาวน์โหลด PDF</a>
             <a class="btn-sm gray" href="${esc(it.pdf.view)}" target="_blank" rel="noopener" title="เปิดดู">👁</a>
           </div>`
        : `<button class="btn-sm amber" data-continue="${i}">สร้าง PDF</button>`;
    } else {
      const pct = it.total ? Math.round(it.savedCount * 100 / it.total) : 0;
      status = `<div class="flex flex-col items-center gap-1">
          <span class="badge amber">📝 ร่าง ${it.savedCount}/${it.total} คาบ</span>
          <div class="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden"><div class="h-full bg-amber-500" style="width:${pct}%"></div></div>
        </div>`;
      action = `<button class="btn-sm amber" data-continue="${i}">✎ กรอกต่อ</button>`;
    }
    return `<tr>
      <td class="td whitespace-nowrap">${esc(it.dateLabel)}</td>
      <td class="td">${esc(it.department)}</td>
      <td class="td whitespace-nowrap font-medium">${esc(it.fullName)}</td>
      <td class="td text-slate-500">${esc(it.detail)}</td>
      <td class="td text-center">${status}</td>
      <td class="td text-center">${action}</td>
    </tr>`;
  }).join('');
}

/** ปุ่ม "กรอกต่อ" → พากลับไปฟอร์ม (A) ของวันที่+ครูคนนั้น */
async function continueOnline(it) {
  switchPage('record');
  const dept = it.department || (S.init.teachers.find(t => t.name === it.fullName) || {}).dept || '';
  // เข้าสู่ระบบอยู่กับครูคนอื่น → ต้องออกก่อน
  if (AUTH && !sameName(AUTH.name, it.fullName) && currentToken(AUTH.name)) {
    if (hasUnsaved()) return alertWarn(`กำลังเข้าสู่ระบบในชื่อ ${esc(AUTH.name)} และมีข้อมูลที่ยังไม่บันทึก · กรุณาบันทึก หรือกด “เปลี่ยนผู้ใช้ / ออก” ก่อน`, 'เข้าสู่ระบบอยู่กับครูคนอื่น');
    clearAuth();
    showLoggedOut();
  }
  $('#on-dept').value = dept;
  fillSelect($('#on-teacher'), dept ? teachersOf(dept) : [], '-- เลือกชื่อครู --', it.fullName);
  if (!$('#on-teacher').value) {
    // ครูไม่อยู่ในรายการ (เช่นถูกย้ายกลุ่มสาระ) → เพิ่มชั่วคราว
    $('#on-teacher').insertAdjacentHTML('beforeend', `<option value="${esc(it.fullName)}" selected>${esc(it.fullName)}</option>`);
  }
  $('#on-teacher').disabled = false;
  if (!currentToken(it.fullName) && !(await ensureAuth(it.fullName))) return; // ขั้นที่ 1 ก่อนเสมอ
  showLoggedIn(false);
  $('#on-date').value = it.date;
  await loadOnline(it.date, it.fullName);
  $('#on-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// =========================================================
// PAGE 3 : TRACKING (ติดตามการส่ง)
// =========================================================
function initTrackPage() {
  fillSelect($('#t-dept'), S.init.departments, 'ทุกกลุ่มสาระ');
  ['#t-dept', '#t-sort', '#t-only-missing'].forEach(s => $(s).addEventListener('change', renderTracking));
  $('#t-search').addEventListener('input', renderTracking);
  $('#trk-refresh').addEventListener('click', () => loadTracking(true));
}

async function loadTracking(force) {
  if (S.track && !force) return renderTracking();
  try {
    S.track = await withLoading('กำลังสรุปสถานะการส่งของครูทุกคน...', () => api('getTrackingData'));
    renderTracking();
  } catch (e) {
    alertError(e);
  }
}

function trackStats(cells) {
  const st = { due: 0, done: 0, draft: 0, missing: 0 };
  cells.forEach(c => {
    if (c.s === 'DONE') { st.due++; st.done++; }
    else if (c.s === 'DRAFT') { st.due++; st.draft++; }
    else if (c.s === 'MISSING') { st.due++; st.missing++; }
  });
  st.rate = st.due ? Math.round(st.done * 100 / st.due) : null;
  return st;
}

function rateColor(rate) {
  if (rate == null) return '#8a93ad';
  return rate >= 90 ? '#0f766e' : rate >= 60 ? '#9a6700' : '#c2413a';
}

function trackCell(c, d) {
  const tip = d.label + (d.isHoliday ? ` · หยุด: ${d.holidayName}` : '');
  switch (c.s) {
    case 'DONE': return `<i class="trk done" title="${esc(tip)} · ส่งสมบูรณ์ ${c.total} คาบ">✓</i>`;
    case 'DRAFT': return `<i class="trk draft" title="${esc(tip)} · ร่าง กรอกแล้ว ${c.saved}/${c.total} คาบ">${c.saved}/${c.total}</i>`;
    case 'MISSING': return `<i class="trk missing" title="${esc(tip)} · ยังไม่ส่ง (${c.total} คาบ)">✕</i>`;
    case 'UPCOMING': return `<i class="trk upcoming" title="${esc(tip)} · ยังไม่ถึงวัน ${c.total} คาบ">${c.total}</i>`;
    case 'HOLIDAY': return `<i class="trk holiday" title="${esc(tip)}">หยุด</i>`;
    case 'LEAVE': return `<i class="trk leave" title="${esc(tip)} · ลา ไม่ต้องรายงาน">ลา</i>`;
    default: return `<i class="trk none" title="${esc(tip)} · ไม่มีคาบสอน">–</i>`;
  }
}

function renderTracking() {
  const T = S.track;
  if (!T) return;
  const dept = $('#t-dept').value;
  const q = $('#t-search').value.trim().replace(/\s/g, '');
  const onlyMissing = $('#t-only-missing').checked;
  const sort = $('#t-sort').value;

  const all = T.rows.map((r, i) => Object.assign({ i, st: trackStats(r.cells) }, r));

  // ----- dept bars (ทุกกลุ่มสาระ) -----
  const byDept = {};
  all.forEach(r => {
    const g = byDept[r.dept] = byDept[r.dept] || { due: 0, done: 0, draft: 0, missing: 0 };
    ['due', 'done', 'draft', 'missing'].forEach(k => { g[k] += r.st[k]; });
  });
  $('#trk-depts').innerHTML = Object.keys(byDept)
    .map(k => ({ k, g: byDept[k], rate: byDept[k].due ? byDept[k].done * 100 / byDept[k].due : null }))
    .sort((a, b) => (a.rate == null) - (b.rate == null) || (a.rate || 0) - (b.rate || 0))
    .map(({ k, g, rate }) => {
      const pct = v => g.due ? (v * 100 / g.due).toFixed(1) : 0;
      const r = rate == null ? null : Math.round(rate);
      return `<div class="dept-row">
        <span class="name" title="${esc(k)}">${esc(k)}</span>
        <span class="val" style="color:${rateColor(r)}">${r == null ? 'ยังไม่ถึงกำหนด' : r + '%'} <span class="text-xs text-slate-400 font-sans">(${g.done}/${g.due})</span></span>
        <div class="bar" title="ส่งแล้ว ${g.done} · ร่าง ${g.draft} · ยังไม่ส่ง ${g.missing}">
          <i style="width:${pct(g.done)}%;background:linear-gradient(90deg,#14b8a6,#22c55e)"></i>
          <i style="width:${pct(g.draft)}%;background:#f7c548"></i>
          <i style="width:${pct(g.missing)}%;background:#f2615a"></i>
        </div>
      </div>`;
    }).join('');

  // ----- filter rows -----
  let rows = all.filter(r =>
    (!dept || r.dept === dept) &&
    (!q || r.name.replace(/\s/g, '').includes(q)) &&
    (!onlyMissing || r.st.missing > 0 || r.st.draft > 0));
  if (sort === 'missing') rows.sort((a, b) => (b.st.missing - a.st.missing) || (b.st.draft - a.st.draft) || a.i - b.i);
  if (sort === 'rate') rows.sort((a, b) => ((a.st.rate == null ? 101 : a.st.rate) - (b.st.rate == null ? 101 : b.st.rate)) || a.i - b.i);

  // ----- summary (ตามตัวกรองกลุ่มสาระ) -----
  const scope = all.filter(r => !dept || r.dept === dept);
  const tot = scope.reduce((a, r) => { ['due', 'done', 'draft', 'missing'].forEach(k => { a[k] += r.st[k]; }); return a; }, { due: 0, done: 0, draft: 0, missing: 0 });
  const complete = scope.filter(r => r.st.due > 0 && r.st.done === r.st.due).length;
  const behind = scope.filter(r => r.st.missing > 0).length;
  const rateAll = tot.due ? Math.round(tot.done * 100 / tot.due) : null;
  const stat = (icon, bg, color, n, label) => `
    <div class="stat fade-in">
      <span class="stat-icon" style="background:${bg}">${icon}</span>
      <div><div class="stat-num" style="color:${color}">${n}</div><div class="stat-lbl">${label}</div></div>
    </div>`;
  $('#trk-summary').innerHTML =
    stat('📈', '#e3e8fb', rateColor(rateAll), rateAll == null ? '–' : rateAll + '%', `อัตราส่ง${dept ? ' · ' + esc(dept) : 'ทั้งโรงเรียน'}`) +
    stat('✅', '#ccfbf1', '#0f766e', complete, `ครูส่งครบ (จาก ${scope.length} คน)`) +
    stat('⏰', '#fde4e2', '#c2413a', behind, `ครูที่ยังค้างส่ง (${tot.missing} วัน-คน)`) +
    stat('📝', '#fdf1cf', '#9a6700', tot.draft, 'รายงานที่กรอกค้าง (ร่าง)');

  const [ty, tm, td] = T.today.split('-').map(Number);
  $('#trk-today').textContent = `ข้อมูล ณ วันที่ ${td}/${tm}/${ty + 543} · ช่องสีแดง = ถึงกำหนดแล้วแต่ยังไม่ส่ง · ชี้ที่ช่องเพื่อดูรายละเอียด`;

  // ----- matrix -----
  $('#trk-head').innerHTML = `<tr>
    <th class="sticky-col">ชื่อครู</th>
    ${T.dates.map(d => `<th class="${d.value === T.today ? 'today' : ''}${d.isHoliday ? ' hol' : ''}" title="${esc(d.label)}${d.isHoliday ? ' · ' + esc(d.holidayName) : ''}">${esc(d.shortLabel)}</th>`).join('')}
    <th>อัตราส่ง</th></tr>`;
  $('#trk-empty').classList.toggle('hidden', rows.length > 0);
  $('#trk-body').innerHTML = rows.map(r => `<tr>
      <td class="sticky-col">
        <div class="font-semibold text-[.85rem] leading-tight truncate" title="${esc(r.name)}">${esc(r.name)}</div>
        <div class="text-[.7rem] text-slate-400 truncate">${esc(r.dept)}${r.sub ? ' · <span class="text-violet-600">มีครูสอนแทน</span>' : ''}</div>
      </td>
      ${r.cells.map((c, j) => `<td class="c">${trackCell(c, T.dates[j])}</td>`).join('')}
      <td class="rate" style="color:${rateColor(r.st.rate)}">${r.st.rate == null ? '–' : r.st.rate + '%'}</td>
    </tr>`).join('');
}

// =========================================================
// BOOT
// =========================================================
document.addEventListener('DOMContentLoaded', async () => {
  // ใช้ตราโรงเรียนจาก header ซ้ำในส่วนอื่น (ไม่ต้องฝัง base64 หลายรอบ)
  const logoSrc = $('#school-logo') ? $('#school-logo').src : '';
  $$('img[data-logo]').forEach(img => { if (logoSrc) img.src = logoSrc; else img.remove(); });

  $$('.nav-btn').forEach(b => b.addEventListener('click', () => switchPage(b.dataset.nav)));

  window.addEventListener('beforeunload', e => {
    if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; }
  });

  // แถบแจ้งเตือนเมื่อเน็ตหลุด (มือถือสลับ Wi-Fi/4G บ่อย)
  const netBar = document.createElement('div');
  netBar.className = 'offline-bar hidden';
  netBar.textContent = '📡 ไม่มีการเชื่อมต่ออินเทอร์เน็ต — ข้อมูลที่กรอกยังอยู่ รอเชื่อมต่อแล้วกดบันทึกอีกครั้ง';
  document.body.appendChild(netBar);
  const syncNet = () => netBar.classList.toggle('hidden', navigator.onLine !== false);
  window.addEventListener('online', syncNet);
  window.addEventListener('offline', syncNet);
  syncNet();

  try {
    S.init = await withLoading('กำลังเตรียมระบบ...', () => api('getInitData'));
    initOnlineForm();
    initCheckPage();
    initTrackPage();
    renderAuthPill();
  } catch (e) {
    Swal.fire({ icon: 'error', title: 'โหลดระบบไม่สำเร็จ', text: errMsg(e) + (HAS_GAS ? ' — กรุณารัน setupDatabase() ใน Apps Script ก่อน' : ''), confirmButtonText: 'ลองใหม่', allowOutsideClick: false })
      .then(() => location.reload());
  }
});
