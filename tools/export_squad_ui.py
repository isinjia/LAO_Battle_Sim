"""편성 화면 목업용: Panel_SquadInfo(스쿼드 편성 화면)와 그 안에 들어가는 칸 프리팹을 위젯 목록 JSON(ui/layout_squad.json)으로 내보낸다.
전투 화면 배치(layout_<너비>.json)는 건드리지 않는다. 빠진 스프라이트는 export_ui 와 같은 방식으로 아틀라스에서 잘라 넣는다.
사용: python tools/export_squad_ui.py
"""
import io, os, json, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import export_ui as E

PREFABS = {
    'squad': 'UI/Panel_SquadInfo.prefab',
    'squadslot': 'UI/object/UISquadSlot.prefab',
    'squadpreset': 'UI/object/UISquadPreset.prefab',
    # V1.51 코드 테스트: 전투원 누르면 뜨는 메뉴, 전투원 선택 창(편성), 그 안의 전투원 칸, 노란 버튼 원본
    'csel': 'UI/object/UISquadInfoCreatureSelect.prefab',
    'inven': 'UI/Panel_AndroidInventory.prefab',
    'invslot': 'UI/object/UIInvenSquad.prefab',
    'selslot': 'UI/object/UISquadSelectSlot.prefab',
}

def main():
    E.LOC = E.load_loc()
    E.ROTATE_KEYS |= {'csel', 'inven', 'invslot', 'selslot'}  # V1.51: 돌려 놓은 막대 버튼 등 회전을 반영
    out = {}
    for width in [1920, 2340]:
        E.SCREEN = [-width / 2.0, -540.0, width / 2.0, 540.0]
        out[str(width)] = {k: E.export(k, rel) for k, rel in PREFABS.items()}
        print(width, {k: len(v) for k, v in out[str(width)].items()})
    json.dump(out, io.open(os.path.join(E.OUT, 'layout_squad.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    # 빠진 스프라이트: export_ui.main 의 잘라내기 부분을 그대로 쓰기 위해 PREFABS 를 바꿔 끼우지 않고 직접 처리
    need = set(o['sprite'] for d in out['1920'].values() for o in d if o.get('sprite'))
    have = set(f[:-4] for f in os.listdir(E.SPR_DIR) if f.endswith('.png'))
    missing = sorted(n for n in need if n.replace(' ', '_') not in have)
    print('missing sprites', len(missing))
    if missing:
        crop(missing)

def crop(missing):
    import re
    from PIL import Image
    atlas_dir = os.path.join(E.ASSETS, 'Atlas')
    info = json.load(io.open(os.path.join(E.OUT, 'sprites.json'), encoding='utf-8'))
    metas = {}
    for f in os.listdir(atlas_dir):
        if f.endswith('.meta'):
            m = re.search(r'guid: ([0-9a-f]+)', io.open(os.path.join(atlas_dir, f), encoding='utf-8', errors='replace').read())
            if m: metas[m.group(1)] = f[:-5]
    for name in os.listdir(atlas_dir):
        if not name.endswith(('.prefab', '.asset')): continue
        s = io.open(os.path.join(atlas_dir, name), encoding='utf-8', errors='replace').read()
        mat = re.search(r'material: \{fileID: \d+, guid: ([0-9a-f]+)', s)
        if not mat or mat.group(1) not in metas: continue
        ms = io.open(os.path.join(atlas_dir, metas[mat.group(1)]), encoding='utf-8', errors='replace').read()
        tg = re.search(r'm_Texture: \{fileID: 2800000, guid: ([0-9a-f]+)', ms)
        if not tg or tg.group(1) not in metas: continue
        png = os.path.join(atlas_dir, metas[tg.group(1)])
        im = None
        for m in re.finditer(r'- name: (.*)\n\s*x: (\d+)\n\s*y: (\d+)\n\s*width: (\d+)\n\s*height: (\d+)\n\s*borderLeft: (\d+)\n\s*borderRight: (\d+)\n\s*borderTop: (\d+)\n\s*borderBottom: (\d+)', s):
            nm = m.group(1).strip()
            if nm not in missing: continue
            if im is None: im = Image.open(png).convert('RGBA')
            x, y, w, h, l, r, t, b = map(int, m.groups()[1:])
            if x + w > im.width or y + h > im.height: continue
            im.crop((x, y, x + w, y + h)).save(os.path.join(E.SPR_DIR, nm.replace(' ', '_') + '.png'))
            info[nm.replace(' ', '_')] = {'w': w, 'h': h, 'b': [l, t, r, b]}
            missing.remove(nm)
    json.dump(info, io.open(os.path.join(E.OUT, 'sprites.json'), 'w', encoding='utf-8'))
    print('still missing', len(missing), missing[:30])

if __name__ == '__main__':
    main()
