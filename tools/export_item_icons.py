"""장비 아이콘(V1.51 편성 불러오기 창용): 원작 표 Table_ItemEquip 의 ImgName 그림을 아틀라스에서 잘라 ui/items/ 에 넣고,
장비 키 → 그림 이름을 ui/items.json 으로 남긴다. 사용: python tools/export_item_icons.py"""
import io, os, re, json, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import project_path
from PIL import Image
PROJ = project_path.resolve(None)
d = json.load(open(os.path.join(PROJ, 'Assets', 'LastOneTable', 'LoJson.js.bytes'), encoding='utf-8-sig'))
rows = d['Table_ItemEquip']
rows = rows.values() if isinstance(rows, dict) else rows
keymap = {}
for r in rows:
    k = r.get('Key') or r.get('key'); n = r.get('ImgName')
    if k and n: keymap[k] = n
need = set(keymap.values())
OUT = os.path.join(HERE, '..', 'ui', 'items'); os.makedirs(OUT, exist_ok=True)
atlas_dir = os.path.join(PROJ, 'Assets', 'AssetBundleResource', 'Atlas')
metas = {}
for f in os.listdir(atlas_dir):
    if f.endswith('.meta'):
        m = re.search(r'guid: ([0-9a-f]+)', io.open(os.path.join(atlas_dir, f), encoding='utf-8', errors='replace').read())
        if m: metas[m.group(1)] = f[:-5]
got = set()
for name in os.listdir(atlas_dir):
    if not name.endswith(('.prefab', '.asset')): continue
    s = io.open(os.path.join(atlas_dir, name), encoding='utf-8', errors='replace').read()
    mat = re.search(r'material: \{fileID: \d+, guid: ([0-9a-f]+)', s)
    if not mat or mat.group(1) not in metas: continue
    ms = io.open(os.path.join(atlas_dir, metas[mat.group(1)]), encoding='utf-8', errors='replace').read()
    tg = re.search(r'm_Texture: \{fileID: 2800000, guid: ([0-9a-f]+)', ms)
    if not tg or tg.group(1) not in metas: continue
    png = os.path.join(atlas_dir, metas[tg.group(1)]); im = None
    for m in re.finditer(r'- name: (.*)\n\s*x: (\d+)\n\s*y: (\d+)\n\s*width: (\d+)\n\s*height: (\d+)', s):
        nm = m.group(1).strip()
        if nm not in need or nm in got: continue
        if im is None: im = Image.open(png).convert('RGBA')
        x, y, w, h = map(int, m.groups()[1:])
        if x + w > im.width or y + h > im.height: continue
        im.crop((x, y, x + w, y + h)).save(os.path.join(OUT, nm.replace(' ', '_') + '.png')); got.add(nm)
json.dump({k: v.replace(' ', '_') for k, v in keymap.items() if v in got}, io.open(os.path.join(HERE, '..', 'ui', 'items.json'), 'w', encoding='utf-8'))
print('items', len(keymap), 'icons', len(got), 'missing', len(need - got), sorted(need - got)[:10])
