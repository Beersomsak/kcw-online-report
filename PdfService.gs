/**
 * PdfService.gs : สร้างไฟล์ PDF (HTML → PDF) และจัดการโฟลเดอร์ Google Drive
 */

const FONT_SOURCES = {
  Regular: 'https://raw.githubusercontent.com/google/fonts/main/ofl/sarabun/Sarabun-Regular.ttf',
  Bold: 'https://raw.githubusercontent.com/google/fonts/main/ofl/sarabun/Sarabun-Bold.ttf'
};

/** สร้าง PDF รายงานการสอนออนไลน์ (data มาจาก getOnlineReportData) → คืน Drive File */
function createOnlinePdf_(data) {
  const totals = { present: 0, absent: 0, sick: 0, leave: 0, all: 0 };
  const periods = data.periods.map(function (p) {
    const c = {
      present: Number(p.present) || 0, absent: Number(p.absent) || 0,
      sick: Number(p.sick) || 0, leave: Number(p.leave) || 0
    };
    c.all = c.present + c.absent + c.sick + c.leave;
    Object.keys(totals).forEach(function (k) { totals[k] += c[k]; });
    return {
      period: p.period, subjectCode: p.subjectCode, subjectName: p.subjectName,
      classRoom: p.classRoom, mode: p.mode, counts: c,
      modeClass: { 'On Line': 'm-online', 'On Hand': 'm-hand', 'On Demand': 'm-demand' }[p.mode] || 'm-online',
      images: p.images.map(imageDataUri_).filter(String)
    };
  });

  const t = HtmlService.createTemplateFromFile('PdfTemplate_Online');
  t.d = {
    school: SCHOOL_NAME,
    periodLabel: REPORT_PERIOD_LABEL,
    reportId: data.reportId,
    dateLabel: data.dateLabel,
    department: data.department,
    fullName: data.fullName,
    periods: periods,
    totals: totals,
    presentPct: totals.all ? (totals.present * 100 / totals.all).toFixed(1) : '0.0',
    signerName: PDF_SIGNER_NAME,
    signerTitle: PDF_SIGNER_TITLE,
    generatedAt: thaiDateTimeNow_(),
    fontCss: getSarabunFontCss_(),
    logo: getLogoDataUri_()
  };
  const fileName = 'รายงานสอนออนไลน์_' + data.date + '_' + safeName_(data.fullName) + '.pdf';
  return savePdf_(t.evaluate().getContent(), fileName, ['PDF', 'Online']);
}

/** สร้าง PDF รายงานทัศนศึกษา → คืน Drive File */
function createFieldTripPdf_(record, locations) {
  const t = HtmlService.createTemplateFromFile('PdfTemplate_FieldTrip');
  t.d = {
    school: SCHOOL_NAME,
    periodLabel: REPORT_PERIOD_LABEL,
    reportId: record.Report_ID,
    dateLabel: thaiDateLabel_(record.Report_Date),
    department: record.Department,
    fullName: record.Full_Name,
    classLabel: record.Grade_Level + '/' + record.Room,
    studentCount: record.Student_Count,
    locations: locations.map(function (l) {
      return { name: l.name, images: l.images.map(imageDataUri_).filter(String) };
    }),
    generatedAt: thaiDateTimeNow_(),
    fontCss: getSarabunFontCss_(),
    logo: getLogoDataUri_()
  };
  const fileName = 'รายงานทัศนศึกษา_' + record.Report_Date + '_' + safeName_(record.Full_Name) +
    '_' + record.Report_ID + '.pdf';
  return savePdf_(t.evaluate().getContent(), fileName, ['PDF', 'FieldTrip']);
}

/** สร้าง PDF สรุปรายวันสำหรับผู้บริหาร (sum มาจาก buildDailySummary_) → คืน Drive File */
function createDailySummaryPdf_(sum) {
  const t = HtmlService.createTemplateFromFile('PdfTemplate_Daily');
  const pct = function (a, b) { return b ? (a * 100 / b).toFixed(1) : '0.0'; };
  const stu = sum.totals.present + sum.totals.absent + sum.totals.sick + sum.totals.leave;
  t.d = {
    school: SCHOOL_NAME,
    periodLabel: REPORT_PERIOD_LABEL,
    s: sum,
    students: stu,
    presentPct: pct(sum.totals.present, stu),
    submitPct: pct(sum.totals.done, sum.totals.teachers),
    pct: pct,
    generatedAt: thaiDateTimeNow_(),
    fontCss: getSarabunFontCss_(),
    logo: getLogoDataUri_()
  };
  return savePdf_(t.evaluate().getContent(), 'สรุปรายวัน_' + sum.date + '.pdf', ['PDF', 'Daily']);
}

