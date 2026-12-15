"""편성 불러오기 창(V1.51) 글: 원작 현지화에서 풀링크 보너스 문구·장비 설명·공용 낱말을 뽑아 ui/share_text.json 으로.
사용: python tools/export_share_text.py"""
import io, os, json, sys, re
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import export_ui as E
LOC = E.load_loc()
import project_path
_d = json.load(open(os.path.join(project_path.resolve(None), 'Assets', 'LastOneTable', 'LoJson.js.bytes'), encoding='utf-8-sig'))
TL = {r['Key']: r.get('Korea') or '' for r in _d['Table_Localization']}
u = json.load(io.open(os.path.join(HERE, '..', 'data', 'units.json'), encoding='utf-8'))
out = {'link': {}, 'itemDesc': {}, 'words': {}}
for k, r in u['Table_CoreLinkBonus'].items():
    s = TL.get(str(r.get('CoreLink_Bonus_String')), '')
    try: v = float(r.get('CoreLink_Bonus_Value') or 0)
    except ValueError: v = 0
    if int(r.get('CoreLink_Percentage_Output') or 0) == 1: v *= 100
    vs = ('%g' % round(v, 4))
    out['link'][k] = re.sub(r'\{0(:[^}]*)?\}', vs, s) if s else k
for k, r in u['Table_ItemEquip'].items():
    d = TL.get(r.get('ItemDesc', ''), '')
    if d: out['itemDesc'][k] = d
    dd = TL.get(r.get('ItemDesc_Detail', ''), '')
    if dd: out.setdefault('itemDetail', {})[k] = dd
for w in ['664', '1211', '1212', '1213', '1214', '201', '202', '203', '204', '205', '206', '102', '211', '212', '64']:
    out['words'][w] = LOC.get(w, '').replace('_x000D_', '')
# 출격 자원(유니티 GetRequireResource): 몸·병과·역할·등급·코어 수 → 부품·영양·전력, 링크 보너스 종류, 전투원별 링크·체형
L = lambda t: (_d[t] if isinstance(_d[t], list) else list(_d[t].values()))
out['req'] = {'%d_%d_%d_%d_%d' % (r['ActorBodyType'], r['ActorClassType'], r['RoleType'], r['Grade'], r['CoreLink']): [r['ReqMetal'], r['ReqNutrient'], r['ReqPower']] for r in L('Table_RequireResource')}
out['bonus'] = {r['Key']: [r.get('CoreLink_Bonus', -1), float(r.get('CoreLink_Bonus_Value') or 0)] for r in L('Table_CoreLinkBonus')}
out['pcLink'] = {r['Key']: r.get('Link_Bonus') or [] for r in L('Table_CoreLink')}
out['pcBody'] = {r['Key']: r.get('ActorBodyType', 0) for r in L('Table_PC')}
out['favorBonus'] = next((v['ValueStr'][0] for v in L('Table_GlobalValue') if v.get('Type') == 60 and v.get('ValueStr')), '')
# 장비 강화 단계별 효과(DescriptHelper.GetEquipDetailDesc): 효과 칸 1~5의 설명·숫자 서식·값·단계당 값
_be = {r['Key']: r for r in L('Table_BuffEffect')}
_need = set()
for r in u['Table_ItemEquip'].values():
    for i in range(11):
        b = r.get('Lv%d_BuffIndex' % i)
        if b: _need.add(b)
out['equipBuff'] = {}
for b in sorted(_need):
    r = _be.get(b)
    if not r: continue
    rows = []
    for n in range(1, 6):
        dk = str(r.get('BuffEffectType%d_Desc' % n, '0'))
        if dk in ('', '0'): rows.append(None); continue
        rows.append([TL.get(dk, ''), int(r.get('BuffEffectType%d_DescOutput' % n) or 0), float(r.get('BuffEffectValue%d' % n) or 0), float(r.get('BuffEffectLevelValue%d' % n) or 0)])
    out['equipBuff'][b] = rows
json.dump(out, io.open(os.path.join(HERE, '..', 'ui', 'share_text.json'), 'w', encoding='utf-8'), ensure_ascii=False)
print(len(out['link']), len(out['itemDesc']), list(out['link'].items())[:3])
