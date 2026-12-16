// 작은 자료(data_min) 검사(V1.59): 원래 자료와 작은 자료로 같은 일을 시켜 결과가 똑같은지 본다.
//   node tools/trim_check.js <자료폴더> > 결과.json   (두 번 돌려 결과 파일을 비교)
// 1) 1-5 스테이지를 기본 아군 5명으로 시드 여러 개 자동 전투(웨이브 전부) → 행동 기록 전체
// 2) 모든 전투원을 여러 등급·스킬 레벨로 만들어 능력치·스킬·효과 목록
// 3) 기본 아군 5명 + 예비 5명에 칸마다 낄 수 있는 장비를 하나씩 끼워 능력치
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
global.window = global;
global.fengari = require('fengari');
const ROOT = path.join(__dirname, '..');
const dir = path.resolve(process.argv[2] || path.join(ROOT, 'data'));
for (const m of ['enums', 'core']) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'engine', m + '.js'), 'utf8'));
const L = window.LOSim;
L.data = {};
for (const f of ['stages', 'units', 'skills', 'buffs', 'loc', 'lua']) L.data[f] = JSON.parse(fs.readFileSync(path.join(dir, f + '.json'), 'utf8'));
try { L.data.extra = JSON.parse(fs.readFileSync(path.join(dir, 'extra.json'), 'utf8')); } catch (e) { L.data.extra = null; }
for (const m of ['stats', 'buffs', 'combat', 'ai', 'battle']) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'engine', m + '.js'), 'utf8'));

const ALLY = [['Char_BR_PA00EL_N', 5], ['Char_BR_Amy_N', 2], ['Char_PECS_MightyR_N', 8], ['Char_3P_ConstantiaS2_N', 4], ['Char_3P_Daphne_N', 1]];
const MOCK = ['Char_3P_Alexandra_N', 'Char_3P_Labiata_N', 'Char_3P_Hachiko_N', 'Char_BR_NightAngel_N', 'Char_BR_Bheur_N'];
const out = { battles: {}, pcs: {}, equips: {} };
const unitSig = (u) => ({ hp: u.hp, maxHp: u.maxHp, atk: L.stats.getAtk(u), def: L.stats.getDef(u), cri: L.stats.getCri(u), eva: L.stats.getEvade(u), spd: L.stats.getTurnSpeed(u),
  skills: (u.skills || []).map((s) => s.key + ':' + s.level), buffs: (u.buffs || []).map((b) => b.key || (b.table && b.table.Key) || '?') });

for (let seed = 1; seed <= 60; seed++) {
  for (const level of [1, 50, 100]) {
    const squad = ALLY.map(([k, pos]) => Object.assign({}, L.stats.defaultSpec(k), { level, gridPos: pos }));
    const b = L.battle.create({ stageKey: 'Ch01Stage05', mode: 'stage', squad, seed, logEnabled: true, options: { maxActions: 3000 } });
    const r = L.battle.run(b);
    out.battles[seed + '@' + level] = { result: b.result, log: JSON.stringify(b.log || r.log || []), errors: (b.errors || []).length, luaErrors: (b.luaErrors || []).length, summary: JSON.stringify(Object.assign({}, r, { log: undefined })) };
  }
}
for (const k of Object.keys(L.data.units.Table_PC)) {
  const d = L.stats.defaultSpec(k); if (!d) continue;
  for (const grade of [1, 3, 5]) for (const lv of [1, 10]) {
    try { const u = L.stats.buildPC(Object.assign({}, d, { grade, level: 90, skillLevels: d.skillLevels.map(() => lv) })); out.pcs[k + '|' + grade + '|' + lv] = unitSig(u); }
    catch (e) { out.pcs[k + '|' + grade + '|' + lv] = '오류 ' + e.message; }
  }
}
for (const k of [...ALLY.map((a) => a[0]), ...MOCK]) {
  const d = L.stats.defaultSpec(k); if (!d) continue;
  for (let i = 0; i < 4; i++) for (const ik of L.stats.listEquipCandidates(k, i)) {
    const equips = [null, null, null, null]; equips[i] = { key: ik, enchant: 10 };
    try { out.equips[k + '|' + ik] = unitSig(L.stats.buildPC(Object.assign({}, d, { level: 90, equips }))); } catch (e) { out.equips[k + '|' + ik] = '오류 ' + e.message; }
  }
}
process.stdout.write(JSON.stringify(out));