/** แปลง HTML → PDF แล้วบันทึกลงโฟลเดอร์ (ไฟล์ชื่อซ้ำจะถูกย้ายไปถังขยะ) */
function savePdf_(html, fileName, folderPath) {
  const pdfBlob = Utilities.newBlob(html, MimeType.HTML, 'report.html')
    .getAs(MimeType.PDF)
    .setName(fileName);
  const folder = getFolderPath_(folderPath);
  const old = folder.getFilesByName(fileName);
  while (old.hasNext()) {
    try { old.next().setTrashed(true); } catch (e) { /* ignore */ }
  }
  const file = folder.createFile(pdfBlob);
  shareAnyone_(file);
  return file;
}

/** โหลดรูปจาก Drive แล้วแปลงเป็น data URI (ฝังในเอกสาร PDF ได้แน่นอน ไม่ต้องพึ่งลิงก์สาธารณะ) */
function imageDataUri_(url) {
  const id = extractDriveId_(url);
  if (!id) return '';
  try {
    const blob = DriveApp.getFileById(id).getBlob();
    return 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (e) {
    Logger.log('imageDataUri_ error ' + id + ': ' + e);
    return '';
  }
}

/**
 * CSS @font-face ของ Sarabun แบบฝังในไฟล์ (base64)
 * ดาวน์โหลดครั้งแรกจาก GitHub google/fonts แล้วเก็บไว้ในโฟลเดอร์ Fonts ของระบบ
 * ถ้าล้มเหลว คืนค่าว่าง → PDF ใช้ฟอนต์ไทยสำรองของระบบแทน
 */
function getSarabunFontCss_() {
  const props = PropertiesService.getScriptProperties();
  let css = '';
  Object.keys(FONT_SOURCES).forEach(function (w) {
    try {
      const key = 'FONT_SARABUN_' + w.toUpperCase();
      let blob = null;
      const id = props.getProperty(key);
      if (id) {
        try { blob = DriveApp.getFileById(id).getBlob(); } catch (e) { blob = null; }
      }
      if (!blob) {
        const res = UrlFetchApp.fetch(FONT_SOURCES[w], { muteHttpExceptions: true });
        if (res.getResponseCode() !== 200) return;
        const file = getFolderPath_(['Fonts']).createFile(res.getBlob().setName('Sarabun-' + w + '.ttf'));
        props.setProperty(key, file.getId());
        blob = file.getBlob();
      }
      css += "@font-face{font-family:'Sarabun';font-style:normal;font-weight:" + (w === 'Bold' ? 700 : 400) +
        ";src:url(data:font/truetype;base64," + Utilities.base64Encode(blob.getBytes()) + ") format('truetype');}\n";
    } catch (e) {
      Logger.log('font load error: ' + e);
    }
  });
  return css;
}

/** ตราโรงเรียน (data URI) จากไฟล์ Logo.html */
function getLogoDataUri_() {
  try {
    const s = HtmlService.createHtmlOutputFromFile('Logo').getContent().trim();
    return /^data:image\//.test(s) ? s : '';
  } catch (e) {
    return '';
  }
}

function thaiDateTimeNow_() {
  const d = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return thaiDateLabel_(d) + ' เวลา ' + Utilities.formatDate(new Date(), TZ, 'HH:mm') + ' น.';
}

/** รันทดสอบใน Editor: สร้าง PDF ตัวอย่างจากรายงานแรกที่มี (ใช้ตรวจหน้าตาเอกสาร) */
function testGeneratePdf() {
  const rows = readObjects_(SHEET.ONLINE);
  if (!rows.length) throw new Error('ยังไม่มีข้อมูลใน Online_Reports');
  const data = buildOnlineReportData_(rows[0].Report_Date, rows[0].Full_Name);
  const file = createOnlinePdf_(data);
  Logger.log(file.getUrl());
}
