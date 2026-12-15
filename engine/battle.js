// LOSim.battle -- 라운드제(구버전) 전투 진행: 라운드 시작 AP 누적(상한 20), 행동 기준 AP 10, 라운드당 최대 2행동,
// 반격·협동·지원 공격, 지연 스킬, 웨이브, 승패, 정체 감지.
// 이식 원본 (BEFORE_BATTLE_RENEWAL 정의 빌드 = 2026-11-02 저장소 되돌림 뒤 r15914 작업 사본):
//   BattleRoundManager.FirstTurnCalc / OnGameStart / coNextRound / OnChangeRound(ApplyDotBuff) / CheckMovingGrid
//   BattleManager.BattleStart / AutoCharacter / CalcNewTurn / coBattleAI(ExtraAction: 반격·협동·지원) / GetTogetherAction
//   BattleManager.OnCounter / CounterBuffCheckErase / RemoveReserveRoundSkill / SetTurnInfo
//   Creature.GetReserveRound / ApplySkillTurnDelay / DoTurnAction(AP 차감), Enemy.DoTurnAction / Summon.DoTurnAction
//   BattleState_RoundEnding(라운드 끝 적 전열 당기기)
// 개편판(AP 100 게이지, 한 유닛 행동 = 한 라운드)은 시뮬레이터 저장소의 이전 커밋에 남아 있다.
// 패킷·연출·UI 대기는 직접 호출로 바꿨다. 외부 전장의 분대 교체는 흉내내지 않는다(패배 처리).
(function () {
  const LOSim = (window.LOSim = window.LOSim || {});
  const E = LOSim.E;
  const C = LOSim.C;
  const B = (LOSim.battle = LOSim.battle || {});
  const TR = E.BUFFEFFECT_TRIGGER_TYPE;
  const BT = E.BUFFEFFECT_TYPE;
  const CT = E.eCreatureType; // NONE 0, CHARACTER 1, MONSTER 2, SUMMON 3
  const ACTIVE_ROUND = () => C.ACTIVE_ROUND || 10;
  const AP_MAX = () => C.AP_MAX || 20;
  const WAIT = () => C.SKILLKEY_WAIT || 'Wait';
  const MOVE = () => C.SKILLKEY_MOVE || 'Move';
  const f32 = Math.fround;
  // 시간 환산: 조합 분석(combo-core)은 battle.apTime 을 '기준 턴'(25) 단위로 나눈다. 라운드제에서는 1 라운드 = 25.
  const ROUND_TIME = 25;

  // ------------------------------------------------------------------ small helpers
  const alive = (u) => u && u.hp > 0 && !u.removed;
  const isPC = (u) => u.type === 'CHARACTER';
  const isMob = (u) => u.type === 'MONSTER';
  const isSum = (u) => u.type === 'SUMMON';
  const ctype = (u) => CT[u.type] || 0;
  const live = (b) => b.units.filter(alive);
  const monsters = (b) => b.units.filter((u) => alive(u) && isMob(u)); // GetMonsterList (Enemy)
  const characters = (b) => b.units.filter((u) => alive(u) && isPC(u)); // GetCharacter
  const cell = (u) => (isPC(u) || isSum(u) ? (8 - u.gridPos) % 3 : Math.abs(u.gridPos) % 3);
  const has = (u, name) => {
    const t = BT[name];
    if (t === undefined) return null;
    if (LOSim.buffs && LOSim.buffs.has) return LOSim.buffs.has(u, t) || null;
    return null;
  };
  const buffList = (u, name) => (BT[name] !== undefined && LOSim.buffs && LOSim.buffs.list ? LOSim.buffs.list(u, BT[name]) : []);
  B.turnSpeedMul = B.turnSpeedMul || 1;
  const turnSpeed = (u) => { // Creature.GetTurnSpeed (1 미만이면 1)
    const mul = B.turnSpeedMul > 0 ? B.turnSpeedMul : 1;
    if (LOSim.stats && LOSim.stats.getTurnSpeed) return (+LOSim.stats.getTurnSpeed(u) || 0) * mul;
    const a = u.attr && u.attr[E.VALUE_TYPE.ABS];
    const v = (a && a[E.ACTOR_ATTR_TYPE.TURNSPEED]) || 0;
    return (v < 1 ? 1 : v) * mul;
  };
  const recalc = (b, u) => { if (LOSim.stats && LOSim.stats.recalc) LOSim.stats.recalc(u, b); };
  const updateBuff = (b, u) => { if (LOSim.buffs && LOSim.buffs.updateBuff) LOSim.buffs.updateBuff(b, u); };
  const fire = (b, trig, ctx) => { if (LOSim.buffs && LOSim.buffs.trigger) LOSim.buffs.trigger(b, trig, ctx || {}); };
  const log = (b, t, d) => { if (LOSim.log) LOSim.log(b, t, d); };
  const bump = (b, k) => { b.counters = b.counters || {}; b.counters[k] = (b.counters[k] || 0) + 1; };
  const uref = (u) => (u ? { aid: u.aid, key: u.key, name: u.name, team: u.team, gridPos: u.gridPos } : null);
  const getCreature = (b, aid) => b.units.find((u) => u.aid === aid && !u.removed) || null;

  function initUnitBattleState(u) {
    u._bsInit = true;
    u.reserveSkillList = u.reserveSkillList || []; // Creature.ReserveSkillList (queue)
    u.lastSkillInfo = null;
    u.turnInfo = null;
    u.turnPos = f32(u.turnPos || 0);
    u.flags = u.flags || {};
    for (const s of u.skills || []) { s.cooldownLeft = 0; s._skipCdDec = false; }
  }

  // ------------------------------------------------------------------ AP (라운드제)
  // 버프·외부 도구 호환용. 라운드제에는 AP 추적 주기가 없다.
  B.addAP = function (u, v) { u.turnPos = f32(u.turnPos + v); if (u.turnPos < 0) u.turnPos = 0; };
  B.setAP = function (u, v) { u.turnPos = f32(v); };
  B.resetActionPoint = function () {};
  B.WAIT_AP_COST = C.TURN_POINT_WAIT || 1;
  B.gaugeSeconds = () => 0;
  // Creature.ApplySkillTurnDelay: AP 가 부족하면 0, 아니면 차감
  function applySkillTurnDelay(u, d) { u.turnPos = u.turnPos < d ? 0 : f32(u.turnPos - d); }
  B.applySkillTurnDelay = applySkillTurnDelay;

  // Creature.GetReserveRound
  function getReserveRound(u, currRound, ap, forceNextRound) {
    let nRound = currRound, isChangeRound = false, addRound = 0;
    if (ap < ACTIVE_ROUND()) { addRound = 1; isChangeRound = true; }
    let nCount = 0;
    while (ap < ACTIVE_ROUND()) {
      ap += turnSpeed(u);
      if (ap < ACTIVE_ROUND()) { addRound++; isChangeRound = true; }
      if (nCount > 100) { addRound = 0; break; }
      nCount++;
    }
    nRound += addRound;
    if (forceNextRound && !isChangeRound) nRound += 1;
    const stop = buffList(u, 'STAGE_AP_STOP')[0];
    if (stop) return currRound + (stop.left | 0);
    return nRound;
  }
  B.getReserveRound = getReserveRound;

  // ------------------------------------------------------------------ cooldowns: 라운드제에는 없다
  function resetWaveSkillCooldowns(b) { for (const u of b.units) for (const s of u.skills || []) { s.cooldownLeft = 0; s._skipCdDec = false; } }

  // ------------------------------------------------------------------ delayed (reserve) skills -- ReserveSkillInfo
  // combat.js 가 지연 스킬 사용 시 battle.reserveSkills 에 {owner, ownerAid, skillKey, targetRound, targetGridPos, targetUnit, distance, assist} 를 넣는다.
  B.addReserveSkill = function (b, owner, o) {
    const r = { owner, aid: owner.aid, ownerAid: owner.aid, skillKey: o.skillKey, targetGridPos: o.targetGridPos === undefined ? 255 : o.targetGridPos,
      targetAid: o.targetAid || 0, distance: o.distance, delayType: o.delayType || 0, turnInfo: o.turnInfo || null,
      targetRound: o.targetRound !== undefined ? o.targetRound : b.round + (o.chargeCount | 0) };
    b.reserveSkills.push(r);
    log(b, 'reserveSkill', { unit: owner.key, skill: r.skillKey, targetRound: r.targetRound });
    return r;
  };
  B.getReserveRoundSkillList = (b) => b.reserveSkills;
  const rAid = (r) => (r.aid !== undefined ? r.aid : r.ownerAid !== undefined ? r.ownerAid : r.owner && r.owner.aid);
  const rTargetAid = (r) => r.targetAid || (r.targetUnit && r.targetUnit.aid) || 0;
  B.isReserveReady = () => true;
  // BattleManager.RemoveCreature(3223): 죽어 목록에서 빠진 유닛의 지연 스킬은 함께 지운다.
  function purgeDeadReserves(b) {
    if (b.reserveSkills.length) b.reserveSkills = b.reserveSkills.filter((r) => r.owner && !r.owner.removed && r.owner.hp > 0);
  }

  // ------------------------------------------------------------------ turn list sort (BattleRoundManager / CalcNewTurn 공통 비교자)
  function turnCompare() {
    return (x, y) => {
      if (x.reserveRound < y.reserveRound) return -1;
      if (x.reserveRound > y.reserveRound) return 1;
      if (x.turnPos > y.turnPos) return -1;
      if (x.turnPos < y.turnPos) return 1;
      const A = x.creature, Bc = y.creature;
      if (!A || !Bc) return 0;
      if (ctype(A) > ctype(Bc)) return 1;
      if (ctype(A) < ctype(Bc)) return -1;
      const sa = turnSpeed(A), sb = turnSpeed(Bc);
      if (sa > sb) return -1;
      if (sa < sb) return 1;
      if (cell(A) < cell(Bc)) return -1;
      if (cell(A) > cell(Bc)) return 1;
      return A.gridPos < Bc.gridPos ? -1 : 1;
    };
  }

  // BattleManager.SetTurnInfo: 목록 순서대로 TurnInfo 를 덮어쓴다(마지막 항목이 남음). 지연 스킬 항목은 AP 를 바꾸지 않는다.
  function setTurnInfo(b, turns) {
    for (const t of turns) {
      const u = t.isReserve ? getCreature(b, t.aid) : t.creature;
      if (!u) continue;
      u.turnInfo = { reserveRound: t.reserveRound, turnPos: t.turnPos, isReserve: t.isReserve ? 1 : 0 };
      if (!t.isReserve) { u.turnPos = f32(t.turnPos); u.preTurnPos = f32(t.preTurnPos); }
    }
  }

  // ------------------------------------------------------------------ wave data (StartBattle)
  function weightedPick(b, groups, rates) {
    if (groups.length <= 1) return groups[0];
    // SERVER-SIDE DECISION: when a wave lists several MobGroups the server picks one by WaveMobGroupRate*.
    // We reproduce it with a weighted pick on battle.rng (exact server RNG/algorithm unknown).
    const w = groups.map((_, i) => Math.max(0, parseFloat(rates[i]) || 0));
    const tot = w.reduce((a, c) => a + c, 0);
    if (tot <= 0) return groups[b.rng.int(groups.length)];
    let r = b.rng() * tot;
    for (let i = 0; i < groups.length; i++) { r -= w[i]; if (r < 0) return groups[i]; }
    return groups[groups.length - 1];
  }
  function mobGroupSpawns(groupKey, iw, iwLevel) {
    const g = LOSim.T(iw ? 'Table_MobGroupIW' : 'Table_MobGroup', groupKey) || (iw ? LOSim.T('Table_MobGroup', groupKey) : null);
    if (!g) throw new Error('MobGroup not found: ' + groupKey);
    const out = [];
    for (let i = 1; i <= 9; i++) {
      const key = LOSim.str(g, 'mobIndexString' + i);
      if (!key) continue;
      // DataManager (TR path) / server: GridPosIndex = index of mobIndexString(index+1)
      out.push({ key, level: iw ? iwLevel || LOSim.num(g, 'mobLevel' + i, 1) : LOSim.num(g, 'mobLevel' + i, 1), gridPos: i - 1 });
    }
    return out;
  }
  // setup.customWaves (combo analysis benchmarks): [[{key, level, gridPos, grade?, hpMul?, ability?, inert?}], ...]
  // Synthetic enemy waves without a stage row. Optional per spawn: grade (Table grade override), hpMul (multiplies
  // DefaultHP/DefaultHPByLevel), ability (shallow overrides of the *Ability row), inert (never runs its AI -> always Wait).
  function buildCustomWaves(b) {
    b.stage = b.stageKey ? (LOSim.T(b.mode === 'ew' ? 'Table_MapStageEW' : b.mode === 'iw' ? 'Table_MapStageIW' : 'Table_MapStage', b.stageKey) || null) : null;
    return b.setup.customWaves.map((w, i) => ({
      groupKey: 'custom' + (i + 1),
      spawns: (w || []).map((sp) => Object.assign({}, sp, { level: sp.level || 1, gridPos: sp.gridPos | 0 })),
    }));
  }
  function buildWaves(b) {
    const waves = [];
    if (Array.isArray(b.setup.customWaves) && b.setup.customWaves.length) return buildCustomWaves(b);
    if (b.mode === 'iw') {
      const st = LOSim.T('Table_MapStageIW', b.stageKey);
      if (!st) throw new Error('Table_MapStageIW not found: ' + b.stageKey);
      b.stage = st;
      const gk = LOSim.str(st, 'IW_MobGroup');
      waves.push({ groupKey: gk, spawns: mobGroupSpawns(gk, true, LOSim.num(st, 'IW_MobLevel', 1)) });
      return waves;
    }
    const st = LOSim.T(b.mode === 'ew' ? 'Table_MapStageEW' : 'Table_MapStage', b.stageKey);
    if (!st) throw new Error((b.mode === 'ew' ? 'Table_MapStageEW' : 'Table_MapStage') + ' not found: ' + b.stageKey);
    b.stage = st;
    const cols = [];
    for (let i = 1; i <= 9; i++) cols.push(['WaveMobGroup' + i, 'WaveMobGroupRate' + i]);
    cols.push(['BossMobGroup', 'BossMobGroupRate']);
    for (const [gc, rc] of cols) {
      const groups = LOSim.list(st, gc);
      if (!groups.length) continue; // map.WaveMobGroupN.Count > 0
      const gk = weightedPick(b, groups, LOSim.list(st, rc).length ? (Array.isArray(st[rc]) ? st[rc] : [st[rc]]) : []);
      waves.push({ groupKey: gk, candidates: groups.length > 1 ? groups : undefined, spawns: mobGroupSpawns(gk, false) });
    }
    return waves;
  }

  // ------------------------------------------------------------------ create
  B.create = function (setup) {
    setup = setup || {};
    const opts = setup.options || {};
    const b = {
      setup, stageKey: setup.stageKey, mode: setup.mode || 'stage',
      units: [], allUnits: [], waves: [], waveIndex: -1, maxWave: 0, clearWave: 0,
      round: 0, totalRounds: 0, totalActions: 0, actionCount: 0,
      rng: LOSim.makeRng(setup.seed === undefined ? 1 : setup.seed),
      log: [], logEnabled: !!setup.logEnabled, result: null, errors: [], luaErrors: [],
      reserveSkills: [], totalTurnCount: 0, selfTurnCounts: new Map(),
      apTime: 0, // sum of AP-advance times (game time; a unit with TurnSpeed s acts every 100/s)
      maxActions: opts.maxActions || 3000, maxActionsPerRound: opts.maxActionsPerRound || 200,
      s: { phase: 'init' },
    };
    try {
      b.waves = buildWaves(b);
      b.maxWave = b.waves.length;
      if (!b.maxWave) throw new Error('stage ' + b.stageKey + ' has no WaveMobGroup1..9/BossMobGroup (no battle to simulate)');
      for (const spec of setup.squad || []) {
        if (!LOSim.stats || !LOSim.stats.buildPC) throw new Error('LOSim.stats.buildPC missing');
        const u = LOSim.stats.buildPC(spec);
        u.team = 1; u.type = u.type || 'CHARACTER';
        if (spec.gridPos !== undefined) u.gridPos = spec.gridPos;
        if (spec.aiFirstSkill) u.pcAiFirstSkill = spec.aiFirstSkill;
        initUnitBattleState(u);
        b.units.push(u); b.allUnits.push(u);
      }
    } catch (e) {
      b.errors.push({ msg: String(e && e.message), stack: e && e.stack, context: { phase: 'create', stageKey: b.stageKey } });
      b.result = 'error'; b.resultReason = String(e && e.message);
    }
    return b;
  };

  // spawn a unit mid-battle (summons) -- combat.js should use this so the loop tracks it
  B.addUnit = function (b, u) {
    initUnitBattleState(u);
    if (!b.units.includes(u)) b.units.push(u);
    if (!b.allUnits.includes(u)) b.allUnits.push(u);
    if (u.leftRoundCount === undefined) u.leftRoundCount = LOSim.num(u.table, 'LifeCycleRound');
    return u;
  };

  // ------------------------------------------------------------------ wave start (STATEMOVE -> spawn -> OnGameStart)
  function lastActionTurnInit(b) {
    const s = b.s;
    s.lastActionTurn = null; s.doubleActionTurn = null; s.doubleActionSel = null; s.confirmed = null;
    s.executingReserved = null; s.ownerTurnEndApplied = false; s.apOwner = null;
    for (const u of b.units) cancelActionPointCycle(u);
  }
  function beginWave(b) {
    b.waveIndex++;
    const w = b.waves[b.waveIndex];
    b.units = b.units.filter((u) => alive(u) && !isMob(u)); // AllRemoveEnemy; dead PCs are gone from ListCreature
    for (const sp of w.spawns) {
      if (!LOSim.stats || !LOSim.stats.buildMonster) throw new Error('LOSim.stats.buildMonster missing');
      const mo = { gridPos: sp.gridPos, wave: b.waveIndex, isIW: b.mode === 'iw' };
      if (sp.grade !== undefined) mo.grade = sp.grade; // customWaves only (stage spawns never carry grade)
      const m = LOSim.stats.buildMonster(sp.key, sp.level, mo);
      const gmul = b.setup && b.setup.options && +b.setup.options.enemyHpMul; // 덱 마법사 보정: 모든 적 체력 배율(실제 공략 기록으로 찾은 스테이지별 값)
      if (sp.hpMul || sp.ability || (gmul && gmul !== 1)) applySpawnOverrides(b, m, gmul && gmul !== 1 ? Object.assign({}, sp, { hpMul: (+sp.hpMul || 1) * gmul }) : sp); // customWaves·보정만
      if (sp.inert) m.inert = true;
      m.team = 0; m.type = m.type || 'MONSTER'; m.gridPos = sp.gridPos;
      if (!m.aiKey) m.aiKey = LOSim.str(m.table, 'AIKeyString');
      if (b.mode === 'iw' && LOSim.T('Table_MonsterIW', sp.key) && b.stage) iwBossInit(b, m);
      initUnitBattleState(m);
      b.units.push(m); b.allUnits.push(m);
    }
    log(b, 'wave', { wave: b.waveIndex + 1, group: w.groupKey, monsters: w.spawns.map((s) => s.key + '@' + s.gridPos) });
    lastActionTurnInit(b);
    resetWaveSkillCooldowns(b);
    onGameStart(b);
  }

  // 총력전(InfiniteWarBattleManager): 보스 체력은 단계 표의 IW_MaxHP(서버 값), 형태는 Table_PhaseIW 의
  // Monster_Phase_n / NeedDamage_Phase_n 목록(서버 IWMonsterPhaseInfoList). 라운드가 끝날 때 누적 피해로 형태를 넘긴다.
  function iwBossInit(b, m) {
    const mx = LOSim.num(b.stage, 'IW_MaxHP', 0);
    if (mx > 0) m.maxHp = m.hp = mx;
    const ph = LOSim.T('Table_PhaseIW', LOSim.str(b.stage, 'PhaseIWInfo'));
    const list = [];
    if (ph) for (let i = 1; i <= 5; i++) { const k = LOSim.str(ph, 'Monster_Phase_' + i); if (!k) break; list.push({ key: k, need: LOSim.num(ph, 'NeedDamage_Phase_' + i, 0) }); }
    b.iw = { boss: m, maxHp: m.maxHp, phases: list, phase: 0, phaseLog: [] };
    if (list.length && list[0].key !== m.key && LOSim.stats.setIWForm) LOSim.stats.setIWForm(m, list[0].key);
  }
  // InfiniteWarBattleManager.BossPhaseCheck (InfiniteBattleState_RoundEnding 끝에서 부름)
  function iwPhaseCheck(b) {
    const w = b.iw; if (!w || !w.phases.length) return;
    const boss = w.boss; let idx = w.phase;
    if (idx >= w.phases.length - 1 || boss.hp <= 0) return;
    const dealt = w.maxHp - boss.hp;
    for (let i = 0; i < w.phases.length; i++) {
      if (idx > i) continue;
      if (w.phases[i].need < 0) { idx = i; break; }
      if (dealt > w.phases[i].need) idx++; else break;
    }
    if (idx > w.phase && w.phases[idx]) {
      LOSim.stats.setIWForm(boss, w.phases[idx].key);
      w.phase = idx; w.phaseLog.push({ round: b.totalRounds, phase: idx + 1, key: boss.key });
      log(b, 'iwPhase', { phase: idx + 1, key: boss.key, dealt });
    }
  }

  function applySpawnOverrides(b, m, sp) {
    const ab = Object.assign({}, m.ability || {}, sp.ability || {});
    const mul = +sp.hpMul || 1;
    if (mul !== 1) { ab.DefaultHP = LOSim.num(ab, 'DefaultHP') * mul; ab.DefaultHPByLevel = LOSim.num(ab, 'DefaultHPByLevel') * mul; }
    m.ability = ab;
    if (LOSim.stats.calcRawAttr) m.base = LOSim.stats.calcRawAttr(m);
    recalc(b, m);
    m.maxHp = m.hp = Math.trunc(m.attr[E.VALUE_TYPE.ABS][E.ACTOR_ATTR_TYPE.HP]);
  }


  // ------------------------------------------------------------------ wave start / round flow (라운드제)
  function lastActionTurnInit(b) { // BattleManager.LastActionTurnInit + 파생 행동 상태 초기화
    const s = b.s;
    s.lastActionTurn = null; s.lastSpecial = null; s.togetherQueue = [];
    s.doubleActionTurn = null; s.doubleActionSel = null; s.pendingTurn = null; s.confirmed = null;
  }

  // BattleRoundManager.OnGameStart (BEFORE_BATTLE_RENEWAL)
  function onGameStart(b) {
    b.totalTurnCount = 0; b.selfTurnCounts = new Map();
    if (monsters(b).length === 0) { endRound(b); return; }
    for (const u of b.units) u.turnPos = 0;
    // Thetis hack: Char_BR_Thetis_N 을 ListCreature 끝으로 (패시브 적용 순서)
    const ti = b.units.findIndex((u) => u.key === 'Char_BR_Thetis_N');
    if (ti >= 0 && ti < b.units.length - 1) { const t = b.units[ti]; b.units[ti] = b.units[b.units.length - 1]; b.units[b.units.length - 1] = t; }
    if (LOSim.buffs && LOSim.buffs.onWaveStart) {
      // anomaly + ALWAYS, COMBAT_START, GRID_NO, FRIENDLY, ENEMY + ROUND_START + LastBuffCheck(구버전) + UpdateBuff
      LOSim.buffs.onWaveStart(b);
    } else {
      for (const u of live(b)) for (const t of [TR.ALWAYS, TR.COMBAT_START, TR.GRID_NO, TR.FRIENDLY, TR.ENEMY]) fire(b, t, { owner: u });
      for (const u of live(b)) fire(b, TR.ROUND_START, { owner: u, unit: u });
    }
    // FirstTurnCalc (BEFORE_BATTLE_RENEWAL): AP 를 라운드마다 속도만큼(상한 20) 더해 누군가 행동 가능한 라운드를 찾는다.
    let round = 0;
    const list = b.units.filter((u) => !u.removed);
    round++; b.totalRounds++;
    const turns = [];
    for (const u of list) {
      recalc(b, u); updateBuff(b, u);
      const pre = u.turnPos;
      const tp = Math.min(AP_MAX(), pre + turnSpeed(u));
      turns.push({ aid: u.aid, creature: u, index: 1, isReserve: 0, preTurnPos: pre, turnPos: tp, keyStr: '', reserveRound: getReserveRound(u, round, tp, false) });
    }
    let guard = 0;
    while (true) {
      if (turns.find((t) => t.reserveRound === round)) {
        for (const t of turns) { t.reserveRound++; t.reserveRound -= round; }
        break;
      }
      if (++guard > 200) { finish(b, 'stuck', 'FirstTurnCalc: 200 라운드 안에 행동 가능한 유닛이 없음'); return; }
      round++; b.totalRounds++;
      for (const t of turns) {
        t.preTurnPos = t.turnPos;
        t.turnPos = Math.min(AP_MAX(), t.preTurnPos + turnSpeed(t.creature));
        t.reserveRound = getReserveRound(t.creature, round, t.turnPos, false);
      }
    }
    b.round = 1;
    b.waveRound = 1;
    b.apTime += ROUND_TIME * round;
    turns.sort(turnCompare());
    setTurnInfo(b, turns);
    b.s.turnList = turns;
    for (const u of live(b)) recalc(b, u);
    battleStart(b);
  }

  // BattleManager.BattleStart (자동 전투): 몹·소환물은 AI, 아군은 AP 10 이상이면 AutoCharacter(라운드당 최대 2개 예약)
  function battleStart(b) {
    const s = b.s;
    if (b.hooks && b.hooks.roundStart) b.hooks.roundStart(b); // 화면(시뮬레이터)이 라운드 시작 상태를 기록할 수 있게
    s.lastActionTurn = null; s.doubleActionTurn = null; s.doubleActionSel = null;
    s.actionsThisRound = 0;
    b.turnCount = 0;
    for (const u of b.units) {
      if (u.removed) continue;
      u.reserveSkillList.length = 0;
      u.lastSkillInfo = null;
      if (isMob(u) || isSum(u)) { if (LOSim.ai && LOSim.ai.runAI && !u.inert && alive(u)) LOSim.ai.runAI(b, u); }
      else if (isPC(u) && alive(u) && u.turnPos >= ACTIVE_ROUND() && !has(u, 'STAGE_AP_STOP')) {
        if (b.hooks && b.hooks.selectRound) b.hooks.selectRound(b, u); // 수동/탐색 AI 가 라운드 행동을 직접 예약할 수 있다
        if (b.manualPCs) continue; // 수동 조작: 아래 roundInput 단계에서 사람이 고른다
        const max = LOSim.ai && LOSim.ai.roundAttackCountMax ? LOSim.ai.roundAttackCountMax(u) : 2;
        if (u.reserveSkillList.length < max && LOSim.ai && LOSim.ai.autoCharacter) LOSim.ai.autoCharacter(b, u);
      }
    }
    // 수동 조작: 행동할 수 있는 아군이 있으면 입력 대기(C2S_SKILL_SELECT_COMPLETE 를 기다리는 것과 같은 자리)
    if (b.manualPCs) {
      const need = b.units.filter((u) => isPC(u) && alive(u) && u.turnPos >= ACTIVE_ROUND() && !has(u, 'STAGE_AP_STOP'));
      if (need.length) { s.roundInput = need; s.phase = 'roundInput'; return; }
    }
    s.phase = 'ai';
  }
  // 수동 조작 제출: picks = { aid: [{skillKey, targetAid, targetGridPos}, ...] } (라운드당 최대 2개, 순서대로 실행)
  //   autoFill 이 true 면 고르지 않은 아군은 자동 전투 AI 로 채운다.
  B.submitRound = function (b, picks, autoFill) {
    if (b.s.phase !== 'roundInput') return false;
    for (const u of b.s.roundInput || []) {
      const list = (picks && picks[u.aid]) || [];
      const max = LOSim.ai && LOSim.ai.roundAttackCountMax ? LOSim.ai.roundAttackCountMax(u) : 2;
      for (const p of list.slice(0, max)) u.reserveSkillList.push({ aid: u.aid, skillKey: p.skillKey, targetAid: p.targetAid || 0, targetGridPos: p.targetGridPos === undefined ? 255 : p.targetGridPos });
      if (autoFill && u.reserveSkillList.length < max && LOSim.ai && LOSim.ai.autoCharacter) LOSim.ai.autoCharacter(b, u);
      if (!u.reserveSkillList.length) u.reserveSkillList.push({ aid: u.aid, skillKey: WAIT(), targetAid: 0, targetGridPos: 255 });
    }
    b.s.roundInput = null; b.s.phase = 'ai';
    return true;
  };
  // 행동별 소모 AP(ADJUST 반영). 화면에서 남는 AP 를 미리 보여줄 때 쓴다.
  B.actionCost = function (u, skillKey) {
    if (skillKey === MOVE()) return C.TURN_POINT_MOVE || 2;
    if (skillKey === WAIT() || !skillKey) return C.TURN_POINT_WAIT || 1;
    const sk = LOSim.ai && LOSim.ai.skillByKey ? LOSim.ai.skillByKey(u, skillKey) : null;
    return sk ? (LOSim.ai.adjustedAP ? LOSim.ai.adjustedAP(u, sk) : LOSim.num(sk.levelTable, 'NeedActionPoint')) : 0;
  };
  B.battleStart = battleStart; // 라운드 되돌리기: 기록해 둔 라운드 시작 상태에서 다시 행동 예약부터
  B.resume = function (b) { if (b.s.phase === 'input') b.s.phase = 'ai'; };

  // BattleRoundManager.OnChangeRound (BEFORE_BATTLE_RENEWAL): 라운드 번호 증가 + ListCreature 전원 지속 피해,
  // 이어서 BattleState_RoundEnding 의 적 전열 당기기(CheckMovingGrid), 그 다음 coNextRound.
  function onChangeRound(b) {
    b.round++; b.totalRounds++; b.waveRound = (b.waveRound || 0) + 1; b.maxWaveRound = Math.max(b.maxWaveRound || 1, b.waveRound); /* 한 웨이브에 걸린 가장 긴 라운드(마법사 웨이브당 상한) */
    b.apTime += ROUND_TIME;
    const list = b.units.filter((u) => !u.removed);
    if (LOSim.buffs && LOSim.buffs.applyDotAll) LOSim.buffs.applyDotAll(b, list);
    checkMovingGrid(b);
    if (b.iw) iwPhaseCheck(b);
    b.s.phase = 'nextRound';
  }
  // BattleRoundManager.CheckMovingGrid: 고정형 적이 없고 적 전열(칸 0·3·6)이 비면 모든 적을 한 칸씩 앞으로.
  function checkMovingGrid(b) {
    const enemies = b.units.filter((u) => isMob(u) && alive(u));
    if (!enemies.length) return;
    const FIXED = E.MONSTER_TYPE ? E.MONSTER_TYPE.FIXED : 2;
    if (enemies.find((e) => LOSim.num(e.table, 'MonsterType') === FIXED)) return;
    const frontEmpty = () => enemies.filter((e) => e.gridPos % 3 === 0 && e.hp > 0).length === 0;
    let guard = 0;
    while (frontEmpty() && ++guard < 4) {
      for (const e of enemies) if (e.gridPos % 3 !== 0) e.gridPos--;
    }
    if (guard > 0) {
      log(b, 'pullFront', { units: enemies.map((e) => e.key + '@' + e.gridPos) });
      if (LOSim.buffs && LOSim.buffs.updateAll) LOSim.buffs.updateAll(b);
    }
  }

  function processSummonLifeCycle(b) {
    for (const u of live(b)) if (isSum(u)) {
      if (u.leftRoundCount === undefined) u.leftRoundCount = LOSim.num(u.table, 'LifeCycleRound');
      u.leftRoundCount--;
      if (u.leftRoundCount <= 0) { u.leftRoundCount = 0; removeUnit(b, u); log(b, 'summonExpire', { unit: u.key }); }
    }
  }
  function removeUnit(b, u) {
    u.removed = true;
    if (LOSim.buffs && LOSim.buffs.onUnitRemoved) LOSim.buffs.onUnitRemoved(b, u);
  }
  function sortUnits(b) { // coNextRound ListCreature sort: CreatureType then LineSpot
    b.units.sort((x, y) => (ctype(x) - ctype(y)) || (x.gridPos < y.gridPos ? -1 : 1));
  }

  // BattleRoundManager.coNextRound (BEFORE_BATTLE_RENEWAL)
  function nextRound(b) {
    for (const u of b.units) if (!u._bsInit) B.addUnit(b, u); // combat.js spawnSummon 이 넣은 소환물
    processSummonLifeCycle(b);
    b.units = b.units.filter((u) => !u.removed && (u.hp > 0 || isSum(u)));
    purgeDeadReserves(b);
    sortUnits(b);
    if (monsters(b).length === 0) { endRound(b); return; }
    if (characters(b).length === 0) { finish(b, 'lose', 'all PCs dead'); return; }
    const list = live(b);
    const turns = [];
    for (const u of list) {
      u.reserveSkillList.length = 0;
      u.flags.beAttacked = false; u.flags.isHit = false; // InitValue
      const pre = u.turnPos;
      const tp = has(u, 'STAGE_AP_STOP') ? pre : Math.min(AP_MAX(), pre + turnSpeed(u));
      turns.push({ aid: u.aid, creature: u, index: 1, isReserve: 0, preTurnPos: pre, turnPos: tp, keyStr: '', reserveRound: getReserveRound(u, b.round, tp, false) });
      if (LOSim.buffs && LOSim.buffs.reduceRoundDurations) LOSim.buffs.reduceRoundDurations(b, u); // reduceBuffTurns
    }
    for (const r of b.reserveSkills) if (r.owner) {
      turns.push({ aid: rAid(r), creature: r.owner, index: 1, isReserve: 1, reserve: r, keyStr: r.skillKey, reserveRound: r.targetRound, preTurnPos: 0, turnPos: 0 });
    }
    if (LOSim.buffs && LOSim.buffs.onRoundStartLegacy) LOSim.buffs.onRoundStartLegacy(b, list);
    else for (const u of list) fire(b, TR.ROUND_START, { owner: u, unit: u });
    for (const u of b.units) if (!u.removed) recalc(b, u);
    // ROUND_START 발동으로 AP 가 바뀐 만큼 다시 반영
    for (const t of turns) {
      if (!t.isReserve) {
        const c = t.creature;
        if (has(c, 'STAGE_AP_STOP')) t.turnPos = t.preTurnPos;
        else t.turnPos = Math.min(AP_MAX(), t.turnPos + c.turnPos - t.preTurnPos);
        t.preTurnPos = c.turnPos;
        t.reserveRound = getReserveRound(c, b.round, t.turnPos, false);
      }
      if (t.turnPos < 0) t.turnPos = 0;
    }
    turns.sort(turnCompare());
    setTurnInfo(b, turns);
    b.s.turnList = turns;
    battleStart(b);
  }

  // BattleManager.CalcNewTurn (BEFORE_BATTLE_RENEWAL). 라운드 안에서 다음에 행동할 차례 하나를 고른다.
  function calcNewTurn(b) {
    for (const u of b.units) if (!u._bsInit) B.addUnit(b, u);
    purgeDeadReserves(b);
    const round = b.round;
    const list = b.units.filter((u) => !u.removed && u.hp > 0);
    const turnList = [];
    for (const u of list) {
      recalc(b, u); updateBuff(b, u);
      const t = { aid: u.aid, creature: u, index: 1, isReserve: 0, preTurnPos: u.turnPos, turnPos: u.turnPos, keyStr: '' };
      if (u.turnPos >= 10) {
        // 턴 위치로만 계산하면 다음 라운드에 행동할 녀석이 이번에 들어가므로, 예약한 행동이 없으면 다음 라운드
        if (u.reserveSkillList.length === 0) t.reserveRound = round + 1;
        else t.reserveRound = has(u, 'STAGE_AP_STOP') ? round + 1 : round;
      } else {
        const temp = 10 - u.turnPos, sp = turnSpeed(u);
        if (sp === 0) t.reserveRound = round + 1;
        else {
          const n = temp / sp;
          t.reserveRound = temp % sp === 0 ? round + Math.trunc(n) : round + (Math.trunc(n) + 1);
        }
      }
      turnList.push(t);
    }
    for (const r of b.reserveSkills) if (r.owner) {
      turnList.push({ aid: rAid(r), creature: r.owner, index: 1, isReserve: 1, reserve: r, keyStr: r.skillKey, reserveRound: r.targetRound, preTurnPos: 0, turnPos: 0 });
    }
    if (!turnList.length) return null;
    const sorted = turnList.slice();
    // 행동 가능한 유닛(AP 10 이상)의 예약 행동별 예상 AP·라운드 항목(표시용이지만 정렬에 섞인다)
    const able = list.filter((u) => u.turnPos >= 10).map((u, i) => [u, i]).sort((x, y) => (y[0].turnPos - x[0].turnPos) || (x[1] - y[1])).map((x) => x[0]);
    const AI = LOSim.ai || {};
    for (const actor of able) {
      if (actor.reserveSkillList.length === 0) continue;
      let index = turnList.find((t) => t.aid === actor.aid && !t.isReserve && t.reserveRound === round) ? 2 : 0;
      let ap = actor.turnPos, cnt = 0;
      for (const sel of actor.reserveSkillList) {
        if (!turnList.find((t) => t.aid === actor.aid && t.keyStr !== sel.skillKey && !t.isReserve)) continue;
        const ti = { creature: actor, isReserve: 0 };
        if (sel.skillKey === MOVE()) { ap -= C.TURN_POINT_MOVE || 2; ti.reserveRound = getReserveRound(actor, round, ap, true); }
        else if (sel.skillKey === WAIT() && actor.reserveSkillList.length === 1) { ap -= C.TURN_POINT_WAIT || 1; ti.reserveRound = getReserveRound(actor, round, ap, true); }
        else if (sel.skillKey === WAIT() && cnt === 1) { ap -= C.TURN_POINT_WAIT || 1; ti.reserveRound = getReserveRound(actor, round, ap, true); }
        else {
          const skill = AI.skillByKey ? AI.skillByKey(actor, sel.skillKey) : null;
          if (!skill) continue;
          ap -= AI.adjustedAP ? AI.adjustedAP(actor, skill) : LOSim.num(skill.levelTable, 'NeedActionPoint');
          const crit = skill.key === 'Skill_MP_Stalker_N_1' || skill.key === 'Skill_MP_Stalker_N_2'; // Skill.IsCriticalAttackSkill
          ti.reserveRound = getReserveRound(actor, round, ap, cnt >= 1 || crit || actor.reserveSkillList.length === 1);
        }
        ti.aid = actor.aid; ti.turnPos = ap; ti.index = index++; ti.keyStr = sel.skillKey; ti.predicted = true;
        actor.tempSkillKey = sel.skillKey;
        sorted.push(ti);
        cnt++;
      }
    }
    // 다음 라운드 이후 항목은 그 라운드까지의 AP 회복을 더해 정렬한다(상한 20).
    for (const t of sorted) {
      const actor = getCreature(b, t.aid);
      if (t.reserveRound > round && actor) {
        if (actor.aid === 1) { // 원본의 디버그 잔재: ActorID 1 이고 AP 조정 버프가 있으면 TurnPos 를 조정 AP 값으로 덮어쓴다
          const ta = able.find((x) => x.aid === actor.aid);
          const sk = ta && ta.tempSkillKey && AI.skillByKey ? AI.skillByKey(ta, ta.tempSkillKey) : null;
          if (sk && AI.adjustedAP && AI.adjustedAP(ta, sk) !== LOSim.num(sk.levelTable, 'NeedActionPoint')) t.turnPos = AI.adjustedAP(ta, sk);
        }
        t.turnPos = Math.min(20, t.turnPos + turnSpeed(actor) * (t.reserveRound - round));
      }
    }
    sorted.sort(turnCompare());
    b.s.turnList = sorted;
    for (const t of sorted) if ((t.isReserve || t.turnPos >= 10) && t.reserveRound === round) return t;
    return null;
  }

  // ------------------------------------------------------------------ ExtraAction (coBattleAI 앞부분): 반격 -> 협동 -> 지원
  const slotSkill = (u, slot) => (LOSim.ai && LOSim.ai.skillBySlot ? LOSim.ai.skillBySlot(u, slot) : null);
  const inDistance = (u, skill, target) => (LOSim.combat && LOSim.combat.isDistance ? LOSim.combat.isDistance(u, skill, target, null, {}) : true);
  const lastMain = (u) => (u.flags && u.flags.lastMainTarget && !u.flags.lastMainTarget.removed ? u.flags.lastMainTarget : null);
  const lastTargets = (u) => ((u.flags && u.flags.lastTargets) || []).filter((x) => x && !x.removed);
  function gridOfSkill(skill) { return LOSim.T('Table_Grid', LOSim.str(skill.levelTable, 'GridIndex')); }
  function derivedTurn(b, kind, unit, extra) {
    const lt = b.s.lastActionTurn || {};
    return Object.assign({ kind, aid: unit.aid, creature: unit, index: lt.index || 1, reserveRound: lt.reserveRound, turnPos: lt.turnPos, preTurnPos: lt.preTurnPos, isReserve: 0 }, extra || {});
  }
  // BattleManager.OnCounter
  function onCounter(b, lastActor, target) {
    const s1 = slotSkill(target, 1);
    if (!s1 || target.type === lastActor.type) return null;
    if (!inDistance(target, s1, lastActor)) return null;
    const counter = derivedTurn(b, 'counter', target, { isCounter: 1, counterBuff: buffList(target, 'STAGE_REFLECTPHYSICS_RATIO_DEFENDER')[0] || null });
    target.reserveSkillList.unshift({ aid: target.aid, skillKey: s1.key, targetAid: lastActor.aid, targetGridPos: lastActor.gridPos });
    b.s.lastSpecial = counter;
    return counter;
  }
  // BattleManager.CounterBuffCheckErase
  function counterBuffCheckErase(b, counter, lastActor) {
    const er = (u) => { if (LOSim.buffs && LOSim.buffs.eraseTrigger) { LOSim.buffs.eraseTrigger(b, u, TR.USE_SKILL_ENEMY); LOSim.buffs.eraseTrigger(b, u, TR.AFTER_COUNTER); } };
    const main = lastMain(lastActor);
    if (main && (!counter || counter.creature !== main)) er(main);
    for (const c of lastTargets(lastActor)) if (!counter || c !== counter.creature) er(c);
  }
  function enqueueAssistSel(u, skill, target) {
    const g = gridOfSkill(skill);
    const gp = g && LOSim.num(g, 'UsePoint') === 0 ? LOSim.num(g, 'StandardPoint') : target.gridPos; // 고정 좌표 스킬
    u.reserveSkillList.unshift({ aid: u.aid, skillKey: skill.key, targetAid: target.aid, targetGridPos: gp });
  }
  // BattleManager.GetTogetherAction (슬롯·지원자 하나)
  function tryTogether(b, lastActor, slot, supporter) {
    if (!supporter || !alive(supporter)) return null;
    if (has(supporter, 'STAGE_SEAL_SKILL')) { log(b, 'together_fail', { unit: uref(supporter), why: 'seal' }); return null; }
    if (has(supporter, 'STAGE_AP_STOP')) { log(b, 'together_fail', { unit: uref(supporter), why: 'ap_stop' }); return null; }
    const sk = slotSkill(supporter, slot);
    if (!sk) return null;
    let target = lastMain(lastActor);
    if (target && !alive(target)) target = null;
    if (!target && lastTargets(lastActor).length) {
      const inD = lastTargets(lastActor).filter((c) => alive(c) && inDistance(supporter, sk, c));
      if (!inD.length) { log(b, 'together_fail', { unit: uref(supporter), why: 'range' }); return false; }
      target = inD[b.rng.int(inD.length)];
    }
    if (target && target.type !== supporter.type) {
      if (inDistance(supporter, sk, target)) {
        enqueueAssistSel(supporter, sk, target);
        const t = derivedTurn(b, 'assist', supporter, { isAssist: 1, assistType: 'together', from: lastActor, fromSkillKey: lastActor.lastSkillInfo && lastActor.lastSkillInfo.skillKey });
        b.s.lastSpecial = t;
        b.s.togetherQueue.push(t);
        return t;
      }
      log(b, 'together_fail', { unit: uref(supporter), why: 'range' });
    }
    return null;
  }
  function extraAction(b) {
    const s = b.s;
    let actionTurn = null;
    if (!s.lastActionTurn) return null;
    const sp = s.lastSpecial;
    const assist = sp && sp.kind === 'assist' ? sp : null;
    let counter = sp && sp.kind === 'counter' ? sp : null;
    const lastActor = getCreature(b, s.lastActionTurn.aid);
    if (!counter) {
      if (lastActor) {
        const main = lastMain(lastActor);
        if (main && alive(main) && !(main.flags && main.flags.counterRemoved) && has(main, 'STAGE_REFLECTPHYSICS_RATIO_DEFENDER') && lastActor.lastSkillInfo) {
          if (has(main, 'STAGE_SEAL_SKILL')) log(b, 'counter_fail', { unit: uref(main), why: 'seal' });
          else if (has(main, 'STAGE_AP_STOP')) log(b, 'counter_fail', { unit: uref(main), why: 'ap_stop' });
          else { counter = onCounter(b, lastActor, main); if (counter) actionTurn = counter; }
        }
        const lts = lastTargets(lastActor);
        if (lts.length && !counter) {
          const cands = lts.filter((c) => alive(c) && has(c, 'STAGE_REFLECTPHYSICS_RATIO_DEFENDER') && lastActor.lastSkillInfo && !(c.flags && c.flags.counterRemoved))
            .map((c, i) => [c, i]).sort((x, y) => (LOSim.stats.getAtk(y[0]) - LOSim.stats.getAtk(x[0])) || (x[1] - y[1])).map((x) => x[0]);
          for (const c of cands) {
            if (counter) break;
            if (has(c, 'STAGE_SEAL_SKILL')) log(b, 'counter_fail', { unit: uref(c), why: 'seal' });
            else if (has(c, 'STAGE_AP_STOP')) log(b, 'counter_fail', { unit: uref(c), why: 'ap_stop' });
            else { counter = onCounter(b, lastActor, c); if (counter) actionTurn = counter; }
          }
        }
        counterBuffCheckErase(b, counter, lastActor);
      }
    } else counter = null;
    // 협동공격
    if (!assist && !counter && lastActor && lastActor.lastSkillInfo) {
      const tb = buffList(lastActor, 'STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_1').concat(buffList(lastActor, 'STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_2'));
      if (tb.length) {
        const sortedB = tb.slice().sort((x, y) => x.id - y.id);
        for (const tbf of sortedB) {
          const slot = tbf.type === BT.STAGE_TOGETHER_ATTACK_ACTIVE_SKILL_1 ? 1 : 2;
          const supporter = b.units.find((u) => !u.removed && u.key === tbf.strValue && !isSum(u)) || null; // GetTogetherCreature
          const r = tryTogether(b, lastActor, slot, supporter);
          if (r) { actionTurn = r; break; }
        }
        if (LOSim.buffs && LOSim.buffs.remove) LOSim.buffs.remove(b, lastActor, (x) => tb.includes(x)); // RemoveObject(협동 버프 전부)
      }
    }
    // 지원공격
    if ((!assist || assist.assistType !== 'normal') && !counter && !actionTurn && lastActor && lastActor.lastSkillInfo) {
      const sb = buffList(lastActor, 'STAGE_SUPPORT_ATTACK');
      if (sb.length) {
        const sortedB = sb.map((x, i) => [x, i]).sort((x, y) => ((y[0].from ? LOSim.stats.getAtk(y[0].from) : 0) - (x[0].from ? LOSim.stats.getAtk(x[0].from) : 0)) || (x[1] - y[1])).map((x) => x[0]);
        for (const bf of sortedB) {
          const supporter = bf.from && !bf.from.removed ? bf.from : null;
          const rate = LOSim.buffs && LOSim.buffs.levelValue ? LOSim.buffs.levelValue(bf) : bf.attrValue;
          if (!actionTurn && supporter && b.rng() <= rate) {
            if (has(supporter, 'STAGE_SEAL_SKILL')) log(b, 'support_fail', { unit: uref(supporter), why: 'seal' });
            else if (has(supporter, 'STAGE_AP_STOP')) log(b, 'support_fail', { unit: uref(supporter), why: 'ap_stop' });
            else if (alive(supporter)) {
              const sk = slotSkill(supporter, 1);
              let target = lastMain(lastActor);
              if (target && !alive(target)) target = null;
              if (!target && lastTargets(lastActor).length) { const lt = lastTargets(lastActor).filter(alive); if (lt.length) target = lt[b.rng.int(lt.length)]; }
              if (sk && target && target.type !== supporter.type) {
                if (inDistance(supporter, sk, target)) {
                  enqueueAssistSel(supporter, sk, target);
                  actionTurn = derivedTurn(b, 'assist', supporter, { isAssist: 1, assistType: 'normal', from: lastActor, fromSkillKey: lastActor.lastSkillInfo && lastActor.lastSkillInfo.skillKey });
                  b.s.lastSpecial = actionTurn;
                  s.lastActionTurn = null;
                } else log(b, 'support_fail', { unit: uref(supporter), why: 'range' });
              }
            }
          }
        }
      }
    }
    if (s.togetherQueue.length) actionTurn = s.togetherQueue.shift();
    return actionTurn;
  }

  // RemoveReserveRoundSkill(aid): 해당 유닛의 첫 지연 스킬을 꺼내 행동 예약 끝에 붙인다.
  function prepareReservedAction(b, turn) {
    const i = b.reserveSkills.findIndex((r) => rAid(r) === turn.aid);
    const r = i >= 0 ? b.reserveSkills.splice(i, 1)[0] : turn.reserve;
    const a = getCreature(b, turn.aid);
    const t = { kind: 'reserve', aid: turn.aid, creature: a, index: turn.index, isReserve: 1, reserve: r, reserveRound: b.round, turnPos: 0, preTurnPos: 0 };
    if (a && r) a.reserveSkillList.push({ aid: rAid(r), skillKey: r.skillKey, targetGridPos: r.targetGridPos === undefined ? 255 : r.targetGridPos, targetAid: rTargetAid(r), reserve: r });
    return t;
  }

  // ------------------------------------------------------------------ coBattleAI (BEFORE_BATTLE_RENEWAL): 한 번에 행동 하나
  function battleAI(b) {
    const s = b.s;
    if (monsters(b).length === 0) { endRound(b); return null; }
    if (characters(b).length === 0) { finish(b, 'lose', 'all PCs dead'); return null; }
    let actionTurn = null;
    if (s.pendingTurn) { actionTurn = s.pendingTurn; s.pendingTurn = null; s.confirmed = null; }
    else {
      actionTurn = extraAction(b);
      let guard = 0;
      while (!actionTurn) {
        if (++guard > 60) {
          const lt = b.s.lastCalc || {};
          finish(b, 'stuck', 'coBattleAI: CalcNewTurn 이 행동할 수 없는 차례를 계속 돌려줌(클라이언트 무한 반복) -- ' + JSON.stringify({ aid: lt.aid, key: lt.creature && lt.creature.key, turnPos: lt.turnPos, predicted: !!lt.predicted, realAP: lt.creature && lt.creature.turnPos, rr: lt.reserveRound, round: b.round, hp: lt.creature && lt.creature.hp, removed: lt.creature && !!lt.creature.removed }));
          return null;
        }
        if (s.doubleActionTurn && s.doubleActionTurn.creature && b.actualKey !== WAIT() && b.actualKey !== MOVE()) {
          actionTurn = s.doubleActionTurn;
          actionTurn.creature.reserveSkillList.unshift(s.doubleActionSel);
          s.doubleActionTurn = null; s.doubleActionSel = null;
        } else {
          b.turnCount = (b.turnCount || 0) + 1;
          const t = calcNewTurn(b);
          b.s.lastCalc = t;
          if (!t) break;
          const a = getCreature(b, t.aid);
          if (a && t.isReserve) actionTurn = prepareReservedAction(b, t);
          else if (!a || !alive(a) || a.turnPos < ACTIVE_ROUND()) { actionTurn = null; continue; }
          else actionTurn = { kind: 'normal', aid: t.aid, creature: a, index: t.index, isReserve: 0, reserveRound: t.reserveRound, turnPos: t.turnPos, preTurnPos: t.preTurnPos };
        }
        if (actionTurn) {
          s.lastActionTurn = actionTurn;
          s.lastSpecial = null;
          const a = actionTurn.creature;
          if (a) {
            const d = a.reserveSkillList[0];
            if (!d) { if (has(a, 'STAGE_DOUBLE_ATTACK_RATIO')) bump(b, 'double_peek_empty'); } // C# Queue.Peek 예외 지점
            else if (has(a, 'STAGE_DOUBLE_ATTACK_RATIO')) {
              const ds = LOSim.ai && LOSim.ai.skillByKey ? LOSim.ai.skillByKey(a, d.skillKey) : null;
              const slot = ds ? LOSim.num(ds.table, 'SkillSlotType') : 0;
              if (slot === 1 || slot === 2) { s.doubleActionTurn = Object.assign({}, actionTurn, { kind: 'double', isDouble: 1 }); s.doubleActionSel = d; }
            }
          }
        }
      }
      // 본 행동 직전 멈춤 훅(실험 화면·탐색 AI): true 를 돌려주면 입력 대기. 재개하면 같은 차례를 실행한다.
      if (actionTurn && actionTurn.kind === 'normal' && b.hooks && b.hooks.beforeAction && b.hooks.beforeAction(b, actionTurn)) {
        s.pendingTurn = actionTurn; s.confirmed = actionTurn; s.phase = 'input';
        return null;
      }
    }
    b.actionCount++;
    if (actionTurn) {
      const a = getCreature(b, actionTurn.aid) || actionTurn.creature;
      return doTurnAction(b, a, actionTurn);
    }
    onChangeRound(b);
    return null;
  }


  // ------------------------------------------------------------------ Creature.DoTurnAction (+ Enemy/Summon overrides), 라운드제
  function doTurnAction(b, a, turn, depth) {
    depth = depth || 0;
    const AI = LOSim.ai || {};
    const isReserve = !!turn.isReserve, isDouble = !!turn.isDouble, isCounter = !!turn.isCounter, isAssist = !!turn.isAssist;
    const isNormal = !isReserve && !isDouble && !isCounter && !isAssist;
    if (!a) return { type: 'noop', reason: 'no actor' };
    if (depth === 0) {
      if (isMob(a) && AI.runAI && !a.inert) { // Enemy.DoTurnAction
        if (!isCounter && !isAssist && !isReserve) AI.runAI(b, a);
        if (isReserve && a.reserveSkillList.length === 0 && turn.reserve) {
          const r = turn.reserve;
          a.reserveSkillList.push({ aid: rAid(r), skillKey: r.skillKey, targetGridPos: r.targetGridPos === undefined ? 255 : r.targetGridPos, targetAid: rTargetAid(r), reserve: r });
        }
        if (a.reserveSkillList.length === 0) AI.runAI(b, a);
      } else if (isSum(a) && AI.runAI && !a.inert) { // Summon.DoTurnAction
        if (!isCounter && !isAssist) AI.runAI(b, a);
        if (a.reserveSkillList.length === 0) AI.runAI(b, a);
      }
    }
    // Creature.DoTurnAction 시작부
    a.turnInfo = { reserveRound: turn.reserveRound, turnPos: turn.turnPos, isReserve: isReserve ? 1 : 0 };
    a.flags.lastMainTarget = null; a.flags.lastTargets = [];
    a.lastSkillInfo = null;
    a.flags.reserveDistance = isReserve && turn.reserve ? turn.reserve.distance : undefined;
    b.actualKey = '';
    if (!alive(a)) return { type: 'noop', reason: 'actor dead' };
    if (a.reserveSkillList.length === 0) {
      // 원본은 "예약된 스킬이 없습니다" 로그만 남기고 아무 행동 없이 끝난다 -> 전투가 멈춘다.
      bump(b, 'missing_reserved_skill');
      finish(b, 'stuck', '행동 차례인데 예약된 스킬이 없음: ' + a.key + ' (원본 클라이언트도 여기서 멈춤)');
      return { type: 'noop', reason: 'no reserved skill' };
    }
    const sel = a.reserveSkillList.shift();
    a.lastSkillInfo = sel;
    if (!sel.skillKey) sel.skillKey = WAIT();
    const payAp = (d) => { if (isNormal) applySkillTurnDelay(a, d); };
    let skill = null, main = null;
    const viaCombat = !!(LOSim.combat && LOSim.combat.execute);
    if (sel.skillKey !== WAIT() && sel.skillKey !== MOVE()) {
      skill = AI.skillByKey ? AI.skillByKey(a, sel.skillKey) : null;
      if (!skill && sel.reserve && LOSim.combat && LOSim.combat.findSkill) skill = LOSim.combat.findSkill(a, sel.skillKey, sel.reserve.skillLevel); // 지연 스킬 키
      if (!skill) {
        // 변신 등으로 키가 안 맞으면 AI 를 다시 돌려 재시도 (원본 재귀와 같은 뜻)
        if (depth < 3 && AI.runAI) { AI.runAI(b, a); return doTurnAction(b, a, turn, depth + 1); }
        sel.skillKey = WAIT();
      } else main = AI.getCreature ? AI.getCreature(b, sel.targetAid) : null;
    }
    const rec = { type: 'action', round: b.round, waveRound: b.waveRound, wave: b.waveIndex + 1, actor: uref(a), ap: a.turnPos,
      turnType: isCounter ? 'counter' : isAssist ? (turn.assistType === 'together' ? 'together' : 'assist') : isReserve ? 'reserve' : isDouble ? 'double' : 'normal',
      kind: null, skill: null, target: null, gridPos: sel.targetGridPos, assistFrom: isAssist && turn.from ? turn.from.aid : undefined }; // assistFrom: 이 지원 공격을 일으킨 아군(콘셉트 측정에서 그 아군 몫으로 셈)
    if (sel.skillKey === MOVE()) {
      const occ = live(b).some((u) => (isPC(u) || (isSum(u) && u.team === 1)) === (isPC(a) || (isSum(a) && a.team === 1)) && u.gridPos === sel.targetGridPos);
      if (has(a, 'STAGE_SNARE') || occ) sel.skillKey = WAIT();
      else {
        rec.kind = 'move'; rec.from = a.gridPos; a.gridPos = sel.targetGridPos; a.oriGridPos = a.gridPos; rec.to = a.gridPos;
        fire(b, TR.MOVE, { owner: a });
        if (LOSim.buffs && LOSim.buffs.updateAll) LOSim.buffs.updateAll(b);
        payAp(C.TURN_POINT_MOVE || 2);
        b.actualKey = MOVE();
        a.stats.actions++;
        rec.apAfter = a.turnPos;
        log(b, 'action', rec);
        return rec;
      }
    }
    if (sel.skillKey !== WAIT() && skill && viaCombat) {
      rec.kind = 'skill'; rec.skill = skill.key; rec.slot = LOSim.num(skill.table, 'SkillSlotType');
      rec.target = uref(main);
      b.actualKey = sel.skillKey;
      const mt = sel.reserve ? (sel.reserve.targetUnit && alive(sel.reserve.targetUnit) ? sel.reserve.targetUnit : { gridPos: sel.reserve.targetGridPos }) : { target: main, gridPos: sel.targetGridPos };
      let paid = false;
      const res = LOSim.combat.execute(b, a, skill, mt, {
        gridPos: sel.targetGridPos, isReserve, isDoubleAction: isDouble, reserve: sel.reserve || null,
        isCounter, isAssist, assistType: turn.assistType, counterBuff: turn.counterBuff || null, assistFrom: turn.from, assistFromSkillKey: turn.fromSkillKey,
        payAp: isNormal ? (d) => { paid = true; payAp(d); } : null,
      });
      if (res && res.waited && !paid) payAp(C.TURN_POINT_WAIT || 1); // 대상 없음·스킬 사용 불가 등으로 대기가 됨
      afterExecute(b, a, res, rec);
      rec.apAfter = a.turnPos;
      log(b, 'action', rec);
      return rec;
    }
    // 대기
    rec.kind = 'wait'; if (sel.missing) rec.reason = 'no reserved skill';
    fire(b, TR.WAIT, { owner: a });
    payAp(C.TURN_POINT_WAIT || 1);
    b.actualKey = WAIT();
    a.stats.actions++;
    rec.apAfter = a.turnPos;
    log(b, 'action', rec);
    return rec;
  }
  // combat.execute 뒤처리: 실제 스킬 키(재행동 판정용), 피격 표시
  function afterExecute(b, a, res, rec) {
    if (!res) return;
    rec.result = summarize(res);
    if (res.waited || !res.ok) { b.actualKey = res.ok ? res.skillKey : WAIT(); if (res.waited) { rec.kind = 'wait'; rec.reason = res.skipped || 'wait'; } }
    else { b.actualKey = res.skillKey; if (res.skillKey !== rec.skill) rec.skill = res.skillKey; }
    for (const h of res.hits || []) {
      const t = h && h.target;
      if (!t || h.miss) continue;
      if (h.damage !== 0 || h.shield) { t.flags = t.flags || {}; t.flags.beAttacked = true; t.flags.attackerAid = a.aid; }
    }
  }
  function summarize(res) {
    if (!res || typeof res !== 'object') return res;
    const o = {};
    for (const k of Object.keys(res)) { const v = res[k]; if (v === null || typeof v !== 'object') o[k] = v; else if (Array.isArray(v)) o[k] = v.length; }
    return o;
  }

  // ------------------------------------------------------------------ wave end (coEndRound)
  function endRound(b) {
    const pcs = characters(b);
    if (pcs.length > 0) { b.clearWave++; (b.waveRoundsLog = b.waveRoundsLog || []).push(b.waveRound || 1); } /* 웨이브마다 걸린 라운드(클라 waveClearRound 와 대조) */
    b.reserveSkills.length = 0; // ClearReserveRoundSkill
    lastActionTurnInit(b);
    for (const u of b.units) if (isSum(u) && !u.removed) removeUnit(b, u); // summons collected
    if (b.clearWave >= b.maxWave && pcs.length > 0) { finish(b, 'win', 'all ' + b.maxWave + ' waves cleared'); return; }
    if (characters(b).length === 0) { finish(b, 'lose', 'all PCs dead'); return; }
    if (LOSim.buffs && LOSim.buffs.onWaveEnd) LOSim.buffs.onWaveEnd(b); // RemoveBuffAll + AFTER_WAVE
    else for (const u of b.units) { u.buffs = []; }
    for (const u of live(b)) recalc(b, u);
    b.s.phase = 'nextWave';
  }

  // diagnostics for 'timeout': a stalemate (actions happen, nothing changes) vs. a slow battle
  function stalemateHint(b) {
    const idle = b.totalActions - (b.lastHpChangeAt || 0);
    if (idle < 50) return '';
    const stopped = live(b).filter((u) => has(u, 'STAGE_AP_STOP')).map((u) => u.key + '@' + u.gridPos);
    return '; stalemate: no HP change in the last ' + idle + ' actions' + (stopped.length ? '; permanently AP_STOP (never gets a turn, so its turn-based AP_STOP never ticks down): ' + stopped.join(', ') : '');
  }

  function finish(b, outcome, reason) {
    if (b.result) return;
    b.result = outcome; b.resultReason = reason; b.s.phase = 'ended';
    log(b, 'end', { outcome, reason });
  }

  // ------------------------------------------------------------------ step / run
  // step(battle): advance until exactly one unit action executes (or the battle ends). Returns a compact record.
  B.step = function (b) {
    if (b.result) return { type: 'end', outcome: b.result, reason: b.resultReason };
    let ctx = { phase: b.s.phase };
    try {
      for (let spin = 0; spin < 10000; spin++) {
        if (b.result) return { type: 'end', outcome: b.result, reason: b.resultReason };
        if (b.totalActions >= b.maxActions) { finish(b, 'timeout', 'maxActions ' + b.maxActions + ' reached' + stalemateHint(b)); continue; }
        const ph = b.s.phase;
        ctx = { phase: ph, round: b.round, wave: b.waveIndex + 1 };
        if (ph === 'init' || ph === 'nextWave') {
          if (b.waveIndex + 1 >= b.waves.length) { finish(b, 'win', 'no more waves'); continue; }
          beginWave(b);
        } else if (ph === 'nextRound') {
          nextRound(b);
        } else if (ph === 'roundInput') {
          return { type: 'roundInput', round: b.round, wave: b.waveIndex + 1, units: b.s.roundInput || [] };
        } else if (ph === 'input') {
          // waiting for the UI (see battleStart hook); the confirmed turn's actor is about to act
          const c = b.s.confirmed;
          return { type: 'input', round: b.round, wave: b.waveIndex + 1, turn: c, actor: c && c.creature ? uref(c.creature) : null, unit: c && c.creature };
        } else if (ph === 'ai') {
          const rec = battleAI(b);
          if (rec && rec.type === 'action') {
            b.totalActions++; b.s.actionsThisRound++;
            const hpSig = live(b).map((u) => u.aid + ':' + u.hp).join(',');
            if (hpSig !== b._hpSig) { b._hpSig = hpSig; b.lastHpChangeAt = b.totalActions; }
            if (b.s.actionsThisRound > b.maxActionsPerRound) finish(b, 'stuck', 'round ' + b.round + ' never ends: ' + b.s.actionsThisRound + ' actions without a round change (last actor ' + rec.actor.key + ')');
            return rec;
          }
        } else throw new Error('bad phase ' + ph);
      }
      finish(b, 'stuck', 'battle loop made no progress (10000 internal steps without an action)');
      return { type: 'end', outcome: b.result, reason: b.resultReason };
    } catch (e) {
      const act = b.s.lastActionTurn && b.s.lastActionTurn.creature;
      b.errors.push({ msg: String(e && e.message), stack: e && e.stack, luaLoadError: !!(e && e.luaLoadError), aiKey: e && e.aiKey,
        context: Object.assign(ctx, { totalActions: b.totalActions, actor: uref(act) }) });
      finish(b, 'error', String(e && e.message));
      return { type: 'end', outcome: b.result, reason: b.resultReason };
    }
  };

  B.result = function (b) {
    const pcs = b.allUnits.filter(isPC);
    const hpNow = pcs.reduce((a, u) => a + Math.max(0, u.hp), 0), hpMax = pcs.reduce((a, u) => a + (u.maxHp || 0), 0);
    const r = {
      outcome: b.result || 'running', reason: b.resultReason || '',
      waveReached: b.waveIndex + 1, wavesCleared: b.clearWave, maxWave: b.maxWave,
      totalActions: b.totalActions, rounds: b.totalRounds,
      survivors: pcs.filter(alive).map((u) => u.key),
      hpLeftPct: hpMax > 0 ? Math.round((hpNow / hpMax) * 1000) / 10 : 0,
      perUnit: b.allUnits.map((u) => ({ key: u.key, name: u.name, team: u.team, type: u.type, owner: u.owner ? u.owner.key : undefined, dmgDealt: u.stats.dmgDealt, dmgTaken: u.stats.dmgTaken,
        healDone: u.stats.healDone, kills: u.stats.kills, actions: u.stats.actions, alive: alive(u) })),
      waves: b.waves.map((w) => w.groupKey),
      // combat.js counters for code paths where the real client throws (e.g. counter_null = NullReference in coBattleAI)
      clientCrashCandidates: Object.assign({}, b.counters || {}),
      errors: b.errors, luaErrors: b.luaErrors,
    };
    if (b.setup && b.setup.options && b.setup.options.timeline) r.apTime = b.apTime; // opt-in (combo analysis)
    return r;
  };

  B.run = function (b, opts) {
    if (opts && opts.maxActions) b.maxActions = opts.maxActions;
    while (!b.result) B.step(b);
    return B.result(b);
  };
})();
