# Usage (from folder "คาบสอน 2-69"): python ../gas/tools/apply_subject_names.py . ../gas/data/Timetable.csv ../gas/data/Teachers.csv ../gas/data
# Requires: pip install openpyxl
import sys, glob, re, csv, os, collections, openpyxl
sys.stdout.reconfigure(encoding='utf-8')
XDIR, TT, TEACH, OUT = sys.argv[1:5]
CODE = re.compile(r'^[ก-ฮA-Za-z]{1,2}\d{5}$')
PREFIX = re.compile(r'^(ว่าที่\s*ร(้อย)?\.?\s*ต(รี)?\.?\s*(หญิง)?|นางสาว|น\.ส\.|นส\.|นาย|นาง|ดร\.|mr\.?|mrs\.?|ms\.?|miss)\s*', re.I)
def clean(s): return re.sub(r'\s+', ' ', str(s or '').replace('เเ', 'แ').replace('ํา', 'ำ')).strip()
def nice(n):
    n = clean(n).replace('นาฎ', 'นาฏ').replace('ทัศน์ศิลป์', 'ทัศนศิลป์')
    n = re.sub(r'(?<=[ก-๎])(\d+)(?=\s*(\(|$))', lambda m: ' ' + m.group(1), n)
    n = re.sub(r'(\d)\(', lambda m: m.group(1) + ' (', n)
    return n
def nkey(s):
    s = clean(s); s = re.sub(r'ห้อง\s*\d+', '', s); s = re.sub(r'\d+', '', s)
    s = s.replace('ำ', 'ํา').replace('ฎ', 'ฏ')
    s = re.sub('ํ', '', s); s = re.sub(r'^ครู', '', s.strip())
    prev = None
    while prev != s: prev = s; s = PREFIX.sub('', s.strip())
    return re.sub(r'\s', '', s)
def first(s):
    s = clean(s); s = re.sub(r'ห้อง\s*\d+|\d+', '', s)
    prev = None
    while prev != s: prev = s; s = PREFIX.sub('', s.strip())
    return nkey(s.split(' ')[0]) if s else ''
def ccode(v):
    s = clean(v).replace(' ', '')
    return s.upper() if re.match(r'^[A-Za-z]', s) else s

catalog = collections.defaultdict(collections.Counter)   # code -> names
official = collections.defaultdict(collections.Counter)  # from รายวิชาที่เปิด only
assign = collections.defaultdict(dict)                   # nkey(teacher) -> {code: name}
assign_cls = collections.defaultdict(dict)
raw_names = {}
for f in sorted(glob.glob(os.path.join(XDIR, '*.xlsx'))):
    wb = openpyxl.load_workbook(f, data_only=True, read_only=True)
    for ws in wb.worksheets:
        t = ws.title.strip()
        if t.startswith('รายวิชาที่เปิด'):
            hdr = None
            for row in ws.iter_rows(values_only=True):
                vals = [clean(v) for v in row]
                if hdr is None:
                    if 'รหัสวิชา' in vals: hdr = vals; ic = vals.index('รหัสวิชา'); iname = vals.index('รายวิชาที่เปิด')
                    continue
                if len(vals) > max(ic, iname) and CODE.match(ccode(vals[ic])) and vals[iname]:
                    catalog[ccode(vals[ic])][nice(vals[iname])] += 1; official[ccode(vals[ic])][nice(vals[iname])] += 1
        elif t in ('คาบสอนกลุ่มสาระ', 'คาบสอนIS2'):
            cur = None
            for row in ws.iter_rows(values_only=True):
                vals = [clean(v) for v in row]
                if len(vals) > 1 and re.fullmatch(r'\d+(\.0)?', vals[0]) and vals[1] and not CODE.match(ccode(vals[1])):
                    cur = nkey(vals[1]); raw_names[cur] = vals[1]
                if not cur: continue
                for i, v in enumerate(vals):
                    if CODE.match(ccode(v)):
                        nm = next((x for x in vals[i+1:] if x), '')
                        if nm and not re.fullmatch(r'[\d.]+', nm):
                            assign[cur].setdefault(ccode(v), nice(nm))
                            catalog[ccode(v)][nice(nm)] += 1
                            cl = vals[i+2] if len(vals) > i+2 else ''
                            assign_cls[cur][ccode(v)] = cl
                        break

