// LOSim.tactic -- 작전 탐색(수동 조작 흉내). 게임 자동 전투 AI 는 무작위·최다 명중으로 대상을 고르지만,
// 숙련 사령관은 위협 적을 먼저 자르고 보호막을 벗긴다. 여기서는 표의 효과만으로 위협도를 계산해
// 라운드 시작 때 아군 첫 행동의 스킬·대상을 직접 예약한다(battle.js battleStart 의 hooks.selectRound).
// 나머지 행동(두 번째 행동, 반격·지원, 몬스터)은 그대로 게임 규칙을 따른다.
//
//   작전 종류
//     'auto'   : 게임 자동 전투 그대로(비교 기준)
//     'focus'  : 위협 집중 -- 단일 대상은 사거리 안 위협도 최고 적, 범위 스킬은 맞는 적 위협도 합이 가장 큰 칸
//     'strip'  : 효과 벗기기 -- 적 효과 제거 스킬이 있는 전투원은 그 스킬로 보호막 두른 적·위협 적을 가장 많이 맞히는 칸,
//                나머지는 focus
//   위협도(살아 있는 적마다): 공격력 × (스킬 배율 × 범위 칸 수) 최댓값을 기준으로,
//     아군에게 보호막을 거는 적 ×2, 지금 보호막을 두른 적 ×1.5(벗기기 대상).
(function () {
  const L = (self.LOSim = self.LOSim || {});
  const T = {};
  const num = (r, k, d) => L.num(r, k, d), str = (r, k) => L.str(r, k);
  const SHIELD_TYPES = ['STAGE_IMMUNESHIELD_TIME', 'STAGE_SHIELD_VALUE', 'STAGE_IMMUNESHIELD_VALUE', 'STAGE_SHIELD_VALUE_LIMITED', 'DEF_DAMAGE_REDUCE'];
  const STRIP_TYPES = ['STAGE_REMOVE_ALL_BUFF', 'STAGE_REMOVE_BUFF', 'STAGE_REMOVE_BUFF_ENUM', 'STAGE_REMOVE_BUFF_KEY_ALL_ATTRTYPE'];
  const BT = () => L.E.BUFFEFFECT_TYPE;
  const alive = (u) => u && !u.removed && u.hp > 0;
  const isPC = (u) => u && u.type === 'CHARACTER';
  const isFoe = (u) => u && (u.type === 'MONSTER' || (u.type === 'SUMMON' && u.team === 0));

  // 효과 행 → 종류 목록
  const effRow = (k) => L.T('Table_BuffEffect', k);
  function effTypes(row) { const out = []; for (let i = 1; i <= 5; i++) { const t = num(row, 'BuffEffectType' + i, -1); if (t >= 0) out.push(t); } return out; }
  function skillEffectRows(s) { return ((s && s.levelTable && L.list ? L.list(s.levelTable, 'BuffEffectIndex') : (s && s.levelTable && s.levelTable.BuffEffectIndex)) || []).map(effRow).filter(Boolean); }
  const gridCells = (s) => { const g = s && s.levelTable ? L.T('Table_Grid', str(s.levelTable, 'GridIndex')) : null; if (!g) return 1; let n = 0; for (let p = 1; p <= 9; p++) if (num(g, 'Pos' + p) > 0) n++; return Math.max(1, n); };

  // 적 유닛의 기본 위협(캐시): 공격력 × 스킬 배율 × 범위 칸 수 최댓값, 아군 보호막 부여 여부
  function baseThreat(u) {
    if (u._tacBase) return u._tacBase;
    const bt = BT(); const shieldIds = SHIELD_TYPES.map((n) => bt[n]).filter((x) => x != null);
    let dmg = 0, giver = false;
    const atk = L.stats && L.stats.getAtk ? L.stats.getAtk(u) : 1000;
    for (const s of u.skills || []) {
      const rate = num(s.levelTable, 'SkillAttackRate', 0);
      if (rate > 0) dmg = Math.max(dmg, atk * rate * gridCells(s));
      for (const row of skillEffectRows(s)) {
        const tt = num(row, 'BuffEffectTargetType', 0); // 1 OUR, 2 OUR_GRID, 7/8 OUR_ALL 등: 같은 편
        if (effTypes(row).some((t) => shieldIds.includes(t)) && (tt === 1 || tt === 2 || tt === 5 || tt === 7)) giver = true;
      }
    }
    u._tacBase = { dmg: dmg || atk, giver };
    return u._tacBase;
  }
  function shielded(u) { const bt = BT(); const ids = SHIELD_TYPES.map((n) => bt[n]); return (u.buffs || []).some((b) => ids.includes(b.type)); }
  function threat(u) { const b = baseThreat(u); let w = b.dmg; if (b.giver) w *= 2; if (shielded(u)) w *= 1.5; return w; }

  // 전투원 스킬이 적 효과를 지우는지(적에게 거는 행에 제거 종류가 있으면)
  function strips(s) {
    const bt = BT(); const ids = STRIP_TYPES.map((n) => bt[n]).filter((x) => x != null);
    return skillEffectRows(s).some((row) => effTypes(row).some((t) => ids.includes(t)));
  }
  T.strips = strips;

  // 스킬 s 로 노릴 수 있는 선택지(단일: 적, 범위: 칸)마다 맞는 적 목록
  function options(b, a, s) {
    const AI = L.ai, C = L.combat; if (!AI || !C || !s) return [];
    const ET = L.E.TARGET_TYPE; const tt = num(s.table, 'TargetType', 0);
    const dist = AI.skillDistance(b, a, s);
    const out = [];
    if (tt === ET.ENEMY) {
      for (const e of AI.targetListBySkillDistance(b, a, dist)) {
        if (!alive(e)) continue;
        const hit = (C.targets(b, a, s, { target: e, gridPos: e.gridPos }) || []).map((x) => x.unit).filter((x) => isFoe(x) && alive(x));
        out.push({ targetAid: e.aid, targetGridPos: 255, hit: hit.length ? hit : [e] });
      }
    } else if (tt === ET.ENEMY_GRID) {
      for (let ln = 0; ln < 9; ln++) {
        if (Math.abs((ln % 3) + AI.cell(a) + 1) > dist) continue; // GetMonsterLineDistance
        const hit = (C.targets(b, a, s, { target: null, gridPos: ln }) || []).map((x) => x.unit).filter((x) => isFoe(x) && alive(x));
        if (hit.length) out.push({ targetAid: 0, targetGridPos: ln, hit });
      }
    }
    return out;
  }
  const score = (hit, mode) => hit.reduce((t, u) => t + (mode === 'strip' ? (shielded(u) ? 3 : 0) * threat(u) + threat(u) : threat(u)), 0);

  // 이 전투원의 이번 라운드 첫 행동을 고른다. 고를 수 없으면 null(게임 자동 전투에 맡김)
  function choose(b, a, mode) {
    const AI = L.ai; if (!AI) return null;
    if (a.buffs && a.buffs.some((x) => x.type === BT().STAGE_PROVOKE)) return null; // 도발은 게임 규칙대로
    const slots = a.pcAiFirstSkill === 2 ? [2, 1] : [1, 2];
    let best = null;
    const ready = (s) => s && !(s.cooldownLeft > 0) && (AI.adjustedAP ? AI.adjustedAP(a, s) : num(s.levelTable, 'NeedActionPoint', 0)) <= a.turnPos + 1e-6;
    if (mode === 'strip') {
      for (const sl of [1, 2]) { const s = AI.skillBySlot(a, sl); if (!ready(s) || !strips(s)) continue;
        for (const o of options(b, a, s)) { if (!o.hit.some(shielded)) continue; const sc = score(o.hit, 'strip'); if (!best || sc > best.sc) best = { s, o, sc, why: 'strip' }; } }
      if (best) return best;
    }
    const pk = typeof mode === 'string' && mode.startsWith('prio:') ? mode.slice(5) : null; // 'prio:몬스터키' = 그 적을 최우선(맞힐 수 있으면 늘 그 적), 아니면 위협 집중
    for (const sl of slots) { const s = AI.skillBySlot(a, sl); if (!ready(s)) continue;
      for (const o of options(b, a, s)) { const sc = score(o.hit, 'focus') + (pk ? o.hit.filter((u) => u.key === pk).reduce((t, u) => t + 50 * threat(u), 0) : 0); if (!best || sc > best.sc) best = { s, o, sc, why: 'focus' }; }
      if (best) break; // 우선 슬롯에서 고를 수 있으면 그 슬롯
    }
    return best;
  }
  T.choose = choose;

  // battle 에 붙일 훅. stat 에 작전이 실제로 바꾼 행동 수를 센다.
  T.hooks = function (mode, stat) {
    if (mode === 'auto') return null;
    return {
      selectRound(b, u) {
        if (!isPC(u) || !alive(u) || (u.reserveSkillList && u.reserveSkillList.length)) return; // 이미 예약이 있으면(같은 라운드에 다시 불림) 넣지 않음
        const c = choose(b, u, mode); if (!c) return;
        u.reserveSkillList.push({ aid: u.aid, skillKey: c.s.key, targetAid: c.o.targetAid, targetGridPos: c.o.targetGridPos });
        if (stat) { stat.n = (stat.n || 0) + 1; if (c.why === 'strip') stat.strip = (stat.strip || 0) + 1; const k = u.key + '|' + c.s.key; stat.use = stat.use || {}; stat.use[k] = (stat.use[k] || 0) + 1;
          for (const h of c.o.hit) { stat.tgt = stat.tgt || {}; stat.tgt[h.key] = (stat.tgt[h.key] || 0) + 1; }
          { const main = c.o.hit.slice().sort((p, q) => threat(q) - threat(p))[0]; if (main && (b.waveRound || 1) <= 2) { const wv = "w" + (b.waveIndex + 1); /* 웨이브 첫 1~2라운드에 노린 적 = 먼저 노릴 적 */ stat.main = stat.main || {}; const m = (stat.main[wv] = stat.main[wv] || {}); m[main.key] = (m[main.key] || 0) + 1; stat.lastWave = Math.max(stat.lastWave || 0, b.waveIndex + 1); } }
          if (c.why === 'strip') { stat.su = stat.su || {}; stat.su[k] = (stat.su[k] || 0) + 1; for (const h of c.o.hit) if (shielded(h)) { stat.st = stat.st || {}; stat.st[h.key] = (stat.st[h.key] || 0) + 1; } } }
      },
    };
  };
  L.tactic = T;
})();
