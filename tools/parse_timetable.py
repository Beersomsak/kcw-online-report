import sys, glob, re, csv, os, json, collections, pymupdf
sys.stdout.reconfigure(encoding='utf-8')
SRC = sys.argv[1]; OUT = sys.argv[2]
DIG = {chr(0x158 + i): str(i) for i in range(10)}
GLY = {'É': '่', 'Ê': '้', 'Í': '์'}
def fix(t):
    t = ''.join(DIG.get(c, GLY.get(c, c)) for c in t)
    return t.replace('ํา', 'ำ')
DAYS = {'จันทร์': 'จันทร์', 'อังคาร': 'อังคาร', 'พุธ': 'พุธ', 'พฤหัสฯ': 'พฤหัสบดี', 'พฤหัส': 'พฤหัสบดี', 'พฤหัสบดี': 'พฤหัสบดี', 'ศุกร์': 'ศุกร์'}
CODE = re.compile(r'^[ก-ฮA-Za-z]{1,2}\d{5}$')
CLS = re.compile(r'^\d/\d+')
def dept_of(fn):
    m = re.match(r'(\d)\.ตารางสอน(.+?) \(', os.path.basename(fn))
    name = m.group(2)
    return {'ผู้บริหาร': 'ผู้บริหาร', 'วิทยาศาสตร์และเทคโนยี': 'วิทยาศาสตร์และเทคโนโลยี',
            'สังคมศึกษา': 'สังคมศึกษา ศาสนาและวัฒนธรรม'}.get(name, name)

teachers, tt, warn = [], [], []
for f in sorted(glob.glob(os.path.join(SRC, '*.pdf'))):
    if 'คิวรถ' in f: continue
    dept = dept_of(f)
    for pno, page in enumerate(pymupdf.open(f)):
        W = [(w[0], w[1], w[2], w[3], fix(w[4])) for w in page.get_text('words')]
        heads = sorted([w for w in W if w[4].startswith('ชื่อ-สกุล')], key=lambda w: w[1])
        for hi, h in enumerate(heads):
            y0 = h[1]; y1 = heads[hi + 1][1] - 60 if hi + 1 < len(heads) else page.rect.height
            line = sorted([w for w in W if abs(w[1] - h[1]) < 3 and w[0] >= h[0]], key=lambda w: w[0])
            toks = [w[4] for w in line]
            tid = toks[1] if len(toks) > 1 and toks[1].isdigit() else ''
            stop = next((i for i, t in enumerate(toks) if t.startswith('จำนวนคาบ')), len(toks))
            name = ' '.join(toks[2 if tid else 1:stop]).strip()
            nper = toks[stop + 1] if stop + 1 < len(toks) else ''
            B = [w for w in W if y0 < w[1] < y1]
            prep = [w for w in B if w[4] == 'เตรียม']
            if not prep: warn.append(f'{f} p{pno+1} {name}: no header'); continue
            py = prep[0][1]
            cols = {int(w[4]): (w[0] + w[2]) / 2 for w in B if abs(w[1] - py) < 3 and re.fullmatch(r'[1-9]', w[4])}
            if len(cols) < 8: warn.append(f'{name}: cols {sorted(cols)}')
            colw = (max(cols.values()) - min(cols.values())) / (max(cols) - min(cols))
            days = [(DAYS[w[4]], (w[1] + w[3]) / 2) for w in B if w[4] in DAYS and w[0] < min(cols.values())]
            teachers.append({'id': tid, 'dept': dept, 'name': name, 'nper': nper, 'file': os.path.basename(f), 'page': pno + 1})
            for w in B:
                if not CODE.match(w[4]) or w[1] < py + 10: continue
                cx = (w[0] + w[2]) / 2
                under = sorted([v for v in B if 2 < v[1] - w[1] < 30 and abs((v[0] + v[2]) / 2 - cx) < colw * 0.45], key=lambda v: v[1])
                cl = next((v[4] for v in under if CLS.match(v[4])), '')
                day = min(days, key=lambda d: abs(d[1] - (w[1] + w[3]) / 2))[0]
                ranked = sorted(cols.items(), key=lambda kv: abs(kv[1] - cx))
                per = [ranked[0][0]]
                if abs(ranked[0][1] - cx) > colw * 0.3:   # merged cell → spans 2 periods
                    per = sorted([ranked[0][0], ranked[1][0]])
                    warn.append(f'merged {name} {day} {w[4]} {cl} periods {per}')
                if not cl: warn.append(f'no class {name} {day} {w[4]}')
                for p in per:
                    tt.append({'name': name, 'day': day, 'period': p, 'code': w[4], 'cls': cl})

