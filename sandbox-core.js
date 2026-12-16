// =====================================================================================================
//  전투 시스템 실험 시뮬레이터 — 핵심(화면과 무관): 배치, 전투 진행, 시험 시스템, 미리보기, 행동 예고.
//  화면(씬·창)은 CORE.on('...') 으로 사건을 받아 그린다.
//
//  - 전투 엔진(engine/*.js)은 기존 시뮬레이터와 같다. battle.js 의 beforeAction 훅(행동 직전 멈춤) 하나만 쓴다.
//  - 시험 시스템을 추가하려면 SYSTEMS 배열에 항목을 넣고 sysOn('아이디')로 분기한다. 엔진은 건드리지 않는다.
//  - 클라이언트 QA 빌드의 Panel_StageBattle.EnemyPredict / SkillPreview / EnemyActionLock 과 같은 표시·규칙을 따른다.
// =====================================================================================================
(function () {
  const L = window.LOSim;
  // 용어 통일(2026-10-31): 게임 자료에서 오는 이름·설명의 "행동력"도 화면에서는 "AP"로 보인다(자료 자체는 그대로)
  const AP_TERM = (s) => (typeof s === 'string' ? s.replace(/행동력/g, 'AP') : s);
  if (L && L.name && !L.name._apTerm) { const orig = L.name; L.name = (k, f) => AP_TERM(orig(k, f)); L.name._apTerm = true; }
  const num = L.num, str = L.str, list = L.list;
  const E = L.E, BT = E.BUFFEFFECT_TYPE, TT = E.TARGET_TYPE, AT = E.ACTOR_ATTR_TYPE, VT = E.VALUE_TYPE, SA = E.SKILL_ATTR, AC = E.ACTOR_CLASS, ATT = E.ATTACKTARGETTYPE;
  const WAIT = 'Wait', MOVE = 'Move';
  const OUT_KO = { win: '승리', lose: '패배', stuck: '진행불가', error: '오류(크래시)', timeout: '시간초과' };
  const ROLE_KO = ['보호기', '공격기', '지원기'], CLASS_KO = ['경장', '중장', '기동'];
  const TT_KO = { 0: '자신', 1: '아군 1명', 2: '아군 범위(칸)', 3: '적 1명', 4: '적 범위(칸)', 5: '전체', 6: '전체 범위', 7: '시스템', 8: '아군 전체', 9: '적 전체' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 */ } },
  };
  const KEY_SETUP = 'lo-sandbox-setup-v2', KEY_SYS = 'lo-sandbox-systems-v4-round', KEY_VERDICT = 'lo-sandbox-verdicts-v1';

  // ---------------------------------------------------------------- 사건
  const handlers = {};
  const on = (evt, fn) => { (handlers[evt] = handlers[evt] || []).push(fn); };
  const emit = (evt, data) => { for (const fn of handlers[evt] || []) { try { fn(data); } catch (e) { console.error('[' + evt + ']', e); } } };

  // ---------------------------------------------------------------- 시험 시스템 등록표
  const SYSTEMS = [
    { id: 'manual', name: '아군 수동 조작 (AUTO 끔)', on: true, builtin: true,
      desc: '인게임 수동 전투: 아군 턴이 오면 1번 스킬이 자동 선택되어 대상 후보가 표시되고, 대상을 찍으면 승인 버튼(승인 즉시 실행), 이동·대기는 행동 개시 버튼으로 실행합니다. 끄면 씬 오른쪽 위 AUTO 와 같이 자동 전투가 고릅니다.' },
    { id: 'preview', name: '스킬 효과 미리보기', test: true, on: true,
      desc: '대상을 선택하면 승인 버튼 옆에 예상 피해·남는 체력·명중·치명타·함께 맞는 대상·적용 효과를 표시합니다.' },
    { id: 'buffView2', name: '버프 보기2', test: true, on: false, // V1.52
      desc: '캐릭터 상세 정보창의 효과 목록과 체력 막대 밑 버프 아이콘을 바뀐 방식(새 방식)으로 보여 줍니다. 체력 막대 밑은 버프 종류 아이콘 대신 그 버프를 건 스킬의 아이콘으로 표기합니다. 효과 그룹별로 그 효과를 건 스킬 아이콘, 효과 칸별 설명, 중첩 수, 남은 턴, 시전한 전투원 얼굴을 한 묶음으로 보여 주고, 탭은 전체·아군·적군·전장 효과입니다. 끄면 원래 방식(효과 분류별 묶음, 전체·강화·해로운·일반 효과)으로 보여 줍니다. 정보창 오른쪽 위 전환 버튼과 연동되어, 그 버튼으로 바꾸면 이 실험도 같이 켜지고 꺼집니다.' },
    { id: 'intent', name: '적 행동 예측 표시', on: false, builtin: true, fixedDefault: true, // V1.39: 숨김(끈 상태로 고정)
      desc: '적이 다음에 사용할 스킬과 공격 대상을 표시합니다. 턴바와 몬스터 옆에 스킬 아이콘을 둥글게 표시하고(붉은 테 공격, 푸른 테 이동·대기, 녹색 테 자기편 대상), 대상이 있으면 그 대상 머리 위에 같은 아이콘을 작게 표시합니다.',
      opts: [{ id: 'lock', name: '예고한 적 행동 유지', on: true, desc: '켜면 적이 예고한 행동을 실행합니다. 대상이 사라지면 같은 스킬로 가장 가까운 대상을 선택하고, 대상이 없으면 대기합니다. 끄면 차례가 왔을 때 행동이 달라질 수 있습니다.' }] },
    { id: 'moveConfirm', name: '이동 위치에서 승인', on: false, builtin: true, fixedDefault: true, // V1.39: 숨김(끈 상태로 고정)
      desc: '켜면 이동할 칸을 선택했을 때 그 위치에 승인 버튼을 표시하고 행동 개시 버튼은 숨깁니다. 승인을 누르면 이동합니다. 끄면 기존 행동 개시 방식으로 이동합니다.' },
    { id: 'skillIcons', name: '체력 막대 밑 버프 표기2', on: false, builtin: true, fixedDefault: true, // V1.37 기본 기능 → V1.54 '버프 보기2'에 합침(이 항목은 쓰지 않음, 예전 저장값도 읽지 않음)
      desc: '체력 막대 밑의 버프 표기를 바꿉니다. 켜면 버프·디버프 종류 아이콘 대신, 그 버프를 걸어 준 스킬의 아이콘으로 표기해 어떤 스킬에 의해 받은 버프인지 바로 알 수 있습니다. 정보창 새 방식처럼 같은 버프·같은 시전자·같은 남은 턴을 한 칸으로 묶고, 2중첩 이상이면 중첩 수를 적습니다. 테두리는 버프 파랑, 디버프 빨강이며 마지막 턴이면 깜빡입니다. 끄면 원작처럼 버프 종류 아이콘으로 표기합니다. 캐릭터 상세 정보창의 효과 목록 전환 버튼과 연동되어, 정보창을 새 방식으로 바꾸면 켜지고 일반 방식으로 바꾸면 꺼집니다(반대로 여기서 켜고 끄면 정보창 방식도 바뀝니다).' },
    // 2026-12-02 라운드제(구형) 엔진으로 교체하며 개편판(AP 100 게이지) 전용 시험 시스템 7종(스킬 소모 AP 재출발, 재출발 미리보기, 버프 지속 시간화, AP 회복 속도 2배, 이동 시 AP 20 소모, 이동 후 행동, 대기 시 회복)을 뺐다. 원본은 _backup_LAO_Battle_Sim_20261202 와 git 기록에 있다.
    // 기본 기능(실험 대상 아님): 창에 표시하지 않는다
    { id: 'sd', name: 'SD 캐릭터 표시', on: true, builtin: true,
      desc: '라켓몬스터 방식으로 원작 SD 리그를 재생합니다(바이오로이드 206종·철충 23종). 리그가 없는 유닛은 이름표로 표시됩니다.',
      opts: [{ id: 'flipAlly', name: '아군 좌우 반전', on: false }, { id: 'flipEnemy', name: '적 좌우 반전', on: false }] }, // 기본: 아군은 오른쪽(적 쪽)을 본다
    { id: 'hud', name: '유닛 정보 표시', on: true, builtin: true, desc: '유닛 발밑에 체력 막대와 이름·레벨을, 턴 순서 바에 AP 게이지를 표시합니다(원작 UICreatureInfo / UIBattleCreature 구성).',
      opts: [{ id: 'names', name: '이름·레벨 표시', on: true }, { id: 'apBars', name: '턴 순서 바에 AP 게이지', on: true },
        { id: 'lineup', name: '턴 순서 바 줄 세우기(원작 방식)', on: true }, { id: 'apGauge', name: '체력 바 위 AP 게이지', on: true, desc: '아군·적 전투원의 체력 바 바로 위에 AP 게이지(0~20, 가운데 흰 선이 행동 기준 10, 10 이상이면 노란색)를 표시합니다. 턴 순서 바와 같은 값입니다.' }] }, // 끄면 경주가 끝나도 AP 비례 위치에 그대로 둔다(2026-10-31)
  ];
  const SYS = Object.fromEntries(SYSTEMS.map((s) => [s.id, s]));
  const sysOn = (id) => !!(SYS[id] && SYS[id].on);
  const optOn = (id, oid) => { if (id === 'preview' && oid === 'exact') return sysOn('preview'); const s = SYS[id]; const o = s && (s.opts || []).find((x) => x.id === oid); return !!(s && s.on && o && o.on); };
  const VERDICTS = ['미정', '추가 찬성', '추가 반대', '보류(수정 필요)'];
  let verdicts = store.get(KEY_VERDICT) || {};
  function restoreSystems() {
    const saved = store.get(KEY_SYS) || {};
    for (const s of SYSTEMS) { const v = saved[s.id]; if (!v || s.fixedDefault) continue; if (typeof v.on === 'boolean') s.on = v.on; for (const o of s.opts || []) if (v.opts && typeof v.opts[o.id] === 'boolean') o.on = v.opts[o.id]; }
  }
  function saveSystems() { const o = {}; for (const s of SYSTEMS) o[s.id] = { on: s.on, opts: Object.fromEntries((s.opts || []).map((x) => [x.id, x.on])) }; store.set(KEY_SYS, o); }

  // ---------------------------------------------------------------- 데이터 색인
  let PCS = [], PCMAP = {}, MOBS = [], MOBMAP = {}, ICONS = { skill: {}, buff: {}, stageBG: {}, mobTbar: {}, pcTbar: {}, buffDesc: {} }, SPRITES = {};
  function buildIndexes() {
    const T = (t) => L.T(t) || {};
    // 초기 전투원만 고를 수 있게 한다: sd/charmap.js 에 SD 리그가 대응된 전투원(5명). 나머지는 아직 구현·검증 전이라 목록에서 뺀다
    const roster = window.SD_CHARMAP ? new Set(Object.keys(SD_CHARMAP)) : null;
    PCS = Object.values(T('Table_PC')).filter((p) => num(p, 'IsUse') === 1 && num(p, 'IsHavingTurn') === 1 && (!roster || roster.has(p.Key)))
      .map((p) => ({ key: p.Key, name: L.name(p.Name, p.Key), startGrade: num(p, 'StartGrade', 1), maxGrade: num(p, 'MaxGrade', 5), cls: num(p, 'ActorClassType'), role: num(p, 'RoleType'), rig: !!(window.SDL && SDL.rigOf({ type: 'CHARACTER', key: p.Key })) }))
      .filter((p) => !/Dummy|Test/i.test(p.key) && !/더미|테스트/.test(p.name))
      .sort((a, b) => (b.rig - a.rig) || a.name.localeCompare(b.name, 'ko'));
    PCMAP = Object.fromEntries(PCS.map((p) => [p.key, p]));
    MOBS = Object.values(T('Table_Monster')).filter((m) => num(m, 'IsUse', 1) === 1 && str(m, 'SkillGroupIndex'))
      .map((m) => ({ key: m.Key, name: L.name(m.Name, m.Key), ai: str(m, 'AIKeyString'), grade: num(m, 'StartGrade'), cls: num(m, 'ActorClassType'), role: num(m, 'RoleType'), rig: !!(window.SDL && SDL.rigOf({ type: 'MONSTER', key: m.Key })) }))
      .sort((a, b) => (b.rig - a.rig) || a.name.localeCompare(b.name, 'ko') || a.key.localeCompare(b.key));
    MOBMAP = Object.fromEntries(MOBS.map((m) => [m.key, m]));
  }
  const pcName = (k) => (PCMAP[k] || {}).name || L.name((L.T('Table_PC', k) || {}).Name, k);
  const mobName = (k) => (MOBMAP[k] || {}).name || L.name((L.T('Table_Monster', k) || {}).Name, k);
  const unitName = (u) => (u ? (u.name || u.key) : '-');
  const skillName = (key) => { const t = key && L.T('Table_Skill', key); return t ? L.name(t.SkillName, key) : key || ''; };
  const buffName = (key) => { const t = key && L.T('Table_BuffEffect', key); return t ? L.name(t.Name, '효과') : '효과'; };
  const slotOf = (s) => (s.slot !== undefined && s.slot !== null ? s.slot : num(s.table, 'SkillSlotType'));
  const cooldownTurns = (s) => Math.max(0, num(s.levelTable, 'CooldownTurn')); // V1.37: 쿨타임 시험 시스템(적용·삭제) 제거, 테이블 값 그대로
  const activeSkills = (u) => (u.skills || []).filter((s) => slotOf(s) === 1 || slotOf(s) === 2).sort((a, b) => slotOf(a) - slotOf(b));
  const alive = (u) => u && u.hp > 0 && !u.removed;
  const isPC = (u) => u.type === 'CHARACTER';
  const isMob = (u) => u.type === 'MONSTER';
  const speedOf = (u) => L.stats.getTurnSpeed(u);
  const hasB = (u, name) => { const t = BT[name]; return t !== undefined && !!L.buffs.has(u, t); };
  const skillIcon = (key) => (key === WAIT ? 'SkillIconCircle_Wait' : key === MOVE ? 'SkillIconCircle_Move' : ICONS.skill[key] || 'SkillIconCircle_None');
  const tbarIcon = (u) => (isPC(u) ? ICONS.pcTbar[u.key] : isMob(u) ? ICONS.mobTbar[u.key] : '') || '';

  // ---------------------------------------------------------------- 상태
  const DEFAULT_ALLY = [['Char_BR_PA00EL_N', 5], ['Char_BR_Amy_N', 2], ['Char_PECS_MightyR_N', 8], ['Char_3P_ConstantiaS2_N', 4], ['Char_3P_Daphne_N', 1]];
  const DEFAULT_ENEMY = [['MOB_MP_NightChick_N', 0], ['MOB_MP_NightChick_N', 6], ['MOB_MP_BigChick_N', 3], ['MOB_MP_Legion_N', 2], ['MOB_MP_Legion_N', 8]];
  // stageKey 가 있으면 수동 적 배치 대신 그 스테이지의 웨이브(엔진 Table_MapStage*)로 전투한다. mode: 'stage'(본편) | 'ew'(외전) | 'iw'(이벤트)
  // focusSkill: 주소 인자로 받은 "확인 대상 스킬" 키(저장하지 않음, 이번 열기에서만 강조)
  const setup = { ally: {}, enemy: {}, seed: 1, maxActions: 2000, speed: 1, bg: 'route', aspect: 2340, autoResolution: true, stageKey: null, mode: 'stage', focusSkill: null }; // 원작 UI 는 긴 화면(19.5:9) 기준으로 배치되어 있다
  const S = { battle: null, lastLog: 0, pending: null, pendingSel: null, manual: null, preview: null, lastPreview: null, forcePause: false,
    playing: false, timer: null, intents: new Map(), dryRun: false, anims: new Map(), log: [], lastAction: null, result: null };

  function makeRng(seed) { // 엔진과 같은 mulberry32, 상태를 읽고 되돌릴 수 있게
    let a = seed >>> 0;
    const r = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.int = (n) => Math.floor(r() * n); r.chance = (p) => r() < p;
    Object.defineProperty(r, 'state', { get: () => a, set: (v) => { a = v >>> 0; } });
    return r;
  }

  // ---------------------------------------------------------------- 배치
  function defaultSetup() {
    setup.ally = {}; setup.enemy = {}; setup.stageKey = null; setup.mode = 'stage';
    for (const [k, pos] of DEFAULT_ALLY) if (PCMAP[k]) setup.ally[pos] = Object.assign(L.stats.defaultSpec(k) || { key: k, grade: 3, skillLevels: [] }, { level: 50, skillLevels: new Array(((L.stats.defaultSpec(k) || {}).skillLevels || []).length || 5).fill(5) });
    for (const [k, pos] of DEFAULT_ENEMY) if (L.T('Table_Monster', k)) setup.enemy[pos] = { key: k, level: 70 };
  }
  function saveSetup() { store.set(KEY_SETUP, { ally: setup.ally, enemy: setup.enemy, seed: setup.seed, maxActions: setup.maxActions, speed: setup.speed, bg: setup.bg, aspect: setup.aspect, autoResolution: setup.autoResolution, stageKey: setup.stageKey || null, mode: setup.mode || 'stage' }); emit('setup'); }
  // 아군으로 쓸 수 있는 키: 배치 목록(PCMAP, SD 리그 있는 전투원)에 없어도 Table_PC 에 있으면 받는다(리그가 없으면 이름표로 그려진다)
  const pcUsable = (k) => !!(k && (PCMAP[k] || (num(L.T('Table_PC', k), 'IsUse') === 1 && num(L.T('Table_PC', k), 'IsHavingTurn') === 1)));
  function restoreSetup() {
    const s = store.get(KEY_SETUP); if (!s) return false;
    const al = {}; for (const [p, v] of Object.entries(s.ally || {})) if (v && pcUsable(v.key) && +p >= 0 && +p <= 8) al[p] = v;
    const en = {}; for (const [p, v] of Object.entries(s.enemy || {})) if (v && L.T('Table_Monster', v.key) && +p >= 0 && +p <= 8) en[p] = v;
    const mode = STAGE_MODES[s.mode] ? s.mode : 'stage', stageKey = s.stageKey && stageRow(s.stageKey, mode) ? s.stageKey : null;
    if (!Object.keys(al).length && !Object.keys(en).length && !stageKey) return false;
    setup.ally = al; setup.enemy = en; setup.stageKey = stageKey; setup.mode = mode; if (s.seed) setup.seed = +s.seed; if (s.maxActions) setup.maxActions = +s.maxActions; if (s.speed) setup.speed = +s.speed; if (s.bg) setup.bg = s.bg; if (s.aspect) setup.aspect = +s.aspect; setup.autoResolution = s.autoResolution !== false;
    return true;
  }
  function newAllySpec(k, level) { return Object.assign(L.stats.defaultSpec(k) || { key: k, grade: 1, skillLevels: [] }, { level: level || 50, skillLevels: ((L.stats.defaultSpec(k) || {}).skillLevels || [1]).map(() => 5) }); }
  const squadSpecs = () => Object.entries(setup.ally).map(([pos, s]) => Object.assign({}, L.stats.defaultSpec(s.key) || { key: s.key }, s, { gridPos: +pos }));
  const enemyWave = () => Object.entries(setup.enemy).map(([pos, e]) => ({ key: e.key, level: e.level || 1, gridPos: +pos }));

  // ---------------------------------------------------------------- 스테이지 모드 (엔진이 Table_MapStage* 의 웨이브로 적을 만든다)
  const STAGE_MODES = { stage: { table: 'Table_MapStage', name: '본편' }, ew: { table: 'Table_MapStageEW', name: '외전' }, iw: { table: 'Table_MapStageIW', name: '이벤트' } };
  const stageRow = (key, mode) => (key ? L.T((STAGE_MODES[mode] || STAGE_MODES.stage).table, key) : null) || null;
  const stageKeys = (mode) => Object.keys(L.T((STAGE_MODES[mode] || STAGE_MODES.stage).table) || {});
  // 표시 이름: 번호(StageIdxString) + 이름 열(StageName → 번역표). 번역이 없으면 키
  function stageName(key, mode) {
    const r = stageRow(key, mode); if (!r) return key || '';
    const nm = str(r, 'StageName') ? L.name(str(r, 'StageName'), '') : '';
    const idx = str(r, 'StageIdxString');
    const label = nm && nm !== str(r, 'StageName') ? nm : '';
    return [idx, label].filter(Boolean).join(' ') || key;
  }
  // 구스테이지 바로 고르기: 지금은 본편 1지역(Chapter_01N)만 연다. 다른 지역을 열려면 이 목록에 지역 키를 더한다
  const OPEN_CHAPTERS = ['Chapter_01N'];
  const MAIN_CHAPTERS = () => OPEN_CHAPTERS.filter((k) => L.T('Table_MapChapter', k));
  function chapterLabel(ch) { const r = L.T('Table_MapChapter', ch); const n = r && str(r, 'ChapterName') ? L.name(str(r, 'ChapterName'), '') : ''; return `${num(r, 'Chapter_IDX') || ch}지역${n && n !== str(r, 'ChapterName') ? ' ' + n : ''}`; }
  // 순서: 본 스테이지(1-1..1-8) → B → Ex, 같은 종류 안에서는 번호순
  function chapterStages(ch) {
    const T = L.T('Table_MapStage') || {};
    const kind = (s) => (/Ex$/i.test(s) ? 2 : /B$/.test(s) ? 1 : 0);
    return Object.keys(T).filter((k) => str(T[k], 'ChapterIndex') === ch && stageWaveCount(k, 'stage'))
      .map((k) => ({ k, idx: str(T[k], 'StageIdxString') || k }))
      .sort((a, b) => kind(a.idx) - kind(b.idx) || (parseInt(a.idx.split('-')[1], 10) || 0) - (parseInt(b.idx.split('-')[1], 10) || 0))
      .map((o) => o.k);
  }
  // 웨이브 수: 엔진 buildWaves 와 같은 규칙(WaveMobGroup1..9 중 비어 있지 않은 것 + BossMobGroup, 이벤트는 1개)
  function stageWaveCount(key, mode) {
    const r = stageRow(key, mode); if (!r) return 0;
    if (mode === 'iw') return str(r, 'IW_MobGroup') ? 1 : 0;
    let n = 0; for (let i = 1; i <= 9; i++) if (list(r, 'WaveMobGroup' + i).length) n++;
    if (list(r, 'BossMobGroup').length) n++;
    return n;
  }
  function setStage(key, mode) {
    mode = STAGE_MODES[mode] ? mode : 'stage';
    if (!key) { setup.stageKey = null; setup.mode = mode; saveSetup(); return true; }
    if (!stageRow(key, mode)) { emit('status', `스테이지 키를 찾을 수 없습니다: ${key} (${STAGE_MODES[mode].name})`); return false; }
    if (!stageWaveCount(key, mode)) { emit('status', `이 스테이지에는 웨이브가 없어 전투할 수 없습니다: ${key}`); return false; }
    setup.stageKey = key; setup.mode = mode; saveSetup(); return true;
  }
  const clearStage = () => setStage(null, setup.mode);
  // V1.54: 전투 시뮬레이션은 1-5 첫 웨이브만 되풀이한다(구스테이지 고르기 없앰). 웨이브가 끝나면(승리·패배) 전투를 끝내고
  //  잠시 뒤 처음 상태로 완전히 초기화해 다시 시작한다(되돌리기 기록·남은 횟수도 처음으로). 다른 도구가 주소로 넘긴 배치는 그대로 쓴다.
  const FIXED_STAGE = 'Ch01Stage05', FIXED_WAVES = 1, RESTART_MS = 2500;
  const fixedStage = () => !urlApplied;
  function useFixedStage() { if (fixedStage() && (setup.stageKey !== FIXED_STAGE || (setup.mode || 'stage') !== 'stage')) { setup.stageKey = FIXED_STAGE; setup.mode = 'stage'; saveSetup(); } }
  // 전투 생성 인자: 스테이지가 있으면 엔진이 웨이브를 만들고, 없으면 수동 적 배치를 1웨이브로 넣는다
  function battleSetup(seed, maxActions) {
    const base = { mode: setup.mode || 'stage', squad: squadSpecs(), seed, logEnabled: true, options: { maxActions } };
    if (setup.stageKey) return Object.assign(base, { stageKey: setup.stageKey });
    return Object.assign(base, { stageKey: null, mode: 'stage', customWaves: [enemyWave()] });
  }
  const enemySummary = () => (setup.stageKey ? `스테이지 ${stageName(setup.stageKey, setup.mode)} (${STAGE_MODES[setup.mode || 'stage'].name}, ${fixedStage() && setup.stageKey === FIXED_STAGE ? '첫 웨이브만 되풀이' : `웨이브 ${stageWaveCount(setup.stageKey, setup.mode)}개`})` : enemyWave().map((m) => `${mobName(m.key)} 레벨 ${m.level}`).join(', '));

  // ---------------------------------------------------------------- 주소 인자로 배치 받기: sandbox.html?setup=<base64url(JSON)>
  //  JSON: { ally:{칸:{key,level,grade,skillLevels,...}}, enemy:{칸:{key,level}}, stageKey, mode, seed, focusSkill }
  //  다른 도구(테이블 편집기)가 스킬을 고친 뒤 "시뮬레이터에서 확인" 으로 열어 준다. 배치만 채우고 전투는 자동으로 시작하지 않는다.
  function decodeSetupParam(s) {
    let t = String(s || '').replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '=';
    const bin = atob(t); const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  }
  function applySetupJson(j) {
    const notes = [];
    if (!j || typeof j !== 'object') throw new Error('배치 JSON 이 객체가 아닙니다');
    const al = {}, en = {};
    for (const [p, v] of Object.entries(j.ally || {})) {
      const pos = +p; if (!(pos >= 0 && pos <= 8) || !v || !v.key) { notes.push(`아군 칸 ${p} 무시`); continue; }
      if (!pcUsable(v.key)) { notes.push(`아군 키 없음: ${v.key}`); continue; }
      if (Object.keys(al).length >= 5) { notes.push(`아군 5명 초과 무시: ${v.key}`); continue; }
      const spec = newAllySpec(v.key, +v.level || 50);
      for (const k of Object.keys(v)) if (k !== 'key' && v[k] !== undefined && v[k] !== null) spec[k] = v[k]; // grade·skillLevels·promotion 등 주어진 것만 덧씌운다
      if (Array.isArray(spec.skillLevels)) spec.skillLevels = spec.skillLevels.map((x) => Math.max(1, parseInt(x, 10) || 1));
      al[pos] = spec;
    }
    for (const [p, v] of Object.entries(j.enemy || {})) {
      const pos = +p; if (!(pos >= 0 && pos <= 8) || !v || !v.key) { notes.push(`적 칸 ${p} 무시`); continue; }
      if (!L.T('Table_Monster', v.key)) { notes.push(`몬스터 키 없음: ${v.key}`); continue; }
      en[pos] = { key: v.key, level: +v.level || 1 };
    }
    const mode = STAGE_MODES[j.mode] ? j.mode : 'stage';
    let stageKey = null;
    if (j.stageKey) { if (stageRow(j.stageKey, mode) && stageWaveCount(j.stageKey, mode)) stageKey = j.stageKey; else notes.push(`스테이지 키 없음(또는 웨이브 없음): ${j.stageKey}`); }
    // 아군이 하나도 없으면 기존 저장 배치의 아군을, 적도 스테이지도 없으면 기존 적 배치를 유지한다
    const had = restoreSetup();
    if (Object.keys(al).length) setup.ally = al; else if (!had || !Object.keys(setup.ally).length) { defaultSetup(); notes.push('아군이 없어 기본 아군 배치를 씁니다'); }
    if (stageKey) { setup.stageKey = stageKey; setup.mode = mode; if (Object.keys(en).length) setup.enemy = en; }
    else if (Object.keys(en).length) { setup.enemy = en; setup.stageKey = null; }
    else if (!Object.keys(setup.enemy).length && !setup.stageKey) { const keep = setup.ally; defaultSetup(); setup.ally = keep; notes.push('적이 없어 기본 적 배치를 씁니다'); }
    if (j.seed !== undefined && +j.seed) setup.seed = +j.seed;
    setup.focusSkill = j.focusSkill && L.T('Table_Skill', j.focusSkill) ? String(j.focusSkill) : null;
    if (j.focusSkill && !setup.focusSkill) notes.push(`확인 대상 스킬 키 없음: ${j.focusSkill}`);
    return notes;
  }
  let urlApplied = false; // 이번 접속에서 주소 인자(setup)로 배치를 받았는지
  const urlSetupApplied = () => urlApplied;
  function applySetupFromUrl() {
    let q; try { q = new URLSearchParams(location.search).get('setup'); } catch (e) { q = null; }
    if (!q) return false;
    let notes = null;
    try { notes = applySetupJson(decodeSetupParam(q)); saveSetup(); urlApplied = true; }
    catch (e) { console.error('주소 인자 setup 적용 실패', e); emit('status', '주소의 배치 인자를 읽지 못했습니다: ' + (e && e.message)); return false; }
    finally { try { const u = new URL(location.href); u.searchParams.delete('setup'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); } catch (e) { /* 주소 정리 실패는 무시 */ } }
    const head = `주소 인자로 배치를 받았습니다 — 아군 ${Object.keys(setup.ally).length}명, 적: ${enemySummary()}${setup.focusSkill ? `, 확인 대상 스킬: ${skillName(setup.focusSkill)}` : ''}`;
    const msg = notes.length ? `${head} · 건너뜀: ${notes.join(', ')}` : head;
    logLine(notes.length ? 'issue' : 'sys', `<b>${esc(head)}</b>${notes.length ? `<div class="why">건너뜀: ${esc(notes.join(', '))}</div>` : ''}<div class="why">전투 시작을 누르면 이 배치로 전투합니다.</div>`);
    emit('status', msg); setTimeout(() => emit('status', msg), 1200); // 화면 구성이 끝나며 상태 줄을 비우므로 한 번 더 알린다
    return true;
  }

  // ---------------------------------------------------------------- 전투 진행
  function logLine(kind, html) { const d = document.createElement('div'); d.innerHTML = html; const text = d.textContent; S.log.unshift({ kind, html, text, t: Date.now() }); if (S.log.length > 500) S.log.length = 500; emit('log', { kind, html, text }); }
  function startBattle() {
    if (!Object.keys(setup.ally).length) { emit('status', '아군을 1명 이상 배치하세요.'); return false; }
    useFixedStage();
    if (!setup.stageKey && !Object.keys(setup.enemy).length) { emit('status', '몬스터를 1마리 이상 배치하거나 스테이지를 고르세요.'); return false; }
    resetBattle(true);
    const seed = +setup.seed || 1;
    const b = L.battle.create(battleSetup(seed, +setup.maxActions || 2000));
    b.rng = makeRng(seed);
    if (fixedStage() && setup.stageKey === FIXED_STAGE && b.waves.length > FIXED_WAVES) { b.waves = b.waves.slice(0, FIXED_WAVES); b.maxWave = b.waves.length; } // 첫 웨이브만
    b.hooks = { beforeAction, roundStart: (bb) => { if (!S.noRecord && !S.dryRun) recordRound(bb); }, skillApReturn: () => sysOn('skillApReturn'), cooldownTurns, actAfterMove: () => sysOn('actAfterMove'), moveApCost: () => sysOn('moveApCost'), waitHeal: () => sysOn('waitHeal'),
      realTimeBuffs: () => (sysOn('realTimeBuffs') ? REAL_TIME_BUFFS : null) };
    L.battle.turnSpeedMul = sysOn('apSpeed2x') ? 2 : 1;
    b.manualPCs = sysOn('manual'); // 구형(라운드제): 수동이면 라운드 시작 때 아군 전원의 행동을 먼저 예약하고 행동 개시로 한꺼번에 실행
    S.battle = b; S.lastLog = 0; S.forcePause = true; S.log = []; S.result = null;
    S.history = []; S.rewindLeft = REWIND_MAX; S.defeatHold = null; S.instantIntro = false; // 라운드 되돌리기 기록 · 스테이지당 횟수
    if (b.result === 'error') { logLine('issue', `<b>전투를 시작하지 못했습니다. 배치를 확인하고 다시 시작해 주세요.</b><div class="why">${esc(b.resultReason || '')}</div>`); emit('battle'); return false; }
    logLine('stage', `<b>전투 시작</b><div class="why">아군: ${esc(squadSpecs().map((s) => `${pcName(s.key)} 레벨 ${s.level}`).join(', '))}\n적: ${esc(enemySummary())}\n시험 시스템: ${SYSTEMS.filter((s) => s.on && !s.builtin).map((s) => s.name + (s.opts || []).filter((o) => o.on).map((o) => `(${o.name})`).join('')).join(', ') || '없음'}</div>`);
    if (setup.focusSkill) logLine('sys', `<b>확인 대상 스킬: ${esc(skillName(setup.focusSkill))}</b> <span class="note">(${esc(setup.focusSkill)}) — 스킬 패널에서 하늘색 테로 강조됩니다</span>`);
    emit('battle');
    advance();
    if (S.battle && !S.battle.result) startPlay(); // 인게임처럼 전투는 바로 진행되고, 아군 턴(수동)에서만 멈춘다
    return true;
  }
  function resetBattle(silent) {
    stopPlay();
    if (S.battle && window.SDL) for (const u of S.battle.allUnits || []) SDL.release(u);
    S.battle = null; S.pending = null; S.pendingSel = null; S.manual = null; S.preview = null; S.lastPreview = null; S.intents = new Map(); S.anims = new Map(); S.lastAction = null; S.result = null; S.apAnim = null; S.apRaceRound = null; S.round = null;
    S.history = []; S.rewindLeft = REWIND_MAX; S.rw = null; S.rwBanner = null; S.defeatHold = null; S.instantIntro = false;
    if (!silent) { S.log = []; logLine('stage', '초기화했습니다. 전투 시작을 누르세요.'); }
    emit('battle');
  }
  function beforeAction(b, turn) { // 엔진 훅: 확정된 행동자가 행동하기 직전
    const u = turn && turn.creature;
    if (S.forcePause) return true;
    if (!u || turn.isReserve) return false;
    if (S.playing) return true; // 자동 진행: 인게임처럼 AP 연출 → 라운드 시작 대기 → 행동 순서로 멈춰서 시간을 맞춘다
    if (sysOn('preview') || sysOn('intent')) return true; // 단계 진행: 행동 직전에 멈춰 예측·선택을 볼 수 있게
    if (sysOn('intent') && isMob(u) && !S.playing) return true;
    return false;
  }
  function advance() {
    const b = S.battle; if (!b || b.result) return null;
    const rec = L.battle.step(b);
    const logs = b.log.slice(S.lastLog); S.lastLog = b.log.length;
    for (const e of logs) if (e.t === 'wave') {
      logLine('stage', `웨이브 ${e.wave}/${b.waves.length} 시작 · 몬스터 ${e.monsters.length}마리${e.wave > 1 ? ' (이전 웨이브 적 교체)' : ''}`);
      // 웨이브가 바뀌면 엔진이 이전 웨이브 몬스터를 b.units 에서 빼므로, 그 SD 리그를 여기서 돌려준다(화면은 b.units 만 그린다)
      if (e.wave > 1 && window.SDL) for (const u of b.allUnits) if (isMob(u) && !b.units.includes(u)) SDL.release(u);
    }
    if (rec.type === 'roundInput') onRoundInput(rec);
    else if (rec.type === 'input') {
      // 인게임 순서: 라운드 시작 대기(1초) → AP 연출(진입 → 경주 → 유지 → 줄 세우기 → 1등 칸) → 행동
      if (consumeInstantIntro()) S.apAnim = null; // 되돌린 직후 첫 차례(자동 전투): 라운드 시작 연출 생략
      else {
        const pres = apPresentation(b, rec.turn);
        S.apAnim = { t0: performance.now() + (pres.race ? ROUND_START_WAIT * timeScale() * 1000 : 0), phases: pres.phases, total: pres.total, round: b.round };
      }
      onInput(rec);
    }
    else if (rec.type === 'action') onAction(rec, logs);
    if (b.result) onEnd();
    refreshIntents();
    emit('battle');
    return rec;
  }
  function go() { // 멈춘 상태를 풀고 행동 실행. 라운드 행동 선택 중이면 지금 고른 행동을 예약한다
    const b = S.battle; if (!b) return null;
    if (S.round) { commitPick(); return null; }
    if (!S.pending) return null;
    S.pending = null; S.manual = null; S.preview = null;
    L.battle.resume(b);
    return advance();
  }
  // 행동 직전 유닛이 실제로 쓸 선택. 아군은 라운드 시작 때 고른 것, 몬스터·소환수는 턴에서 AI를 다시 돌리므로(원본) 지금 난수 상태로 미리 돌린 결과(고정 중이면 고정된 행동).
  function upcomingSel(u) {
    const cur = u.reserveSkillList && u.reserveSkillList[0];
    if (isPC(u)) return cur || null;
    if (optOn('intent', 'lock') && u.lockedIntent) return resolveLocked(S.battle, u, u.lockedIntent);
    return computeIntent(S.battle, u) || cur || null;
  }
  function onInput(rec) {
    S.forcePause = false; S.pending = rec;
    const u = rec.unit; if (!u) return;
    S.pendingSel = upcomingSel(u);
    { S.manual = null; const sel = S.pendingSel; const pv = sysOn('preview') && sel && sel.skillKey && sel.skillKey !== WAIT && sel.skillKey !== MOVE ? estimateSel(u, sel) : null; S.preview = null; S.lastPreview = pv ? Object.assign({ aid: u.aid }, pv) : null; emit('input', rec); return; }
    S.lastPreview = S.preview ? Object.assign({ aid: u.aid }, S.preview) : null;
    emit('input', rec);
  }
  // ---------------------------------------------------------------- 라운드 행동 선택 (구형 BattleState_RoundStarting + Panel_StageBattle)
  // 라운드가 시작되면 AP 10 이상인 아군마다 턴 순서 바에 칸이 생기고, 칸(전투원)을 하나씩 골라 스킬·대상을 승인한다.
  // 스킬을 승인한 뒤 남은 AP 가 10 이상이고 라운드 최대 행동 수(보통 2) 미만이면 같은 전투원의 두 번째 칸이 생긴다(OnBtnSkillConfirm).
  // 이동·대기는 그 라운드의 마지막 행동이다. 모두 고르면 행동 개시(SetPlay → C2S_SKILL_SELECT_COMPLETE)로 한꺼번에 실행한다.
  const ACT = () => L.C.ACTIVE_ROUND || 10;
  const roundMax = (u) => (L.ai && L.ai.roundAttackCountMax ? L.ai.roundAttackCountMax(u) : 2);
  function onRoundInput(rec) {
    const b = S.battle;
    S.pending = null; S.forcePause = false; S.manual = null; S.preview = null; S.lastPreview = null;
    const order = (b.s.turnList || []).filter((t) => !t.isReserve && t.reserveRound === b.round).map((t) => t.creature);
    const units = rec.units.slice().sort((x, y) => (order.indexOf(x) - order.indexOf(y)));
    S.round = { round: b.round, slots: units.map((u, i) => ({ id: i + 1, unit: u, index: 1, ap: u.turnPos, sel: null, cost: 0 })), ready: false, nextId: units.length + 1 };
    // 라운드 시작 연출: 라운드 표시 + AP 게이지가 이전 값에서 이번 라운드 값까지 차오른다(UICreatureTurnApEffect)
    //  되돌리기로 다시 시작한 라운드는 유니티 ConsumeInstantIntro 처럼 이 연출을 건너뛰고 바로 선택 상태가 된다
    if (consumeInstantIntro() || rec.rewound) { S.apAnim = null; S.roundIntroUntil = 0; }
    else {
      const pres = apPresentation(b, null);
      S.apAnim = { t0: performance.now() + (pres.race ? ROUND_START_WAIT * timeScale() * 1000 : 0), phases: pres.phases, total: pres.total, round: b.round };
      S.roundIntroUntil = S.apAnim.t0 + pres.total;
    }
    selectSlot(S.round.slots[0]);
    logLine('sys', `<b>라운드 ${b.round}</b> 행동 선택: ${units.map((u) => esc(unitName(u))).join(', ')}`);
    emit('roundInput', S.round);
  }
  function selectSlot(slot) {
    const R = S.round; if (!R) return;
    if (!slot) { S.manual = null; S.preview = null; S.lastPreview = null; R.ready = true; emit('status', '모든 전투원의 행동을 골랐습니다. 행동 개시를 누르세요.'); emit('manual'); return; }
    R.ready = false;
    S.manual = { unit: slot.unit, slot, skill: null, sel: null, mode: null, cands: null, hover: null, needPlay: false };
    S.preview = null; S.lastPreview = null;
    autoSelectFirstSkill(slot.unit);
    emit('manual');
  }
  const nextOpenSlot = () => (S.round ? S.round.slots.find((x) => !x.sel) || null : null);
  function commitPick() {
    const R = S.round, m = S.manual; if (!R || !m || !m.sel) return;
    const slot = m.slot, u = slot.unit, sel = Object.assign({}, m.sel);
    slot.sel = sel; slot.cost = L.battle.actionCost ? L.battle.actionCost(u, sel.skillKey) : 0;
    const left = slot.ap - slot.cost, mine = R.slots.filter((x) => x.unit === u);
    const isSkill = sel.skillKey !== MOVE && sel.skillKey !== WAIT;
    logLine('sys', `${esc(unitName(u))} ${mine.indexOf(slot) + 1}번째 행동 예약: ${esc(describeSel(u, sel))} (AP ${fmtAp(slot.ap)} → ${fmtAp(left)})`);
    if (isSkill && left >= ACT() && mine.length < roundMax(u) && mine[mine.length - 1] === slot) {
      const add = { id: R.nextId++, unit: u, index: mine.length + 1, ap: left, sel: null, cost: 0 };
      R.slots.splice(R.slots.indexOf(slot) + 1, 0, add);
      selectSlot(add); return;
    }
    selectSlot(nextOpenSlot());
  }
  const fmtAp = (v) => (Math.round(v * 100) / 100).toString();
  // 이미 고른 전투원을 다시 누르면 그 전투원의 예약을 지우고 처음부터 다시 고른다(UIBattleCreature.Init)
  function manualSelectUnit(u) {
    const R = S.round; if (!R) return false;
    const mine = R.slots.filter((x) => x.unit === u); if (!mine.length) return false;
    if (S.manual && S.manual.unit === u && !mine.some((x) => x.sel)) return true;
    const first = mine[0];
    for (const x of mine.slice(1)) R.slots.splice(R.slots.indexOf(x), 1);
    first.sel = null; first.cost = 0;
    selectSlot(first); return true;
  }
  function collectPicks() {
    const picks = {};
    for (const x of (S.round ? S.round.slots : [])) if (x.sel) (picks[x.unit.aid] = picks[x.unit.aid] || []).push(x.sel);
    return picks;
  }
  // 행동 개시: 예약을 엔진에 넘기고 이번 라운드를 끝까지 연출과 함께 진행한다. autoFill 이면 고르지 않은 전투원은 자동 전투가 고른다
  function startRound(autoFill) {
    const b = S.battle, R = S.round; if (!b || !R) return false;
    if (!autoFill && !R.ready) { emit('status', '아직 행동을 고르지 않은 전투원이 있습니다.'); return false; }
    L.battle.submitRound(b, collectPicks(), !!autoFill);
    logLine('sys', `<b>행동 개시</b> 라운드 ${R.round}${autoFill ? ' (고르지 않은 전투원은 자동 전투 선택)' : ''}`);
    S.round = null; S.manual = null; S.preview = null; S.lastPreview = null;
    emit('battle');
    if (!b.result) startPlay();
    return true;
  }
  // ---- 연출 시간 (클라이언트 Panel_StageBattle.coTurnApEffectEndCheck → coArrangeApTrackSlots / BattleState_RoundStarting 1초 대기)
  //  진입 _turnApTrackEntryDuration 0.3초 → 경주 (전투 계산 시간 × _turnApSimulationTimeScale 0.2, 최소 0.15초, 최대 2초)
  //  → 유지 _turnApTrackHoldDuration 0.35초 → 줄 세우기 _turnApSlotArrangeDuration 0.25초 → 1등 칸 이동 0.25초
  const SPEED_SCALE = { 1: 1, 2: 0.5, 3: 0.2, 4: 0 };
  const timeScale = () => (SPEED_SCALE[+setup.speed] !== undefined ? SPEED_SCALE[+setup.speed] : 1);
  const AP_PRESENT = { entry: 0.3, hold: 0.35, arrange: 0.25 };
  const REAL_TIME_BUFFS = { turnSeconds: 10, stunSeconds: 3 }; // 실험 '버프 지속 시간화': 1턴 = 10초, 기절 3초 고정
  // 게이지 경주 연출 길이 = 엔진의 전투 시계 증가분(engine/battle.js gaugeSeconds)과 같은 값
  function apAdvanceDuration(b) { return 0.6; } // 라운드제: 라운드 시작 AP 회복을 0.6초 동안 채운다
  // 전투 계산과 같이, 연출 시작 시점에 이미 AP가 가득 찬 행동 가능 유닛(또는 준비된 예약 공격)이 있으면 경주를 생략한다
  function apRaceSkipped(b) {
    // 라운드제: AP 는 라운드 시작 때 한 번 오른다. 그 라운드의 첫 차례에서만 경주(회복) 연출을 하고, 같은 라운드의 다음 차례는 건너뛴다
    if (S.apRaceRound === b.round) return true;
    S.apRaceRound = b.round;
    return !b.units.some((u) => alive(u) && !u.removed && u.preTurnPos !== undefined && u.preTurnPos !== u.turnPos);
  }
  // 이번 라운드 AP 연출의 단계 목록(밀리초). 화면(sandbox-scene drawTrack)이 단계별로 칸 위치를 계산한다
  function apPresentation(b, turn) {
    const k = timeScale() * 1000, phases = [];
    if (turn && turn.isMoveFollowup) return { phases, total: 0 }; // 이동 후 행동(실험 시스템)은 연출 없이 이어짐
    // 구형: 라운드 첫 차례에만 AP 게이지가 이전 값 → 이번 라운드 값으로 차오른 뒤(UICreatureTurnApEffect) 턴 순서 바 칸으로 옮겨 간다
    const race = !apRaceSkipped(b); if (race) phases.push({ name: 'advance', dur: apAdvanceDuration(b) * k }, { name: 'hold', dur: AP_PRESENT.hold * k }, { name: 'lineup', dur: AP_PRESENT.arrange * k });
    return { phases, race, total: phases.reduce((a, p) => a + p.dur, 0) };
  }
  const ROUND_START_WAIT = 1.0;
  function animDuration(u, name) { try { const c = u._sd && u._sd.tpl.data.clips[name]; if (c && c.dur) return c.dur; } catch (e) { /* 리그 없음 */ } return name === 'move' ? 0.7 : name === 'wait' ? 0.6 : 1.5; }
  // coBottomSkillActive: 자동 전투가 아니면 1번 스킬(쿨다운이면 2번)을 자동으로 눌러 대상 후보를 띄운다. 봉인이면 선택하지 않는다.
  function autoSelectFirstSkill(u) {
    if (hasB(u, 'STAGE_SEAL_SKILL')) return;
    const sks = activeSkills(u);
    const s1 = sks.find((s) => slotOf(s) === 1), s2 = sks.find((s) => slotOf(s) === 2);
    if (s1 && !(s1.cooldownLeft > 0)) manualChooseSkill(s1);
    else if (s2 && !(s2.cooldownLeft > 0)) manualChooseSkill(s2);
  }
  function onAction(rec, logs) {
    const b = S.battle, a = byAid(rec.actor && rec.actor.aid); if (!a) return;
    const info = narrate(rec, logs, a);
    const animName = rec.kind === 'skill' ? (rec.slot === 1 ? 'atk' : 'skill') : rec.kind === 'move' ? 'move' : 'wait';
    info.animDur = animDuration(a, animName) * timeScale(); // 초
    info.hitDelay = rec.kind === 'skill' ? info.animDur * 0.45 : 0; // 피해 숫자·체력 반영 시점(동작 중간)
    info.t0 = performance.now();
    if (rec.kind === 'skill') S.anims.set(a.aid, { name: rec.slot === 1 ? 'atk' : 'skill' });
    else if (rec.kind === 'move') S.anims.set(a.aid, { name: 'move', until: performance.now() + 700 });
    for (const e of logs) {
      if (e.t === 'hit' && e.dst) { const an = S.anims.get(e.dst.aid) || {}; if (an.name !== 'die') { an.tintUntil = performance.now() + 350; S.anims.set(e.dst.aid, an); } }
      if ((e.t === 'kill' || e.t === 'death') && e.dst) S.anims.set(e.dst.aid, { name: 'die', startedAt: info.t0 + info.hitDelay * 1000 });
    }
    for (const u of b.units) if (u.hp <= 0 && !(S.anims.get(u.aid) || {}).name && !u._deadShown) { u._deadShown = true; S.anims.set(u.aid, { name: 'die', startedAt: info.t0 + info.hitDelay * 1000 }); }
    if (isMob(a) && rec.turnType === 'normal') {
      const it = S.intents.get(a.aid);
      if (it && sysOn('intent')) { const same = describeSel(a, it) === describeAction(rec); logLine('sys', `<b>적 행동 예측 ${same ? '<span class="ok">일치</span>' : '<span class="warn">불일치</span>'}</b> ${esc(unitName(a))}: 예측 "${esc(describeSel(a, it))}" → 실제 "${esc(describeAction(rec))}"${optOn('intent', 'lock') ? ' · 고정 적용' : ' · 행동 변경 가능'}`); }
      a.lockedIntent = null; S.intents.delete(a.aid); // EnemyActionLock.OnRealTurn → Forget
    }
    // 실제 실행 기록에서 방향 표시용 대상 수집. 보호·회피·회복·효과 대상도 포함한다.
    const routes = new Map();
    const addRoute = (aid, kind) => { if (aid == null) return; const key = String(aid); if (!routes.has(key)) routes.set(key, { aid, kind }); };
    for (const e of logs) {
      if (e.src && e.src.aid === a.aid && e.dst && ['hit', 'miss', 'heal'].includes(e.t)) addRoute(e.dst.aid, e.t);
      if (e.t === 'buff' && e.op === 'apply' && e.from === a.aid) addRoute(e.unit, 'effect');
    }
    if (rec.kind === 'skill' && !routes.size && rec.target) addRoute(rec.target.aid, 'effect');
    info.routes = [...routes.values()];
    S.lastPreview = null; S.lastAction = info;
    emit('action', info);
  }
  function onEnd() {
    const b = S.battle; if (!b || b._ended) return; b._ended = true;
    stopPlay();
    const r = L.battle.result(b);
    // 유니티 coEndRound: 아군 전멸 패배면 결과 처리 전에 되돌리기 선택 바를 먼저 띄운다. 되돌리면 그대로 진행, 취소하면 원래 패배
    if (r.outcome === 'lose' && rwShouldOfferOnDefeat()) {
      S.defeatHold = r; emit('battle');
      setTimeout(() => { if (S.battle === b && S.defeatHold === r && !S.rw && !rwOpen(true)) finishEnd(r); }, 1200); // 쓰러지는 동작을 본 뒤
      return;
    }
    finishEnd(r);
  }
  function finishEnd(r) {
    const b = S.battle; if (!b) return;
    b._ended = true; S.defeatHold = null; S.result = r;
    logLine('stage', `<b class="${{ win: 'ok', lose: 'bad', stuck: 'warn', error: 'bad', timeout: 'warn' }[r.outcome] || ''}">${OUT_KO[r.outcome] || '전투 종료'}</b> · 행동 ${r.totalActions}`);
    if (r.outcome === 'win') for (const u of b.units) if (isPC(u) && alive(u)) S.anims.set(u.aid, { name: 'win' });
    emit('end', r);
    if (fixedStage() && setup.stageKey === FIXED_STAGE) { // 웨이브가 끝나면 처음으로(되돌리기로 이전 전투에 돌아갈 수 없다)
      logLine('stage', `<b>웨이브가 끝났습니다.</b> ${RESTART_MS / 1000}초 뒤 처음 상태로 돌아가 다시 시작합니다.`);
      setTimeout(() => { if (S.battle === b && S.result === r && !S.rw) startBattle(); }, RESTART_MS);
    }
  }
  function loop() {
    if (!S.playing) return;
    const b = S.battle; if (!b || b.result) { stopPlay(); return; }
    if (S.round) { stopPlay(); return; } // 라운드 행동 선택 중: 행동 개시를 기다린다
    let rec;
    // 수동 전투에서는 아군의 대상 선택을 기다리고, 자동 전투에서는 계속 진행한다.
    if (S.pending) { if (S.manual && !S.manual.sel) { stopPlay(); emit('status', '아군 수동 조작: 스킬과 대상을 선택하세요.'); return; } rec = go(); }
    else rec = advance();
    if (!S.playing) return;
    if (S.round) { stopPlay(); emit('status', '라운드 ' + b.round + ': 전투원을 골라 스킬과 대상을 승인한 뒤 행동 개시를 누르세요.'); return; }
    if (S.manual && !S.manual.sel) { stopPlay(); return; }
    let d = 0;
    if (rec && rec.type === 'input') d = S.apAnim ? ROUND_START_WAIT * timeScale() * 1000 + S.apAnim.total : 0; // 라운드 시작 대기 + AP 연출 전체
    else if (rec && rec.type === 'action') d = (S.lastAction ? S.lastAction.animDur : 1.5) * 1000; // 행동 동작이 끝날 때까지
    S.timer = setTimeout(loop, d);
  }
  // 수동 조작 중 아군 입력을 기다리는 상태에서 '자동 진행'·'다음 행동'을 누르면, 그 유닛은 라운드 시작 때 자동 전투가 고른 행동으로 실행한다(인게임 AUTO 와 같음)
  function resolveManualByAI() {
    if (S.round) return startRound(true);
    const m = S.manual; if (!m || m.sel) return false;
    const sel = S.pendingSel || upcomingSel(m.unit); if (!sel) return false;
    m.sel = sel; m.needPlay = false; S.preview = null;
    logLine('sys', `${esc(unitName(m.unit))}: 버튼으로 진행 → 자동 전투 선택(${esc(describeSel(m.unit, sel))})으로 실행`);
    emit('manual'); return true;
  }
  function startPlay() { if (!S.battle || S.battle.result || S.playing) return; S.playing = true; emit('battle'); loop(); }
  function stopPlay() { S.playing = false; if (S.timer) { clearTimeout(S.timer); S.timer = null; } emit('battle'); }
  function stepOnce() {
    if (!S.battle || S.battle.result) return;
    if (S.round) { startRound(!S.round.ready); return; } // 라운드 선택 중 '다음 행동': 고른 대로(안 고른 전투원은 자동) 행동 개시
    if (S.pending) { if (S.manual && !S.manual.sel && !resolveManualByAI()) { emit('status', '스킬 버튼을 누르고 대상을 찍은 뒤 승인하세요.'); return; } go(); }
    else advance();
  }

  // ---------------------------------------------------------------- 적 행동 예측 / 고정 (EnemyPredict + EnemyActionLock)
  const origPM = L.ai.processMonster;
  L.ai.processMonster = function (battle, unit) {
    // EnemyActionLock.TryApply: 고정된 결정이 있으면 AI 대신 예약 목록에 넣는다(지금 상태로 검증한 것을)
    if (!S.dryRun && battle === S.battle && optOn('intent', 'lock') && unit.lockedIntent) {
      if (!unit.turnInfo || unit.turnInfo.reserveRound !== battle.round) return;
      unit.reserveSkillList.length = 0;
      if (unit.turnPos < (L.C.ACTIVE_ROUND || 100)) return;
      const ss = resolveLocked(battle, unit, unit.lockedIntent);
      if (unit.lastSkillInfo && ss.skillKey === MOVE) ss.skillKey = WAIT;
      unit.reserveSkillList.push(ss);
      return;
    }
    return origPM.call(this, battle, unit);
  };
  // EnemyActionLock.Resolve: 대상이 사라졌으면 같은 스킬로 가장 가까운 대상, 없으면 대기. 이동 칸이 막혔으면 대기.
  function resolveLocked(b, u, s) {
    const wait = () => ({ aid: u.aid, skillKey: WAIT, targetAid: 0, targetGridPos: 0 });
    if (!s || !s.skillKey) return wait();
    if (s.skillKey === WAIT) return Object.assign({}, s);
    if (s.skillKey === MOVE) return L.ai.emptyGridPosList(b, u).includes(s.targetGridPos) ? Object.assign({}, s) : wait();
    const sk = L.ai.skillByKey(u, s.skillKey);
    if (!sk || sk.cooldownLeft > 0) return wait();
    if (hasB(u, 'STAGE_SEAL_SKILL')) return wait();
    const tt = num(sk.table, 'TargetType');
    if (tt !== TT.ENEMY && tt !== TT.ENEMY_GRID) return Object.assign({}, s);
    let valid = true;
    if (s.targetAid) { const t = L.ai.getCreature(b, s.targetAid); valid = !!(t && alive(t) && L.combat.isDistance(u, sk, t, null, {})); }
    else if (s.targetGridPos < 9) { const t = b.units.find((x) => alive(x) && x.team !== u.team && x.gridPos === s.targetGridPos); valid = !!(t && L.combat.isDistance(u, sk, null, { team: 1, slot: s.targetGridPos }, {})); }
    if (valid) return Object.assign({}, s);
    const re = L.ai.newSel(u);
    let ok = false;
    const saved = b.rng.state;
    try { ok = L.ai.getTargetAI(b, re, u, slotOf(sk) === 2 ? 'skill_slot_2' : 'skill_slot_1', ATT.NEAR, '', '', ''); } catch (e) { ok = false; }
    b.rng.state = saved;
    if (ok && re.skillKey === s.skillKey && (re.targetAid || re.targetGridPos !== 255)) return re;
    return wait();
  }
  // EnemyActionLock.Decide: AP가 찼고 이번 라운드가 자기 차례인 것처럼 꾸며 AI를 돌리고 모두 되돌린다
  function computeIntent(b, u) {
    if (!b || !alive(u) || isPC(u) || b.round < 1 || u.inert) return null;
    u.reserveSkillList = u.reserveSkillList || [];
    const saved = { rng: b.rng.state, tp: u.turnPos, ti: u.turnInfo, rl: u.reserveSkillList.slice(), last: u.lastSkillInfo, le: (b.luaErrors || []).length, lg: b.log.length };
    S.dryRun = true; let out = null;
    try { u.turnPos = L.C.ACTIVE_ROUND || 100; u.turnInfo = { reserveRound: b.round, turnPos: u.turnPos, isReserve: 0 }; u.lastSkillInfo = null; u.reserveSkillList.length = 0; origPM(b, u); const ss = u.reserveSkillList[0]; out = ss ? Object.assign({}, ss) : null; }
    catch (e) { out = null; }
    finally { if (b.rng && 'state' in b.rng) b.rng.state = saved.rng; u.turnPos = saved.tp; u.turnInfo = saved.ti; u.lastSkillInfo = saved.last; u.reserveSkillList.length = 0; u.reserveSkillList.push(...saved.rl); if (b.luaErrors) b.luaErrors.length = saved.le; b.log.length = saved.lg; S.dryRun = false; }
    return out;
  }
  function refreshIntents() {
    const b = S.battle; if (!b) return;
    if (!sysOn('intent') || b.result) { for (const u of b.units) u.lockedIntent = null; S.intents = new Map(); emit('intents'); return; }
    const lock = optOn('intent', 'lock');
    for (const u of b.units) {
      if (!alive(u) || !isMob(u)) { S.intents.delete(u.aid); continue; }
      if (lock) { if (!u.lockedIntent) u.lockedIntent = computeIntent(b, u); if (u.lockedIntent) S.intents.set(u.aid, resolveLocked(b, u, u.lockedIntent)); else S.intents.delete(u.aid); }
      else { u.lockedIntent = null; const it = computeIntent(b, u); if (it) S.intents.set(u.aid, it); else S.intents.delete(u.aid); }
    }
    emit('intents');
  }
  function describeSel(u, ss) {
    if (!ss || !ss.skillKey || ss.skillKey === WAIT) return '대기';
    if (ss.skillKey === MOVE) return `이동 → ${ss.targetGridPos + 1}번 칸`;
    const s = L.ai.skillByKey(u, ss.skillKey);
    const t = ss.targetAid ? byAid(ss.targetAid) : null;
    const tt = s ? num(s.table, 'TargetType') : -1;
    const tgt = t ? unitName(t) : (tt === TT.ENEMY_GRID || tt === TT.OUR_GRID) && ss.targetGridPos !== 255 ? `${ss.targetGridPos + 1}번 칸` : tt === TT.SELF ? '자신' : '';
    return `${s ? slotOf(s) + '스킬 ' : ''}'${skillName(ss.skillKey)}'${tgt ? ' → ' + tgt : ''}`;
  }
  function describeAction(rec) {
    if (rec.kind === 'wait') return '대기';
    if (rec.kind === 'move') return `이동 → ${rec.to + 1}번 칸`;
    const t = rec.target ? byAid(rec.target.aid) : null;
    const s = L.T('Table_Skill', rec.skill);
    const tt = s ? num(s, 'TargetType') : -1;
    const tgt = t ? unitName(t) : (tt === TT.ENEMY_GRID || tt === TT.OUR_GRID) && rec.gridPos !== undefined && rec.gridPos !== 255 ? `${rec.gridPos + 1}번 칸` : tt === TT.SELF ? '자신' : '';
    return `${rec.slot ? rec.slot + '스킬 ' : ''}'${skillName(rec.skill)}'${tgt ? ' → ' + tgt : ''}`;
  }
  // 예측 표식용: {enemy, skillKey, skill, icon, target(유닛), targetGridPos, isMove, isWait}
  function intentMarkers() {
    const b = S.battle, out = [];
    if (!b || !sysOn('intent')) return out;
    for (const [aid, it] of S.intents) {
      const en = byAid(aid); if (!en || !alive(en)) continue;
      const m = { enemy: en, skillKey: it.skillKey, isMove: it.skillKey === MOVE, isWait: it.skillKey === WAIT, icon: skillIcon(it.skillKey), skill: null, target: null, targetGridPos: 255 };
      if (!m.isMove && !m.isWait) {
        m.skill = L.ai.skillByKey(en, it.skillKey);
        if (it.targetAid) m.target = byAid(it.targetAid);
        const tt = m.skill ? num(m.skill.table, 'TargetType') : -1;
        if (!m.target && it.targetGridPos !== 255 && it.targetGridPos < 9 && (tt === TT.ENEMY || tt === TT.ENEMY_GRID)) { m.targetGridPos = it.targetGridPos; m.target = b.units.find((x) => alive(x) && x.team === 1 && x.gridPos === it.targetGridPos) || null; }
      }
      out.push(m);
    }
    return out;
  }

  // ---------------------------------------------------------------- 스킬 효과 미리보기 (SkillPreview)
  function snapshot(b) {
    const cloneAttr = (a) => a.map((r) => r.slice());
    const units = b.allUnits.map((u) => ({ u, hp: u.hp, maxHp: u.maxHp, turnPos: u.turnPos, gridPos: u.gridPos, oriGridPos: u.oriGridPos, removed: u.removed, deadHandled: u._deadHandled, deadShown: u._deadShown, leftRoundCount: u.leftRoundCount, inert: u.inert,
      attrRef: u.attr, attr: cloneAttr(u.attr), baseRef: u.base, base: u.base === u.attr ? null : cloneAttr(u.base),
      buffs: u.buffs.map((x) => ({ obj: x, data: Object.assign({}, x) })), flags: Object.assign({}, u.flags), stats: Object.assign({}, u.stats, { skillUse: Object.assign({}, u.stats.skillUse) }),
      skills: (u.skills || []).map((sk) => ({ sk, cd: sk.cooldownLeft, skip: sk._cdSkip, skip2: sk._skipCdDec })), rl: (u.reserveSkillList || []).slice(), last: u.lastSkillInfo, ti: u.turnInfo, locked: u.lockedIntent }));
    return { units, unitsArr: b.units.slice(), allArr: b.allUnits.slice(), reserve: b.reserveSkills.map((r) => ({ obj: r, data: Object.assign({}, r) })), log: b.log.length, lua: (b.luaErrors || []).length,
      counters: b.counters ? Object.assign({}, b.counters) : undefined, rng: b.rng.state, s: Object.assign({}, b.s), extraQueue: b.s.extraQueue ? b.s.extraQueue.slice() : null,
      actualKey: b.actualKey, result: b.result, resultReason: b.resultReason, totalTurnCount: b.totalTurnCount, selfTurnCounts: new Map(b.selfTurnCounts), totalActions: b.totalActions, apTime: b.apTime };
  }
  function restore(b, sn) {
    for (const r of sn.units) {
      const u = r.u;
      u.hp = r.hp; u.maxHp = r.maxHp; u.turnPos = r.turnPos; u.gridPos = r.gridPos; u.oriGridPos = r.oriGridPos; u.removed = r.removed; u._deadHandled = r.deadHandled; u._deadShown = r.deadShown; u.leftRoundCount = r.leftRoundCount; u.inert = r.inert;
      u.attr = r.attrRef; for (let v = 0; v < r.attr.length; v++) for (let k = 0; k < r.attr[v].length; k++) u.attr[v][k] = r.attr[v][k];
      u.base = r.baseRef; if (r.base) for (let v = 0; v < r.base.length; v++) for (let k = 0; k < r.base[v].length; k++) u.base[v][k] = r.base[v][k];
      u.buffs.length = 0; for (const x of r.buffs) { for (const k of Object.keys(x.obj)) if (!(k in x.data)) delete x.obj[k]; Object.assign(x.obj, x.data); u.buffs.push(x.obj); }
      u.flags = r.flags; u.stats = r.stats;
      for (const x of r.skills) { x.sk.cooldownLeft = x.cd; x.sk._cdSkip = x.skip; x.sk._skipCdDec = x.skip2; }
      u.reserveSkillList = u.reserveSkillList || []; u.reserveSkillList.length = 0; u.reserveSkillList.push(...r.rl);
      u.lastSkillInfo = r.last; u.turnInfo = r.ti; u.lockedIntent = r.locked;
    }
    b.units.length = 0; b.units.push(...sn.unitsArr); b.allUnits.length = 0; b.allUnits.push(...sn.allArr);
    b.reserveSkills.length = 0; for (const x of sn.reserve) { Object.assign(x.obj, x.data); b.reserveSkills.push(x.obj); }
    b.log.length = sn.log; if (b.luaErrors) b.luaErrors.length = sn.lua;
    if (sn.counters === undefined) delete b.counters; else b.counters = sn.counters;
    b.rng.state = sn.rng; b.s = sn.s; if (sn.extraQueue) b.s.extraQueue = sn.extraQueue;
    b.actualKey = sn.actualKey; b.result = sn.result; b.resultReason = sn.resultReason; b.totalTurnCount = sn.totalTurnCount; b.selfTurnCounts = sn.selfTurnCounts; b.totalActions = sn.totalActions; b.apTime = sn.apTime;
  }
  // ---------------------------------------------------------------- 라운드 기록 (되돌리기용)
  // 라운드가 시작될 때마다 전투 상태를 통째로 기록해 둔다. 되돌리기는 스테이지당 최대 3회(유니티 BattleRoundRewind.MAX_USES).
  const REWIND_MAX = 3;
  S.history = []; S.rewindLeft = REWIND_MAX;
  function cloneSnapshot(sn) { // snapshot() 결과는 restore() 가 객체를 그대로 끼워 넣으므로, 같은 기록으로 두 번 돌아갈 수 있게 복사본을 만든다
    const cloneAttr = (a) => a.map((r) => r.slice());
    return Object.assign({}, sn, {
      units: sn.units.map((r) => Object.assign({}, r, { attr: cloneAttr(r.attr), base: r.base ? cloneAttr(r.base) : null, buffs: r.buffs.map((x) => ({ obj: x.obj, data: Object.assign({}, x.data) })),
        flags: Object.assign({}, r.flags), stats: Object.assign({}, r.stats, { skillUse: Object.assign({}, r.stats.skillUse) }), skills: r.skills.map((x) => Object.assign({}, x)), rl: r.rl.slice() })),
      unitsArr: sn.unitsArr.slice(), allArr: sn.allArr.slice(), reserve: sn.reserve.map((x) => ({ obj: x.obj, data: Object.assign({}, x.data) })),
      s: Object.assign({}, sn.s), extraQueue: sn.extraQueue ? sn.extraQueue.slice() : null, selfTurnCounts: new Map(sn.selfTurnCounts) });
  }
  function recordRound(b) { // 구형: 라운드가 시작되는 순간(행동 예약 전, BattleStart 입구)을 기록한다. 자동·수동 모두
    b = b || S.battle; if (!b) return;
    const sn = snapshot(b);
    sn.extra = { round: b.round, waveIndex: b.waveIndex, waveRound: b.waveRound, clock: b.clock || 0, actionCount: b.actionCount, totalRounds: b.totalRounds, clearWave: b.clearWave };
    const lead = (b.s.turnList || []).map((t) => t.creature).find((u) => isPC(u) && u.hp > 0) || null;
    S.history.push({ no: S.history.length + 1, round: b.round, wave: b.waveIndex + 1, unit: lead, name: `웨이브 ${b.waveIndex + 1}`, sn, logLen: S.log.length, intents: new Map(S.intents) });
    emit('history');
  }
  // ---------------------------------------------------------------- V1.47: 라운드 되돌리기 — 유니티 클라(BattleRoundRewind / RoundRewindBar)와 같은 방식
  //  상단 버튼 → 화면 가운데 선택 바(남은 횟수 / ◀ N라운드 ▶ / 취소·되돌리기). ◀▶로 고르는 동안 그 라운드 시작 상태를 바로 화면에 적용해 보여 준다(미리보기).
  //  되돌리기 = 지금 보이는 라운드로 확정(현재 라운드가 아니면 횟수 1 차감, 그 뒤 기록 삭제), 취소 = 원래 자리(고른 행동 포함)로 복귀.
  //  미리보기 중 행동 개시·자동 전투를 누르면 지금 보이는 라운드로 확정. 패배하면 선택 바가 자동으로 열리고 방금 진 라운드 시작을 미리 보여 준다.
  //  고를 수 있는 라운드는 현재 웨이브 안에서만. 버튼은 행동 선택 중(라운드 시작 연출 뒤), 수동 전투, 남은 횟수 1 이상, 이전 라운드 기록이 있을 때만 켜진다.
  S.rw = null;
  function rwTargets(defeat) {
    const b = S.battle; if (!b) return [];
    const wave = b.waveIndex + 1, list = S.history.map((h, i) => ({ h, i })).filter((x) => x.h.wave === wave);
    return defeat ? list : list.slice(0, -1); // 평소엔 마지막(지금 라운드 시작)은 '현재'로 대신한다
  }
  function rwBlockReason() {
    const b = S.battle;
    if (!b) return 'no battle';
    if (S.rw) return null;
    if (S.rewindLeft <= 0) return 'no uses left';
    if (b.result || S.result) return 'result';
    if (!sysOn('manual')) return 'auto';
    if (!S.round || S.pending || S.playing) return 'not selecting';
    if (S.roundIntroUntil && performance.now() < S.roundIntroUntil) return 'round intro';
    if (!rwTargets(false).length) return 'no snapshot';
    return null;
  }
  function consumeInstantIntro() { if (!S.instantIntro) return false; S.instantIntro = false; return true; }
  function rwShouldOfferOnDefeat() { // 유니티 ShouldOfferOnDefeat: 아군 전멸 + 남은 횟수 + 현재 웨이브 기록
    const b = S.battle; if (!b || S.rw || S.rewindLeft <= 0) return false;
    if (b.units.some((u) => isPC(u) && alive(u))) return false;
    return rwTargets(true).length > 0;
  }
  function rwHome() {
    const b = S.battle, sn = cloneSnapshot(snapshot(b));
    sn.extra = { round: b.round, waveIndex: b.waveIndex, waveRound: b.waveRound, clock: b.clock || 0, actionCount: b.actionCount, totalRounds: b.totalRounds, clearWave: b.clearWave };
    return { home: true, round: b.round, sn, logLen: S.log.length, log: S.log.slice(), intents: new Map(S.intents), sRound: S.round, manual: S.manual, result: S.result, playing: S.playing,
      dead: b.allUnits.map((u) => [u, u._deathVisualAt, u._deathVisualDone]) };
  }
  function rwApply(e) {
    const b = S.battle; if (!b) return;
    stopPlay();
    restore(b, cloneSnapshot(e.sn)); Object.assign(b, e.sn.extra);
    if (e.log) S.log = e.log.slice(); // 원래 자리: 기록 창도 그대로(미리보기 중 바뀐 줄 되살림)
    else if (S.log.length > e.logLen) S.log.splice(0, S.log.length - e.logLen);
    S.lastLog = b.log.length;
    S.pendingSel = null; S.preview = null; S.lastPreview = null; S.anims = new Map(); S.lastAction = null; S.apAnim = null; S.pending = null; S.apRaceRound = null;
    S.intents = new Map(e.intents);
    b._ended = !!(e.home && e.result);
    if (e.home) {
      for (const [u, at, done] of e.dead) { u._deathVisualAt = at; u._deathVisualDone = done; }
      S.round = e.sRound; S.manual = e.manual; S.result = e.result; S.forcePause = true; S.roundIntroUntil = 0; S.instantIntro = false;
      if (S.manual && S.manual.sel) { try { S.preview = estimateSel(S.manual.unit, S.manual.sel); } catch (err) { S.preview = null; } }
    } else {
      for (const u of b.allUnits) if (u.hp > 0) { u._deathVisualAt = null; u._deathVisualDone = false; }
      S.round = null; S.manual = null; S.result = null; S.forcePause = true; S.instantIntro = true;
      for (const u of b.units) if (u.lockedIntent === undefined) u.lockedIntent = null;
      b.manualPCs = sysOn('manual');
      S.noRecord = true; try { L.battle.battleStart(b); } finally { S.noRecord = false; }
      if (b.s.phase === 'roundInput') onRoundInput({ type: 'roundInput', round: b.round, wave: b.waveIndex + 1, units: (b.s.roundInput || []).slice(), rewound: true });
      refreshIntents();
    }
    emit('rewind'); emit('battle'); emit('manual');
  }
  function rwOpen(defeat) {
    if (S.rw) return true;
    if (!defeat && rwBlockReason()) return false;
    if (defeat && (S.rewindLeft <= 0 || !S.battle)) return false;
    const t = rwTargets(defeat); if (!t.length) return false;
    const list = t.map((x) => ({ round: x.h.round, i: x.i, sn: x.h.sn, logLen: x.h.logLen, intents: x.h.intents }));
    list.push(rwHome());
    S.rw = { list, applied: list.length - 1, index: defeat ? list.length - 2 : list.length - 1, defeat: !!defeat };
    if (S.rw.index !== S.rw.applied) rwSync();
    emit('battle'); return true;
  }
  function rwSync() { const R = S.rw; if (!R || R.index === R.applied) return; R.applied = R.index; rwApply(R.list[R.index]); }
  function rwStep(dir) { const R = S.rw; if (!R) return; R.index = Math.max(0, Math.min(R.list.length - 1, R.index + dir)); rwSync(); emit('battle'); }
  function rwClose() { // 취소: 원래 자리(고른 행동 포함)로. 패배 때 띄운 바면 원래 패배 처리
    const R = S.rw; if (!R) return; R.index = R.list.length - 1; rwSync(); S.rw = null;
    if (R.defeat && S.defeatHold) { finishEnd(S.defeatHold); return; }
    emit('battle');
  }
  function rwConfirm() {
    const R = S.rw; if (!R) return; S.rw = null;
    const e = R.list[R.applied];
    if (!e.home) {
      S.history.length = e.i + 1; S.rewindLeft = Math.max(0, S.rewindLeft - 1);
      logLine('sys', `<b>라운드 되돌리기</b> ${e.round}라운드 시작 시점으로 되돌렸습니다. 남은 횟수 ${S.rewindLeft}회`);
      S.rwBanner = { round: e.round, t0: performance.now() };
    }
    if (R.defeat) {
      if (e.home) { if (S.defeatHold) finishEnd(S.defeatHold); return; } // 현재(패배) 그대로 확정 = 패배
      S.defeatHold = null;
      if (!sysOn('manual') && S.battle && !S.battle.result) startPlay(); // 자동 전투 중 패배에서 되돌렸으면 바로 다시 자동 진행(coResumeAuto)
    }
    emit('battle');
  }

  // 시험 실행: 명중 강제·치명 고정으로 엔진 실행 함수를 돌린 뒤 되돌린다
  function trial(a, skill, sel, crit) {
    const b = S.battle, ST = L.stats, sn = snapshot(b), origRecalc = ST.recalc;
    const force = (u) => { if (u !== a) return; u.attr[VT.RATE][AT.APPLY] = 5; u.attr[VT.RATE][AT.CRI] = crit ? 5 : -5; };
    ST.recalc = function (u, bt) { const r = origRecalc.call(this, u, bt); force(u); return r; };
    force(a); S.dryRun = true;
    let res = null, err = null, events = [];
    try { res = L.combat.execute(b, a, skill, { target: sel.target || null, gridPos: sel.gridPos === undefined ? 255 : sel.gridPos }, { gridPos: sel.gridPos }); events = b.log.slice(sn.log); }
    catch (e) { err = e; }
    finally { ST.recalc = origRecalc; restore(b, sn); S.dryRun = false; }
    return { res, err, events };
  }
  // 클라이언트 Creature.GetDamagePreview 와 같은 공식(명중·치명·보호 없이 현재 상태로 계산)
  function clientDamagePreview(a, t, skill, gridRate, targetCount) {
    const BF = L.buffs, ST = L.stats, lt = skill.levelTable;
    const attr = (u, vt, at) => u.attr[vt][at], bval = (u, ty) => (ty === undefined ? 0 : BF.value(u, ty) || 0), bsum = (u, ty) => (ty === undefined ? 0 : BF.attrValue(u, ty) || 0), has = (u, ty) => ty !== undefined && !!BF.has(u, ty);
    let rate = parseFloat(str(lt, 'SkillAttackRate', '0')) || 0;
    if (isPC(a)) { const up = (a.coreLinkFunc && a.coreLinkFunc.stageSkillRatioUp) || 0; if (up) rate += up; }
    if (rate <= 0 || has(t, BT.STAGE_IMMUNESHIELD_TIME)) return 0;
    let add = attr(a, VT.RATE, AT.SKILL_ATTACK_RATE) + bval(a, BT.STAT_SKILL_RATIO);
    if (has(a, BT.EVADE_SKILLDMGUP_ME)) add += Math.max(0, attr(a, VT.RATE, AT.EVADE)) * bval(a, BT.EVADE_SKILLDMGUP_ME);
    if (has(t, BT.EVADE_SKILLDMGDOWN)) add -= attr(t, VT.RATE, AT.EVADE) * bval(t, BT.EVADE_SKILLDMGDOWN);
    if (has(a, BT.DEF_SKILLDMGUP_ME)) add += Math.max(0, attr(a, VT.ABS, AT.DEF)) * bval(a, BT.DEF_SKILLDMGUP_ME);
    const grid = L.T('Table_Grid', str(lt, 'GridIndex')), gd = L.combat.gridData(grid);
    if (has(t, BT.WIDE_SKILL_RATIO) && gd.length > 1) add += (targetCount - 1) * bval(t, BT.WIDE_SKILL_RATIO);
    const atk = attr(a, VT.ABS, AT.ATK);
    let dmg = Math.max(0, rate + add) * atk;
    let def = attr(t, VT.ABS, AT.DEF), resist = 1;
    const magic = num(lt, 'MagicSkillAttrType');
    if (magic === SA.FIRE) resist = 1 - ST.getResist(t, AT.FIRE_RESIST); else if (magic === SA.ICE) resist = 1 - ST.getResist(t, AT.ICE_RESIST); else if (magic === SA.LIGHTNING) resist = 1 - ST.getResist(t, AT.LIGHTNING_RESIST);
    const cls = num(t.table, 'ActorClassType');
    if (cls === AC.TROOPER) dmg += dmg * bval(a, BT.STAGE_TROOPERTYPEDMGBONUS_RATIO); else if (cls === AC.ARMORED) dmg += dmg * bval(a, BT.STAGE_ARMOREDTYPEDMGBONUS_RATIO); else if (cls === AC.MOBILITY) dmg += dmg * bval(a, BT.STAGE_MOBILITYTYPEDMGBONUS_RATIO);
    if (has(a, BT.STAGE_DEFPIERCE_VALUE)) def = Math.max(0, def - bval(a, BT.STAGE_DEFPIERCE_VALUE));
    if (has(a, BT.STAGE_DEFPIERCE_RATIO)) { let pr = bval(a, BT.STAGE_DEFPIERCE_RATIO) - (t.maxHp > 0 ? t.hp / t.maxHp : 0) * bval(t, BT.CURRENT_HP_PIERCEDOWN); if (pr < 0) pr = 0; def = Math.max(0, def * (1 - pr)); }
    if (a !== t && a.type !== t.type && !has(a, BT.BARRIER_PIERCE)) { let sr = bval(t, BT.STAGE_SHIELD_RATIO); if (sr > 1) sr = 1; dmg *= 1 - sr; }
    if (has(a, BT.DEF_DMG_ADD)) dmg += Math.max(0, attr(a, VT.ABS, AT.DEF)) * bval(a, BT.DEF_DMG_ADD);
    let total = magic === SA.NONE ? (dmg - def) * resist : dmg * resist;
    total *= gridRate;
    total += atk * bsum(t, BT.STAGE_DAMAGEPHYSICS_RATIO);
    total += atk * bsum(t, BT.STAGE_DAMAGEFIRE_RATIO) * (1 - ST.getResist(t, AT.FIRE_RESIST));
    total += atk * bsum(t, BT.STAGE_DAMAGEICE_RATIO) * (1 - ST.getResist(t, AT.ICE_RESIST));
    total += atk * bsum(t, BT.STAGE_DAMAGELIGHTNING_RATIO) * (1 - ST.getResist(t, AT.LIGHTNING_RESIST));
    total += total * bval(t, BT.STAGE_DAMAGEPHYSICS_RATIO_INS);
    total += total * bval(t, BT.STAGE_DAMAGEFIRE_RATIO_INS) * (1 - ST.getResist(t, AT.FIRE_RESIST));
    total += total * bsum(t, BT.STAGE_DAMAGEICE_RATIO_INS) * (1 - ST.getResist(t, AT.ICE_RESIST));
    total += total * bsum(t, BT.STAGE_DAMAGELIGHTNING_RATIO_INS) * (1 - ST.getResist(t, AT.LIGHTNING_RESIST));
    if (total <= 0) total = 1;
    return Math.trunc(total);
  }
  function estimateSel(u, ss) {
    const s = L.ai.skillByKey(u, ss.skillKey) || (L.combat.findSkill && L.combat.findSkill(u, ss.skillKey));
    if (!s) return null;
    return estimate(u, s, { target: ss.targetAid ? byAid(ss.targetAid) : null, gridPos: ss.targetGridPos });
  }
  function estimate(a, skill, sel) {
    const C = L.combat, BF = L.buffs, lt = skill.levelTable, tbl = skill.table, tt = num(tbl, 'TargetType');
    const grid = L.T('Table_Grid', str(lt, 'GridIndex'));
    const out = { actor: a, skill, tt, targets: [], effects: effectsOf(a, skill), rate: parseFloat(str(lt, 'SkillAttackRate', '0')) || 0, needAP: num(lt, 'NeedActionPoint'), dist: C.skillDistance(a, skill, {}), cd: num(lt, 'CooldownTurn'),
      summon: num(lt, 'IsSummonSkill') === 1, gridPos: sel.gridPos, magic: num(lt, 'MagicSkillAttrType'), warn: [], notes: [], mainTarget: sel.target || null };
    if ((tt === TT.ENEMY_GRID || tt === TT.OUR_GRID) && grid && num(grid, 'UsePoint') === 0) out.gridPos = num(grid, 'StandardPoint');
    if (out.summon) { out.summonKey = str(lt, 'SummonKeyString'); return out; }
    const hpBefore = new Map(S.battle.units.map((u) => [u.aid, u.hp]));
    const tN = trial(a, skill, sel, false), tC = trial(a, skill, sel, true);
    if (tN.err) { out.error = tN.err.message; return out; }
    const rN = tN.res, rC = tC.res;
    if (!rN || !rN.ok || rN.waited) { out.notes.push('이 행동은 ' + (rN && rN.skipped === 'cooldown' ? '쿨다운이라 대기로' : rN && rN.skipped === 'seal' ? '봉인이라 대기로' : '대상이 없어 대기(또는 다른 스킬)로') + ' 바꿉니다.'); return out; }
    if (rN.skillKey !== skill.key) { out.notes.push('대상이 없어 다른 스킬 ' + skillName(rN.skillKey) + '(으)로 바꿉니다.'); }
    if (rN.delayed) out.notes.push('예약(지연) 스킬: 지금은 피해가 없고 나중에 발동합니다.');
    const attr = (u, vt, at) => u.attr[vt][at];
    const byTarget = (r) => { const m = new Map(); for (const h of r.hits || []) m.set(h.target.aid, h); return m; };
    const hN = byTarget(rN), hC = byTarget(rC);
    const healN = new Map(), buffsN = new Map();
    for (const e of tN.events) {
      if (e.t === 'heal' && e.dst) healN.set(e.dst.aid, (healN.get(e.dst.aid) || 0) + (e.amount || 0));
      if (e.t === 'buff' && e.op === 'apply' && e.slot === 1 && e.from === a.aid) { const l = buffsN.get(e.unit) || []; if (!l.includes(e.key)) l.push(e.key); buffsN.set(e.unit, l); }
    }
    const order = (rN.targets || []).map((t) => t.aid);
    const enemyCount = (rN.targets || []).filter((t) => t.type !== a.type).length;
    for (const aid of new Set([...order, ...hN.keys(), ...healN.keys(), ...buffsN.keys()])) {
      const t = byAid(aid); if (!t) continue;
      const hn = hN.get(aid), hc = hC.get(aid);
      const row = { unit: t, ally: t === a || t.type === a.type, gridRate: hn ? hn.gridRate || 0 : 0, heal: healN.get(aid) || 0, buffs: buffsN.get(aid) || [] };
      if (row.ally || !hn) { out.targets.push(row); continue; }
      const hitTotal = attr(a, VT.RATE, AT.APPLY) + Math.fround(num(lt, 'Accuracy')) - attr(t, VT.RATE, AT.EVADE);
      row.hit = t.type === 'SUMMON' ? 1 : Math.max(0, Math.min(1, hitTotal));
      let cri = attr(a, VT.RATE, AT.CRI);
      if (BF.has(t, BT.DEF_CRTDOWN)) cri = Math.max(0, cri - attr(t, VT.ABS, AT.DEF) * BF.value(t, BT.DEF_CRTDOWN));
      row.crit = BF.has(a, BT.STAGE_CRITICAL_NEXTATTACK) ? 1 : Math.max(0, Math.min(1, cri));
      row.immune = !!hn.immune; row.shield = !!(hn.shield || hn.absorbed);
      row.dmgN = hn.damage || 0; row.dmgC = hc ? hc.damage || 0 : row.dmgN;
      row.clientDmg = clientDamagePreview(a, t, skill, row.gridRate, Math.max(1, enemyCount)); // 클라이언트 공식값
      row.noDamage = out.rate <= 0;
      if (hn.protectedBy && hn.original && hn.original !== t) { row.protects = hn.original; }
      const hp0 = hpBefore.get(aid) || 0; row.hp = hp0; row.maxHp = t.maxHp;
      row.killN = row.dmgN >= hp0; row.killC = row.dmgC >= hp0;
      out.targets.push(row);
    }
    for (const p of rN.protections || []) if (p.original && !out.targets.some((r) => r.unit === p.original)) out.targets.push({ unit: p.original, ally: false, gridRate: 0, protectedBy: p.protector, heal: 0, buffs: [] });
    if ((rN.protections || []).length) out.warn.push('가로막기·보호로 실제 피해 대상이 바뀝니다.');
    // 주 대상 = 찍은 대상(없으면 첫 적 대상)
    out.main = out.targets.find((r) => !r.ally && r.dmgN !== undefined && (!out.mainTarget || r.unit === out.mainTarget)) || out.targets.find((r) => !r.ally && r.dmgN !== undefined) || null;
    markEffects(out, a, tN.events, tC.events);
    return out;
  }
  // V1.39: 적용 효과마다 이번 대상에게 실제로 걸리는지 표시. 엔진 시험 실행(명중 강제·치명 없음/있음)에서 실제로 걸린 효과를 모으므로
  //  대상 조건(바이오로이드·기계, 경장·중장·기동, 보호·공격·지원), 발동 조건, 면역이 그대로 반영된다. 확률 효과는 시험 실행의 주사위에 기대지 않고 '확률'로만 표시.
  const BODY_KO = ['바이오로이드', '기계(AGS·철충)', '소환물', '설치물'];
  function condReason(row, units) {
    const lim = (col, max, names, unitVal) => {
      const l = (row[col] === undefined ? [] : [].concat(row[col])).map(Number).filter((v) => !Number.isNaN(v));
      if (!l.length || l.includes(max)) return null;
      if (units.length && units.some((u) => l.includes(unitVal(u)))) return null;
      return l.map((v) => names[v] || v).join('·') + '에게만';
    };
    if (!units.length) return null;
    return lim('ApplyActorBodyType', E.ACTOR_BODY_TYPE.__MAX__, BODY_KO, (u) => num(u.table, 'ActorBodyType'))
      || lim('ApplyActorClassType', E.ACTOR_CLASS.__MAX__, CLASS_KO.map((x) => x + '형'), (u) => num(u.table, 'ActorClassType'))
      || lim('ApplyActorRoleType', E.ROLE_TYPE.__MAX__, ROLE_KO, (u) => num(u.table, 'RoleType'));
  }
  // V1.40: 효과의 발동 조건을 사람이 읽는 문장으로(BuffEffectTriggerApplyCondition 1·2, 값, BuffAttrType 필터). 회색(미적용) 이유와 적용 줄에 함께 보인다.
  const ENUM_KO = { STAGE_MARKING: '표식', STAGE_SNARE: '이동 불가', STAGE_PROVOKE: '도발', STAGE_AP_STOP: '기절', STAGE_SHIELD_RATIO: '받는 피해 감소', STAGE_SHIELD_VALUE: '방어막',
    STAGE_IMMUNESHIELD_VALUE: '피해 무효', STAGE_IMMUNESHIELD_TIME: '피해 무효', STAGE_RESURRECT: '전투 속행', STAGE_RESURRECT_RATIO: '전투 속행', STAGE_ADDDAMAGE_RATIO: '추가 피해',
    STAGE_FIRE_DOT: '화염 지속 피해', STAGE_ICE_DOT: '냉기 지속 피해', STAGE_LIGHTNING_DOT: '전기 지속 피해', STAGE_PHYSICS_DOT: '지속 피해', STAGE_BLOCK_LINE: '열 보호', STAGE_BLOCK_ROW: '행 보호',
    STAGE_BLOCK_CHARACTER: '지정 보호', STAGE_REFLECTPHYSICS_RATIO_DEFENDER: '반격', STAGE_SUPPORT_ATTACK: '지원 공격', STAGE_CHARCHANGE_LIMITED: '변신', STAGE_CHARCHANGE_PERMANENT: '변신',
    UI_INFO_NEXTENEMY: '정찰', STAT_SKILL_RATIO: '스킬 위력 증감', STAGE_DOUBLE_ATTACK_RATIO: '2회 공격', STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_1: '협동 공격', STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_2: '협동 공격',
    STAT_ATK_RATIO: '공격력 증감', STAT_ATK_VALUE: '공격력 증감', STAT_DEF_RATIO: '방어력 증감', STAT_DEF_VALUE: '방어력 증감', STAT_AVOID_RATIO: '회피 증감', STAT_AVOID_VALUE: '회피 증감',
    STAT_SPEED_RATIO: '행동력 증감', STAT_SPEED_VALUE: '행동력 증감', STAT_RATING_RATIO: '적중 증감', STAT_RATING_VALUE: '적중 증감', STAT_CRITICAL_RATIO: '치명타 증감', STAT_CRITICAL_VALUE: '치명타 증감',
    STAT_RESFIRE_RATIO: '화염 저항 증감', STAT_RESFIRE_VALUE: '화염 저항 증감', STAT_RESICE_RATIO: '냉기 저항 증감', STAT_RESICE_VALUE: '냉기 저항 증감', STAT_RESLIGHTNING_RATIO: '전기 저항 증감', STAT_RESLIGHTNING_VALUE: '전기 저항 증감', STAT_RANGE_VALUE: '사거리 증감' };
  const josa = (w, a, b) => { const c = String(w).charCodeAt(String(w).length - 1); return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b); };
  const charNameOf = (k) => { const t = L.T('Table_PC', k) || L.T('Table_Monster', k); const n = t ? L.name(t.Name, k) : k; return n.replace(/^\S*\d\S*\s+(?=\S)/, ''); }; // 짧게: 'P-29 린트블룸' → '린트블룸'
  const keyNameOf = (k) => { const t = L.T('Table_BuffEffect', k); const n = t && t.Name ? L.name(t.Name, '') : ''; if (n && n !== t.Name) return n; const d = ICONS.buffDesc[k] && L.name(ICONS.buffDesc[k][0], ''); try { const dd = window.DETAIL && DETAIL.desc && DETAIL.desc.buffs[k]; if (dd && dd.d && dd.d[0]) return dd.d[0].replace(/\s*\{0\}.*$/, '').replace(/\s*:\s*$/, ''); } catch (e) { /* */ } return d || k; };
  // 효과 키 → 그 효과를 거는 스킬 이름(조건 문구용): "'하늘을 달리는 기사'(패시브) 효과"처럼 스킬로 부르면 알아보기 쉽다
  let KEY_SKILL = null;
  const keySrcName = (k) => {
    if (!KEY_SKILL) { KEY_SKILL = {}; const lv = L.T('Table_SkillLevel') || {}; for (const id in lv) { const sk = id.replace(/_Lv\d+$/, ''); for (const b of list(lv[id], 'BuffEffectIndex')) if (!KEY_SKILL[b] || (KEY_SKILL[b] !== sk && /_[345]$/.test(sk))) KEY_SKILL[b] = sk; } }
    const sk = KEY_SKILL[k] && L.T('Table_Skill', KEY_SKILL[k]);
    if (sk) return `'${L.name(sk.SkillName, '')}'` + (num(sk, 'SkillType') === 1 ? '(패시브)' : '');
    return `'${keyNameOf(k)}'`;
  };
  function enumKo(t, attr) {
    const n = (L.Ename && L.Ename.BUFFEFFECT_TYPE[t]) || String(t); const ko = ENUM_KO[n] || n;
    return ko.endsWith('증감') ? ko.replace('증감', attr === 0 ? '증가' : attr === 1 ? '감소' : '증감') : ko;
  }
  function condOne(row, s, a) {
    const ACN = L.Ename.BUFFEFFECT_TRIGGER_APPLY_CONDITION, c = num(row, 'BuffEffectTriggerApplyCondition' + s), name = ACN[c];
    if (!name || name === 'NONE' || name === '__MAX__') return null;
    const V = [].concat(row['BuffEffectTriggerApplyConditionValue' + s] ?? []).map(String).filter((v) => v !== '');
    const subs = [].concat(row['BuffEffectTriggerValue_Sub' + s] ?? []).map(String);
    const attr = num(row, 'BuffEffectTriggerBuffAttrType' + s);
    const tgt = num(row, 'BuffEffectTargetType') === 0 ? '자신' : '대상';
    const who = /_ME(_|$)/.test(name) || name.endsWith('_ME') ? '자신' : /TARGET/.test(name) ? tgt : '';
    const or = (l) => l.join(subs[0] === 'AND' ? '·' : ' 또는 ');
    const keys = (and) => [...new Set(V.map(keySrcName))].join(and ? '·' : ' 또는 ');
    const enums = () => [...new Set(V.map((v) => enumKo(parseInt(v, 10), attr)))];
    const chars = () => V.map(charNameOf).join(' 또는 ');
    const pct = (v) => Math.round(parseFloat(v) * 100) + '%';
    const rowKo = { FRONT: '전열', MID: '중열', BACK: '후열' };
    let m;
    switch (name) {
      case 'IF_BUFFED_ENUM_ME': case 'IF_BUFFED_ENUM_TARGET': return `${josa(who, '이', '가')} ${or(enums())} 상태일 때`;
      case 'IF_NOT_BUFFED_ENUM_ME': case 'IF_NOT_BUFFED_ENUM_TARGET': return `${josa(who, '이', '가')} ${enums().join('·')} 상태가 아닐 때`;
      case 'IF_BUFFED_KEY_ME': case 'IF_BUFFED_KEY_TARGET': return `${who}에게 ${keys(false)} 효과가 있을 때`;
      case 'IF_BUFFED_KEY_ME_TOGETHER': return `자신에게 ${keys(true)} 효과가 모두 있을 때`;
      case 'IF_NOT_BUFFED_KEY_ME': case 'IF_NOT_BUFFED_KEY_TARGET': return `${who}에게 ${keys(false)} 효과가 없을 때`;
      case 'IF_NOT_BUFFED_KEY_ME_TOGETHER': case 'IF_ALL_NOT_BUFFED_KEY_TARGET': case 'IF_NOT_BUFFED_KEY_TARGET_TOGETHER': return `${who}에게 ${keys(true)} 효과가 하나도 없을 때`;
      case 'IF_BUFFED_KEY_MY_PARTY': return `아군 중 ${keys(false)} 효과를 받은 전투원이 있을 때`;
      case 'IF_BUFFED_KEY_ENEMY_PARTY': return `적 중 ${keys(false)} 효과를 받은 대상이 있을 때`;
      case 'IFBUFF_STACK_COUNT_ME': case 'IF_BUFF_STACK_COUNT_TARGET': return `${who}에게 ` + V.map((k, i) => `'${keyNameOf(k)}' ${subs[i] || '?'}중첩 이상`).join(' 또는 ') + '일 때';
      case 'IF_BUFFED_KEY_COUNT_ME': case 'IF_BUFFED_KEY_COUNT_TARGET': return `${who}에게 ${keys(false)} 효과가 ${subs[0] || '?'}개 이상일 때`;
      case 'SPC_CHAR_IN_BATTLE': return `${josa(chars(), '이', '가')} 전투에 있을 때`;
      case 'SPC_CHAR_NOT_BATTLE': return `${josa(chars(), '이', '가')} 전투에 없을 때`;
      case 'SPC_CHAR_TARGET': return `${josa(tgt, '이', '가')} ${chars()}일 때`;
      case 'HP_RATIO_UP_ME': case 'HP_RATIO_UP_TARGET': return `${who} 체력 ${V.map(pct).join('/')} 이상일 때`;
      case 'HP_RATIO_DOWN_ME': case 'HP_RATIO_DOWN_TARGET': return `${who} 체력 ${V.map(pct).join('/')} 이하일 때`;
      case 'HP_RATIO_RANGE_ME': return `체력 ${pct(V[0])}~${pct(V[1])}일 때`;
      case 'CHECK_COUNT_OTHER_PARTY': return `적이 ${V.join('/')}명일 때`;
      case 'CHECK_COUNT_MY_PARTY': return `아군이 ${V.join('/')}명일 때`;
      case 'CHECK_COUNT_ALL_PARTY': return `전투원 전체가 ${V.join('/')}명일 때`;
      case 'CHECK_COUNT_ROUND': return `${V.join('/')}라운드일 때`;
      case 'CHECK_COUNT_ROUND_UP': return `${V[0]}라운드 이후`;
      case 'CHECK_COUNT_ROUND_DOWN': return `${V[0]}라운드까지`;
      case 'CHECK_ROUND_EVEN_NUMBER': return '짝수 라운드일 때';
      case 'CHECK_ROUND_ODD_NUMBER': return '홀수 라운드일 때';
      case 'OURTEAM_NEAR': return '주변에 아군이 있을 때';
      case 'OURTEAM_NOT_NEAR': return '주변에 아군이 없을 때';
    }
    if ((m = /^AT_(FRONT|MID|BACK)_ROW_(ME|TARGET)$/.exec(name))) return `${josa(m[2] === 'ME' ? '자신' : tgt, '이', '가')} ${rowKo[m[1]]}에 있을 때`;
    if ((m = /^ME_(ATK|DEF|EVD|SPD)_(HIGHER|LOWER)_THEN_TARGET_\1$/.exec(name))) return `자신의 ${{ ATK: '공격력', DEF: '방어력', EVD: '회피', SPD: '행동력' }[m[1]]}이 대상보다 ${m[2] === 'HIGHER' ? '높을' : '낮을'} 때`;
    return `특수 조건(${name})`;
  }
  function condText(row, a) {
    const l = [condOne(row, '', a), condOne(row, '2', a)].filter(Boolean);
    return l.length ? l.join(', ') : null;
  }
  // 설명 문구가 없는 효과 칸(예: 협동 공격): 효과 종류로 이름을 만든다
  function typeText(row, i) {
    const n = (L.Ename && L.Ename.BUFFEFFECT_TYPE[num(row, 'BuffEffectType' + (i + 1))]) || '';
    const v = str(row, 'BuffEffectValue' + (i + 1));
    let m;
    if ((m = /^STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_(\d)$/.exec(n))) { return `${charNameOf(v)} 협동 공격`; }
    return ENUM_KO[n] ? enumKo(num(row, 'BuffEffectType' + (i + 1)), num(row, 'BuffAttrType')) : '';
  }
  const NOSIM = (row, i) => { const n = L.Ename && L.Ename.BUFFEFFECT_TYPE[num(row, 'BuffEffectType' + (i + 1))]; return !!(n && L.buffs && L.buffs.STATUS && L.buffs.STATUS[n] === 'noop'); };
  function markEffects(out, a, evN, evC) {
    const col = (evs) => { const m = new Map(); for (const e of evs || []) if (e.t === 'buff' && e.op === 'apply' && e.from === a.aid) { const k = e.key + '|' + e.slot; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(e.unit); } return m; };
    const mN = col(evN), mC = col(evC);
    const tgtUnits = out.targets.filter((r) => !r.protectedBy).map((r) => r.unit);
    const pick = (e) => { const tt = num(e.row, 'BuffEffectTargetType'); return tt === 0 ? [a] : [3, 4, 9].includes(tt) ? tgtUnits.filter((u) => u.type !== a.type) : tgtUnits.filter((u) => u === a || u.type === a.type); };
    for (const e of out.effects) {
      const k = e.key + '|' + e.slot, n = mN.get(k), c = mC.get(k);
      const reason = condReason(e.row, pick(e));
      e.cond = condText(e.row, a);
      e.units = [...(n || c || [])].map(byAid).filter(Boolean);
      if (reason) { e.status = 'off'; e.reason = reason; }
      else if (e.rate < 1) e.status = 'chance';
      else if (n) e.status = 'on';
      else if (c) e.status = 'crit';
      else { e.status = 'off'; e.reason = e.cond ? '조건: ' + e.cond : num(e.row, 'BuffEffectTriggerType') ? '발동 조건 미충족' : '이번 대상에겐 안 걸림'; }
    }
    const ord = { on: 0, crit: 1, chance: 2, off: 3 };
    out.effects.sort((x, y) => ord[x.status] - ord[y.status]);
  }
  // 스킬에 묶인 효과 목록: {key, name, icon, target(라벨), debuff, rate, turns}
  function effectsOf(a, skill) {
    const out = [];
    for (const k of list(skill.levelTable, 'BuffEffectIndex')) {
      const row = L.T('Table_BuffEffect', k); if (!row) continue;
      const icons = ICONS.buff[k] || [], descs = ICONS.buffDesc[k] || [];
      const tgt = num(row, 'BuffEffectTargetType');
      const label = { 0: '자신', 1: '아군', 2: '아군', 8: '아군 전체', 3: '대상', 4: '대상', 9: '적 전체', 5: '전체', 6: '전체' }[tgt] || '대상';
      for (let i = 0; i < 5; i++) {
        if (!num(row, 'BuffEffectType' + (i + 1))) continue;
        const dk = descs[i]; const dt = dk ? L.name(dk, '') : '';
        const rate = parseFloat(str(row, 'BuffEffectRate' + (i + 1), '0')) || 0;
        if (!(rate > 0)) continue; // 확률 0(비어 있음)인 칸은 실제로 걸리지 않는다(V1.39: 중복 표시 수정)
        // 효과 칸마다 제 설명(정보창과 같은 문구·수치): 값 = BuffEffectValue + (스킬 레벨 - 1) × BuffEffectLevelValue
        const lv = Math.max(1, skill.level || 1), val = (parseFloat(str(row, 'BuffEffectValue' + (i + 1), '0')) || 0) + (lv - 1) * (parseFloat(str(row, 'BuffEffectLevelValue' + (i + 1), '0')) || 0);
        let slotText = '';
        try { if (window.DETAIL && DETAIL.buffDescText && DETAIL.desc && DETAIL.desc.buffs[k] && (DETAIL.desc.buffs[k].d || [])[i]) slotText = DETAIL.buffDescText(a, { key: k, sortIndex: i + 1, attrValue: val }); } catch (e) { slotText = ''; }
        const bn = L.T('Table_BuffEffect', k) && L.T('Table_BuffEffect', k).Name ? buffName(k) : '';
        out.push({ slot: i + 1, row, key: k, name: buffName(k), noSim: NOSIM(row, i), text: slotText || (dt && dt !== dk ? dt : '') || typeText(row, i) || bn || buffName(k), icon: icons[i] || '', target: label, debuff: num(row, 'BuffAttrType') === 1, rate, turns: num(row, 'BuffEffectLeftCount' + (i + 1)) });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- 수동 조작
  function manualCandidates(u, skill) {
    const b = S.battle, C = L.combat, tt = num(skill.table, 'TargetType'), dist = C.skillDistance(u, skill, {});
    if (num(skill.levelTable, 'IsSummonSkill') === 1) return { kind: 'summon' };
    if (tt === TT.SELF) return { kind: 'self' };
    if (tt === TT.ENEMY) return { kind: 'unit', units: C.enemyCandidates(b, u, dist) || [] };
    if (tt === TT.OUR) return { kind: 'unit', units: C.ourCandidates(b, u, dist, tt) || [] };
    if (tt === TT.ENEMY_GRID || tt === TT.OUR_GRID) {
      const grid = L.T('Table_Grid', str(skill.levelTable, 'GridIndex'));
      const fixed = grid && num(grid, 'UsePoint') === 0 ? num(grid, 'StandardPoint') : null;
      const side = tt === TT.ENEMY_GRID ? (isMob(u) ? 1 : 0) : (isMob(u) ? 0 : 1);
      const cells = []; for (let s = 0; s < 9; s++) { try { if (C.inRange(b, u, skill, { gridPos: s })) cells.push(s); } catch (e) { /* 범위 밖 */ } }
      return { kind: 'cell', side, cells, fixed };
    }
    return { kind: 'none' };
  }
  function manualChooseSkill(skill) {
    const m = S.manual; if (!m) return;
    m.skill = skill; m.mode = 'skill'; m.sel = null; m.hover = null; S.preview = null;
    m.cands = manualCandidates(m.unit, skill);
    const u = m.unit;
    if (m.cands.kind === 'self') manualPick({ aid: u.aid, skillKey: skill.key, targetAid: u.aid, targetGridPos: 255 });
    else if (m.cands.kind === 'cell' && m.cands.fixed !== null) manualPick({ aid: u.aid, skillKey: skill.key, targetAid: 0, targetGridPos: m.cands.fixed });
    else if (m.cands.kind === 'summon') { const ss = L.ai.newSel(u); const saved = S.battle.rng.state; const ok = L.ai.getTargetAI(S.battle, ss, u, slotOf(skill) === 1 ? 'skill_slot_1' : 'skill_slot_2', ATT.RANDOM, '', '', ''); S.battle.rng.state = saved; if (ok) manualPick(ss); else m.noSummon = true; }
    emit('manual');
  }
  function manualChooseMove() { const m = S.manual; if (!m) return; if (hasB(m.unit, 'STAGE_SNARE')) { emit('status', '속박 상태라 이동할 수 없습니다.'); return; } m.mode = 'move'; m.skill = null; m.sel = null; m.hover = null; m.needPlay = false; m.cands = { kind: 'move', cells: L.ai.emptyGridPosList(S.battle, m.unit) }; S.preview = null; emit('manual'); }
  function manualChooseWait() { const m = S.manual; if (!m) return; m.mode = 'wait'; m.skill = null; m.cands = null; m.sel = { aid: m.unit.aid, skillKey: WAIT, targetAid: 0, targetGridPos: 0 }; m.needPlay = true; S.preview = null; S.lastPreview = null; if (S.round) { commitPick(); return; } emit('manual'); }
  function manualPick(sel) { const m = S.manual; if (!m) return; if (S.round && (sel.skillKey === MOVE || sel.skillKey === WAIT)) { m.sel = sel; commitPick(); return; } m.sel = sel; m.hover = null; m.needPlay = sel.skillKey === MOVE || sel.skillKey === WAIT; S.preview = sysOn('preview') && !m.needPlay ? estimateSel(m.unit, sel) : null; S.lastPreview = S.preview ? Object.assign({ aid: m.unit.aid }, S.preview) : null; emit('manual'); }
  // 행동 개시 버튼: 이동·대기가 확정됐을 때만 실행한다 (SetPlay)
  function playConfirmed() { if (S.rw && !S.rw.defeat) rwConfirm(); if (S.round) return startRound(false); const m = S.manual; if (!m || !m.sel || !m.needPlay) return false; go(); if (S.battle && !S.battle.result) startPlay(); return true; }
  // 자동 전투 토글 (GameOption.BattleAuto): 켜면 아군도 자동 전투가 고르고 멈추지 않는다
  function setAuto(on) {
    if (S.rw && !S.rw.defeat) rwConfirm(); // 미리보기 중 자동 전투 = 지금 보이는 라운드로 확정
    SYS.manual.on = !on; onSystemsChanged('manual');
    if (S.battle) S.battle.manualPCs = !on; // 다음 라운드부터 적용
    if (on && S.round) { startRound(true); return; } // 선택 중에 AUTO 를 켜면 이번 라운드도 자동 전투가 나머지를 고른다
    if (on && S.battle && !S.battle.result && !S.playing) startPlay();
  }
  function manualCancelTarget() { const m = S.manual; if (!m) return; m.sel = null; m.hover = null; S.preview = null; S.lastPreview = null; if (m.mode === 'wait') { m.mode = null; m.cands = null; } emit('manual'); }
  function manualHover(sel) { const m = S.manual; if (!m || m.sel) return; m.hover = sel; emit('manual'); }
  // 전투판의 유닛/칸을 눌렀을 때 → 선택을 만든다. 돌려주는 값: true 면 처리됨
  function manualClickUnit(t) {
    const m = S.manual; if (!m || m.mode !== 'skill' || !m.cands || !m.skill) return false;
    if (m.cands.kind === 'unit' && m.cands.units.includes(t)) { manualPick({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: t.aid, targetGridPos: 255 }); return true; }
    if (m.cands.kind === 'cell' && m.cands.fixed === null && (t.team === 1) === (m.cands.side === 1) && m.cands.cells.includes(t.gridPos)) { manualPick({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: 0, targetGridPos: t.gridPos }); return true; }
    return false;
  }
  function manualClickCell(team, pos) {
    const m = S.manual; if (!m) return false;
    if (m.mode === 'move' && team === 1 && m.cands.cells.includes(pos)) { manualPick({ aid: m.unit.aid, skillKey: MOVE, targetAid: 0, targetGridPos: pos }); return true; }
    if (m.mode === 'skill' && m.cands && m.cands.kind === 'cell' && m.cands.fixed === null && team === m.cands.side && m.cands.cells.includes(pos)) { manualPick({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: 0, targetGridPos: pos }); return true; }
    return false;
  }
  // 승인: 선택을 실행하고, 인게임처럼 다음 아군 턴(또는 멈춤 지점)까지 자동으로 이어 간다
  function manualExecute() { if (S.round) { go(); return; } if (S.manual && S.manual.sel) { go(); if (S.battle && !S.battle.result) startPlay(); } }

  // ---------------------------------------------------------------- 기록
  function narrate(rec, logs, a) {
    const b = S.battle, side = isPC(a) ? '아군' : '적';
    const brain = isPC(a) ? (sysOn('manual') && rec.turnType === 'normal' ? '수동 조작' : '자동 전투') : '적의 행동';
    const tt = { normal: '', double: ' (추가 행동)', reserve: ' (예약 스킬 발동)', counter: ' (반격)', assist: ' (협동 공격)' }[rec.turnType] || '';
    let head, why = '';
    if (rec.kind === 'skill') { head = `${side} <b>${esc(unitName(a))}</b>${tt} → ${esc(describeAction(rec))}`; if (rec.turnType === 'normal') why = `${brain} 선택`; }
    else if (rec.kind === 'move') { head = `${side} <b>${esc(unitName(a))}</b> 이동 ${rec.from + 1} → ${rec.to + 1}번 칸`; why = brain === '수동 조작' ? '수동 조작: 이동 선택' : `${brain}: 사거리 안에 들어가려고 이동`; }
    else { head = `${side} <b>${esc(unitName(a))}</b> 대기`; why = `${brain}: ${rec.reason === 'cooldown' ? '쓰려던 스킬이 쿨다운' : rec.reason === 'no reserved skill' ? '선택할 수 있는 행동 없음' : '대상 없음'}`; }
    const res = [], info = { rec, actor: a, hits: [], kills: [], heals: [], pops: [] };
    let dmg = 0, hits = 0, miss = 0, crit = 0;
    const actual = new Map();
    for (const e of logs) {
      if (e.t === 'hit') { hits++; dmg += e.dmg || 0; if (e.crit) crit++; if (e.dst) { actual.set(e.dst.aid, { dmg: e.dmg || 0, crit: !!e.crit, miss: false }); info.pops.push({ aid: e.dst.aid, text: (e.crit ? '치명 ' : '') + (e.dmg || 0).toLocaleString(), cls: e.crit ? 'crit' : 'dmg' }); } }
      else if (e.t === 'miss') { miss++; if (e.dst) { actual.set(e.dst.aid, { miss: true }); info.pops.push({ aid: e.dst.aid, text: 'MISS', cls: 'miss' }); } }
      else if (e.t === 'kill') { const d = byAid(e.dst && e.dst.aid); if (d) { res.push(`<span class="k">${esc(unitName(d))} 처치</span>`); info.kills.push(d.aid); } }
      else if (e.t === 'heal') { res.push(`회복 ${e.amount}`); if (e.dst) info.pops.push({ aid: e.dst.aid, text: '+' + (e.amount || 0), cls: 'heal' }); }
      else if (e.t === 'buff' && e.op === 'apply' && e.slot === 1 && e.from === a.aid) { const d = byAid(e.unit); if (d) res.push(`${esc(unitName(d))}에게 '${esc(buffName(e.key))}'`); }
      else if (e.t === 'buff' && e.op === 'resurrect') res.push('부활');
      else if (e.t === 'summon') res.push('소환');
      else if (e.t === 'immune') res.push('면역');
    }
    if (hits || miss) res.unshift(`명중 ${hits}${crit ? ` (치명 ${crit})` : ''}${miss ? ` · 회피 ${miss}` : ''} · 피해 ${dmg.toLocaleString()}`);
    logLine(isPC(a) ? 'ours' : 'theirs', `<span class="r">R${b.round}</span> ${head}${why ? `<div class="why">${esc(why)}</div>` : ''}${res.length ? `<div class="res">${res.slice(0, 8).join(' · ')}</div>` : ''}`);
    return info;
  }
  function onSystemsChanged(id) {
    saveSystems();
    if (L.battle) L.battle.turnSpeedMul = sysOn('apSpeed2x') ? 2 : 1;
    if (S.battle) {
      refreshIntents();
      if (S.pending) {
        const u = S.pending.unit; S.pendingSel = upcomingSel(u); const sel = S.pendingSel;
        if (S.manual && !sysOn('manual')) { S.manual = null; S.preview = null; }
        else if (!sysOn('preview')) S.preview = null;
        if (S.manual && S.manual.sel && sysOn('preview')) S.preview = estimateSel(u, S.manual.sel);
        S.lastPreview = S.preview ? Object.assign({ aid: u.aid }, S.preview) : null;
      }
    }
    logLine('sys', `<b>시스템 변경</b> ${esc(SYS[id].name)}: ${sysOn(id) ? '켬' : '끔'}${(SYS[id].opts || []).map((o) => ` · ${esc(o.name)} ${o.on ? '켬' : '끔'}`).join('')}`);
    emit('systems'); emit('battle');
  }
  const byAid = (aid) => S.battle && S.battle.allUnits.find((u) => u.aid === aid);

  // ---------------------------------------------------------------- 동일성 검증(개발용): 콘솔 SANDBOX.verifySame(시드)
  function verifySame(seed) {
    seed = seed || +setup.seed || 1;
    const mk = () => L.battle.create(battleSetup(seed, 600));
    const sig = (b) => b.log.filter((e) => ['action', 'hit', 'miss', 'kill', 'heal', 'wave', 'end'].includes(e.t)).map((e) => JSON.stringify(e).replace(/"aid":\d+/g, '"aid":0'));
    const A = mk(); while (!A.result) L.battle.step(A);
    const B = mk(); B.rng = makeRng(seed); B.hooks = { beforeAction: () => true };
    const saveBattle = S.battle, saveLock = SYS.intent.opts[0].on;
    SYS.intent.opts[0].on = false; S.battle = B;
    try { while (!B.result) { const r = L.battle.step(B); if (r.type === 'input') { for (const u of B.units) if (alive(u) && isMob(u)) computeIntent(B, u); const u = r.unit, sel = u && u.reserveSkillList[0]; if (sel && sel.skillKey && sel.skillKey !== WAIT && sel.skillKey !== MOVE) estimateSel(u, sel); L.battle.resume(B); } } }
    finally { S.battle = saveBattle; SYS.intent.opts[0].on = saveLock; }
    const sa = sig(A), sb = sig(B); let first = -1;
    for (let i = 0; i < Math.max(sa.length, sb.length); i++) if (sa[i] !== sb[i]) { first = i; break; }
    return { same: first < 0, eventsA: sa.length, eventsB: sb.length, outcomeA: A.result, outcomeB: B.result, firstDiff: first, a: first >= 0 ? sa[first] : null, b: first >= 0 ? sb[first] : null };
  }

  // ---------------------------------------------------------------- 시작
  async function load() {
    restoreSystems();
    await L.load(window.DATA_DIR || 'data/');
    try { ICONS = await (await fetch((window.DATA_DIR || 'data/') + 'icons.json', { cache: window.DATA_CACHE || 'no-store' })).json(); } catch (e) { /* 아이콘 없이 진행 */ }
    try { SPRITES = await (await fetch('ui/sprites.json', { cache: window.DATA_CACHE || 'no-store' })).json(); } catch (e) { /* 스프라이트 정보 없이 진행 */ }
    buildIndexes();
    if (!applySetupFromUrl() && !restoreSetup()) defaultSetup(); // 주소 인자(setup=)가 있으면 그것을 쓰고 저장한다
    emit('loaded');
  }

  let inspected = null;
  function inspect(selection) { inspected = selection; emit('inspect', selection); }
  window.CORE = {
    L, E, TT, WAIT, MOVE, OUT_KO, ROLE_KO, CLASS_KO, TT_KO, esc, num, str, list,
    SYSTEMS, SYS, sysOn, optOn, VERDICTS, get verdicts() { return verdicts; }, setVerdict(id, v) { verdicts[id] = Object.assign({}, verdicts[id], v); store.set(KEY_VERDICT, verdicts); },
    toggleSystem(id, on) { SYS[id].on = on; onSystemsChanged(id); }, toggleOpt(id, oid, on) { SYS[id].opts.find((x) => x.id === oid).on = on; onSystemsChanged(id); },
    get PCS() { return PCS; }, get PCMAP() { return PCMAP; }, get MOBS() { return MOBS; }, get MOBMAP() { return MOBMAP; }, get ICONS() { return ICONS; }, get SPRITES() { return SPRITES; },
    setup, S, on, emit, load, get inspected() { return inspected; }, inspect, saveSetup, defaultSetup, newAllySpec, squadSpecs, enemyWave,
    STAGE_MODES, stageRow, stageKeys, stageName, stageWaveCount, MAIN_CHAPTERS, chapterLabel, chapterStages, setStage, clearStage, useFixedStage, FIXED_STAGE, enemySummary, applySetupJson, decodeSetupParam, urlSetupApplied,
    startBattle, resetBattle, stepOnce, startPlay, stopPlay, go, REWIND_MAX, rwOpen, rwStep, rwClose, rwConfirm, rwBlockReason, startRound, manualSelectUnit,
    manualChooseSkill, manualChooseMove, manualChooseWait, manualPick, manualCancelTarget, manualHover, manualClickUnit, manualClickCell, manualExecute, manualCandidates, playConfirmed, setAuto, isAuto: () => !sysOn('manual'),
    estimate, estimateSel, computeIntent, intentMarkers, describeSel, describeAction, effectsOf,
    pcName, mobName, unitName, skillName, buffName, slotOf, cooldownTurns, activeSkills, alive, isPC, isMob, speedOf, hasB, byAid, skillIcon, tbarIcon, timeScale, verifySame, logLine,
  };
  window.SANDBOX = window.CORE;
})();
