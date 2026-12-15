// 몬스터 AI 루아를 클라이언트가 실제로 읽는 판(Assets/AssetBundleResource/Lua/*.lua.txt, AES-256-ECB + base64)에서 풀어 data/lua.json 을 만든다.
//   node tools/lua_from_client.js [유니티 프로젝트 경로, 기본 E:/LAO/1_Onestre_QA]
// 클라이언트: BattleManager.Battle.cs LoaderDelegate → ResourceManager.LoadTextAssetLuaAI("lua" 번들) → Decrypt(key).
// Assets/LuaAI/*.lua.txt 는 평문 사본인데 실제 실행되지 않으며, 11-23 기준 4개가 클라이언트 판과 달랐다(마리오네트 HW 보스 문법 오류 등).
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const proj = process.argv[2] || 'E:/LAO/1_Onestre_QA';
const dir = path.join(proj, 'Assets', 'AssetBundleResource', 'Lua');
const key = Buffer.from('feaea!smartjoyabcdefgkdiakekdkfk', 'utf8');
const out = {}; let n = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.lua.txt')).sort()) {
  const d = crypto.createDecipheriv('aes-256-ecb', key, null);
  const t = Buffer.concat([d.update(Buffer.from(fs.readFileSync(path.join(dir, f), 'utf8').trim(), 'base64')), d.final()]).toString('utf8').replace(/^\uFEFF/, '');
  out[f.replace(/\.lua\.txt$/, '')] = t; n++;
}
fs.writeFileSync(path.join(__dirname, '..', 'data', 'lua.json'), JSON.stringify(out, null, 1));
console.log('루아 ' + n + '개 → data/lua.json');
