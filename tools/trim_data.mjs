// 배포용 작은 자료 만들기(V1.59).
// 시뮬레이터가 처음에 받는 전투 자료(data/*.json)는 원작 표를 통째로 담아 크다.
// 배포판에서 실제로 쓰는 것은 다음뿐이라, 거기서 닿는 행만 남긴 자료를 data_min/ 에 만든다.
//  - 전투원 표 전체(코드 테스트가 원작 공유 코드의 어떤 전투원·장비든 읽어야 하므로 units.json 은 그대로 둔다)
//  - 모든 전투원·장비·소환물에서 닿는 스킬·효과
//  - 전투 시뮬레이션이 되풀이하는 1-5 스테이지와 그 적들, 적들의 스킬·효과·인공지능
// 행에 적힌 글자 값 가운데 다른 표의 키와 같은 것을 따라가며 닿는 행을 모두 모은다(넉넉히 남기는 쪽).
// 주소 인자(setup=)로 다른 스테이지·적을 넘겨받는 경우는 원래 자료(data/)를 그대로 받는다.
import fs from 'node:fs';
import path from 'node:path';

export const KEEP_STAGES = ['Ch01Stage05'];

// opts(가벼운 자료용): pcs·items·mobs 를 주면 모든 전투원·장비 대신 그것만 시작점으로 삼고, 전투원 표(units.json)도 닿은 행만 남긴다
export function trimData(srcDir, outDir, opts = {}) {
  const rd = (f) => JSON.parse(fs.readFileSync(path.join(srcDir, f + '.json'), 'utf8'));
  const D = { stages: rd('stages'), units: rd('units'), skills: rd('skills'), buffs: rd('buffs'), lua: rd('lua'), icons: rd('icons'), skilldesc: rd('skilldesc'), extra: rd('extra') };

  // 따라갈 표(키 → 행). 전투원 표는 통째로 남기지만, 닿은 행만 다음 길을 연다
  const graph = {
    PC: D.units.Table_PC, PCAbility: D.units.Table_PCAbility, Monster: D.units.Table_Monster, MonsterAbility: D.units.Table_MonsterAbility,
    MonsterIW: D.units.Table_MonsterIW, Summon: D.units.Table_Summon, SummonAbility: D.units.Table_SummonAbility, ItemEquip: D.units.Table_ItemEquip,
    CoreLinkBonus: D.units.Table_CoreLinkBonus, MobGroup: D.stages.Table_MobGroup, MobGroupIW: D.stages.Table_MobGroupIW, Anomaly: D.stages.Table_Anomaly,
    SkillGroup: D.skills.Table_SkillGroup, Skill: D.skills.Table_Skill, BuffEffect: D.buffs.Table_BuffEffect,
  };
  const owner = new Map(); // 키 → 그 키를 가진 표 이름들
  for (const [t, rows] of Object.entries(graph)) for (const k of Object.keys(rows || {})) { if (!owner.has(k)) owner.set(k, []); owner.get(k).push(t); }
  const lvBySkill = new Map(); // 스킬 키 → 그 스킬의 레벨 행 키들(키_Lv숫자)
  for (const k of Object.keys(D.skills.Table_SkillLevel)) { const m = k.match(/^(.*)_Lv\d+$/); if (m) { if (!lvBySkill.has(m[1])) lvBySkill.set(m[1], []); lvBySkill.get(m[1]).push(k); } }

  const seen = new Set(); // '표|키'
  const tokens = new Set(); // 따라가며 읽은 글자 값 전부(전투원 표·말 표를 덜어 낼 때 씀)
  const keepLv = new Set(), keepLua = new Set();
  const queue = [];
  const reach = (k) => {
    if (typeof k !== 'string' || !k) return;
    tokens.add(k);
    for (const t of owner.get(k) || []) { const id = t + '|' + k; if (!seen.has(id)) { seen.add(id); queue.push([t, k]); } }
    if (lvBySkill.has(k)) for (const lk of lvBySkill.get(k)) if (!keepLv.has(lk)) { keepLv.add(lk); scan(D.skills.Table_SkillLevel[lk]); }
    if (D.lua[k] !== undefined && !keepLua.has(k)) { keepLua.add(k); const src = typeof D.lua[k] === 'string' ? D.lua[k] : JSON.stringify(D.lua[k]); for (const w of src.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []) reach(w); }
  };
  function scan(v) {
    if (v === null || v === undefined) return;
    if (typeof v === 'string') { reach(v); if (/[,|;\s]/.test(v)) for (const p of v.split(/[,|;\s]+/)) reach(p); return; }
    if (typeof v === 'number') { reach(String(v)); return; }
    if (Array.isArray(v)) { for (const x of v) scan(x); return; }
    if (typeof v === 'object') for (const x of Object.values(v)) scan(x);
  }

  // 시작점: 모든 전투원·장비·소환물, 남길 스테이지
  const lite = !!opts.pcs;
  for (const k of opts.pcs || Object.keys(graph.PC)) reach(k);
  for (const k of opts.items || Object.keys(graph.ItemEquip)) reach(k);
  for (const k of opts.mobs || []) reach(k);
  if (!lite) { for (const k of Object.keys(graph.Summon)) reach(k); for (const k of Object.keys(D.units.Table_CoreLink || {})) scan(D.units.Table_CoreLink[k]); }
  const stageRows = {};
  for (const k of KEEP_STAGES) { const r = D.stages.Table_MapStage[k]; if (r) { stageRows[k] = r; scan(r); } }
  while (queue.length) { const [t, k] = queue.shift(); scan(graph[t][k]); }

  const pick = (rows, keep) => Object.fromEntries(Object.entries(rows || {}).filter(([k]) => keep(k)));
  const has = (t) => (k) => seen.has(t + '|' + k);
  const skillKeys = new Set([...seen].filter((s) => s.startsWith('Skill|')).map((s) => s.slice(6)));
  const buffKeys = new Set([...seen].filter((s) => s.startsWith('BuffEffect|')).map((s) => s.slice(11)));

  function liteUnits() { // 큰 표(전투원·적·장비 등)는 닿은 키만, 작은 표(경험치·전역 값·코어 링크 보너스)는 그대로
    const out = {};
    for (const [t, rows] of Object.entries(D.units)) {
      if (['Table_PCExp', 'Table_GlobalValue', 'Table_CoreLinkBonus'].includes(t)) { out[t] = rows; continue; }
      out[t] = pick(rows, (k) => tokens.has(k) || (t === 'Table_PCPromotionBonus' && [...(opts.pcs || [])].some((p) => k.startsWith('PromotionBonus_' + p + '_'))));
    }
    return out;
  }
  const out = {
    stages: Object.assign({}, D.stages, { Table_MapStage: stageRows, Table_MapStageEW: {}, Table_MapStageIW: {}, Table_MobGroup: pick(D.stages.Table_MobGroup, has('MobGroup')), Table_MobGroupIW: pick(D.stages.Table_MobGroupIW, has('MobGroupIW')) }),
    units: lite ? liteUnits() : D.units,
    skills: Object.assign({}, D.skills, { Table_SkillGroup: pick(D.skills.Table_SkillGroup, has('SkillGroup')), Table_Skill: pick(D.skills.Table_Skill, has('Skill')), Table_SkillLevel: pick(D.skills.Table_SkillLevel, (k) => keepLv.has(k)) }),
    buffs: { Table_BuffEffect: pick(D.buffs.Table_BuffEffect, has('BuffEffect')) },
    lua: pick(D.lua, (k) => keepLua.has(k)),
    icons: Object.assign({}, D.icons, {
      skill: pick(D.icons.skill, (k) => skillKeys.has(k) || !D.skills.Table_Skill[k]), buff: pick(D.icons.buff, (k) => buffKeys.has(k)), buffDesc: pick(D.icons.buffDesc, (k) => buffKeys.has(k)),
      stageBG: pick(D.icons.stageBG, (k) => !!stageRows[k]), mobTbar: pick(D.icons.mobTbar, has('Monster')),
    }),
    skilldesc: Object.assign({}, D.skilldesc, { skills: pick(D.skilldesc.skills, (k) => skillKeys.has(k)), buffs: pick(D.skilldesc.buffs, (k) => buffKeys.has(k)) }),
    extra: D.extra,
  };
  fs.mkdirSync(outDir, { recursive: true });
  const sizes = {};
  for (const [f, v] of Object.entries(out)) { const s = JSON.stringify(v); fs.writeFileSync(path.join(outDir, f + '.json'), s); sizes[f] = s.length; }
  if (lite) { const loc = rd('loc'); const keep = pick(loc, (k) => tokens.has(k)); fs.writeFileSync(path.join(outDir, 'loc.json'), JSON.stringify(keep)); }
  for (const f of lite ? ['meta'] : ['loc', 'meta']) if (fs.existsSync(path.join(srcDir, f + '.json'))) { fs.copyFileSync(path.join(srcDir, f + '.json'), path.join(outDir, f + '.json')); sizes[f] = fs.statSync(path.join(outDir, f + '.json')).size; }
  return { sizes, counts: { 스킬: skillKeys.size, 효과: buffKeys.size, 스킬레벨: keepLv.size, 적: [...seen].filter((s) => s.startsWith('Monster|')).length, 인공지능: keepLua.size } };
}

if (process.argv[1] && process.argv[1].endsWith('trim_data.mjs')) {
  const [src = 'data', out = 'data_min'] = process.argv.slice(2);
  console.log(JSON.stringify(trimData(src, out), null, 1));
}
