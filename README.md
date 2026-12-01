# ระบบรายงานการจัดการเรียนการสอนออนไลน์ · โรงเรียนกุดชุมวิทยาคม

ระบบรายงานการสอนออนไลน์และการนำนักเรียนไปทัศนศึกษา ระหว่างวันที่ 9–21 ธันวาคม 2569

- **หน้าเว็บ** (`docs/`) โฮสต์บน GitHub Pages — เปิดได้ทุกอุปกรณ์: Android, iPhone, iPad, Windows, Mac
- **Backend** Google Apps Script (`*.gs`) + Google Sheets (ฐานข้อมูล) + Google Drive (รูป/PDF)

## เริ่มใช้งาน

ดูขั้นตอนเต็มใน [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)

1. สร้าง Google Sheet → Extensions → Apps Script → วางไฟล์ `*.gs` และ `*.html` (ยกเว้นโฟลเดอร์ `docs/`, `tools/`)
2. รัน `setupDatabase` → Deploy เป็น Web App (Execute as: Me · Who has access: **Anyone**)
3. ใส่ Web App URL ใน [`docs/config.js`](docs/config.js)
4. Settings → Pages → Branch `main` / Folder `/docs`

## พัฒนาต่อ

แก้ไฟล์ `Index.html`, `Stylesheet.html`, `JavaScript.html`, `Admin.html` แล้วสร้างหน้าเว็บใหม่:

```bash
pip install pillow
python tools/build_web.py
```

## ความเป็นส่วนตัว

repo นี้ **ไม่มี** ข้อมูลครู ตารางสอน หรือรายงาน — ข้อมูลทั้งหมดอยู่ใน Google Sheet ของโรงเรียน
ห้าม commit โฟลเดอร์ `data/` (อยู่ใน `.gitignore` แล้ว)