GROUP = {'ท': 'ภาษาไทย', 'ค': 'คณิตศาสตร์', 'ว': 'วิทยาศาสตร์และเทคโนโลยี', 'ส': 'สังคมศึกษา', 'พ': 'สุขศึกษาและพลศึกษา',
         'ศ': 'ศิลปะ', 'ง': 'การงานอาชีพ', 'อ': 'ภาษาอังกฤษ', 'จ': 'ภาษาจีน', 'ญ': 'ภาษาญี่ปุ่น', 'ก': 'กิจกรรมพัฒนาผู้เรียน', 'I': 'IS'}
def subj(code):
    m = re.match(r'^([^\d]+)(\d)(\d)(\d)', code)
    g = GROUP.get(m.group(1), m.group(1))
    kind = {'1': 'พื้นฐาน', '2': 'เพิ่มเติม'}.get(m.group(4), '')
    return f'{g} ({kind})' if kind else g
DORDER = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']
# dedupe
seen = set(); rows = []
for r in tt:
    k = (r['name'], r['day'], r['period'])
    if k in seen: warn.append(f'dup slot {k} {r["code"]}'); continue
    seen.add(k); rows.append(r)
rows.sort(key=lambda r: (r['name'], DORDER.index(r['day']), r['period']))
def cls_label(c): return 'ม.' + c if c else ''
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'Teachers.csv'), 'w', newline='', encoding='utf-8') as fp:
    w = csv.writer(fp); w.writerow(['Teacher_ID', 'Department', 'Full_Name'])
    for t in teachers: w.writerow([t['id'], t['dept'], t['name']])
with open(os.path.join(OUT, 'Timetable.csv'), 'w', newline='', encoding='utf-8') as fp:
    w = csv.writer(fp); w.writerow(['Full_Name', 'Day_Of_Week', 'Period', 'Subject_Code', 'Subject_Name', 'Class_Room'])
    for r in rows: w.writerow([r['name'], r['day'], r['period'], r['code'], subj(r['code']), cls_label(r['cls'])])
cls = sorted({r['cls'] for r in rows if r['cls']}, key=lambda c: (int(c.split('/')[0]), int(re.match(r'\d+', c.split('/')[1]).group())))
with open(os.path.join(OUT, 'Classrooms.csv'), 'w', newline='', encoding='utf-8') as fp:
    w = csv.writer(fp); w.writerow(['Grade_Level', 'Room'])
    for c in cls: g, rm = c.split('/', 1); w.writerow(['ม.' + g, rm])
# report
names = collections.Counter(t['name'] for t in teachers)
print('teachers', len(teachers), 'dup names', [n for n, c in names.items() if c > 1])
print('timetable rows', len(rows), 'classrooms', len(cls))
per_t = collections.Counter(r['name'] for r in rows)
print('no-teaching teachers', [t['name'] for t in teachers if not per_t[t['name']]])
print('depts', collections.Counter(t['dept'] for t in teachers))
print('warnings', len(warn)); print('\n'.join(warn[:60]))
print('codes', sorted({r['code'][:1] for r in rows}), 'cls sample', cls[:5], cls[-5:])
