"""장비 도감 목업용: 장비마다 '획득하는 곳' 글과 '얻을 곳이 있는가'를 유니티 UIEquipBook.cs(EquipBookInfo)와 같은 규칙으로 미리 만들어
ui/equip_book.json 으로 내보낸다. 원본: Assets/LastOneTable/LoJson.js.bytes, LoShopJson.js.bytes.
사용: python tools/export_equip_book.py

목업 계정의 진행도 정책(유니티는 사령관 진행도로 링크 · 주황 · 회색을 가른다):
  - 본편(STORY · STORY_NEW) 지역, 외부 통신 요청, 일일 훈련, 전술 훈련실: 갈 수 있음(링크)
  - 이벤트 지역: 지금 열린 이벤트가 없다고 보고 회색
  - 무작위 상자: 가진 상자가 없다고 보고 주황
  - 배틀패스 · 출석: 지금 진행 중인 것이 없다고 보고 회색
"""
import io, os, json, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from project_path import resolve
PROJ = resolve(sys.argv[1] if len(sys.argv) > 1 else None)  # 유니티 프로젝트 위치

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GM_STORY, GM_SIDE, GM_DAILY, GM_EVENT, GM_CHALLENGE, GM_STORY_NEW = 0, 1, 2, 4, 6, 11
EX_EVENT, EX_MILEAGE_EQUIP = 1, 11
AT_NEW, AT_RETURN = 2, 3
OPEN, NEED, NOSCREEN = 0, 1, 2


def rows(t):
    return t if isinstance(t, list) else list(t.values())


def lst(v):
    if v is None or v == '':
        return []
    return v if isinstance(v, list) else [v]