teachers = {r['Full_Name']: r for r in csv.DictReader(open(TEACH, encoding='utf-8'))}
tkeys = {nkey(n): n for n in teachers}
matched = {}
firsts = collections.defaultdict(list)
for n in teachers: firsts[first(n)].append(n)
ALIAS = {'ใหม่': 'ครูสังคมใหม่'}
for k in assign:
    if k in tkeys: matched[tkeys[k]] = k; continue
    if k in ALIAS: matched[ALIAS[k]] = k; continue
    f = first(raw_names[k]); c = [n for n in firsts.get(f, []) if n not in matched]
    if len(c) == 1: matched[c[0]] = k; print('  fuzzy match:', raw_names[k], '->', c[0])
unmatched_x = [raw_names[k] for k in assign if k not in matched.values()]

rows = list(csv.DictReader(open(TT, encoding='utf-8')))
stats = collections.Counter(); issues = []
for r in rows:
    code, tname = r['Subject_Code'], r['Full_Name']
    k = matched.get(tname)
    nm = assign[k].get(code) if k else None
    if nm and official.get(code): nm = official[code].most_common(1)[0][0]
    if nm: stats['ครู+รหัส ตรงคำสั่ง'] += 1
    elif catalog.get(code):
        nm = (official.get(code) or catalog[code]).most_common(1)[0][0]; stats['ใช้ชื่อจากรายวิชาที่เปิด (รหัสไม่อยู่ในคำสั่งของครูคนนี้)'] += 1
        issues.append((tname, code, nm, 'รหัสนี้ไม่อยู่ในคำสั่งสอนของครู' + ('' if k else ' (ไม่พบชื่อครูในไฟล์ Excel)')))
    elif k and [c for c in assign[k] if c[:-1] == code[:-1]]:
        alt = [c for c in assign[k] if c[:-1] == code[:-1]][0]
        nm = (official.get(alt) or catalog[alt]).most_common(1)[0][0]
        stats['รหัสต่างหลักสุดท้าย ใช้ชื่อจากรหัสในคำสั่งของครู'] += 1
        issues.append((tname, code, nm, 'ไม่พบรหัสนี้ในไฟล์ Excel ใช้ชื่อจากรหัส ' + alt + ' ในคำสั่งของครู'))
    else:
        stats['ไม่พบรหัสในไฟล์ Excel (คงชื่อเดิม)'] += 1
        issues.append((tname, code, r['Subject_Name'], 'ไม่พบรหัสวิชาในไฟล์ Excel'))
        continue
    r['Subject_Name'] = nm

# ===== กฎของโรงเรียน (ฝ่ายวิชาการยืนยัน 1 ธ.ค. 2569) =====
# 1) รหัสวิชายึดตามตารางสอน (PDF) ชื่อวิชายึดตาม Excel  → ทำแล้วด้านบน
# 2) ค21102: ครูคณิตศาสตร์ 5 คนสอนแทนครูเจ้าของวิชาที่ลา → คงไว้ ใส่หมายเหตุ
# 3) ศ22103 นาฏศิลป์ 2: ให้ครูนาฏศิลป์ใหม่สอนทุกห้อง (ยังไม่ระบุชื่อ)
# 4) ผู้บริหารไม่ต้องมีในระบบ
EXCLUDE_DEPTS = {'ผู้บริหาร'}
REASSIGN = {'ศ22103': 'นาฏศิลป์ใหม่'}
KNOWN_NOTES = {'ค21102': 'สอนแทนครูเจ้าของวิชาที่ลา ตลอดช่วงลา — ถูกต้องตามที่ฝ่ายวิชาการกำหนด'}
excluded = {n for n, t in teachers.items() if clean(t.get('Department')) in EXCLUDE_DEPTS}
before = len(rows)
rows = [r for r in rows if r['Full_Name'] not in excluded]
stats['ตัดคาบของผู้บริหารออก'] = before - len(rows)
moved = collections.Counter()
for r in rows:
    tgt = REASSIGN.get(r['Subject_Code'])
    if tgt and r['Full_Name'] != tgt:
        moved[r['Full_Name']] += 1
        r['Full_Name'] = tgt
