"""총력전·적 설명 자료를 원본 표에서 따로 뽑는다 → data/extra.json
(기존 extract_data.py 는 루아 자료까지 다시 쓰므로, 이 도구는 아래 것만 만든다)

  Table_PhaseIW   총력전 보스 형태 전환(형태별 몬스터, 넘어가는 누적 피해)
  Table_SeasonIW  총력전 시즌(보스 이름, 점수 가산 전투원·비율, 기간)
  desc            적 스킬 설명(SkillDesc_*), 스테이지 미션 문구(MissionName_*), 이상 현상 이름·대상·설명, 시즌 보스 이름

실행: python -I tools/extract_extra.py [유니티 프로젝트 폴더]
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import project_path
PROJ = project_path.resolve(sys.argv[1] if len(sys.argv) > 1 else None)
OUT = os.path.join(HERE, '..', 'data', 'extra.json')

d = json.load(open(os.path.join(PROJ, 'Assets', 'LastOneTable', 'LoJson.js.bytes'), encoding='utf-8-sig'))
loc = {r['Key']: r.get('Korea') or '' for r in d['Table_Localization']}

def compact(rows):
    return {r['Key']: {k: v for k, v in r.items() if k == 'Key' or v not in (0, '', '0', [], ['0'], [''], None)} for r in rows}

phase = compact(d.get('Table_PhaseIW', []))
season = compact(d.get('Table_SeasonIW', []))
for r in season.values():  # 화면용 큰 그림 열은 뺀다
    for k in [k for k in r if 'Img' in k or 'Banner' in k or 'Texture' in k]:
        r.pop(k, None)

# 적이 쓰는 스킬: 몬스터·총력전 몬스터의 스킬 묶음에 든 스킬
groups = {r['Key']: r for r in d['Table_SkillGroup']}
mob_skills = set()
for t in ('Table_Monster', 'Table_MonsterIW'):
    for r in d.get(t, []):
        g = groups.get(r.get('SkillGroupIndex') or '')
        if not g:
            continue
        for k, v in g.items():
            if k.startswith('SkillIndex') and isinstance(v, str) and v and v != '0':
                mob_skills.add(v)

# 변화의 성소(외부 전장, Table_MapStageEW): 적합 효과(부대별 강화)·출전 금지·부대 구성원
suit = compact(d.get('Table_SuitabilityEW', []))
prohib = compact(d.get('Table_ProhibitionEW', []))
troop = {r['Key']: {'Key': r['Key'], 'Squad_Member': r.get('Squad_Member') or [], 'Squad_Name': r.get('Squad_Name') or r.get('Name') or ''} for r in d.get('Table_TroopCategory', [])}
chapEW = compact(d.get('Table_MapChapterEW', []))

desc = {}
for sk in mob_skills:
    t = loc.get('SkillDesc_' + sk)
    if t:
        desc['SkillDesc_' + sk] = t
for k, v in loc.items():
    if k.startswith('MissionName_') and v:
        desc[k] = v
for r in d.get('Table_Anomaly', []):
    for c in ('Name', 'Desc', 'Target'):
        v = r.get(c)
        if v and loc.get(v):
            desc[v] = loc[v]
for r in d.get('Table_MapStageEW', []):
    for c in ('StageName', 'StageNameSimple', 'SuitabilityGroup_Desc', 'SuitabilityStage_Desc'):
        v = r.get(c)
        if isinstance(v, str) and loc.get(v):
            desc[v] = loc[v]
for r in list(chapEW.values()) + list(prohib.values()) + list(troop.values()):
    for c in ('ChapterName', 'ChapterDec', 'Desc', 'Squad_Name'):
        v = r.get(c)
        if isinstance(v, str) and loc.get(v):
            desc[v] = loc[v]
for r in season.values():
    for c in ('Main_MonsterName', 'SeasonName', 'Name'):
        v = r.get(c)
        if isinstance(v, str) and loc.get(v):
            desc[v] = loc[v]

with open(OUT, 'w', encoding='utf-8') as f:
    json.dump({'Table_PhaseIW': phase, 'Table_SeasonIW': season, 'Table_SuitabilityEW': suit, 'Table_ProhibitionEW': prohib, 'Table_TroopCategory': troop, 'Table_MapChapterEW': chapEW, 'desc': desc}, f, ensure_ascii=False, separators=(',', ':'))
print('extra.json', os.path.getsize(OUT) // 1024, 'KB · 단계', len(phase), '· 시즌', len(season), '· 적 스킬 설명', sum(1 for k in desc if k.startswith('SkillDesc_')), '· 미션', sum(1 for k in desc if k.startswith('MissionName_')))