def main():
    tb = os.path.join(PROJ, 'Assets', 'LastOneTable')
    d = json.load(io.open(os.path.join(tb, 'LoJson.js.bytes'), encoding='utf-8-sig'))
    s = json.load(io.open(os.path.join(tb, 'LoShopJson.js.bytes'), encoding='utf-8-sig'))
    loc = {r['Key']: r.get('Korea', '') for r in rows(d['Table_Localization'])}
    L = lambda k: loc.get(str(k), str(k)) if k not in (None, '') else ''
    by = lambda t: {r['Key']: r for r in rows(d[t])}
    equip, stage, chapter, reward, consum = by('Table_ItemEquip'), by('Table_MapStage'), by('Table_MapChapter'), by('Table_Reward'), by('Table_ItemConsumable')
    making = by('Table_EquipMaking')
    promos = rows(d['Table_EquipPromotion'])

    def has_rate(rw, i):
        rate = lst(rw.get('ItemRate'))
        if i >= len(rate):
            return True
        try:
            return float(rate[i]) > 0
        except Exception:
            return True

    def reward_items(key):
        if not key or str(key) == '0' or key not in reward:
            return []
        rw = reward[key]
        return [it for i, it in enumerate(lst(rw.get('ItemIndexString'))) if has_rate(rw, i)]

    first, allm, drop, etc = {}, {}, {}, {}
    for st in stage.values():
        for it in reward_items(st.get('Stage_FirstClear_Reward')):
            first.setdefault(it, []).append(st['Key']) if st['Key'] not in first.get(it, []) else None
        for it in reward_items(st.get('Stage_AllMissionClear_Reward')):
            allm.setdefault(it, []).append(st['Key']) if st['Key'] not in allm.get(it, []) else None
    for v in rows(d['Table_StageRewardView']):
        for it in lst(v.get('Reward_Item')):
            lst_ = drop.setdefault(it, [])
            if v['Stage_Key'] not in lst_:
                lst_.append(v['Stage_Key'])

    def add_etc(rk, line):
        for it in reward_items(rk):
            l_ = etc.setdefault(it, [])
            if line not in l_:
                l_.append(line)
    for t in rows(d['Table_TRStage']):
        add_etc(t.get('TR_Stage_Clear_Reward'), 'tr:%s|전술 훈련실  %s' % (t.get('TR_Chapter_Index'), L(t.get('TR_Stage_Name'))))
    for a in rows(d['Table_Attend_Reward']):
        at = int(a.get('Attend_Type') or 0)
        name = '출석 보상 (신규 사령관)' if at == AT_NEW else '출석 보상 (복귀 사령관)' if at == AT_RETURN else '출석 보상'
        for k in lst(a.get('Reward')):
            add_etc(k, 'at:%d:%s|%s' % (at, a['Key'], name))
    for p in rows(d['Table_BattlePassComplete']):
        m = p.get('BattlePass_Month')
        add_etc(p.get('BattlePass_Free_Reward'), 'bp:%s|배틀패스 %s월 보상 (무료)' % (m, m))
        add_etc(p.get('BattlePass_VIP_Reward'), 'bp:%s|배틀패스 %s월 보상 (VIP)' % (m, m))

    def chapter_state(st):
        gm = int(st.get('GameModeType') or 0)
        if gm in (GM_CHALLENGE, GM_DAILY):
            return OPEN
        ch = chapter.get(st.get('ChapterIndex'))
        if ch is None:
            return NOSCREEN
        if gm == GM_EVENT:
            return NOSCREEN
        if gm in (GM_STORY, GM_STORY_NEW):
            return OPEN
        return NOSCREEN

    link = lambda url, t: '[url=%s][8fd8ff][u]%s[/u][-][/url]' % (url, t)
    need = lambda url, t: '[url=%s][d9955a]%s[-][/url]' % (url, t)
    nos = lambda url, t: '[url=%s][8c8c8c]%s[-][/url]' % (url, t)

    def section(out, title):
        if out:
            out.append('\n')
        out.append('[66d9ff]%s[-]\n' % title)

    def stages(out, keys):
        last = None
        sts = [stage[k] for k in keys if k in stage]
        sts.sort(key=lambda p: 0 if int(p.get('GameModeType') or 0) == 0 else 1)  # 안정 정렬(OrderBy)
        for st in sts:
            if st.get('ChapterIndex') != last:
                last = st.get('ChapterIndex')
                ch = chapter.get(last)
                cn = L(ch.get('ChapterName')) if ch else ''
                if not cn or cn == '0':
                    gm = int(st.get('GameModeType') or 0)
                    cn = '외부 통신 요청' if gm == GM_CHALLENGE else '일일 훈련' if gm == GM_DAILY else ''
                if cn:
                    out.append('[ffd24a]%s[-]\n' % cn)
            text = L(st.get('StageName'))
            idx = st.get('StageIdxString')
            if idx and str(idx) != '0':
                text = '%s  %s' % (idx, text)
            state = chapter_state(st)
            url = 'stage:' + st['Key']
            out.append('  ' + (link(url, text) if state == OPEN else need(url, text) if state == NEED else nos(url, text)) + '\n')

    def time_text(sec):
        h, m, s_ = sec // 3600, sec % 3600 // 60, sec % 60
        t = ''
        if h > 0: t += '%d시간 ' % h
        if m > 0: t += '%d분 ' % m
        if s_ > 0 or not t: t += '%d초' % s_
        return t.strip()

    def ex_name(c):
        return '이벤트 교환소' if c == EX_EVENT else '마일리지 교환소' if c == EX_MILEAGE_EQUIP else '교환소'

    def direct(key, include_promo=True):
        out = []
        if key in first:
            section(out, '첫 클리어 보상'); stages(out, first[key])
        if key in allm:
            section(out, '모든 임무 완료 보상'); stages(out, allm[key])
        if key in drop:
            section(out, '드롭'); stages(out, drop[key])
        if key in making:
            section(out, '제작')
            out.append('  ' + link('make', '장비 제작 (%s)' % time_text(int(float(making[key].get('EquipMakingTime') or 0)))) + '\n')
        frm = [equip[p['Key']] for p in promos if include_promo and p.get('Promotioned_EquipIdx') == key and p['Key'] in equip]
        if frm:
            section(out, '승급')
            for e in frm:
                out.append('  ' + link('promo', L(e.get('ItemName')) + ' 승급') + '\n')
        lines = []
        for sh in rows(s['Table_ExShop']):
            if int(sh.get('IsSale') or 0) != 1 or sh.get('SellItemKeyString') != key:
                continue
            line = 'exshop|' + ex_name(int(sh.get('ProductType') or 0))
            needs = []
            nv = lst(sh.get('NeedItemValue'))
            for i, ni in enumerate(lst(sh.get('NeedItem'))):
                it = consum.get(ni)
                if not it: continue
                cnt = int(nv[i]) if i < len(nv) else 0
                needs.append(L(it.get('ItemName')) + (' %d개' % cnt if cnt > 0 else ''))
            if needs: line += ' (' + ', '.join(needs) + ')'
            if line not in lines: lines.append(line)
        for sh in rows(s['Table_Shop']):
            if int(sh.get('IsSale') or 0) != 1 or sh.get('SellItemKeyString') != key:
                continue
            line = 'shop|상점: ' + L(sh.get('ProductName'))
            if line not in lines: lines.append(line)
        if lines:
            section(out, '교환소 · 상점')
            for ln in lines:
                u, t = ln.split('|', 1)
                out.append('  ' + link(u, t) + '\n')
        boxes = []
        for r in rows(d['Table_RandRewardTicket']):
            if r.get('RewardItemKey') == key and float(r.get('Rate') or 0) > 0 and r.get('GroupKey') not in boxes:
                boxes.append(r.get('GroupKey'))
        if boxes:
            section(out, '무작위 상자')
            for b in boxes:
                it = consum.get(b)
                out.append('  ' + need('box:' + b, L(it.get('ItemName')) if it else b) + '\n')  # 목업 계정: 가진 상자 없음
        if key in etc:
            section(out, '그 밖의 보상')
            for ln in etc[key]:
                u, t = ln.split('|', 1)
                can = u.startswith('tr:')  # 목업: 전술 훈련실만 갈 수 있음(국내 빌드), 배틀패스 · 출석은 진행 중인 것 없음
                out.append('  ' + (link(u, t) if can else nos(u, t)) + '\n')
        return ''.join(out).rstrip()

    def grade_text(g):
        return {2: 'B', 3: 'A', 4: 'S', 5: 'SS', 6: 'SSS'}.get(int(g or 0), '')

    def promo_from(key):
        p = next((p for p in promos if p.get('Promotioned_EquipIdx') == key), None)
        return equip.get(p['Key']) if p else None

    def source_text(e):
        out = direct(e['Key'])
        seen = {e['Key']}
        cur = e
        for _ in range(8):
            frm = promo_from(cur['Key'])
            if not frm or frm['Key'] in seen:
                break
            seen.add(frm['Key'])
            name = L(frm.get('ItemName')); g = grade_text(frm.get('ItemGrade'))
            if g and not name.endswith(g): name += ' ' + g
            t = direct(frm['Key'])
            if out: out += '\n\n'
            out += '[ff9d5c]승급 전 단계: %s[-]\n' % name
            out += t if t else '  획득하는 곳 정보가 없습니다.'
            cur = frm
        return out.rstrip()

    def has_source(e):
        seen, cur = set(), e
        for _ in range(8):
            if not cur or cur['Key'] in seen: break
            seen.add(cur['Key'])
            if direct(cur['Key'], False): return True
            cur = promo_from(cur['Key'])
        return False

    pcs = by('Table_PC')
    res = {'sources': {}, 'has': {}, 'meta': {}}  # meta: 장비 키 → [종류(칩 0 · OS 1 · 보조장비 2), 등급, 전용 전투원 키] (모의 전투 표에 종류 칸이 없어 따로 싣는다)
    for e in equip.values():
        if int(e.get('ItemType') or 0) > 2 or int(e.get('Enchant_Exclusive') or 0) == 1:
            continue
        res['has'][e['Key']] = has_source(e)
        pc = e.get('PCLimit'); res['meta'][e['Key']] = [int(e.get('ItemType') or 0), int(e.get('ItemGrade') or 0), pc if pc and str(pc) != '0' else '', pcs.get(pc, {}).get('PCInvenIconID') or '']  # 전용 전투원 얼굴 그림 이름
        res['sources'][e['Key']] = source_text(e)
    # 공개용 체험판은 ui/equip_pick.json 에 고른 장비만 담는다(유형·등급별 몇 개씩, 전용 장비 몇 개)
    pick_file = os.path.join(HERE, 'ui', 'equip_pick.json')
    if os.path.exists(pick_file):
        pick = set(json.load(io.open(pick_file, encoding='utf-8')))
        for k in ('sources', 'has', 'meta'):
            if isinstance(res.get(k), dict): res[k] = {x: v for x, v in res[k].items() if x in pick}
    json.dump(res, io.open(os.path.join(HERE, 'ui', 'equip_book.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    print('장비', len(res['has']), '얻을 곳 있음', sum(res['has'].values()))


if __name__ == '__main__':
    main()