stats['ย้ายคาบ ศ22103 ไปครูนาฏศิลป์ใหม่'] = sum(moved.values())
uniq, seen_rows = [], set()
for r in rows:
    key = (r['Full_Name'], r['Day_Of_Week'], r['Period'], r['Subject_Code'], r['Class_Room'])
    if key in seen_rows: continue
    seen_rows.add(key); uniq.append(r)
stats['ลบแถวซ้ำ (ครู/วัน/คาบ/ห้องเดียวกัน)'] = len(rows) - len(uniq)
rows = uniq
slot = collections.defaultdict(list)
for r in rows: slot[(r['Full_Name'], r['Day_Of_Week'], r['Period'])].append(r)
conflicts = {k: v for k, v in slot.items() if len(v) > 1}
issues = [i for i in issues if i[0] not in excluded and i[1] not in REASSIGN]
issues = [(t, c, n, KNOWN_NOTES.get(c, note)) for t, c, n, note in issues]
for (t, d, p), v in sorted(conflicts.items()):
    issues.append((t, ' / '.join(x['Subject_Code'] for x in v), ' / '.join(x['Class_Room'] for x in v),
                   f'คาบชน: วัน{d} คาบ {p} มี {len(v)} ห้องพร้อมกัน'))
order = {'จันทร์': 1, 'อังคาร': 2, 'พุธ': 3, 'พฤหัสบดี': 4, 'ศุกร์': 5}
rows.sort(key=lambda r: (r['Full_Name'], order.get(r['Day_Of_Week'], 9), int(r['Period']) if str(r['Period']).isdigit() else 99))
with open(os.path.join(OUT, 'Teachers.csv'), 'w', newline='', encoding='utf-8') as fp:
    tw = csv.DictWriter(fp, fieldnames=list(next(iter(teachers.values())).keys())); tw.writeheader()
    tw.writerows(t for n, t in teachers.items() if n not in excluded)
print('moved ศ22103 from:', dict(moved), '| excluded:', sorted(excluded), '| conflicts:', len(conflicts))
with open(os.path.join(OUT, 'Timetable.csv'), 'w', newline='', encoding='utf-8') as fp:
    w = csv.DictWriter(fp, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
# dedupe issues per teacher+code
seen = set(); iss = []
for i in issues:
    if (i[0], i[1], i[3]) in seen: continue
    seen.add((i[0], i[1], i[3])); iss.append(i)
with open(os.path.join(OUT, 'Timetable_check.csv'), 'w', newline='', encoding='utf-8-sig') as fp:
    w = csv.writer(fp); w.writerow(['ชื่อครู', 'รหัสวิชาในตารางสอน', 'ชื่อวิชาที่ใช้', 'หมายเหตุ', 'รหัสวิชาในคำสั่งสอนของครู'])
    for t, c, n, note in iss:
        k = matched.get(t); w.writerow([t, c, n, note, ', '.join(f'{x} {y}' for x, y in assign[k].items()) if k else ''])
print('catalog codes', len(catalog), '| teachers in excel', len(assign), '| matched to Teachers.csv', len(matched), '/', len(teachers))
print('excel names not in Teachers.csv:', unmatched_x)
print('Teachers.csv not in excel:', [n for n in teachers if n not in matched])
for k, v in stats.items(): print(f'  {k}: {v}')
print('issue pairs', len(iss)); [print('  ', i[0], i[1], '|', i[3], '| ในคำสั่ง:', ', '.join(assign[matched[i[0]]].keys()) if i[0] in matched else '-') for i in iss]
conf = {c: dict(n) for c, n in catalog.items() if len(n) > 1}
print('codes with >1 name variants:', len(conf)); [print('  ', c, n) for c, n in list(conf.items())[:15]]
