// =====================================================================================================
//  코드 테스트 모드(V1.51) 목업 계정: 유니티 편성 화면과 같은 전투원 교체 흐름과 편성 불러오기 상세 창
//   - 전투원을 누르면 메뉴(UISquadInfoCreatureSelect: 해제·변경·상세정보·이동)
//   - 빈 칸·[변경]은 전투원 선택 창(Panel_AndroidInventory + 칸 UIInvenSquad): 정렬·필터·자원 소모량 표기, 누르면 바로 배치
//   - 코드 입력 → 내 보유 전투원에 맞춘 계획(BuildSharePlan) → 상세 창(UIShareDetailPopup, 비교 모드) → 적용
//  위젯 배치는 프리팹에서 내보낸 ui/layout_squad.json(csel·inven·invslot), 글·표는 ui/share_text.json·ui/items.json.
//  목업 계정(이 브라우저에만 저장): 지금 스쿼드 전투원 + 예비 전투원 5명. 장비는 모든 종류를 코드와 같은 강화로 가진 것으로 본다.
// =====================================================================================================
(function () {
  const SQ = window.SQUAD, C = window.CORE, L = window.LOSim;
  if (!SQ || !C || !L) return;
  const X = () => SQ._;
  const T = (t, k) => L.T(t, k);
  const num = (r, k) => Number((r || {})[k]) || 0;
  const KEY = 'lo-sandbox-codetest-v1';
  // 예비 전투원 5명(지금 스쿼드에 없는 원작 전투원, SD 모델 포함): 키, 레벨
  const RESERVES = [['Char_3P_Alexandra_N', 100], ['Char_3P_Labiata_N', 90], ['Char_3P_Hachiko_N', 80], ['Char_BR_NightAngel_N', 70], ['Char_BR_Bheur_N', 60]];
  const INVEN_MAX = 300; // 목업 계정의 전투원 보관 한도(GetInvenMaxCount)
  const MAX_TOTAL_CORE = 500, COST_DOWN = 11; // GlobalDefines MAX_TOTAL_CORE_VALUE, CORE_LINK_BONUS.COST_DOWN

  const M = { ready: false, ally: {}, leader: -1, roster: {}, order: [], store: [], name: '스쿼드 1', cmenu: null, moveFrom: -1, inv: null, sort: { by: 'Grade', desc: true }, filter: { rank: [], cls: [], role: [], body: [] }, cost: false, sortOpen: false, lay: null, text: null, items: null, imgs: {} };
  SQ.mock = M;
  // V1.53: 전투 시뮬레이션 편성 창도 같은 전투원 메뉴·선택 창을 쓴다. 아래 값은 모드에 따라 목업 계정 또는 전투 아군을 본다.
  const MK = { ally: {}, leader: -1, roster: {}, order: [] };
  const BAT = () => !(X().MOCK());
  let batRoster = null, batRosterKey = '';
  function battleRoster() { // 전투 시뮬레이터 전체 아군 전투원(배치 창 기본값), 이미 배치된 전투원은 그 값
    const ally = C.setup.ally, key = C.PCS.length + '|' + JSON.stringify(ally);
    if (batRoster && batRosterKey === key) return batRoster;
    const roster = {}, order = [];
    for (const p of C.PCS) { roster[p.key] = C.newAllySpec(p.key, 50); order.push(p.key); }
    for (const s of Object.values(ally)) if (s && s.key) { roster[s.key] = clone(s); if (!order.includes(s.key)) order.push(s.key); }
    batRosterKey = key; return (batRoster = { roster, order });
  }
  Object.defineProperty(M, 'ally', { get: () => (BAT() ? C.setup.ally : MK.ally), set: (v) => { if (BAT()) C.setup.ally = v; else MK.ally = v; } });
  Object.defineProperty(M, 'leader', { get: () => (BAT() ? X().cur().leader : MK.leader), set: (v) => { if (BAT()) X().cur().leader = v; else MK.leader = v; } });
  Object.defineProperty(M, 'roster', { get: () => (BAT() ? battleRoster().roster : MK.roster), set: (v) => { if (!BAT()) MK.roster = v; } });
  Object.defineProperty(M, 'order', { get: () => (BAT() ? battleRoster().order : MK.order), set: (v) => { if (!BAT()) MK.order = v; } });
  const img = (path) => PACKED.cached(M.imgs, path);

  // ---------------------------------------------------------------- 자료
  (async function load() {
    const get = async (p) => { try { return await (await fetch(p, { cache: window.DATA_CACHE || 'no-store' })).json(); } catch (e) { return null; } };
    const lay = await get('ui/layout_squad.json'); M.lay = lay ? lay['1920'] : null;
    M.text = await get('ui/share_text.json'); M.items = await get('ui/items.json') || {};
    if (M.ready && !M.store.length) { M.store = defaultStore(MK.order); if (!BAT()) M.save(); }
  })();
  const W = (k) => (M.text && M.text.words[k]) || '';
  const clone = (o) => JSON.parse(JSON.stringify(o || {}));
  const firstPos = (ally) => { const k = Object.keys(ally || {}).map(Number).sort((a, b) => a - b)[0]; return k === undefined ? -1 : k; };
  const pcName = (k) => C.pcName(k);
  const invenIcon = (k) => { const tb = (C.ICONS.pcTbar || {})[k] || ''; return img('ui/inven/' + tb.replace(/^TbarIcon_/, 'InvenIcon_') + '.png') || img('ui/tbar/' + tb + '.png'); };
  const itemIcon = (k) => (M.items && M.items[k] ? img('ui/items/' + M.items[k] + '.png') : null);

  // ---------------------------------------------------------------- 목업 계정
  function reserveSpec(k, lv) {
    const base = L.stats.defaultSpec(k) || { key: k, grade: 3, skillLevels: [] };
    return Object.assign(base, { key: k, level: lv, skillLevels: (base.skillLevels || []).map(() => 10), coreLink: 5, favor: 0, equips: [] });
  }
  const BASE = [[1, 'Char_3P_Daphne_N'], [2, 'Char_BR_Amy_N'], [4, 'Char_3P_ConstantiaS2_N'], [5, 'Char_BR_PA00EL_N'], [8, 'Char_PECS_MightyR_N']]; // 처음 편성(전투 시뮬레이터 기본 아군과 같은 자리)
  M.init = function () {
    let st = null; try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { st = null; }
    // V1.53: 보유 전투원은 스쿼드와 따로 고정(처음 편성 5명 + 예비 5명). 예전에는 전투 시뮬레이션 아군을 그대로 옮겨 와서,
    //  그쪽에서 빠진 전투원(그리폰 등)이 보유 목록에도 없었다. 예전 저장값도 빠진 기본 전투원을 다시 넣는다.
    if (!st || !st.roster || !st.ally) {
      st = { ally: {}, leader: -1, roster: {}, order: [] };
      for (const [pos, k] of BASE) { if (!T('Table_PC', k)) continue; const s = C.newAllySpec(k, 50); st.ally[pos] = s; st.roster[k] = clone(s); st.order.push(k); }
      st.leader = st.ally[1] ? 1 : firstPos(st.ally);
    }
    BASE.forEach(([, k], i) => { if (!st.roster[k] && T('Table_PC', k)) { st.roster[k] = C.newAllySpec(k, 50); st.order.splice(Math.min(i, st.order.length), 0, k); } });
    for (const [k, lv] of RESERVES) if (!st.roster[k] && T('Table_PC', k)) { st.roster[k] = reserveSpec(k, lv); st.order.push(k); }
    if (!st.store || !st.store.length) st.store = M.items ? defaultStore(st.order) : []; // V1.53 장비 보관함(장비 목록을 읽은 뒤에 채운다)
    Object.assign(MK, { ally: st.ally, leader: st.leader, roster: st.roster, order: st.order }); M.store = st.store; // 목업 계정 값은 MK 에 직접(준비 전에는 M.ally 가 전투 아군을 가리킨다)
    M.ready = true; M.closeAll(); M.save();
  };
  M.save = function () {
    if (BAT()) { const lead = M.leader; X().commitAlly(); const sq = X().cur(); sq.leader = sq.ally[lead] ? lead : firstPos(sq.ally); X().saveState(); C.emit('squad'); return; } // 전투 모드: 배치 창(전투 아군)과 현재 스쿼드에 바로 반영
    if (!M.ally[M.leader]) M.leader = firstPos(M.ally);
    for (const s of Object.values(M.ally)) M.roster[s.key] = clone(s); // 스쿼드에서 바뀐 값(불러오기로 바뀐 강화·장비 등)을 보유 전투원에 반영
    try { localStorage.setItem(KEY, JSON.stringify({ ally: M.ally, leader: M.leader, roster: M.roster, order: M.order, store: M.store })); } catch (e) { /* 저장 불가 */ }
  };
  // 목업 장비 보관함: 보유 전투원마다 칸별 첫 후보 장비를 +7 로 한 개씩 가진다(예시 코드에서 같은 장비·낮은 강화·없는 장비가 갈리도록)
  const candMemo = {};
  function equipCands(pcKey, i) {
    const mk = pcKey + '#' + i; if (candMemo[mk]) return candMemo[mk];
    if (!M.items) return [];
    return (candMemo[mk] = L.stats.listEquipCandidates(pcKey, i).filter((k) => M.items && M.items[k])
      .sort((a, b) => num(T('Table_ItemEquip', b), 'ItemGrade') - num(T('Table_ItemEquip', a), 'ItemGrade') || (a < b ? -1 : 1)));
  }
  M.equipCands = equipCands;
  function defaultStore(order) {
    const out = []; let sn = 1;
    for (const k of order) L.stats.equipSlotsOf(k).forEach((s, i) => { const c = equipCands(k, i)[0]; if (c) out.push({ sn: sn++, key: c, enchant: 7 }); });
    return out;
  }
  M.reset = function () { try { localStorage.removeItem(KEY); } catch (e) { /* 무시 */ } M.init(); };
  M.closeAll = function () { M.cmenu = null; M.moveFrom = -1; M.inv = null; M.sortOpen = false; };
  M.isTarget = (pos) => M.moveFrom >= 0;
  const keyIn = (key) => { for (const p in M.ally) if (M.ally[p].key === key) return +p; return -1; };

  // ---------------------------------------------------------------- 코어 링크·출격 자원 (유니티 식)
  const coresOf = (s) => (Array.isArray(s.cores) ? s.cores.slice(0, 5).filter(Boolean) : new Array(Math.max(0, Math.min(5, s.coreLink | 0))).fill(s.key));
  function corePercent(pcKey, coreKey) { // Panel_SquadInfo.ShareDetail_CorePercent
    if (!coreKey) return 0; if (pcKey === coreKey) return 100;
    const pc = T('Table_PC', pcKey), core = T('Table_PC', coreKey); if (!pc || !core) return 0;
    let point = 0.1; if (num(core, 'StartGrade') - 2 > 0) point += (num(core, 'StartGrade') - 2) * 0.05;
    const first = point; if (num(pc, 'RoleType') === num(core, 'RoleType')) point += first; if (num(pc, 'ActorClassType') === num(core, 'ActorClassType')) point += first;
    return Math.round(Math.min(1, point) * 100);
  }
  const coreTotal = (s) => coresOf(s).reduce((a, c) => a + corePercent(s.key, c), 0);
  const bonusOf = (key, type) => { const b = M.text && M.text.bonus[key]; return b && b[0] === type ? b[1] : 0; };
  // Common.GetRequireResource: 표(몸·병과·역할·등급·코어 수) × (1 - (연구 + 링크 + 풀링크 + 호감도 비용 감소)) 를 올림
  function costOf(s) {
    const D = M.text; if (!D) return null;
    const pc = T('Table_PC', s.key); if (!pc) return null;
    const r = D.req[[D.pcBody[s.key] || 0, num(pc, 'ActorClassType'), num(pc, 'RoleType'), s.grade | 0, coresOf(s).length].join('_')]; if (!r) return null;
    let bonus = 0;
    for (const k of D.pcLink[s.key] || []) bonus += bonusOf(k, COST_DOWN) * (coreTotal(s) / 100);
    bonus += bonusOf(s.linkBonusKey || '', COST_DOWN);
    if ((s.favor || 0) * 100 >= X().favorMaxPoint()) bonus += bonusOf(D.favorBonus, COST_DOWN);
    bonus = Math.min(1, bonus);
    return r.map((v) => Math.ceil(v * (1 - bonus)));
  }
  SQ.cost = (specs) => { let t = [0, 0, 0]; for (const s of specs) { const c = costOf(s); if (!c) return null; t = t.map((v, i) => v + c[i]); } return t; };

  // ---------------------------------------------------------------- 배치 칸 누르기 (FormationCharacterPick / FormationAddCharacter)
  M.onCell = function (pos) {
    if (M.moveFrom >= 0) { const from = M.moveFrom; M.moveFrom = -1; if (from !== pos) moveTo(from, pos); return; } // [이동]: 고른 칸으로 옮기거나 맞바꾼다
    if (M.ally[pos]) { M.cmenu = { pos }; return; }
    if (Object.keys(M.ally).length >= X().MEMBER_MAX) { X().msg(W('211') + '\n' + W('212')); return; } // 스쿼드 정원 초과
    openInven(pos, null);
  };
  function moveTo(from, to) {
    const a = M.ally[from], b = M.ally[to]; if (!a) return;
    M.ally[to] = a; if (b) M.ally[from] = b; else delete M.ally[from];
    if (M.leader === from) M.leader = to; else if (M.leader === to && b) M.leader = from;
    M.save();
  }

  // ---- 전투원 메뉴 (UISquadInfoCreatureSelect): 전투원 화면 위치 + 줄에 따라 위로 30·50·100, 아무 데나 누르면 닫힘
  M.drawCharMenu = function (ctx) {
    if (M.moveFrom >= 0) { X().text(ctx, '옮길 칸을 누르세요', X().DW / 2, 190, { size: 30, align: 'center', color: '#ffd200', outline: 5 }); return; }
    const cm = M.cmenu; if (!cm) return;
    if (!M.ally[cm.pos] || !M.lay) { M.cmenu = null; return; }
    const { DW, DH, hit } = X();
    const q = X().cellQuad(cm.pos, !!SQ.menu), ax = q.cx, ay = q.foot + 30 - [100, 50, 30][q.r];
    hit(0, 0, DW, DH, () => { M.cmenu = null; }, 'default');
    const ov = {
      'Root/layout/btnRecovery': { active: false }, 'Root/layout/btnRecoveryItem': { active: false }, 'Root/layout/btnRecoveryFinish': { active: false }, 'Root/bot': { active: false }, // 수복 버튼·두 명 고르기는 이 상황에서 꺼져 있음
      'btnRelease/btnInfo': { hit: 'release' }, 'btnChange/btnInfo': { hit: 'change' }, 'btninfo/btnInfo': { hit: 'info' }, 'btnPos/btnInfo': { hit: 'move' },
    };
    ov['Root/layout/btninfo'] = { active: false }; // V1.53: 코드 테스트에서는 상세정보 버튼을 뺀다(목업에 상세 화면이 없음)
    UI.draw(ctx, cselNoInfo(), { W: DW, H: DH, ox: ax - DW / 2, oy: DH / 2 - ay, scale: 1, ov, hit: (o, r, act) => hit(r.x, r.y, r.w, r.h, () => menuAct(act, cm.pos)) });
  };
  // 상세정보 칸을 빼고 [이동]을 그 자리로 올린 메뉴(UITable 이 꺼진 칸을 건너뛰는 것과 같은 배치)
  let _csel = null;
  function cselNoInfo() {
    if (_csel) return _csel;
    const DY = 159.7 - 77.8; // 줄 간격
    _csel = M.lay.csel.map((o) => {
      if (!o.path.includes('/layout/btnPos')) return o;
      const c = JSON.parse(JSON.stringify(o)); c.rect = [c.rect[0], c.rect[1] + DY, c.rect[2], c.rect[3] + DY]; if (c.org) c.org = [c.org[0], c.org[1] + DY]; return c;
    });
    return _csel;
  }
  function menuAct(act, pos) {
    M.cmenu = null; const s = M.ally[pos]; if (!s) return;
    if (act === 'release') { delete M.ally[pos]; if (M.leader === pos) M.leader = firstPos(M.ally); M.save(); }
    else if (act === 'change') openInven(pos, s.key);
    else if (act === 'move') M.moveFrom = pos;
    else if (act === 'info') X().msg('실제 게임에서는 전투원 상세 화면으로 이동합니다.');
  }

  // ---------------------------------------------------------------- 전투원 선택 창 (Panel_AndroidInventory, 편성)
  const SORTS = [['Grade', '등급'], ['Level', '레벨'], ['AttackPower', '공격력'], ['Hp', 'HP'], ['Defend', '방어력'], ['Acc', '명중률'], ['Evade', '회피율'], ['Cri', '치명타'], ['AP', '행동력'], ['Favor', '호감도'], ['Attend', '획득'], ['Marriage', '서약']];
  const FILTERS = {
    rank: [['/btnSortRank-SS', 5], ['/btnSortRank-S', 4], ['/btnSortRank-A', 3], ['/btnSortRank-B', 2]],
    cls: [['/btnTypeLight', 0], ['/btnTypeMobile', 2], ['/btnTypeHeavy', 1]], // 경장·기동·중장 = ACTOR_CLASS TROOPER·MOBILITY·ARMORED
    role: [['/btnTypeAttack', 1], ['/btnTypeDefend', 0], ['/btnTypeSupport', 2]], // 공격·보호·지원 = NUKER·TANKER·SUPPORTER
    body: [['/btnTypeAndroid', 0], ['/btnTypeAGS', 1], ['/btnSortMat', 2]], // 바이오·메카닉·기타
  };
  function openInven(slot, curKey) { M.inv = { slot, cur: curKey, scroll: 0 }; M.sortOpen = false; }
  const statCache = {};
  function unitOf(spec) {
    const k = JSON.stringify(spec); if (statCache[k]) return statCache[k];
    let u = null; try { u = L.stats.buildPC(Object.assign({}, spec)); if (L.stats.recalc) L.stats.recalc(u, null); } catch (e) { u = null; }
    return (statCache[k] = u);
  }
  function sortValue(by, s, idx) {
    const u = unitOf(s);
    switch (by) {
      case 'Grade': return s.grade | 0; case 'Level': return s.level | 0; case 'Favor': return s.favor || 0; case 'Attend': return idx; case 'Marriage': return 0;
      case 'AttackPower': return u ? L.stats.getAtk(u) : 0; case 'Hp': return u ? L.stats.getMaxHp(u) : 0; case 'Defend': return u ? L.stats.getDef(u) : 0;
      case 'Acc': return u ? L.stats.getApply(u) : 0; case 'Evade': return u ? L.stats.getEvade(u) : 0; case 'Cri': return u ? L.stats.getCri(u) : 0; case 'AP': return u ? L.stats.getTurnSpeed(u) : 0;
    }
    return 0;
  }
  function invenList() {
    const f = M.filter, out = [];
    M.order.forEach((k, idx) => {
      const s = M.roster[k], pc = T('Table_PC', k); if (!s || !pc) return;
      if (f.rank.length && !f.rank.includes(s.grade | 0)) return;
      if (f.cls.length && !f.cls.includes(num(pc, 'ActorClassType'))) return;
      if (f.role.length && !f.role.includes(num(pc, 'RoleType'))) return;
      if (f.body.length && !f.body.includes((M.text && M.text.pcBody[k]) || 0)) return;
      out.push({ s, idx });
    });
    const by = M.sort.by, d = M.sort.desc ? -1 : 1;
    out.sort((a, b) => d * (sortValue(by, a.s, a.idx) - sortValue(by, b.s, b.idx)) || d * ((a.s.grade | 0) - (b.s.grade | 0)) || d * ((a.s.level | 0) - (b.s.level | 0)) || a.idx - b.idx);
    return out.map((x) => x.s);
  }
  // 고르기 (Panel_AndroidInventory callbackSelect + OnBtnPCEquip): 고른 칸에 바로 배치, 확인 단계 없음
  function pick(key) {
    const inv = M.inv; if (!inv) return;
    if (inv.cur === key) return; // 지금 그 칸의 전투원을 다시 누름: 아무 일 없음
    const at = keyIn(key), replaced = M.ally[inv.slot];
    // IsCurrentSquadDoubleMember: 같은 전투원을 다른 칸에 둘 수 없다(같은 스쿼드 안에서 옮기는 경우는 제외)
    if (at < 0) { for (const p in M.ally) if (+p !== inv.slot && M.ally[p].key === key) { X().msg(W('102')); return; } }
    const spec = at >= 0 ? M.ally[at] : clone(M.roster[key]);
    const wasEmpty = !Object.keys(M.ally).length;
    let leader = M.leader;
    if (at >= 0) { // 같은 스쿼드 안에서 자리 바꾸기
      if (replaced) M.ally[at] = replaced; else delete M.ally[at];
      M.ally[inv.slot] = spec;
      if (leader === at) leader = inv.slot; else if (leader === inv.slot && replaced) leader = at; // 서로 같은 스쿼드 안이면 리더는 그 전투원을 따라간다
    } else {
      M.ally[inv.slot] = spec;
      if (wasEmpty || (replaced && leader === inv.slot)) leader = inv.slot; // 첫 전투원·리더 자리를 바꾸면 새 전투원이 리더
    }
    M.leader = leader; M.inv = null; M.save();
  }
  function rankSprite(role, grade) { const r = ['B', 'A', 'S', 'SS'][Math.max(0, Math.min(3, grade - 2))]; return 'UI_Icon_CHA_' + ({ 1: 'Sword', 2: 'Gear', 0: 'Shield' }[role] || 'Sword') + r + '_Big'; }
  M.drawInven = function (ctx) {
    const inv = M.inv; if (!inv || !M.lay) return;
    const { DW, DH, hit } = X();
    hit(0, 0, DW, DH, () => {}, 'default');
    const lay = M.lay.inven, list = invenList();
    const sortName = (SORTS.find((s) => s[0] === M.sort.by) || SORTS[0])[1];
    const ov = {
      'Panel_AndroidInventory/BgTexture': { texture: img('ui/sprites/Texture_Bg_01.png') },
      'TopToggle/Table/ToggleCoreLink': { active: false }, 'TopToggle/Table/ToggleExpandLevel': { active: false }, // 편성 창에서는 자원 소모량 표기만
      'TopToggle/Table/ToggleCost': { hit: 'cost' }, 'ToggleCost/CheckSp': { active: M.cost },
      'PcCount/lblPcCount': { text: `${M.order.length} / ${INVEN_MAX}` },
      'Dynamic/BtnBack/Sprite': { hit: 'back' },
      'AnchorSortBtn/BtnSortOpen': { hit: 'sortOpen' }, 'BtnSortOpen/lblSort': { text: sortName },
      'AnchorSortBtn/BtnSortOrder': { hit: 'order' }, 'BtnSortOrder/UpToDown': { active: M.sort.desc }, 'BtnSortOrder/DownToUp': { active: !M.sort.desc }, 'DownToUp/DecoSp': { active: !M.sort.desc },
      'InputSearch/BtnReset': { hit: 'reset' }, 'InputSearch/BtnSearch': { hit: 'search' },
    };
    for (const g in FILTERS) for (const [name, v] of FILTERS[g]) {
      ov[name] = { hit: { f: g, v } };
      ov[name + (name === '/btnSortMat' ? '/btnSortMat-ON' : '/btnSortRank-ON')] = { active: M.filter[g].includes(v) };
    }
    const act = (a) => {
      if (a === 'back') M.inv = null;
      else if (a === 'cost') M.cost = !M.cost;
      else if (a === 'sortOpen') M.sortOpen = true;
      else if (a === 'order') M.sort.desc = !M.sort.desc;
      else if (a === 'reset') M.filter = { rank: [], cls: [], role: [], body: [] };
      else if (a === 'search') X().msg('실제 게임에서는 이름으로 전투원을 검색할 수 있습니다.\n체험판에서는 필터와 정렬을 이용해 주세요.');
      else if (a && a.f) { const arr = M.filter[a.f], i = arr.indexOf(a.v); if (i >= 0) arr.splice(i, 1); else arr.push(a.v); inv.scroll = 0; }
      else if (a && a.sort) { if (M.sort.by !== a.sort) M.sort.by = a.sort; M.sortOpen = false; }
      else if (a === 'sortClose') M.sortOpen = false;
    };
    const uiHit = (o, r, a) => hit(r.x, r.y, r.w, r.h, () => act(a));
    UI.draw(ctx, lay.filter((o) => !/View21Squad|IphoneXSide|PanelSort/.test(o.path)), { W: DW, H: DH, ov, hit: uiHit });
    // 전투원 칸 (UIInvenSquad, 6줄 236×320, 스크롤 창 [-880..580]×[-580..270] 안)
    const clip = [-880, -540, 580, 310], top = 266, rows = Math.ceil(list.length / 6);
    inv.maxScroll = Math.max(0, rows * 320 - (top - clip[1]));
    inv.scroll = Math.max(0, Math.min(inv.maxScroll, inv.scroll || 0));
    ctx.save(); ctx.beginPath(); ctx.rect(DW / 2 + clip[0], DH / 2 - clip[3], clip[2] - clip[0], clip[3] - clip[1]); ctx.clip();
    const cards = [];
    list.forEach((s, i) => {
      const ox = -870 + (i % 6) * 236, oy = top - Math.floor(i / 6) * 320 + inv.scroll;
      if (oy - 320 > clip[3] || oy < clip[1]) return;
      const pc = T('Table_PC', s.key), cls = num(pc, 'ActorClassType'), role = num(pc, 'RoleType'), g = s.grade | 0, cores = coresOf(s), full = coreTotal(s) >= MAX_TOTAL_CORE;
      const c = costOf(s) || [0, 0, 0];
      const cov = {
        'GradeFrame/AndroidPCframeB': { active: g <= 2 }, 'GradeFrame/AndroidPCframeA': { active: g === 3 }, 'GradeFrame/AndroidPCframeS': { active: g === 4 }, 'GradeFrame/AndroidPCframeSS': { active: g >= 5 },
        'anchor/AndroidPC': { texture: invenIcon(s.key) },
        'AndroidPC/PresetIndex': { active: false }, 'AndroidPC/PresetBgSp': { active: false }, 'Pos/PcState': { active: false }, 'MarkTable/goMarriage': { active: false },
        'AndroidPC/goUnLock': { active: false }, 'AndroidPC/goLock': { active: false }, 'Pos/Filter': { active: false }, 'AndroidPC/Select': { active: false },
        'Pos/Consumption_resource': { active: M.cost }, 'metal/lblMetal': { text: c[0].toLocaleString('en-US') }, 'Nutrient/lblNutrient': { text: c[1].toLocaleString('en-US') }, 'power/lblPower': { text: c[2].toLocaleString('en-US') },
        'AndroidPC/SquadBgSp': { active: keyIn(s.key) >= 0 }, 'SquadBgSp/SquadNumber': { text: '1' }, // 스쿼드에 들어 있는 전투원 표시
        'ClassType/type_1': { active: cls === 0 }, 'ClassType/type_2': { active: cls === 1 }, 'ClassType/type_3': { active: cls === 2 },
        'AndroidPC/Rank': { sprite: rankSprite(role, g) },
        'CoreLinkState/FullLink': { active: full }, 'CoreLinkState/Link': { active: !full },
        'AndroidPC/CharaNameLabel': { text: pcName(s.key) }, 'AndroidPC/LevelNumber': { text: String(s.level | 0) },
        'Pos/BtnSelect': { hit: s.key },
      };
      for (let k = 0; k < 5; k++) { const p = corePercent(s.key, cores[k]); const st = !cores[k] ? 'None' : p >= 100 ? 'Complete' : 'Incomplete'; for (const n of ['Complete', 'Incomplete', 'None']) cov[`Link/State${k + 1}/${n}`] = { active: !full && n === st }; }
      UI.draw(ctx, M.lay.invslot, { W: DW, H: DH, ox, oy, scale: 1, ov: cov, hit: (o, r, key) => cards.push([r, key]) });
    });
    ctx.restore();
    for (const [r, key] of cards) { const y0 = Math.max(r.y, DH / 2 - clip[3]), y1 = Math.min(r.y + r.h, DH / 2 - clip[1]); if (y1 > y0) hit(r.x, y0, r.w, y1 - y0, () => pick(key)); }
    // 정렬 메뉴 (PanelSort)
    if (M.sortOpen) {
      const sov = { 'PanelSort/BtnSortClose': { hit: 'sortClose' } };
      for (const [k] of SORTS) { sov[`Menu/${k}/btn_ON`] = { active: M.sort.by === k }; sov[`Menu/${k}/btn_OFF`] = { hit: { sort: k } }; }
      UI.draw(ctx, lay.filter((o) => o.path.includes('/PanelSort')), { W: DW, H: DH, ov: sov, hit: uiHit });
    }
  };
  M.wheel = function (dy) { if (!M.inv) return false; M.inv.scroll = Math.max(0, Math.min(M.inv.maxScroll || 0, (M.inv.scroll || 0) + dy)); return true; };

  // ---------------------------------------------------------------- 편성 불러오기 (ShareCode_Apply → BuildSharePlan → UIShareDetailPopup)
  const maxEnchant = (s) => (s.level | 0) * 3; // 목업: 강화 점수 한도 = 레벨×3
  function buildPlan(share) {
    const plan = { total: share.PCs.length, matched: 0, rows: [], lines: [], ally: {}, leader: -1 };
    const roster = SQ.alone && M.ready ? M.roster : null; // 전투 시뮬레이션 화면에서 연 경우: 코드의 전투원을 모두 가진 것으로 본다
    const used = new Set(), usedItem = new Set();
    for (const sp of share.PCs.slice().sort((a, b) => a.Slot - b.Slot)) {
      const name = pcName(sp.CharKey);
      let pc = roster ? roster[sp.CharKey] : X().shareToSpec(sp);
      if (pc && used.has(sp.CharKey)) pc = null;
      if (!pc) { plan.lines.push(`· ${name}: 미보유 (빈 슬롯)`); plan.rows.push({ sp, pc: null }); continue; }
      used.add(sp.CharKey); plan.matched++;
      const row = { sp, pc: clone(pc) };
      // 강화: 내 전투원의 최대 강화 수보다 많으면 비율대로 줄인다
      const ench = sp.Enchant.slice(), total = ench.reduce((a, b) => a + b, 0), max = maxEnchant(pc);
      if (total > max) { let remain = max; for (let i = 0; i < 6; i++) { ench[i] = max <= 0 ? 0 : Math.floor(sp.Enchant[i] * max / total); remain -= ench[i]; } for (let i = 0; remain > 0 && i < 6; i++) if (sp.Enchant[i] > ench[i]) { ench[i]++; remain--; } }
      Object.assign(row, { ench, enchTotal: total, enchMax: max, enchCut: total > max });
      // 링크 보너스: 풀링크일 때만 코드 값, 아니면 지금 값 유지
      let link = pc.linkBonusKey || '';
      if (sp.LinkBonus && coreTotal(pc) === MAX_TOTAL_CORE) link = sp.LinkBonus;
      else if (sp.LinkBonus && sp.LinkBonus !== (pc.linkBonusKey || '')) row.linkSkipped = true;
      row.link = link;
      // 장비(BuildSharePlan): 같은 키에서 같은 강화 > 더 높은 강화 > 더 낮은 강화, 그다음 강화 높은 순. 한 장비는 한 번만 쓴다
      const store = roster ? M.store : null;
      row.items = sp.Items.slice().sort((a, b) => a.Slot - b.Slot).map((si) => {
        if (!store) return { si, got: { key: si.Key, enchant: si.Enchant } };
        const rank = (it) => (it.enchant === si.Enchant ? 0 : it.enchant > si.Enchant ? 1 : 2);
        const best = store.filter((it) => it.key === si.Key && !usedItem.has(it.sn)).sort((a, b) => rank(a) - rank(b) || b.enchant - a.enchant)[0];
        if (best) usedItem.add(best.sn);
        return { si, got: best ? { key: best.key, enchant: best.enchant } : null };
      });
      const slots = L.stats.equipSlotsOf(sp.CharKey);
      const my = Object.assign(clone(pc), { points: Object.fromEntries(X().ENCH.map((k, i) => [k, ench[i]])), linkBonusKey: link });
      my.equips = slots.map((sl) => { const it = row.items.find((x) => x.si.Slot === sl.slotNo - 1); return it && it.got ? { key: it.got.key, enchant: it.got.enchant } : { key: '', enchant: 0 }; });
      while (my.equips.length && !my.equips[my.equips.length - 1].key) my.equips.pop();
      row.my = my; plan.ally[sp.Slot - 1] = my;
      if (sp.Slot === share.LeaderSlot) plan.leader = sp.Slot - 1;
      plan.rows.push(row);
      const notes = []; if (row.enchCut) notes.push(`강화 ${total}→${max}`); if (row.linkSkipped) notes.push('풀링크 아님(링크 보너스 제외)');
      const missing = row.items.filter((x) => !x.got).length, lower = row.items.filter((x) => x.got && x.got.enchant < x.si.Enchant).length;
      if (missing > 0) notes.push(`장비 ${missing}개 없음`); if (lower > 0) notes.push(`장비 ${lower}개 낮은 강화`);
      plan.lines.push(`· ${name}${(pc.level | 0) < sp.Level ? ` Lv${pc.level}(코드 Lv${sp.Level})` : ` Lv${pc.level}`}${notes.length ? ' - ' + notes.join(', ') : ''}`);
    }
    if (!plan.ally[plan.leader]) plan.leader = firstPos(plan.ally);
    return plan;
  }
  const sameSquad = (a, la, b, lb) => {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); if (ka.join() !== kb.join() || la !== lb) return false;
    const sig = (s) => JSON.stringify([s.key, X().ENCH.map((k) => +((s.points || {})[k] || 0)), (s.equips || []).filter((e) => e && e.key).map((e) => [e.key, e.enchant | 0]), s.linkBonusKey || '']);
    return ka.every((k) => sig(a[k]) === sig(b[k]));
  };
  M.openApply = function (share) {
    SQ.popup = null; // ShareCloseAll: 입력 창을 먼저 닫는다
    const plan = buildPlan(share);
    if (plan.matched === 0) { X().msg('코드에 있는 전투원을 하나도 보유하고 있지 않습니다.\n\n' + plan.lines.join('\n')); return; }
    if (sameSquad(X().A(), X().LEAD(), plan.ally, plan.leader)) { X().msg('지금 스쿼드가 이미 이 편성과 같습니다.'); return; }
    const model = detailModel(share, plan);
    SQ.popup = { kind: 'detail', share, plan, model, sel: Math.max(0, model.pcs.findIndex((p) => p.leader)), tip: null, card: null };
  };
  function applyPlan(plan) {
    if (SQ.alone && M.ready) { M.ally = clone(plan.ally); M.leader = plan.leader; M.save(); }
    else { // 전투 시뮬레이션 화면: 지금 스쿼드(배치 창 아군)를 코드대로
      C.setup.ally = clone(plan.ally); C.saveSetup(); const sq = X().cur(); sq.ally = clone(plan.ally); sq.leader = plan.leader; X().saveState(); C.emit('squad');
    }
    SQ.menu = null; // 성공하면 오른쪽 공유 패널 접기
    X().msg('편성 적용이 완료되었습니다.');
  }
  // ShareDetail_FromPlan: 코드 값 + 내 전투원 적용 후 값
  function statsOf(spec) {
    const u = unitOf(spec); if (!u) return null;
    const S = L.stats;
    return { hp: Math.trunc(S.getMaxHp(u)), atk: Math.trunc(S.getAtk(u)), def: Math.trunc(S.getDef(u)), acc: S.getApply(u) * 100, cri: S.getCri(u) * 100, eva: S.getEvade(u) * 100, ap: S.getTurnSpeed(u), u };
  }
  function detailModel(share, plan) {
    const pcs = plan.rows.slice().sort((a, b) => a.sp.Slot - b.sp.Slot).map((row) => {
      const sp = row.sp, pc = T('Table_PC', sp.CharKey);
      const d = { slot: sp.Slot, key: sp.CharKey, name: pcName(sp.CharKey), grade: sp.Grade > 0 ? sp.Grade : num(pc, 'StartGrade') || 1, level: sp.Level, skillLv: sp.HasSkill ? sp.SkillLv.slice() : null, cores: sp.HasCore ? sp.Cores.slice() : null, favorMax: sp.FavorMax, leader: sp.Slot === share.LeaderSlot, enchant: sp.Enchant.slice(), link: sp.LinkBonus || '', items: sp.Items.slice().sort((a, b) => a.Slot - b.Slot).map((it) => ({ slot: it.Slot, key: it.Key, enchant: it.Enchant })) };
      d.codeSpec = X().shareToSpec(sp); d.stat = statsOf(d.codeSpec);
      d.my = row.pc;
      if (row.pc) {
        Object.assign(d, { myEnch: row.ench, enchCut: row.enchCut, linkSkipped: row.linkSkipped, myLink: row.link, myStat: statsOf(row.my) });
        d.items.forEach((it, i) => { const got = row.items[i] && row.items[i].got; it.mine = !!got; it.myEnchant = got ? got.enchant : 0; });
      }
      return d;
    });
    const lead = pcs.find((p) => p.leader);
    return { title: '편성 불러오기', summary: `리더 ${lead ? lead.name : '없음'}   ·   전투원 ${plan.matched}/${plan.total}명 보유`, pcs };
  }

  // ---- 상세 창 그리기 (UIShareDetailPopup: W 1800 × H 1040, 가운데 원점·위쪽 +)
  const PW = 1800, PH = 1040;
  const C_DIM = 'rgba(0,0,0,0.75)', C_PANEL = 'rgba(255,255,255,0.05)', C_LINE = 'rgba(255,255,255,0.14)', C_SUB = 'rgb(184,196,212)', C_YELLOW = 'rgb(255,201,51)', C_BOXDARK = 'rgb(15,18,23)';
  const T_WARN = '[FFC933]', T_BAD = '[FF6B5A]', T_GOOD = '[7CE07C]', T_DIM = '[9AA4AE]', T_END = '[-]';
  const BODY_TOP = 198, BODY_BOTTOM = -372, L_X0 = -865, L_X1 = -345, M_X0 = -320, M_X1 = 320, R_X0 = 345, R_X1 = 865;
  const cx = (x) => 960 + x, cy = (y) => 540 - y;
  const FONT = (s) => `700 ${s}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
  // NGUI 글(색 코드 [RRGGBB]…[-]): 기준점 L·R·C·TL, 폭을 주면 넘칠 때 글자를 줄인다(ShrinkContent)
  function label(ctx, s, size, x, y, pivot, o) {
    o = o || {}; const base = o.color || '#fff';
    const lines = String(s).split('\n'); ctx.save(); let sz = size; ctx.font = FONT(sz); ctx.textBaseline = 'middle';
    const plain = (t) => t.replace(/\[(?:[0-9a-fA-F]{6}|-)\]/g, '');
    if (o.w) { const mw = Math.max(...lines.map((l) => ctx.measureText(plain(l)).width)); if (mw > o.w) { sz = Math.max(8, Math.floor(sz * o.w / mw)); ctx.font = FONT(sz); } if (o.h && lines.length * sz * 1.15 > o.h) { sz = Math.max(8, Math.floor(o.h / (lines.length * 1.15))); ctx.font = FONT(sz); } }
    const lh = sz * 1.15, X0 = cx(x), Y0 = cy(y);
    const totalH = lh * lines.length; let ty = pivot === 'TL' ? Y0 + lh / 2 : Y0 - totalH / 2 + lh / 2;
    for (const line of lines) {
      const segs = []; let cur = base, last = 0, m; const re = /\[([0-9a-fA-F]{6}|-)\]/g;
      while ((m = re.exec(line))) { if (m.index > last) segs.push([line.slice(last, m.index), cur]); cur = m[1] === '-' ? base : '#' + m[1]; last = m.index + m[0].length; }
      if (last < line.length) segs.push([line.slice(last), cur]);
      const tw = segs.reduce((a, g) => a + ctx.measureText(g[0]).width, 0);
      let tx = pivot === 'R' ? X0 - tw : pivot === 'C' ? X0 - tw / 2 : X0;
      for (const [t, c] of segs) { if (o.outline) { ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, sz * 0.14); ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.strokeText(t, tx, ty); } ctx.fillStyle = c; ctx.fillText(t, tx, ty); tx += ctx.measureText(t).width; }
      ty += lh;
    }
    ctx.restore();
  }
  const box = (ctx, x, y, w, h, color) => { ctx.save(); ctx.fillStyle = color; ctx.fillRect(cx(x) - w / 2, cy(y) - h / 2, w, h); ctx.restore(); }; // 가운데 기준
  const darkCache = new Map();
  function darkened(im, k) { // NGUI 색 곱하기(예: 미보유 초상화 0.35, 없는 장비 0.4)
    let m = darkCache.get(im); if (!m) darkCache.set(im, m = {}); if (m[k]) return m[k];
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const g = cv.getContext('2d');
    g.drawImage(im, 0, 0); g.globalCompositeOperation = 'multiply'; const v = Math.round(k * 255); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, 0, cv.width, cv.height); g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0);
    return (m[k] = cv);
  }
  const pic = (ctx, im, x, y, w, h, alpha, mul) => { if (!im) return; ctx.save(); if (alpha !== undefined) ctx.globalAlpha = alpha; ctx.drawImage(mul ? darkened(im, mul) : im, cx(x) - w / 2, cy(y) - h / 2, w, h); ctx.restore(); };
  const hitC = (x, y, w, h, fn) => X().hit(cx(x) - w / 2, cy(y) - h / 2, w, h, fn);
  const comma = (v) => (Number.isInteger(v) ? v.toLocaleString('en-US') : String(v));
  const d2 = (v) => { const t = Math.trunc(Math.round((Number(v) || 0) * 100000) / 1000) / 100; return String(+t.toFixed(2)); };
  function diff(a, b, suf) {
    if (a == null || b == null) return '';
    const d = b - a; if (Math.abs(d) < 0.005) return T_DIM + '같음' + T_END;
    const v = (Math.abs(d - Math.round(d)) < 0.005 ? (d > 0 ? '+' : '-') + Math.abs(Math.round(d)).toLocaleString('en-US') : (d > 0 ? '+' : '-') + +Math.abs(d).toFixed(2)) + suf;
    return (d > 0 ? T_GOOD : T_BAD) + v + T_END;
  }
  const enchText = (e) => { const parts = []; let sum = 0; e.forEach((v, i) => { sum += v; if (v > 0) parts.push(['공격', '방어', '체력', '적중', '회피', '치명'][i] + ' ' + v); }); return parts.length ? parts.join('  ') + '  ' + T_DIM + `(합 ${sum})` + T_END : T_DIM + '없음' + T_END; };
  const gradeText = (g) => ({ 5: W('1211'), 4: W('1212'), 3: W('1213'), 2: W('1214') }[g] || '') + ' ' + W('664');
  const classRole = (k) => { const pc = T('Table_PC', k); return ({ 0: W('201'), 1: W('202'), 2: W('203') }[num(pc, 'ActorClassType')] || '') + ' ' + ({ 0: W('204'), 1: W('205'), 2: W('206') }[num(pc, 'RoleType')] || ''); };
  const linkName = (k) => (!k ? '없음' : (M.text && M.text.link[k]) || k);
  function yellow(ctx, text, x, y, w, h, fn) { // UISquadSelectSlot BtnSquadEdit 복제: UI_Disassemble_EquipTap_Btn_Active 9분할, 글자 30 검정
    const { sprite, rect } = X();
    if (!sprite(ctx, 'UI_Disassemble_EquipTap_Btn_Active', cx(x) - w / 2, cy(y) - h / 2, w, h)) rect(ctx, cx(x) - w / 2, cy(y) - h / 2, w, h, C_YELLOW);
    label(ctx, text, 30, x, y, 'C', { color: '#000' }); hitC(x, y, w, h, fn);
  }
  function skillsOf(d) { // CollectShareSkills: 그 등급에서 쓰는 스킬(칸 종류 1~5), 아이콘·레벨
    const pc = T('Table_PC', d.key); if (!pc) return [];
    const groups = L.stats.groupSkillsByCondition(pc.SkillGroupIndex || '', d.grade);
    const types = X().skillSlotTypes(d.key); // 스펙의 스킬 레벨 순서(최대 등급 기준 묶음)
    return groups.map((g) => ({ key: g.key, type: num(T('Table_Skill', g.key), 'SkillSlotType') })).filter((s) => s.type >= 1 && s.type <= 5).slice(0, 6).map((s) => {
      const j = types.indexOf(s.type);
      const lv = d.skillLv && d.skillLv[s.type] > 0 ? d.skillLv[s.type] : (j >= 0 ? (d.codeSpec.skillLevels || [])[j] : 0) || 10; // 예전 코드(스킬 정보 없음)는 10레벨로 본다
      let mine = -1; if (d.my) mine = j >= 0 ? ((d.my.skillLevels || [])[j] || 0) : 0;
      return Object.assign(s, { lv, mine, assumed: !d.skillLv });
    });
  }
  M.drawDetail = function (ctx, P) {
    const { DW, DH, hit, sprite, spr } = X(), m = P.model, d = m.pcs[P.sel] || m.pcs[0];
    const close = () => { SQ.popup = null; };
    box(ctx, 0, 0, DW, DH, C_DIM); hit(0, 0, DW, DH, () => {}, 'default');
    if (!sprite(ctx, 'UI_Popup_BG_01', cx(-PW / 2), cy(PH / 2), PW, PH)) box(ctx, 0, 0, PW, PH, 'rgba(26,31,38,.98)'); // 프리셋 상세 창 배경 그림(BgSp)
    hitC(0, 0, PW, PH, () => { P.tip = null; });
    const left = -PW / 2 + 60;
    label(ctx, m.title, 48, left, PH / 2 - 60, 'L');
    label(ctx, m.summary, 28, left, PH / 2 - 110, 'L', { color: C_SUB });
    label(ctx, 'X', 48, PW / 2 - 60, PH / 2 - 62, 'C', { color: C_SUB }); hitC(PW / 2 - 60, PH / 2 - 62, 70, 70, close);
    // 초상화 줄
    const py = PH / 2 - 222, px0 = left + 70;
    m.pcs.forEach((p, i) => {
      const x = px0 + i * 170, missing = !p.my;
      if (i === P.sel) box(ctx, x, py, 150, 150, C_YELLOW);
      box(ctx, x, py, 142, 142, C_BOXDARK);
      pic(ctx, invenIcon(p.key), x, py, 138, 138, 1, missing ? 0.35 : 0);
      label(ctx, 'Lv.' + p.level, 27, x + 64, py - 52, 'R', { outline: true });
      if (p.leader) label(ctx, T_WARN + '리더' + T_END, 27, x - 64, py + 50, 'L', { outline: true });
      if (missing) label(ctx, T_BAD + '미보유' + T_END, 28, x, py, 'C', { outline: true });
      hitC(x, py, 138, 138, () => { P.sel = i; P.tip = null; P.card = null; });
    });
    box(ctx, 0, BODY_TOP + 15, PW - 100, 2, C_LINE);
    // 버튼: 취소 · 적용
    const bw = 260, gap = 40, bx = -(2 * bw + gap) / 2 + bw / 2;
    yellow(ctx, '취소', bx, -PH / 2 + 62, bw, 80, close);
    yellow(ctx, '적용', bx + bw + gap, -PH / 2 + 62, bw, 80, () => { close(); applyPlan(P.plan); });
    if (d) drawBody(ctx, P, d);
  };
  function drawBody(ctx, P, d) {
    const { sprite } = X(), cmp = true, my = d.my;
    for (const [x0, x1] of [[L_X0, L_X1], [M_X0, M_X1], [R_X0, R_X1]]) box(ctx, (x0 + x1) / 2, (BODY_TOP + BODY_BOTTOM) / 2, x1 - x0, BODY_TOP - BODY_BOTTOM, C_PANEL);
    const pc = T('Table_PC', d.key);
    // ── 왼쪽: 전투원
    const lx = L_X0 + 25, lr = L_X1 - 25, lw = L_X1 - L_X0 - 40, lc = (L_X0 + L_X1) / 2;
    sprite(ctx, rankSprite(num(pc, 'RoleType'), d.grade), cx(lx + 50) - 50, cy(BODY_TOP - 64) - 50, 100, 100, { slice: false });
    label(ctx, d.name, 34, lx + 115, BODY_TOP - 38, 'L', { w: 240, h: 42 });
    label(ctx, classRole(d.key), 24, lx + 115, BODY_TOP - 78, 'L', { color: C_SUB });
    let lvLine = T_DIM + 'Lv.' + d.level + '  ' + gradeText(d.grade) + T_END;
    if (my) { const low = (my.level | 0) < d.level || (my.grade | 0) < d.grade; lvLine += '\n' + (low ? T_WARN : T_DIM) + '내 Lv.' + my.level + '  ' + gradeText(my.grade | 0) + T_END; }
    label(ctx, lvLine, 23, lx + 115, BODY_TOP - 96, 'TL', { w: 250, h: 56 });
    for (let s = 0; s < 9; s++) { // 배치 3×3
      const col = s % 3, row = Math.floor(s / 3), px = lr - 76 + col * 38, py = BODY_TOP - 34 - row * 38, on = s === d.slot - 1;
      if (!sprite(ctx, 'Bg_TextBallon01', cx(px) - 16.5, cy(py) - 16.5, 33, 33, { slice: false, tint: on ? C_YELLOW : undefined, alpha: on ? 1 : 0.35 })) box(ctx, px, py, 31, 31, on ? C_YELLOW : C_LINE);
    }
    box(ctx, lc, BODY_TOP - 160, lw, 2, C_LINE);
    label(ctx, '풀링크 보너스', 26, lx, BODY_TOP - 190, 'L', { color: C_SUB });
    let link = d.link ? linkName(d.link) : T_DIM + '설정 안 함' + T_END;
    if (my && d.linkSkipped) link += '  ' + T_WARN + '(내 전투원 미적용)' + T_END;
    label(ctx, link, 26, lr, BODY_TOP - 190, 'R', { w: 280, h: 32 });
    label(ctx, '호감도 보너스', 26, lx, BODY_TOP - 230, 'L', { color: C_SUB });
    let favor = d.favorMax ? T_GOOD + '받음' + T_END : T_DIM + '없음' + T_END;
    if (my) favor += '  ' + T_DIM + '(내 ' + ((my.favor || 0) * 100 >= X().favorMaxPoint() ? '받음' : '없음') + ')' + T_END;
    label(ctx, favor, 26, lr, BODY_TOP - 230, 'R');
    box(ctx, lc, BODY_TOP - 258, lw, 2, C_LINE);
    const cores = d.cores || [d.key, d.key, d.key, d.key, d.key];
    const coreSum = cores.reduce((a, k) => a + corePercent(d.key, k), 0);
    label(ctx, '코어 링크', 26, lx, BODY_TOP - 288, 'L', { color: C_SUB });
    let coreHead = '합 ' + coreSum + '%' + (d.cores ? '' : T_DIM + ' (가정)' + T_END);
    if (my) { const mySum = coreTotal(my); coreHead += '  ' + (mySum < coreSum ? T_WARN : T_DIM) + '(내 ' + mySum + '%)' + T_END; }
    label(ctx, coreHead, 26, lr, BODY_TOP - 288, 'R');
    for (let i = 0; i < 5; i++) {
      const x = lx + 42 + i * 96, y = BODY_TOP - 358;
      box(ctx, x, y, 84, 84, C_BOXDARK);
      if (cores[i] && T('Table_PC', cores[i])) pic(ctx, invenIcon(cores[i]), x, y, 80, 80); else label(ctx, T_DIM + '빈 칸' + T_END, 22, x, y, 'C');
      const cp = corePercent(d.key, cores[i]);
      box(ctx, x, y - 30, 84, 24, 'rgba(0,0,0,0.62)'); // 퍼센트는 코어 칸 안 아래쪽(아래 '스킬' 제목과 겹치지 않게)
      label(ctx, (cp >= 100 ? '' : T_WARN) + cp + '%' + (cp >= 100 ? '' : T_END), 20, x, y - 30, 'C');
    }
    box(ctx, lc, BODY_TOP - 400, lw, 2, C_LINE);
    label(ctx, '스킬', 26, lx, BODY_TOP - 428, 'L', { color: C_SUB });
    label(ctx, T_DIM + '누르면 설명' + T_END, 22, lr, BODY_TOP - 428, 'R');
    const sks = skillsOf(d), step = sks.length > 5 ? 80 : 96, size = sks.length > 5 ? 70 : 80;
    if (!sks.length) label(ctx, T_DIM + '스킬 정보 없음' + T_END, 26, lx, BODY_TOP - 480, 'L');
    sks.forEach((sk, i) => {
      const x = lx + size / 2 + 2 + i * step, y = BODY_TOP - 486;
      ctx.save(); ctx.beginPath(); ctx.arc(cx(x), cy(y), size / 2, 0, Math.PI * 2); ctx.clip(); pic(ctx, img('ui/skill/' + C.skillIcon(sk.key) + '.png'), x, y, size, size); ctx.restore();
      let lvText = 'Lv.' + sk.lv; if (sk.assumed) lvText = T_DIM + lvText + T_END;
      if (sk.mine >= 0) lvText = sk.lv + '→' + (sk.mine < sk.lv ? T_BAD : sk.mine > sk.lv ? T_GOOD : '') + (sk.mine === 0 ? '없음' : String(sk.mine)) + (sk.mine !== sk.lv ? T_END : '');
      label(ctx, lvText, 23, x, y - size / 2 - 16, 'C');
      hitC(x, y, size, size, () => { P.tip = { sk, x, y, half: size / 2 }; });
    });
    // ── 가운데: 능력치
    const mx = M_X0 + 25, colCode = cmp ? M_X0 + 340 : M_X1 - 30, colMine = M_X0 + 490, colDiff = M_X1 - 25;
    label(ctx, '능력치', 30, mx, BODY_TOP - 34, 'L');
    label(ctx, T_DIM + '코드' + T_END, 24, colCode, BODY_TOP - 34, 'R');
    label(ctx, T_DIM + '내 적용 후' + T_END, 24, colMine, BODY_TOP - 34, 'R');
    label(ctx, T_DIM + '차이' + T_END, 24, colDiff, BODY_TOP - 34, 'R');
    box(ctx, (M_X0 + M_X1) / 2, BODY_TOP - 64, M_X1 - M_X0 - 40, 2, C_LINE);
    const cs = d.stat, ms = d.myStat;
    const rows = [['레벨', d.level, my ? my.level | 0 : null, 'i'], ['HP', cs && cs.hp, ms && ms.hp, 'i'], ['공격력', cs && cs.atk, ms && ms.atk, 'i'], ['방어력', cs && cs.def, ms && ms.def, 'i'],
      ['적중률', cs && cs.acc, ms && ms.acc, '%'], ['치명타', cs && cs.cri, ms && ms.cri, '%'], ['회피율', cs && cs.eva, ms && ms.eva, '%'], ['AP 회복 속도', cs && cs.ap, ms && ms.ap, 'f']];
    const fmtv = (v, k) => (v == null ? null : k === 'i' ? comma(Math.trunc(v)) : d2(v));
    let ry = BODY_TOP - 96;
    rows.forEach(([name, a, b, k], i) => {
      if (i % 2 === 1) box(ctx, (M_X0 + M_X1) / 2, ry, M_X1 - M_X0 - 30, 40, 'rgba(255,255,255,0.035)');
      const suf = k === '%' ? '%' : '';
      label(ctx, name, 26, mx, ry, 'L', { color: C_SUB });
      const as = fmtv(a, k), bs = fmtv(b, k);
      label(ctx, as != null ? as + suf : T_DIM + '-' + T_END, 26, colCode, ry, 'R');
      if (!my) { if (i === 0) label(ctx, T_BAD + '미보유' + T_END, 26, colMine, ry, 'R'); }
      else { label(ctx, bs != null ? bs + suf : T_DIM + '-' + T_END, 26, colMine, ry, 'R'); label(ctx, diff(as != null ? +as.replace(/,/g, '') : null, bs != null ? +bs.replace(/,/g, '') : null, suf), 26, colDiff, ry, 'R'); }
      ry -= 40;
    });
    ry -= 8; box(ctx, (M_X0 + M_X1) / 2, ry + 12, M_X1 - M_X0 - 40, 2, C_LINE); ry -= 20; // 강화 분배
    label(ctx, '강화', 26, mx, ry, 'L', { color: C_SUB });
    label(ctx, enchText(d.enchant), 25, mx + 110, ry, 'L', { w: M_X1 - mx - 130, h: 34 });
    if (my && d.myEnch) { ry -= 40; label(ctx, T_DIM + '내 적용' + T_END, 26, mx, ry, 'L'); label(ctx, (d.enchCut ? T_WARN : '') + enchText(d.myEnch) + (d.enchCut ? T_END : ''), 25, mx + 110, ry, 'L', { w: M_X1 - mx - 130, h: 34 }); }
    // ── 오른쪽: 장비
    const rx = R_X0 + 25;
    label(ctx, '장비', 30, rx, BODY_TOP - 34, 'L');
    box(ctx, (R_X0 + R_X1) / 2, BODY_TOP - 64, R_X1 - R_X0 - 40, 2, C_LINE);
    if (!d.items.length) label(ctx, T_DIM + '장착한 장비 없음' + T_END, 26, rx, BODY_TOP - 110, 'L');
    d.items.slice(0, 4).forEach((it, i) => {
      const y = BODY_TOP - 132 - i * 126, ix = rx + 56;
      if (!sprite(ctx, 'UI_Common_Frame_04', cx(ix) - 56, cy(y) - 56, 112, 112, { slice: false })) box(ctx, ix, y, 112, 112, C_LINE);
      pic(ctx, itemIcon(it.key), ix, y, 104, 104, 1, my && !it.mine ? 0.4 : 0);
      if (it.enchant > 0) label(ctx, '+' + it.enchant, 25, ix + 52, y + 38, 'R', { outline: true });
      const tx = rx + 128, w = R_X1 - tx - 20, te = T('Table_ItemEquip', it.key);
      label(ctx, te ? L.name(te.ItemName, it.key) : it.key, 27, tx, y + 20, 'L', { w, h: 34 });
      const sub = !my ? T_DIM + (it.enchant > 0 ? '강화 +' + it.enchant : '강화 없음') + T_END : !it.mine ? T_BAD + '내게 없음 (빠짐)' + T_END : it.myEnchant < it.enchant ? T_WARN + `내 장비 +${it.myEnchant} (코드 +${it.enchant})` + T_END : T_GOOD + '보유 +' + it.myEnchant + T_END;
      label(ctx, sub, 24, tx, y - 20, 'L', { w, h: 28 });
      const hx = (rx + R_X1 - 20) / 2; hitC(hx, y, R_X1 - 20 - rx, 120, () => { P.card = P.card && P.card.key === it.key && P.card.slot === it.slot ? null : it; P.tip = null; });
    });
    label(ctx, T_WARN + '노란색' + T_END + '은 내 계정에 맞춰 바뀌는 부분, ' + T_BAD + '빨간색' + T_END + '은 없어서 빠지는 부분입니다.   장비를 누르면 장비 정보, 초상화를 길게 누르면 전투원 정보', 23, 0, -PH / 2 + 128, 'C', { color: C_SUB, w: PW - 120, h: 30 });
    if (P.card) drawEquipCard(ctx, P, P.card, my, d.key);
    if (P.tip) drawSkillTip(ctx, P, d);
  }
  // 장비 정보 카드 (ToggleEquipCard): 능력치 칸 위에 뜬다
  function drawEquipCard(ctx, P, it, cmp, pcKey) {
    const { sprite } = X(), te = T('Table_ItemEquip', it.key); if (!te) return;
    const x0 = M_X0 + 6, x1 = M_X1 - 6, top = BODY_TOP - 6, bottom = BODY_BOTTOM + 6, mxc = (x0 + x1) / 2, w = x1 - x0;
    box(ctx, mxc, (top + bottom) / 2, w, top - bottom, 'rgba(13,15,20,.98)'); hitC(mxc, (top + bottom) / 2, w, top - bottom, () => {});
    box(ctx, mxc, top - 2, w, 4, C_YELLOW); box(ctx, x1 - 2, (top + bottom) / 2, 3, top - bottom, C_LINE);
    const lx = x0 + 28, iy = top - 85;
    if (!sprite(ctx, 'UI_Common_Frame_04', cx(lx + 60) - 60, cy(iy) - 60, 120, 120, { slice: false })) box(ctx, lx + 60, iy, 120, 120, C_LINE);
    pic(ctx, itemIcon(it.key), lx + 60, iy, 112, 112);
    if (it.enchant > 0) label(ctx, '+' + it.enchant, 28, lx + 116, iy + 42, 'R', { outline: true });
    // StringHelper.GetItemGradeSprName: 칩(0)·OS(1)·보조 장비(2) + 등급
    const r = ['B', 'A', 'S', 'SS', 'SSS'][Math.max(0, num(te, 'ItemGrade') - 2)] || 'B';
    const gname = 'UI_Icon_Item_' + (['Chip', 'OS', 'Item'][num(te, 'ItemType')] || 'Item') + r + '_Small';
    sprite(ctx, gname, cx(lx + 160) - 22, cy(iy + 30) - 22, 44, 44, { slice: false });
    label(ctx, L.name(te.ItemName, it.key), 32, lx + 190, iy + 28, 'L', { w: x1 - lx - 240, h: 40 });
    let sub = it.enchant > 0 ? '강화 +' + it.enchant : '강화 없음';
    if (cmp) sub += '   ' + (!it.mine ? T_BAD + '내게 없음' + T_END : it.myEnchant < it.enchant ? T_WARN + '내 장비 +' + it.myEnchant + T_END : T_GOOD + '보유 +' + it.myEnchant + T_END);
    label(ctx, sub, 26, lx + 145, iy - 22, 'L', { color: C_SUB });
    label(ctx, 'X', 40, x1 - 32, top - 38, 'C'); hitC(x1 - 32, top - 38, 60, 60, () => { P.card = null; });
    const ty = iy - 80; box(ctx, mxc, ty + 12, w - 40, 2, C_LINE);
    const { simple, detail } = equipDesc(te, it.key, it.enchant);
    const sh = wrapLabel(ctx, simple, 27, lx, ty - 4, w - 56, -9999);
    const dy = ty - 4 - sh - 18;
    if (detail && detail !== simple) wrapLabel(ctx, detail, 24, lx, dy, w - 56, bottom + 50, C_SUB);
    label(ctx, T_DIM + '길게 누르면 장비도감 정보 창' + T_END, 22, mxc, bottom + 22, 'C');
  }
  // DescriptHelper.GetItemDesc / GetEquipDetailDesc: 장비 능력치 값을 설명에 넣고, 그 강화 단계 효과(Lv{n}_BuffIndex)의 설명 줄을 붙인다
  const ngui = (s) => String(s || '').replace(/\[\/?c\]/g, '').replace(/\[([0-9a-fA-F]{6})[0-9a-fA-F]{2}\]/g, '[$1]').replace(/_x000D_/g, '');
  const csFloat = (v) => String(+Math.fround(v).toPrecision(7)); // C# float.ToString()
  const fmtArgs = (s, args) => String(s).replace(/\{(\d+)(:[^}]*)?\}/g, (m, i) => (args[+i] !== undefined ? args[+i] : m));
  function equipDesc(te, key, enchant) {
    const types = Array.isArray(te.DefaultAttrType) ? te.DefaultAttrType.map(Number) : te.DefaultAttrType != null ? [Number(te.DefaultAttrType)] : [];
    const raw = te['Lv' + enchant + '_DefaultAttrValue'], vals = (Array.isArray(raw) ? raw : raw != null ? [raw] : []).map(Number);
    const args = types.length === vals.length ? types.map((t, i) => csFloat(vals[i]) + ([L.E.ACTOR_ATTR_TYPE.APPLY, L.E.ACTOR_ATTR_TYPE.EVADE, L.E.ACTOR_ATTR_TYPE.CRI, L.E.ACTOR_ATTR_TYPE.FIRE_RESIST, L.E.ACTOR_ATTR_TYPE.ICE_RESIST, L.E.ACTOR_ATTR_TYPE.LIGHTNING_RESIST].includes(t) ? '%' : '')) : [];
    const simple = ngui(fmtArgs((M.text && M.text.itemDesc[key]) || '', args));
    let detail = ngui(fmtArgs((M.text && M.text.itemDetail && M.text.itemDetail[key]) || '', args));
    const rows = M.text && M.text.equipBuff && M.text.equipBuff[te['Lv' + enchant + '_BuffIndex']];
    if (rows) {
      const lv = enchant - 1;
      for (const r of rows) {
        if (!r) continue; const [text, out, v0, vl] = r;
        if (out === 2) { detail += '\n' + ngui(text); continue; } // NUM_OUTPUTTYPE.NONE
        let v = v0 + vl * lv; if (out === 1) v *= 100; // 장착자가 없으므로 능력치 곱하기 없음
        let s = d2(Math.abs(v)); if (v > 0) s = '+' + s; else if (v < 0) s = '-' + s;
        detail += '\n' + ngui(fmtArgs(text, [s]));
      }
    }
    return { simple, detail };
  }
  function wrapLabel(ctx, s, size, x, yTop, width, yMin, color) { // 왼쪽 위 기준 줄바꿈 글(ResizeHeight)
    ctx.save(); ctx.font = FONT(size); const plain = (t) => t.replace(/\[(?:[0-9a-fA-F]{6}|-)\]/g, ''); const out = [];
    for (const para of String(s).split('\n')) { let line = ''; for (const ch of Array.from(para)) { const nx = line + ch; if (ctx.measureText(plain(nx)).width > width && plain(line).length) { out.push(line); line = ch; } else line = nx; } out.push(line); }
    ctx.restore(); let y = yTop; const lh = size * 1.15;
    for (const ln of out) { if (y - lh < yMin) break; label(ctx, ln, size, x, y, 'TL', color ? { color } : undefined); y -= lh; }
    return out.length * lh;
  }
  // 스킬 설명 말풍선 (ShowSkill): 누른 아이콘 바로 위, 아무 데나 누르면 닫힘
  function drawSkillTip(ctx, P, d) {
    const t = P.tip, sk = t.sk; const st = d.stat || d.myStat; const u = st && st.u;
    const usk = u && (u.skills || []).find((s) => s.key === sk.key);
    const lvTab = usk && usk.levelTable;
    let desc = ''; try { desc = usk && window.DETAIL && DETAIL.skillText ? DETAIL.skillText(u, usk) : ''; } catch (e) { desc = ''; }
    if (!desc) desc = C.skillName(sk.key);
    const dist = lvTab ? (Number(lvTab.Distance) || 0) : 0, ap = lvTab ? (Number(lvTab.NeedActionPoint) || 0) : 0;
    const head = `Lv. ${sk.lv} ${C.skillName(sk.key)}` + '      ' + T_DIM + `AP ${ap}   사거리 ${dist}` + T_END;
    const Wt = 840;
    ctx.save(); ctx.font = FONT(26); const plain = (s) => s.replace(/\[(?:[0-9a-fA-F]{6}|-)\]/g, ''); let lines = 0;
    for (const para of String(desc).split('\n')) { let line = '', n = 1; for (const ch of Array.from(para)) { const nx = line + ch; if (ctx.measureText(plain(nx)).width > Wt - 60 && plain(line).length) { n++; line = ch; } else line = nx; } lines += n; }
    ctx.restore();
    const hH = 30 * 1.15, bH = lines * 26 * 1.15, total = 40 + hH + 14 + bH;
    const W2 = PW / 2, tcx = Math.max(-W2 + Wt / 2 + 20, Math.min(W2 - Wt / 2 - 20, t.x)), tcy = t.y + t.half + 18 + total / 2;
    X().hit(0, 0, X().DW, X().DH, () => { P.tip = null; }, 'default');
    box(ctx, tcx, tcy, Wt, total, 'rgba(10,13,18,.96)'); box(ctx, tcx, tcy + total / 2 - 1, Wt, 3, C_YELLOW);
    box(ctx, t.x, tcy - total / 2 - 8, 4, 16, C_YELLOW);
    const top = tcy + total / 2;
    label(ctx, head, 30, tcx - Wt / 2 + 30, top - 20, 'TL');
    wrapLabel(ctx, desc, 26, tcx - Wt / 2 + 30, top - 20 - hH - 14, Wt - 60, -9999);
  }

  // ---------------------------------------------------------------- 테스트용 코드 예시 (V1.53, 유니티에는 없는 버튼)
  //  목업 계정(처음 편성 + 예비 5명 + 장비 보관함) 기준으로 불러오기 창에서 서로 다른 경우가 보이도록 만든 공유 코드 5개.
  //  누르면 그 코드를 클립보드에 복사한다. [공유] → [코드 입력] → [붙여넣기] → [확인]으로 넣어 본다.
  const UNOWNED = ['Char_3P_Sowan_N', 'Char_BR_Leprechaun_N', 'Char_3P_Fotia_N', 'Char_BR_Gnome_N', 'Char_3P_Rhea_N', 'Char_BR_Brownie_N', 'Char_BR_Cheshire_N', 'Char_3P_Annie_N'];
  function unownedKeys(n) {
    const out = UNOWNED.filter((k) => T('Table_PC', k) && !M.roster[k]);
    for (const k of Object.keys((C.ICONS.pcTbar) || {})) { if (out.length >= n) break; if (/_N$/.test(k) && !M.roster[k] && !out.includes(k) && T('Table_PC', k) && num(T('Table_PC', k), 'IsUse') === 1) out.push(k); }
    return out.slice(0, n);
  }
  // 전투원 한 명의 코드 값. o: { pos, key, lv, grade, ench, items:[[칸번호(0~3), 후보 순번, 강화]], favor, cores, link, skill }
  function exPC(o) {
    const pc = T('Table_PC', o.key), own = M.roster[o.key];
    const slots = L.stats.equipSlotsOf(o.key);
    const items = (o.items || []).map(([i, nth, en]) => { const c = equipCands(o.key, i)[nth]; return c && slots[i] ? { Slot: slots[i].slotNo - 1, Key: c, Enchant: en } : null; }).filter(Boolean);
    const sk = o.skill || (own ? Math.max(1, ...(own.skillLevels || [10])) : 10), cores = o.cores === 'full' ? [o.key, o.key, o.key, o.key, o.key] : [null, null, null, null, null];
    const link = o.link ? ((M.text && M.text.pcLink[o.key]) || [])[0] || '' : '';
    return { Slot: o.pos + 1, CharKey: o.key, Grade: o.grade || (own ? own.grade | 0 : num(pc, 'StartGrade')), Level: o.lv || (own ? own.level | 0 : 50), Enchant: o.ench || [0, 0, 0, 0, 0, 0], LinkBonus: link,
      HasAI: false, AIFirst: 0, AICond1: 0, AITarget1: 0, AICond2: 0, AITarget2: 0, Items: items, HasSkill: true, SkillLv: [0, sk, sk, sk, sk, sk], HasCore: true, Cores: cores, FavorMax: !!o.favor };
  }
  function exShare(list, leaderPos) { return { Region: X().REGION_DOMESTIC, LeaderSlot: leaderPos + 1, PCs: list.map(exPC) }; }
  const OWN4 = (key) => [[0, 0, 7], [1, 0, 7], [2, 0, 7], [3, 0, 7]]; // 보관함과 같은 장비·같은 강화
  let exMemo = null;
  M.examples = function () {
    if (exMemo && M.text) return exMemo;
    return (exMemo = buildExamples());
  };
  function buildExamples() {
    const base = BASE;
    const un = unownedKeys(5);
    return [
      { name: '① 보유 · 그대로', desc: '내 전투원 · 같은 장비', share: exShare(base.map(([pos, key]) => ({ pos, key, ench: [10, 10, 10, 5, 5, 5], items: OWN4(key) })), 1) },
      { name: '② 보유 · 능력치 다름', desc: '레벨·강화 초과, 장비 차이', share: exShare(base.map(([pos, key], i) => ({ pos, key, lv: 100, grade: 5, ench: [60, 40, 30, 20, 20, 30], favor: true, cores: 'full', link: true, skill: 10,
        items: [[0, 0, 10], [1, 1 + i, 10], [2, 0, 7], [3, 2, 5]] })), 1) },
      { name: '③ 미보유만', desc: '내게 없는 전투원 5명', share: exShare(un.map((key, i) => ({ pos: [0, 1, 2, 4, 5][i], key, lv: 90, ench: [20, 20, 20, 10, 10, 10], items: [[0, 0, 10], [2, 0, 10]] })), 0) },
      { name: '④ 보유 · 미보유 섞임', desc: '예비 + 없는 전투원', share: exShare([
        { pos: 0, key: 'Char_3P_Alexandra_N', ench: [30, 30, 30, 0, 0, 0], items: OWN4('Char_3P_Alexandra_N') },
        { pos: 3, key: 'Char_3P_Labiata_N', lv: 100, ench: [50, 50, 50, 50, 50, 50], items: [[0, 0, 10], [1, 3, 10]] },
        { pos: 4, key: 'Char_3P_Daphne_N', items: OWN4('Char_3P_Daphne_N') },
        { pos: 6, key: un[0] || 'Char_3P_Sowan_N', lv: 100, items: [[0, 0, 10]] },
        { pos: 7, key: un[1] || 'Char_BR_Leprechaun_N', lv: 80 }], 3) },
      { name: '⑤ 2명 · 배치 다름', desc: '리더·자리 바뀜, 낮은 레벨', share: exShare([
        { pos: 7, key: 'Char_3P_Hachiko_N', lv: 40, skill: 5, ench: [5, 5, 5, 0, 0, 0] },
        { pos: 2, key: 'Char_BR_NightAngel_N', lv: 30, skill: 3, items: [[0, 0, 3]] }], 7) },
    ];
  }
  M.copyExample = async function (i) {
    const ex = M.examples()[i]; if (!ex) return '';
    const code = SQ.encode(ex.share); M.lastExample = code; SQ.lastCode = code; // 시스템 클립보드를 못 읽어도 코드 입력 창의 [붙여넣기]가 이 값을 넣는다
    let ok = true; try { await navigator.clipboard.writeText(code); } catch (e) { ok = false; }
    if (!ok) { try { const ta = document.createElement('textarea'); ta.value = code; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (e) { ok = false; } }
    X().msg(`코드 예시 ${ex.name.slice(0, 1)}을 복사했습니다.\n[공유] → [코드 입력] → [붙여넣기] → [확인]으로 넣어 보세요.`);
    if (SQ.redraw) SQ.redraw();
    return code;
  };
  M.drawExamples = function (ctx) {
    if (M.inv || SQ.popup) return;
    const { DW, rect, text, hit, yellowButton } = X();
    const list = M.examples(), x = DW - 420, y0 = 180, rowH = 116, w = 400;
    rect(ctx, x, y0, w, 64 + list.length * rowH + 10, 'rgba(8,12,18,0.72)');
    rect(ctx, x, y0, w, 4, 'rgb(255,201,51)');
    text(ctx, '코드 예시', x + 18, y0 + 30, { size: 26 });
    text(ctx, '체험판 전용', x + w - 16, y0 + 31, { size: 17, align: 'right', color: 'rgba(200,210,222,.65)' });
    list.forEach((ex, i) => {
      const ry = y0 + 64 + i * rowH;
      rect(ctx, x + 10, ry, w - 20, rowH - 10, 'rgba(255,255,255,0.05)');
      text(ctx, ex.name, x + 24, ry + 30, { size: 22 });
      text(ctx, ex.desc, x + 24, ry + 72, { size: 17, color: 'rgba(200,210,222,.75)' });
      yellowButton(ctx, x + w - 82, ry + 53, '코드 복사', () => M.copyExample(i), 0.5);
    });
  };

  // 마우스 휠: 전투원 선택 창 목록 스크롤
  // 누른 채 끌기(V1.54, 모바일 방식): 전투원 선택 창 목록을 손을 따라 넘기고, 놓으면 관성으로 미끄러진다.
  //  10px 넘게 움직였으면 그 뒤에 오는 누름(클릭)은 버린다.
  const DRAG_PX = 10;
  const inList = (p) => M.inv && !M.sortOpen && !SQ.popup && !SQ.toast && p.x >= 80 && p.x <= 1540 && p.y >= 230 && p.y <= 1080;
  let drag = null, eatClick = false, fling = 0;
  const stopFling = () => { if (fling) cancelAnimationFrame(fling); fling = 0; };
  function startFling(v) {
    stopFling(); if (Math.abs(v) < 0.05) return; let last = performance.now();
    const step = (now) => { if (!M.inv) { fling = 0; return; } const dt = Math.min(40, now - last); last = now; v *= Math.pow(0.996, dt); const b = M.inv.scroll || 0; M.wheel(v * dt); SQ.redraw(); fling = Math.abs(v) < 0.02 || M.inv.scroll === b ? 0 : requestAnimationFrame(step); };
    fling = requestAnimationFrame(step);
  }
  const hook = setInterval(() => {
    if (!SQ.cv || !SQ.pointer) return; clearInterval(hook);
    SQ.cv.style.touchAction = 'none'; // 터치로 끌 때 브라우저가 화면을 넘기거나 확대하지 않게
    SQ.cv.addEventListener('wheel', (ev) => { if (M.wheel(ev.deltaY)) { ev.preventDefault(); SQ.redraw(); } }, { passive: false });
    SQ.cv.addEventListener('pointerdown', (ev) => { stopFling(); eatClick = false; const p = SQ.pointer(ev); drag = { y: p.y, x: p.x, list: inList(p), s0: M.inv ? M.inv.scroll || 0 : 0, moved: false, trail: [{ y: p.y, t: performance.now() }] }; });
    SQ.cv.addEventListener('pointermove', (ev) => {
      if (!drag) return; const p = SQ.pointer(ev);
      if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) > DRAG_PX) { drag.moved = true; try { SQ.cv.setPointerCapture(ev.pointerId); } catch (e) { /* 무시 */ } }
      if (!drag.moved || !drag.list || !M.inv) return;
      const now = performance.now(); drag.trail.push({ y: p.y, t: now }); while (drag.trail.length > 2 && now - drag.trail[0].t > 100) drag.trail.shift();
      M.inv.scroll = Math.max(0, Math.min(M.inv.maxScroll || 0, drag.s0 + (drag.y - p.y))); SQ.redraw();
    });
    SQ.cv.addEventListener('pointerup', () => { const d = drag; drag = null; if (!d || !d.moved) return; eatClick = true; if (!d.list) return; const a = d.trail[0], b = d.trail[d.trail.length - 1], dt = b.t - a.t; if (dt > 0 && performance.now() - b.t < 80) startFling((a.y - b.y) / dt); });
    SQ.cv.addEventListener('pointercancel', () => { drag = null; });
    SQ.cv.addEventListener('click', (ev) => { if (eatClick) { eatClick = false; ev.stopImmediatePropagation(); } }, true); // 끌었으면 누름으로 보지 않는다
  }, 300);
})();
