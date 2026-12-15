// =====================================================================================================
//  스쿼드 편성 화면 목업 + 편성 공유 (V1.49)
//  유니티 Panel_SquadInfo(편성 화면)와 Panel_SquadInfo.ShareCode.cs(공유 코드)를 시뮬레이터 안에서만 흉내 낸다. 서버 연동 없음.
//   · 화면: 왼쪽 위 뒤로·스쿼드 이름·인원/자원, 가운데 3×3 배치 바닥과 SD, 오른쪽 위 SQUAD / PRESET / 공유 버튼
//   · 공유: 공유 버튼 → 오른쪽 메뉴 패널의 공유 페이지(카드: 공유 코드 [코드 생성][코드 입력], 스쿼드 복사 [복사][붙여넣기], 링크 공유 [링크])
//   · 코드 형식: 유니티 EncodeShare / DecodeShare 와 같은 비트 묶음 + CRC32 하위 16비트 → Base64URL (판 3). 예전 "LO1-" 코드도 읽는다.
//  편성 화면의 스쿼드는 배치 창(setup.ally)과 같은 자료라 여기서 바꾼 편성으로 바로 전투를 시작할 수 있다.
// =====================================================================================================
(function () {
  const C = window.CORE, L = window.LOSim;
  const T = (t, k) => L.T(t, k);

  // ================================================================ 공유 코드 (유니티 Panel_SquadInfo.ShareCode.cs 이식)
  const SHARE_PREFIX_V1 = 'LO1-';
  const SHARE_VERSION = 3;
  const SHARE_PC_BITS = 18, SHARE_ITEM_BITS = 16;
  const SHARE_EQUIP_SLOTS = [1, 3, 5, 7]; // 유니티 장착 칸 번호(0부터). 시뮬레이터 equipSlots 의 slotNo 는 1부터라 2·4·6·8 이 여기 1·3·5·7
  const REGION_DOMESTIC = 0; // NATIONAL_BUILD_TYPE.DOMESTIC

  const utf8 = (s) => new TextEncoder().encode(s || '');
  function shareHash(key, bits) { // FNV-1a 32비트의 하위 bits 비트
    let h = 0x811C9DC5;
    for (const b of utf8(key)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    return (h & ((1 << bits) - 1)) >>> 0;
  }
  let crcTable = null;
  function crc32(data) {
    if (!crcTable) { crcTable = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : c >>> 1; crcTable[i] = c >>> 0; } }
    let crc = 0xFFFFFFFF;
    for (const b of data) crc = (crcTable[(crc ^ b) & 0xFF] ^ (crc >>> 8)) >>> 0;
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  const b64url = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); };
  const unb64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

  class BitWriter {
    constructor() { this.buf = []; this.bit = 0; }
    write(v, bits) { for (let i = bits - 1; i >= 0; --i) { if ((this.bit & 7) === 0) this.buf.push(0); if ((v >>> i) & 1) this.buf[this.buf.length - 1] |= 0x80 >> (this.bit & 7); ++this.bit; } }
    bool(v) { this.write(v ? 1 : 0, 1); }
    writeVar(v) { let z = ((v << 1) ^ (v >> 31)) >>> 0; do { const part = z & 0xF; z >>>= 4; this.bool(z !== 0); this.write(part, 4); } while (z !== 0); }
  }
  class BitReader {
    constructor(buf, len) { this.buf = buf; this.len = len; this.bit = 0; }
    read(bits) { let v = 0; for (let i = 0; i < bits; ++i) { if (this.bit >= this.len * 8) throw new Error('eos'); v = ((v << 1) | ((this.buf[this.bit >> 3] >> (7 - (this.bit & 7))) & 1)) >>> 0; ++this.bit; } return v; }
    readBool() { return this.read(1) !== 0; }
    readVar() { let z = 0, shift = 0, more; do { more = this.readBool(); z = (z | (this.read(4) << shift)) >>> 0; shift += 4; if (shift > 32) throw new Error('var'); } while (more); return ((z >>> 1) ^ -(z & 1)) | 0; }
  }
  const indexBits = (count) => { let b = 0; while ((1 << b) < count) ++b; return b; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v | 0));

  // 전투원·장비 번호 → 키 (유니티 ShareBuildHashTables. 표의 키 이름에서 번호를 만든다)
  let hashPc = null, hashItem = null;
  function buildHashTables() {
    if (hashPc) return;
    hashPc = new Map(); hashItem = new Map();
    for (const key of Object.keys(T('Table_PC') || {})) { const h = shareHash(key, SHARE_PC_BITS); if (!hashPc.has(h)) hashPc.set(h, key); }
    for (const [key, row] of Object.entries(T('Table_ItemEquip') || {})) { const h = shareHash(key, SHARE_ITEM_BITS); if (!hashItem.has(h)) hashItem.set(h, []); hashItem.get(h).push(Object.assign({ Key: key }, row)); }
  }
  const num = (r, k) => Number((r || {})[k]) || 0;
  function resolveItem(hash, pcKey, slot) { // 번호가 같은 장비가 여럿이면 칸 종류가 맞고 이 전투원이 낄 수 있는 것 우선
    const list = hashItem.get(hash); if (!list || !list.length) return null;
    if (list.length === 1) return list[0].Key;
    const pc = T('Table_PC', pcKey), es = L.stats.equipSlots(pcKey).find((s) => s.slotNo === slot + 1), slotType = es ? es.itemType : -1;
    const E = L.E;
    const score = (t) => (num(t, 'ItemType') === slotType ? 2 : 0) + (pc && (num(t, 'RoleLimit') === num(pc, 'RoleType') || num(t, 'RoleLimit') === E.ROLE_TYPE.__MAX__)
      && (num(t, 'ClassLimit') === num(pc, 'ActorClassType') || num(t, 'ClassLimit') === E.ACTOR_CLASS.__MAX__) && (!t.PCLimit || t.PCLimit === '0' || t.PCLimit === pcKey) ? 1 : 0);
    return list.slice().sort((a, b) => score(b) - score(a))[0].Key;
  }
  const fullLinkKeys = (pcKey) => { const t = T('Table_CoreLink', pcKey); return t ? [1, 2, 3, 4, 5].map((i) => t['FullLink_Bonus_Type' + i] || '') : []; };

  function encodeShare(s) { // 유니티 EncodeShare 와 같은 배치
    const w = new BitWriter();
    w.write(SHARE_VERSION, 4); w.write(clamp(s.Region, 0, 3), 2); w.write(clamp(s.LeaderSlot, 0, 15), 4); w.write(clamp(s.PCs.length, 0, 15), 4);
    let prevEnch = null; const seen = [];
    for (const p of s.PCs.slice(0, 15)) {
      w.write(clamp(p.Slot, 0, 15), 4); w.write(shareHash(p.CharKey, SHARE_PC_BITS), SHARE_PC_BITS);
      w.bool(p.Level === 100); if (p.Level !== 100) w.write(clamp(p.Level, 0, 127), 7);
      const ench = p.Enchant.map((v) => clamp(v, 0, 511)), same = !!prevEnch && prevEnch.every((v, i) => v === ench[i]);
      w.bool(same); if (!same) for (const v of ench) { w.bool(v !== 0); if (v !== 0) w.write(v, 9); }
      prevEnch = ench;
      const link = fullLinkKeys(p.CharKey).indexOf(p.LinkBonus || '');
      w.write(!p.LinkBonus || link < 0 ? 0 : link + 1, 3);
      w.bool(p.HasAI); if (p.HasAI) { w.writeVar(p.AIFirst); w.writeVar(p.AICond1); w.writeVar(p.AITarget1); w.writeVar(p.AICond2); w.writeVar(p.AITarget2); }
      w.write(clamp(p.Grade, 0, 7), 3); w.bool(p.HasSkill);
      if (p.HasSkill) { const allTen = p.SkillLv.slice(1).every((v) => v === 0 || v === 10); w.bool(allTen); if (!allTen) for (let k = 1; k <= 5; k++) w.write(clamp(p.SkillLv[k], 0, 15), 4); }
      w.bool(p.HasCore);
      if (p.HasCore) { const allSelf = p.Cores.every((c) => c === p.CharKey); w.bool(allSelf); if (!allSelf) for (const c of p.Cores) { const kind = !c ? 0 : c === p.CharKey ? 1 : 2; w.write(kind, 2); if (kind === 2) w.write(shareHash(c, SHARE_PC_BITS), SHARE_PC_BITS); } }
      w.bool(p.FavorMax);
      const items = SHARE_EQUIP_SLOTS.map((sl) => p.Items.find((it) => it.Slot === sl && it.Key) || null);
      for (const it of items) w.bool(!!it);
      for (const it of items) {
        if (!it) continue;
        const ench = clamp(it.Enchant, 0, 15), ref = seen.findIndex((x) => x.key === it.Key && x.ench === ench);
        w.bool(ref >= 0); if (ref >= 0) { w.write(ref, indexBits(seen.length)); continue; }
        w.bool(ench === 10); if (ench !== 10) w.write(ench, 4);
        w.write(shareHash(it.Key, SHARE_ITEM_BITS), SHARE_ITEM_BITS); seen.push({ key: it.Key, ench });
      }
    }
    const body = Uint8Array.from(w.buf), crc = crc32(body);
    const raw = new Uint8Array(body.length + 2); raw.set(body); raw[body.length] = (crc >>> 8) & 0xFF; raw[body.length + 1] = crc & 0xFF;
    return b64url(raw);
  }

  function newPC() { return { Slot: 0, CharKey: '', Grade: 0, Level: 0, Enchant: [0, 0, 0, 0, 0, 0], LinkBonus: '', HasAI: false, AIFirst: 0, AICond1: 0, AITarget1: 0, AICond2: 0, AITarget2: 0, Items: [], HasSkill: false, SkillLv: [0, 0, 0, 0, 0, 0], HasCore: false, Cores: [null, null, null, null, null], FavorMax: false }; }
  const fail = (error) => ({ share: null, error });

  async function decodeShare(text) { // 실패하면 {error}. 유니티 DecodeShare 와 같은 문구
    if (!text) return fail('클립보드가 비어 있습니다.');
    text = text.trim();
    if (text.includes(SHARE_PREFIX_V1)) return decodeShareV1(text);
    let b64 = '', run = '';
    for (const c of text + ' ') { if (/[A-Za-z0-9_-]/.test(c)) { run += c; continue; } if (run.length > b64.length) b64 = run; run = ''; }
    if (b64.length < 8) return fail('라스트오리진 공유 코드가 아닙니다.');
    try {
      const raw = unb64(b64);
      if (raw.length < 4) return fail('코드가 잘렸습니다.');
      const bodyLen = raw.length - 2, body = raw.slice(0, bodyLen), crc = crc32(body);
      if (raw[bodyLen] !== ((crc >>> 8) & 0xFF) || raw[bodyLen + 1] !== (crc & 0xFF)) return fail('코드가 손상되었습니다. 전체를 다시 복사해 주세요.');
      buildHashTables();
      const r = new BitReader(body, bodyLen);
      const ver = r.read(4); if (ver > SHARE_VERSION) return fail('더 새로운 버전의 코드입니다. 게임을 업데이트해 주세요.');
      const s = { Region: r.read(2), LeaderSlot: r.read(4), PCs: [] };
      const count = r.read(4); let prevEnch = null; const seen = [];
      for (let n = 0; n < count; n++) {
        const p = newPC(); p.Slot = r.read(4);
        const key = hashPc.get(r.read(SHARE_PC_BITS)); if (!key) return fail('이 게임에 없는 전투원이 들어 있습니다. 게임을 업데이트해 주세요.');
        p.CharKey = key; p.Level = r.readBool() ? 100 : r.read(7);
        if (r.readBool()) { if (!prevEnch) throw new Error('ench'); p.Enchant = prevEnch.slice(); } else for (let i = 0; i < 6; i++) p.Enchant[i] = r.readBool() ? r.read(9) : 0;
        prevEnch = p.Enchant;
        const link = r.read(3), links = fullLinkKeys(key); p.LinkBonus = link >= 1 && link <= links.length ? links[link - 1] || '' : '';
        p.HasAI = r.readBool(); if (p.HasAI) { p.AIFirst = r.readVar(); p.AICond1 = r.readVar(); p.AITarget1 = r.readVar(); p.AICond2 = r.readVar(); p.AITarget2 = r.readVar(); }
        if (ver >= 2) { p.Grade = r.read(3); p.HasSkill = r.readBool(); if (p.HasSkill) { if (r.readBool()) for (let k = 1; k <= 5; k++) p.SkillLv[k] = 10; else for (let k = 1; k <= 5; k++) p.SkillLv[k] = r.read(4); } }
        if (ver >= 3) {
          p.HasCore = r.readBool();
          if (p.HasCore) { if (r.readBool()) p.Cores = [key, key, key, key, key]; else for (let k = 0; k < 5; k++) { const kind = r.read(2); if (kind === 1) p.Cores[k] = key; else if (kind === 2) p.Cores[k] = hashPc.get(r.read(SHARE_PC_BITS)) || null; } }
          p.FavorMax = r.readBool();
        }
        const has = SHARE_EQUIP_SLOTS.map(() => r.readBool());
        for (let i = 0; i < has.length; i++) {
          if (!has[i]) continue;
          let pair;
          if (r.readBool()) { const idx = r.read(indexBits(seen.length)); if (idx >= seen.length) throw new Error('ref'); pair = seen[idx]; }
          else { const ench = r.readBool() ? 10 : r.read(4); pair = { key: resolveItem(r.read(SHARE_ITEM_BITS), key, SHARE_EQUIP_SLOTS[i]), ench }; seen.push(pair); }
          if (pair.key) p.Items.push({ Slot: SHARE_EQUIP_SLOTS[i], Key: pair.key, Enchant: pair.ench });
        }
        if (p.Slot < 1 || p.Slot > 9) return fail('코드의 슬롯 정보가 올바르지 않습니다.');
        if (s.PCs.some((x) => x.Slot === p.Slot)) return fail('코드에 같은 슬롯이 두 번 들어 있습니다.');
        s.PCs.push(p);
      }
      if (!s.PCs.length) return fail('코드에 전투원이 없습니다.');
      return { share: s, error: null };
    } catch (e) { console.warn('[공유 코드] 읽기 실패', e); return fail('코드를 읽을 수 없습니다. 전체를 다시 복사해 주세요.'); }
  }

  async function decodeShareV1(text) { // 예전 형식: "LO1-" + Base64URL( Deflate( 본문 + CRC32 ) ), 본문은 C# BinaryReader 형식
    const at = text.indexOf(SHARE_PREFIX_V1);
    const m = /^[A-Za-z0-9_-]*/.exec(text.slice(at + SHARE_PREFIX_V1.length));
    try {
      if (typeof DecompressionStream === 'undefined') return fail('이 브라우저에서는 예전 형식 코드를 읽을 수 없습니다.');
      const packed = unb64(m[0]);
      const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      if (raw.length < 10) return fail('코드가 잘렸습니다.');
      const bodyLen = raw.length - 4, body = raw.slice(0, bodyLen);
      const crc = (raw[bodyLen] | (raw[bodyLen + 1] << 8) | (raw[bodyLen + 2] << 16) | (raw[bodyLen + 3] << 24)) >>> 0;
      if (crc32(body) !== crc) return fail('코드가 손상되었습니다. 전체를 다시 복사해 주세요.');
      let o = 0; const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
      const u8 = () => { if (o >= body.length) throw new Error('eos'); return body[o++]; };
      const u16 = () => { const v = dv.getUint16(o, true); o += 2; return v; };
      const i32 = () => { const v = dv.getInt32(o, true); o += 4; return v; };
      const str = () => { let len = 0, sh = 0, b; do { b = u8(); len |= (b & 0x7F) << sh; sh += 7; } while (b & 0x80); const s = new TextDecoder().decode(body.slice(o, o + len)); o += len; return s; };
      if (u8() !== 76 || u8() !== 83) return fail('라스트오리진 공유 코드가 아닙니다.');
      if (u8() > 1) return fail('더 새로운 버전의 코드입니다. 게임을 업데이트해 주세요.');
      const s = { Region: u8(), LeaderSlot: u8(), PCs: [] };
      const count = u8();
      for (let n = 0; n < count; n++) {
        const p = newPC(); p.Slot = u8(); p.CharKey = str(); p.Grade = u8(); p.Level = u8();
        for (let i = 0; i < 6; i++) p.Enchant[i] = u16();
        p.LinkBonus = str(); p.HasAI = u8() !== 0;
        if (p.HasAI) { p.AIFirst = u8(); p.AICond1 = i32(); p.AITarget1 = i32(); p.AICond2 = i32(); p.AITarget2 = i32(); }
        const ic = u8(); for (let k = 0; k < ic; k++) p.Items.push({ Slot: u8(), Key: str(), Enchant: u8() });
        if (p.Slot < 1 || p.Slot > 9) return fail('코드의 슬롯 정보가 올바르지 않습니다.');
        if (s.PCs.some((x) => x.Slot === p.Slot)) return fail('코드에 같은 슬롯이 두 번 들어 있습니다.');
        if (!T('Table_PC', p.CharKey)) return fail('이 게임에 없는 전투원이 들어 있습니다. 게임을 업데이트해 주세요.');
        s.PCs.push(p);
      }
      if (!s.PCs.length) return fail('코드에 전투원이 없습니다.');
      return { share: s, error: null };
    } catch (e) { console.warn('[공유 코드] 예전 형식 읽기 실패', e); return fail('코드를 읽을 수 없습니다. 전체를 다시 복사해 주세요.'); }
  }

  // ---- 시뮬레이터 배치(setup.ally 칸 0~8) ↔ 공유 자료(칸 1~9)
  const favorMaxPoint = () => { const tbl = T('Table_GlobalValue') || {}; const t = L.E.GLOBAL_VALUE_TYPE.FAVOR_MAX_EXPAND; for (const k in tbl) if (num(tbl[k], 'Type') === t) return num(tbl[k], 'Value'); return Infinity; };
  const skillSlotTypes = (key) => { const pc = T('Table_PC', key); return L.stats.groupSkillsByCondition(pc ? pc.SkillGroupIndex : '', num(pc, 'MaxGrade') || 5).map((g) => num(T('Table_Skill', g.key), 'SkillSlotType')); };
  const ENCH = ['atk', 'def', 'hp', 'acc', 'eva', 'crit']; // 유니티 강화 순서: 공격·방어·체력·적중·회피·치명

  function specToShare(spec, pos) {
    const p = newPC();
    p.Slot = pos + 1; p.CharKey = spec.key; p.Grade = spec.grade | 0; p.Level = spec.level | 0;
    const pts = spec.points || {}; p.Enchant = ENCH.map((k) => +pts[k] || 0);
    p.LinkBonus = spec.linkBonusKey || '';
    const types = skillSlotTypes(spec.key); // 배치 창의 스킬 레벨 순서 = 최대 등급 기준 스킬 묶음 순서(defaultSpec)
    (spec.skillLevels || []).forEach((lv, i) => { const t = types[i]; if (t >= 1 && t <= 5) { p.SkillLv[t] = lv; p.HasSkill = true; } });
    p.HasCore = true;
    const cores = Array.isArray(spec.cores) ? spec.cores.slice(0, 5) : new Array(Math.max(0, Math.min(5, spec.coreLink | 0))).fill(spec.key);
    p.Cores = [0, 1, 2, 3, 4].map((i) => cores[i] || null);
    p.FavorMax = (spec.favor || 0) * 100 >= favorMaxPoint();
    const slots = L.stats.equipSlotsOf(spec.key);
    (spec.equips || []).forEach((e, i) => { if (e && e.key && slots[i]) p.Items.push({ Slot: slots[i].slotNo - 1, Key: e.key, Enchant: e.enchant | 0 }); });
    return p;
  }
  function shareToSpec(p) {
    const base = L.stats.defaultSpec(p.CharKey);
    const spec = Object.assign({}, base, { key: p.CharKey, level: Math.max(1, p.Level || 1) });
    const pc = T('Table_PC', p.CharKey);
    if (p.Grade) spec.grade = Math.max(num(pc, 'StartGrade') || 1, Math.min(num(pc, 'MaxGrade') || 5, p.Grade));
    if (p.Enchant.some((v) => v)) spec.points = Object.fromEntries(ENCH.map((k, i) => [k, p.Enchant[i]]));
    spec.linkBonusKey = p.LinkBonus || '';
    const types = skillSlotTypes(p.CharKey);
    spec.skillLevels = types.map((t, i) => (p.HasSkill && p.SkillLv[t] ? p.SkillLv[t] : (base.skillLevels[i] > 1 ? base.skillLevels[i] : 5)));
    if (p.HasCore) { spec.cores = p.Cores.filter(Boolean); delete spec.coreLink; } else spec.coreLink = 5; // 예전 코드: 자기 자신 100%×5 로 본다
    spec.favor = p.FavorMax ? Math.ceil(favorMaxPoint() / 100) : 0;
    const slots = L.stats.equipSlotsOf(p.CharKey);
    spec.equips = slots.map((s) => { const it = p.Items.find((x) => x.Slot === s.slotNo - 1); return it ? { key: it.Key, enchant: it.Enchant } : null; }).filter((x, i, a) => i < a.length);
    while (spec.equips.length && !spec.equips[spec.equips.length - 1]) spec.equips.pop();
    spec.equips = spec.equips.map((e) => e || { key: '', enchant: 0 });
    return spec;
  }

  // ================================================================ 스쿼드 (목업: 이 브라우저에 4개 저장, 현재 스쿼드 = 배치 창의 아군)
  const KEY = 'lo-sandbox-squads-v1', SQUAD_MAX = 4, MEMBER_MAX = 5;
  const clone = (o) => JSON.parse(JSON.stringify(o || {}));
  const firstPos = (ally) => { const k = Object.keys(ally || {}).map(Number).sort((a, b) => a - b)[0]; return k === undefined ? -1 : k; };
  let state = null;
  function loadState() {
    try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { state = null; }
    if (!state || !Array.isArray(state.squads)) state = { cur: 0, squads: [] };
    for (let i = 0; i < SQUAD_MAX; i++) if (!state.squads[i]) state.squads[i] = { name: '스쿼드 ' + (i + 1), ally: {}, leader: -1 };
    state.cur = clamp(state.cur, 0, SQUAD_MAX - 1);
    pullFromSetup();
  }
  const saveState = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 저장 불가 */ } };
  const cur = () => state.squads[state.cur];
  function pullFromSetup() { // 배치 창에서 바뀐 아군을 현재 스쿼드로
    const sq = cur(); sq.ally = clone(C.setup.ally);
    if (!sq.ally[sq.leader]) sq.leader = firstPos(sq.ally);
    saveState();
  }
  function pushToSetup() { // 현재 스쿼드를 배치 창(전투에 쓰는 아군)으로
    C.setup.ally = clone(cur().ally); C.saveSetup(); C.emit('squad');
  }
  function switchSquad(i) { pullFromSetup(); state.cur = i; saveState(); pushToSetup(); SQ.sel = -1; }
  // 코드 테스트 모드(V1.51): 목업 계정의 스쿼드 1개를 쓴다(전투 시뮬레이션 아군·스쿼드 4개와 따로 저장, sandbox-squad-mock.js).
  // 화면 함수는 A()·LEAD() 로 지금 모드의 스쿼드를 본다.
  const MOCK = () => !!(SQ.alone && SQ.mock && SQ.mock.ready);
  const A = () => (MOCK() ? SQ.mock.ally : C.setup.ally);
  const LEAD = () => (MOCK() ? SQ.mock.leader : cur().leader);
  function commitAlly() { if (MOCK()) SQ.mock.save(); else { C.saveSetup(); pullFromSetup(); C.emit('squad'); } }

  function buildFromCurrent() {
    const ally = A(), lead = LEAD(), keys = Object.keys(ally).map(Number).sort((a, b) => a - b);
    if (!keys.length) { msg('스쿼드에 전투원이 없습니다.'); return null; }
    return { Region: REGION_DOMESTIC, LeaderSlot: ally[lead] ? lead + 1 : 0, PCs: keys.map((pos) => specToShare(ally[pos], pos)) };
  }
  function applyShare(share) { // 유니티 ShareCode_Apply: 현재 스쿼드를 코드대로 바꾼다(목업: 내 보유 여부 확인 없이 그대로)
    const ally = {};
    for (const p of share.PCs.slice().sort((a, b) => a.Slot - b.Slot)) { if (Object.keys(ally).length >= MEMBER_MAX) break; ally[p.Slot - 1] = shareToSpec(p); }
    C.setup.ally = ally; C.saveSetup();
    const sq = cur(); sq.ally = clone(ally); sq.leader = share.LeaderSlot && ally[share.LeaderSlot - 1] ? share.LeaderSlot - 1 : firstPos(ally);
    saveState(); C.emit('squad'); SQ.sel = -1;
    C.logLine('sys', `<b>편성 불러오기</b> ${state.cur + 1}번 스쿼드에 전투원 ${Object.keys(ally).length}명을 배치했습니다.`);
  }

  // ================================================================ 화면 (설계 1920×1080, 왼쪽 위 원점)
  const DW = 1920, DH = 1080;
  const SQ = { el: null, cv: null, ctx: null, k: 1, ox: 0, oy: 0, hits: [], sel: -1, menu: null, popup: null, toast: null, holders: {}, input: null, copied: null, running: false, last: 0 };
  const imgs = {};
  const img = (path) => PACKED.cached(imgs, path);
  const spr = (name) => img('ui/sprites/' + String(name).replace(/ /g, '_') + '.png');
  const tints = {};
  function tinted(name, color) {
    const key = name + '|' + color; if (tints[key] !== undefined) return tints[key];
    const im = spr(name); if (!im) return null;
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, cv.width, cv.height); g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0);
    tints[key] = cv; return cv;
  }
  // 9분할 스프라이트(원본 경계값: ui/sprites.json)
  function sprite(ctx, name, x, y, w, h, opt) {
    opt = opt || {}; const src = opt.tint ? tinted(name, opt.tint) : spr(name); if (!src) return false;
    const info = (C.SPRITES || {})[String(name).replace(/ /g, '_')], b = opt.slice === false || !info ? [0, 0, 0, 0] : info.b.map((v) => v * (opt.bs || 1));
    ctx.save(); if (opt.alpha !== undefined) ctx.globalAlpha = opt.alpha;
    if (opt.flipX) { ctx.translate(x + w, 0); ctx.scale(-1, 1); x = 0; }
    const [l, t, r, bt] = b, sw = src.width, sh = src.height, sb = info ? info.b : [0, 0, 0, 0];
    if (l || t || r || bt) {
      const [L0, T0, R0, B0] = sb, dw = w - l - r, dh = h - t - bt;
      // 가운데 폭·높이가 0인 그림(예: UI_Common_Button_01)은 NGUI 처럼 경계 한 줄을 늘려 채운다
      const cx0 = sw - L0 - R0 > 0 ? L0 : Math.min(L0, sw - 1), cw = Math.max(1, sw - L0 - R0), cy0 = sh - T0 - B0 > 0 ? T0 : Math.min(T0, sh - 1), ch = Math.max(1, sh - T0 - B0);
      const P = [[0, 0, L0, T0, x, y, l, t], [cx0, 0, cw, T0, x + l, y, dw, t], [sw - R0, 0, R0, T0, x + w - r, y, r, t], [0, cy0, L0, ch, x, y + t, l, dh], [cx0, cy0, cw, ch, x + l, y + t, dw, dh], [sw - R0, cy0, R0, ch, x + w - r, y + t, r, dh], [0, sh - B0, L0, B0, x, y + h - bt, l, bt], [cx0, sh - B0, cw, B0, x + l, y + h - bt, dw, bt], [sw - R0, sh - B0, R0, B0, x + w - r, y + h - bt, r, bt]];
      for (const p of P) if (p[2] > 0 && p[3] > 0 && p[6] > 0 && p[7] > 0) ctx.drawImage(src, p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
    } else ctx.drawImage(src, x, y, w, h);
    ctx.restore(); return true;
  }
  const FONT = (s, wt) => `${wt || 700} ${s}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
  function text(ctx, s, x, y, o) {
    o = o || {}; ctx.save(); ctx.font = FONT(o.size || 26, o.weight); ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.base || 'middle';
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    const lines = String(s).split('\n'), lh = (o.size || 26) * (o.lh || 1.3), y0 = y - (lines.length - 1) * lh / 2 * (o.base === 'top' ? 0 : 1);
    lines.forEach((ln, i) => { if (o.outline) { ctx.lineJoin = 'round'; ctx.lineWidth = o.outline; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(ln, x, y0 + i * lh); } ctx.fillStyle = o.color || '#fff'; ctx.fillText(ln, x, y0 + i * lh); });
    const w = Math.max(...lines.map((ln) => ctx.measureText(ln).width)); ctx.restore(); return w;
  }
  const rect = (ctx, x, y, w, h, color) => { ctx.save(); ctx.fillStyle = color; ctx.fillRect(x, y, w, h); ctx.restore(); };
  const hit = (x, y, w, h, fn, cursor) => SQ.hits.push({ x, y, w, h, fn, cursor: cursor || 'pointer' });
  const rgba = (c) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3]})`;
  // 유니티 공유 팝업 색 (Panel_SquadInfo.ShareCode.cs)
  const SHARE_DIM = rgba([0, 0, 0, 0.6]), SHARE_BG = rgba([0.08, 0.1, 0.13, 0.95]), SHARE_BTN = rgba([0.25, 0.27, 0.3, 0.95]), SHARE_GO = rgba([0.95, 0.72, 0.05, 1]), SHARE_INPUT_BG = rgba([0, 0, 0, 0.85]);
  function flatButton(ctx, cx, cy, w, h, label, color, fn) {
    rect(ctx, cx - w / 2, cy - h / 2, w, h, color);
    text(ctx, label, cx, cy, { size: 28, align: 'center', color: color === SHARE_GO ? '#000' : '#fff' });
    hit(cx - w / 2, cy - h / 2, w, h, fn);
  }
  function yellowButton(ctx, cx, cy, label, fn, scale) { // 프리셋 저장 버튼(UI_Common_Button_01) 복제와 같은 노란 버튼
    const s = scale || 0.66, w = 254 * s, h = 108 * s; // 프리셋 BtnSave: 254×108, 글자 36 검정, 공유 페이지는 0.66배(SHARE_BTN_SCALE)
    // 9분할 경계가 그림 폭과 같아 가운데가 0인 그림 → sprite() 가 경계 한 줄을 늘려 채운다(NGUI 와 같음). 경계 크기도 배율대로 줄인다
    if (!sprite(ctx, 'UI_Common_Button_01', cx - w / 2, cy - h / 2, w, h, { bs: s })) rect(ctx, cx - w / 2, cy - h / 2, w, h, SHARE_GO);
    text(ctx, label, cx, cy, { size: Math.round(36 * s), align: 'center', color: '#000' });
    hit(cx - w / 2, cy - h / 2, w, h, fn);
  }

  // ---- 3×3 배치 바닥 (칸 번호 1~9: 아래 줄 1·2·3, 왼쪽이 후열 / 오른쪽이 전열)
  function cellQuad(pos, menuOpen) {
    const r = Math.floor(pos / 3), c = pos % 3, ox = menuOpen ? -10 : 230;
    const yb = 790 - r * 178, yt = yb - 165, sk = 0.42; // 바닥이 뒤로 갈수록 오른쪽으로 기운다
    const xb = ox + 120 + c * 262 + r * 75, w = 240 - r * 12;
    return { pts: [[xb, yb], [xb + w, yb], [xb + w + (yb - yt) * sk, yt], [xb + (yb - yt) * sk, yt]], cx: xb + w / 2 + (yb - yt) * sk / 2, cy: (yb + yt) / 2, foot: yb - 40, r, c };
  }
  function drawFloor(ctx, menuOpen) {
    ctx.save(); ctx.strokeStyle = 'rgba(90,140,170,.18)'; ctx.lineWidth = 2;
    for (let i = -6; i < 16; i++) { ctx.beginPath(); ctx.moveTo(i * 160, DH); ctx.lineTo(i * 160 + 520, 0); ctx.stroke(); }
    for (let y = 150; y < DH; y += 178) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(DW, y); ctx.stroke(); }
    ctx.restore();
    for (let pos = 0; pos < 9; pos++) {
      const q = cellQuad(pos, menuOpen), sel = SQ.sel === pos || (MOCK() && SQ.mock.isTarget(pos)); // 코드 테스트: [이동] 중이면 옮길 수 있는 칸을 표시
      ctx.save(); ctx.beginPath(); q.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
      ctx.fillStyle = sel ? 'rgba(255,210,0,.22)' : 'rgba(40,60,90,.45)'; ctx.fill();
      ctx.lineWidth = sel ? 4 : 2; ctx.strokeStyle = sel ? '#ffd200' : 'rgba(110,160,200,.35)'; ctx.stroke(); ctx.restore();
      ctx.save(); ctx.font = 'italic 800 84px "Noto Sans KR", sans-serif'; ctx.fillStyle = 'rgba(120,150,200,.22)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(pos + 1), q.cx - 50, q.cy + 20); ctx.restore();
      const xs = q.pts.map((p) => p[0]); hit(Math.min(...xs), q.pts[2][1], Math.max(...xs) - Math.min(...xs), q.pts[0][1] - q.pts[2][1], () => onCell(pos));
    }
  }
  function onCell(pos) {
    if (MOCK()) { SQ.mock.onCell(pos); return; } // 코드 테스트: 유니티처럼 전투원 메뉴·전투원 선택 창
    // V1.53: 전투 시뮬레이션도 같은 전투원 메뉴(해제·변경·이동)·전투원 선택 창으로 배치한다. 누른 전투원은 [리더 지정]용으로 골라 둔다
    if (SQ.mock && SQ.mock.lay) { const was = SQ.mock.moveFrom >= 0; SQ.mock.onCell(pos); SQ.sel = !was && C.setup.ally[pos] ? pos : -1; return; }
    const ally = C.setup.ally;
    if (SQ.sel < 0) { if (ally[pos]) SQ.sel = pos; else msg('빈 칸입니다.\n배치 창에서 전투원을 고르면 여기에 표시됩니다.'); return; }
    if (SQ.sel === pos) { SQ.sel = -1; return; }
    const from = SQ.sel, a = ally[from], b = ally[pos]; // 옮기기 / 맞바꾸기
    ally[pos] = a; if (b) ally[from] = b; else delete ally[from];
    const sq = cur(); if (sq.leader === from) sq.leader = pos; else if (sq.leader === pos && b) sq.leader = from;
    SQ.sel = -1; C.saveSetup(); pullFromSetup(); C.emit('squad');
  }
  function drawMembers(ctx, now, dt, menuOpen) {
    const ally = A(), items = [], list = [];
    for (let pos = 0; pos < 9; pos++) {
      const s = ally[pos]; if (!s) continue;
      const h = SQ.holders[pos] && SQ.holders[pos].key === s.key ? SQ.holders[pos] : (SQ.holders[pos] = { type: 'CHARACTER', key: s.key, team: 1 });
      list.push({ pos, h, s });
      const rig = window.SDL && SDL.ok ? SDL.rigOf(h) : null;
      if (rig && !SDL.failed[rig] && SDL.ready(rig)) items.push({ holder: h, key: rig, anim: 'idle', h: 118, flip: C.optOn('sd', 'flipAlly') }); // 전투 화면과 같은 방향
    }
    if (items.length && window.SDL) SDL.renderFrame(items, dt);
    list.sort((a, b) => Math.floor(b.pos / 3) - Math.floor(a.pos / 3));
    for (const { pos, h, s } of list) {
      const q = cellQuad(pos, menuOpen), k = 1.25;
      const drawn = window.SDL && SDL.drawTo(ctx, h, q.cx, q.foot + 30, k, 1);
      if (!drawn) { const face = img('ui/tbar/' + ((C.ICONS.pcTbar || {})[s.key] || 'x') + '.png'); if (face) ctx.drawImage(face, q.cx - 60, q.foot - 150, 120, 120); else text(ctx, C.pcName(s.key), q.cx, q.foot - 60, { size: 24, align: 'center', outline: 4 }); }
      if (LEAD() === pos) { // 리더 깃발
        const fx = q.cx + 82, fy = q.foot - 34; // 원작처럼 발밑 오른쪽에 노란 깃발 + 리더
        sprite(ctx, 'Icon_leader', fx - 22, fy - 22, 44, 44, { slice: false, tint: '#f7c105' });
        text(ctx, '리더', fx + 24, fy + 2, { size: 20, color: '#f7c105', outline: 4 });
      }
      text(ctx, `Lv.${s.level}`, q.cx, q.foot + 18, { size: 22, align: 'center', color: '#ffd200', outline: 4 });
    }
  }
  // ---- 왼쪽 위: 뒤로 · 스쿼드 이름 · 인원 · 자원 (유니티 배치값)
  function drawTopLeft(ctx) {
    if (!(SQ.alone && !SQ.onBack)) { // V1.57: 코드 테스트 페이지는 돌아갈 곳이 없어 뒤로 단추를 숨긴다
    sprite(ctx, 'back_Btn', 19, 19, 102, 102, { slice: false }) || rect(ctx, 19, 19, 102, 102, 'rgba(0,0,0,.5)');
    sprite(ctx, 'back_arrow', 44, 34, 25, 38, { slice: false });
    hit(19, 19, 102, 102, () => { if (SQ.alone) { if (SQ.onBack) SQ.onBack(); } else WM.hide(WM.wins.squad); }); // 코드 테스트 모드면 대문으로
    }
    ctx.save(); ctx.fillStyle = 'rgba(8,12,18,.75)'; ctx.beginPath(); ctx.moveTo(150, 22); ctx.lineTo(312, 22); ctx.lineTo(312, 86); ctx.lineTo(118, 86); ctx.closePath(); ctx.fill(); ctx.restore();
    text(ctx, '편성', 232, 54, { size: 34, align: 'center', color: '#c9d3df' });
    // 스쿼드 이름 + 이름 바꾸기 아이콘, 좌우 화살표로 스쿼드 바꾸기
    const name = MOCK() ? SQ.mock.name : cur().name, nw = text(ctx, name, 340, 52, { size: 52 });
    sprite(ctx, 'UI_Icon_SquadPreset_NameIcon', 352 + nw, 26, 45, 52, { slice: false });
    const ax = 420 + nw;
    const arrow = (x, dir) => { rect(ctx, x, 28, 50, 50, 'rgba(8,12,18,.6)'); text(ctx, dir < 0 ? '◀' : '▶', x + 25, 53, { size: 26, align: 'center', color: '#c9d3df' }); hit(x, 28, 50, 50, () => switchSquad((state.cur + dir + SQUAD_MAX) % SQUAD_MAX)); };
    if (!MOCK()) { arrow(ax, -1); arrow(ax + 62, 1); } // 코드 테스트는 스쿼드 하나만
    // 인원 / 자원: 유니티 GetRequireResource(출격 자원 표 × (1 - 코어 링크·풀링크·호감도 비용 감소), 올림)
    const n = Object.keys(A()).length, cost = SQ.cost ? SQ.cost(Object.values(A())) : null;
    rect(ctx, 320, 98, 440, 44, 'rgba(8,12,18,.6)');
    sprite(ctx, 'UI_Icon_SquadPreset_Squad_1', 328, 104, 32, 32, { slice: false, tint: '#f7c105' });
    text(ctx, `${n} / ${MEMBER_MAX}`, 364, 121, { size: 28, color: '#f7c105' });
    const res = [['UI_Icon_Gear', '#f7c105', 470], ['UI_Icon_Nutrient', '#89f41e', 570], ['UI_Icon_Power', '#1ac7f7', 670]];
    res.forEach(([sp, col, x], i) => { sprite(ctx, sp, x, 106, 26, 28, { slice: false, tint: col }); text(ctx, cost ? cost[i].toLocaleString('en-US') : '-', x + 34, 121, { size: 28, color: '#dfe7f0' }); });
    if (MOCK()) return; // 리더 지정·배치 해제는 전투 시뮬레이션용(코드 테스트는 유니티처럼 전투원을 눌러 메뉴로)
    // 리더 지정 (고른 전투원을 리더로)
    const can = SQ.sel >= 0 && C.setup.ally[SQ.sel];
    ctx.save(); ctx.globalAlpha = can ? 1 : 0.45; ctx.strokeStyle = 'rgba(200,210,220,.7)'; ctx.lineWidth = 2; ctx.strokeRect(24, 200, 196, 60); ctx.restore();
    sprite(ctx, 'Icon_leader', 44, 212, 36, 36, { slice: false, alpha: can ? 1 : 0.45 });
    text(ctx, '리더 지정', 92, 230, { size: 26, alpha: can ? 1 : 0.45 });
    hit(24, 200, 196, 60, () => { if (!(SQ.sel >= 0 && C.setup.ally[SQ.sel])) { msg('리더로 정할 전투원을 먼저 누르세요.'); return; } cur().leader = SQ.sel; SQ.sel = -1; saveState(); });
    // 배치 해제 (고른 전투원을 스쿼드에서 뺀다)
    ctx.save(); ctx.globalAlpha = can ? 1 : 0.45; ctx.strokeStyle = 'rgba(200,210,220,.7)'; ctx.lineWidth = 2; ctx.strokeRect(24, 272, 196, 60); ctx.restore();
    sprite(ctx, 'UI_Icon_SquadPreset_Trashcan', 44, 282, 34, 40, { slice: false, alpha: can ? 1 : 0.45 });
    text(ctx, '배치 해제', 92, 302, { size: 26, alpha: can ? 1 : 0.45 });
    hit(24, 272, 196, 60, () => { if (!(SQ.sel >= 0 && C.setup.ally[SQ.sel])) { msg('해제할 전투원을 먼저 누르세요.'); return; } delete C.setup.ally[SQ.sel]; SQ.sel = -1; C.saveSetup(); pullFromSetup(); C.emit('squad'); });
  }
  // ---- 오른쪽 위: SQUAD / PRESET / 공유 (유니티 BtnListOn · BtnPresetOn · BtnShareOn = PRESET 아래 106)
  function drawTopRight(ctx) {
    const iconBtn = (sp, cx, cy, w, h, label, fn, alt) => {
      if (!sp || !sprite(ctx, sp, cx - w / 2, cy - h / 2, w, h, { slice: false })) text(ctx, alt || '', cx, cy, { size: 30, align: 'center', outline: 5 });
      text(ctx, label, cx, cy + h / 2 + 22, { size: 22, align: 'center', color: '#dfe7f0' });
      hit(cx - 50, cy - h / 2 - 6, 100, h + 50, fn);
    };
    if (MOCK()) { iconBtn(null, 1865, 49, 70, 70, 'SHARE', () => (SQ.menu === 'share' ? (SQ.menu = null) : openMenu('share')), '공유'); return; } // 코드 테스트: SQUAD·PRESET 없이 공유만(맨 위 자리)
    iconBtn('UI_Icon_SquadPreset_Squad_1', 1865, 49, 61, 64, 'SQUAD', () => openMenu('squad'));
    iconBtn('UI_Icon_SquadPreset_Preset_1', 1865, 156, 70, 70, 'PRESET', () => openMenu('preset'));
    iconBtn(null, 1865, 262, 70, 70, 'SHARE', () => (SQ.menu === 'share' ? (SQ.menu = null) : openMenu('share')), '공유'); // 원작 아틀라스에 공유 아이콘이 없어 유니티도 "공유" 글자
  }
  function openMenu(page) { SQ.menu = page; SQ.sel = -1; if (SQ.mock) SQ.mock.closeAll(); }

  // ---- 오른쪽 메뉴 패널 (프리셋 페이지 틀: 왼쪽 탭 줄 + 제목 + 카드)
  const PX = 944;
  function drawMenu(ctx) {
    if (!SQ.menu) return;
    hit(0, 0, PX, DH, () => { SQ.menu = null; }, 'default'); // 바깥을 누르면 닫기(BtnSquadMenuClose)
    rect(ctx, 0, 0, PX, DH, 'rgba(0,0,0,.45)');
    const bg = spr('UI_WolrdMap_resourcesfind_Map_BG');
    if (bg) { ctx.save(); ctx.globalAlpha = 0.9; ctx.drawImage(bg, PX + 150, 0, DW - PX - 150, DH); ctx.restore(); } else rect(ctx, PX + 150, 0, DW - PX - 150, DH, '#17212d');
    rect(ctx, PX + 150, 0, DW - PX - 150, DH, 'rgba(18,27,38,.72)');
    rect(ctx, PX, 0, 150, DH, '#121a24');
    hit(PX, 0, DW - PX, DH, () => {}, 'default');
    // 왼쪽 탭 줄: SQUAD / PRESET / 공유(PRESET 아래 140) / 휴지통
    const tab = (y, sp, id, alt) => { const on = SQ.menu === id; if (sp) sprite(ctx, sp, PX + 25, y - 50, 100, 100, { slice: false, alpha: on ? 1 : 0.55 }); else text(ctx, alt, PX + 75, y, { size: 30, align: 'center', color: on ? '#fff' : 'rgb(158,168,178)', outline: 5 }); hit(PX + 10, y - 60, 130, 120, () => openMenu(id)); };
    if (MOCK()) tab(80, null, 'share', '공유'); // 코드 테스트: SQUAD·PRESET·휴지통 없음
    else {
      tab(80, 'UI_Icon_SquadPreset_Squad_2', 'squad'); tab(220, 'UI_Icon_SquadPreset_Preset_1', 'preset'); tab(360, null, 'share', '공유');
      sprite(ctx, 'UI_Icon_SquadPreset_Trashcan', PX + 40, 960, 70, 74, { slice: false, alpha: 0.6 });
    }
    // 제목 + 아래 장식
    const title = { squad: '스쿼드', preset: '프리셋', share: '공유' }[SQ.menu];
    rect(ctx, PX + 152, 40, DW - PX - 152, 90, 'rgba(40,90,120,.25)');
    sprite(ctx, 'UI_Common_Deco_02', PX + 640, 40, 352, 90, { slice: false, alpha: 0.2 });
    text(ctx, title, PX + 196, 88, { size: 60 });
    if (SQ.menu === 'share') drawSharePage(ctx);
    else if (SQ.menu === 'squad') drawSquadPage(ctx);
    else text(ctx, '실제 게임에서는 이곳에서 스쿼드 프리셋을 저장하고 불러옵니다.', PX + 570, 540, { size: 28, align: 'center', color: 'rgba(220,228,236,.7)' });
  }
  function card(ctx, y, idx, deco, name, opt) { // 프리셋 칸 프리팹(UISquadPreset) 틀
    const x = PX + 162, w = 800, h = 232;
    if (!sprite(ctx, 'UI_Icon_SquadPreset_Frame', x, y, w, h, { tint: opt && opt.on ? 'rgb(90,135,133)' : 'rgb(84,83,83)' })) { rect(ctx, x, y, w, h, 'rgba(84,83,83,.6)'); }
    sprite(ctx, 'UI_Icon_SquadPreset_Deco_1', x - 4, y - 4, 44, 44, { slice: false });
    text(ctx, deco, x + 50, y + 120, { size: 20, align: 'center', color: '#dfe7f0' });
    text(ctx, String(idx), x + 50, y + 156, { size: 34, align: 'center' });
    text(ctx, name, x + 90, y + 32, { size: 30 });
    return { x, y, w, h };
  }
  function drawSharePage(ctx) {
    const cards = [
      { title: '공유 코드', desc: '편성을 코드로 만들어\n다른 지휘관과 주고받습니다.', btns: [['코드 생성', shareGenerate], ['코드 입력', () => openInput()]] },
      { title: '스쿼드 복사', desc: '지금 스쿼드를 기억해 두었다가\n다른 스쿼드에 붙여 넣습니다.', btns: [['복사', shareCopy], ['붙여넣기', sharePaste]] }, // V1.53 되살림
      { title: '링크 공유', desc: '링크 공유는\n준비 중입니다.', btns: [['링크', () => msg('링크 공유는 준비 중입니다.')]] },
    ];
    cards.forEach((cd, i) => {
      const b = card(ctx, 170 + i * 240, i + 1, 'Share', cd.title);
      text(ctx, cd.desc, b.x + 120, b.y + 128, { size: 26, color: 'rgb(209,219,230)', lh: 1.45 });
      const n = cd.btns.length;
      cd.btns.forEach(([label, fn], j) => yellowButton(ctx, b.x + 690, n === 1 ? b.y + 128 : b.y + 88 + j * 82, label, fn));
    });
  }
  function drawSquadPage(ctx) {
    state.squads.forEach((sq, i) => {
      const ally = i === state.cur ? C.setup.ally : sq.ally, b = card(ctx, 170 + i * 220, i + 1, 'Squad', sq.name, { on: i === state.cur });
      const keys = Object.keys(ally).map(Number).sort((a, c) => a - c);
      for (let j = 0; j < MEMBER_MAX; j++) {
        const fx = b.x + 120 + j * 120, fy = b.y + 70;
        sprite(ctx, 'UI_Common_Frame_04', fx, fy, 100, 100) || rect(ctx, fx, fy, 100, 100, 'rgba(0,0,0,.5)');
        const s = ally[keys[j]]; if (!s) continue;
        const face = img('ui/tbar/' + ((C.ICONS.pcTbar || {})[s.key] || 'x') + '.png'); if (face) ctx.drawImage(face, fx + 4, fy + 4, 92, 92);
        text(ctx, 'Lv.' + s.level, fx + 96, fy + 86, { size: 20, align: 'right', color: '#fff', outline: 4 });
      }
      if (i === state.cur) text(ctx, '현재', b.x + 760, b.y + 120, { size: 26, align: 'right', color: '#ffd200' });
      hit(b.x, b.y, b.w, b.h - 20, () => { if (i !== state.cur) switchSquad(i); });
    });
  }

  // ---- 메뉴 동작 (유니티 ShareCode_Copy / Paste / Generate)
  function shareCopy() { const s = buildFromCurrent(); if (!s) return; SQ.copied = s; msg(MOCK() ? `현재 스쿼드 세팅(전투원 ${s.PCs.length}명)을 복사했습니다.\n편성을 바꾼 뒤 [공유] → [붙여넣기]를 누르세요.` : `현재 스쿼드 세팅(전투원 ${s.PCs.length}명)을 복사했습니다.\n다른 스쿼드로 바꾼 뒤 [공유] → [붙여넣기]를 누르세요.`); } // 코드 테스트는 스쿼드가 하나뿐
  function sharePaste() { if (!SQ.copied) { msg('복사한 스쿼드 세팅이 없습니다.\n먼저 [공유] → [복사]를 눌러 주세요.'); return; } openApply(SQ.copied); }
  function shareGenerate() {
    const s = buildFromCurrent(); if (!s) return;
    const code = encodeShare(s);
    try { navigator.clipboard && navigator.clipboard.writeText(code).catch(() => {}); } catch (e) { /* 클립보드 불가 */ }
    SQ.popup = { kind: 'code', code, count: s.PCs.length };
  }
  const codeLines = (code, per) => { per = per || 40; const out = []; for (let i = 0; i < code.length; i += per) out.push(code.slice(i, i + per)); return out.join('\n'); };
  function msg(t) { SQ.toast = { text: t }; }
  // [붙여넣기]: 예전과 같이 클립보드를 읽고(못 읽으면 이 화면에서 마지막으로 복사한 코드), 넣을 글이 비어 있으면 그 자리에서 알린다.
  // 입력 칸이 비어 있는 동안 [확인]은 회색으로 막혀 있으므로(V1.54) "비어 있음" 알림은 여기서 띄운다
  async function pasteCode() {
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch (e) { t = SQ.lastCode || ''; if (!t) { msg('클립보드를 읽을 수 없습니다.\n입력 칸에 직접 붙여 넣어 주세요.'); return; } }
    if (SQ.input) SQ.input.value = t || '';
    if (!(t || '').trim()) msg('클립보드가 비어 있습니다.');
  }
  function openInput(prefill) { SQ.popup = { kind: 'input' }; ensureInput(prefill || ''); }
  function openApply(share) { if (SQ.mock) SQ.mock.openApply(share); else SQ.popup = { kind: 'apply', share }; } // 편성 불러오기 상세 창(UIShareDetailPopup)은 sandbox-squad-mock.js

  // ---- 팝업 (유니티 ShareCode_ShowCodePopup / OpenInput: 1120×520)
  function drawPopup(ctx) {
    const P = SQ.popup;
    if (!P) { removeInput(); return; }
    if (P.kind === 'detail') { removeInput(); SQ.mock.drawDetail(ctx, P); return; } // 편성 불러오기 상세 창(자기 어둡게 깔기 포함)
    rect(ctx, 0, 0, DW, DH, SHARE_DIM); hit(0, 0, DW, DH, () => {}, 'default');
    const W = 1120, H = 520, x = (DW - W) / 2, y = (DH - H) / 2, cx = DW / 2, cy = DH / 2;
    if (P.kind === 'code') {
      removeInput();
      rect(ctx, x, y, W, H, SHARE_BG);
      text(ctx, '코드가 생성되었습니다', cx, cy - H / 2 + 50, { size: 36, align: 'center' });
      text(ctx, `전투원 ${P.count}명 · 클립보드에 복사됨`, cx, cy - H / 2 + 95, { size: 26, align: 'center', alpha: 0.7 });
      rect(ctx, x + 40, cy + 5 - 125, W - 80, 250, SHARE_INPUT_BG);
      text(ctx, codeLines(P.code), cx, cy + 5, { size: 32, align: 'center', color: SHARE_GO, lh: 1.35 });
      flatButton(ctx, cx - 130, cy + H / 2 - 60, 220, 70, '복사', SHARE_GO, () => { try { navigator.clipboard && navigator.clipboard.writeText(P.code).catch(() => {}); } catch (e) { /* 무시 */ } SQ.lastCode = P.code; SQ.popup = null; msg('코드를 복사했습니다.'); });
      flatButton(ctx, cx + 130, cy + H / 2 - 60, 220, 70, '닫기', SHARE_BTN, () => { SQ.popup = null; });
      SQ.lastCode = P.code;
    } else if (P.kind === 'input') {
      rect(ctx, x, y, W, H, SHARE_BG);
      text(ctx, '코드를 입력하세요', cx, cy - H / 2 + 50, { size: 36, align: 'center' });
      rect(ctx, x + 40, cy + 15 - 125, W - 80, 250, SHARE_INPUT_BG);
      const v = SQ.input ? SQ.input.value.trim() : '';
      if (!v) text(ctx, '공유 코드를 붙여넣으세요', cx, cy + 15, { size: 32, align: 'center', alpha: 0.45 });
      else text(ctx, codeLines(v), cx, cy + 15, { size: 32, align: 'center', lh: 1.35 });
      placeInput(x + 40, cy + 15 - 125, W - 80, 250);
      flatButton(ctx, cx - 260, cy + H / 2 - 60, 220, 70, '붙여넣기', SHARE_BTN, pasteCode);
      if (!v) { rect(ctx, cx - 110, cy + H / 2 - 95, 220, 70, 'rgba(120,120,120,0.55)'); text(ctx, '확인', cx, cy + H / 2 - 60, { size: 28, align: 'center', color: 'rgba(255,255,255,0.45)' }); } // 입력 칸이 비어 있으면 [확인]을 막는다(회색, 눌러도 반응 없음)
      else flatButton(ctx, cx, cy + H / 2 - 60, 220, 70, '확인', SHARE_GO, async () => { const r = await decodeShare(SQ.input ? SQ.input.value : ''); if (!r.share) { msg(r.error); return; } openApply(r.share); }); // 오류면 팝업은 그대로 두고 다시 입력
      flatButton(ctx, cx + 260, cy + H / 2 - 60, 220, 70, '취소', SHARE_BTN, () => { SQ.popup = null; });
    } else if (P.kind === 'apply') { // 코드 적용 확인 (예전 요약 창: 목업 모듈이 없을 때만) (유니티: 게임의 프리셋 상세 창을 빌려 보여 준다. 목업은 요약 목록)
      removeInput();
      const W2 = 1240, H2 = 760, x2 = (DW - W2) / 2, y2 = (DH - H2) / 2;
      rect(ctx, x2, y2, W2, H2, SHARE_BG);
      text(ctx, '편성 불러오기', x2 + 50, y2 + 60, { size: 48 });
      const s = P.share, lead = s.PCs.find((p) => p.Slot === s.LeaderSlot);
      const region = ['한국', '일본', '글로벌'][s.Region] || '알 수 없음';
      text(ctx, `지역 ${region}${s.Region !== REGION_DOMESTIC ? ' (다른 지역)' : ''}   ·   리더 ${lead ? `${lead.Slot}번 칸 ${C.pcName(lead.CharKey)}` : '없음'}   ·   전투원 ${s.PCs.length}명`, x2 + 50, y2 + 120, { size: 26, color: 'rgb(217,224,235)' });
      // 3×3 미니 배치 + 전투원 줄
      for (let i = 0; i < 9; i++) { const gx = x2 + 60 + (i % 3) * 64, gy = y2 + 330 - Math.floor(i / 3) * 64, p = s.PCs.find((q) => q.Slot === i + 1); rect(ctx, gx, gy, 58, 58, p ? 'rgba(255,210,0,.35)' : 'rgba(255,255,255,.08)'); text(ctx, String(i + 1), gx + 29, gy + 29, { size: 22, align: 'center', alpha: 0.6 }); }
      s.PCs.slice().sort((a, b) => a.Slot - b.Slot).forEach((p, i) => {
        const ry = y2 + 175 + i * 84, rx = x2 + 300;
        rect(ctx, rx, ry, W2 - 350, 78, 'rgba(255,255,255,.05)');
        const face = img('ui/tbar/' + ((C.ICONS.pcTbar || {})[p.CharKey] || 'x') + '.png'); if (face) ctx.drawImage(face, rx + 6, ry + 6, 66, 66);
        text(ctx, `${p.Slot}번 칸  ${C.pcName(p.CharKey)}${p.Slot === s.LeaderSlot ? '  ★리더' : ''}`, rx + 96, ry + 24, { size: 26 });
        const ench = p.Enchant.some((v) => v) ? '강화 ' + ['공격', '방어', '체력', '적중', '회피', '치명'].map((n, k) => (p.Enchant[k] ? `${n}+${p.Enchant[k]}` : '')).filter(Boolean).join(' · ') : '강화 없음';
        text(ctx, `${p.Grade || '-'}등급 · 레벨 ${p.Level} · 장비 ${p.Items.length}개 · ${ench}`, rx + 96, ry + 56, { size: 20, color: 'rgb(200,210,222)' });
        if (i >= MEMBER_MAX) text(ctx, '최대 5명이라 빠짐', rx + W2 - 370, ry + 42, { size: 20, align: 'right', color: '#ff6b5a' });
      });
      text(ctx, '실제 게임에서는 보유한 전투원과 장비만 적용됩니다.', DW / 2, y2 + H2 - 135, { size: 22, align: 'center', color: 'rgb(204,214,224)' });
      yellowButton(ctx, DW / 2 - 180, y2 + H2 - 65, '취소', () => { SQ.popup = null; }, 0.9);
      yellowButton(ctx, DW / 2 + 180, y2 + H2 - 65, '적용', () => { SQ.popup = null; applyShare(s); msg(`${state.cur + 1}번 스쿼드에 편성을 불러왔습니다.`); }, 0.9);
    }
  }
  function drawToast(ctx) { // 유니티 ShowMessageBox 대신 쓰는 알림 창
    const t = SQ.toast; if (!t) return;
    rect(ctx, 0, 0, DW, DH, 'rgba(0,0,0,.35)'); hit(0, 0, DW, DH, () => {}, 'default');
    const n = String(t.text).split('\n').length, lh = 28 * 1.45; // 줄 수만큼 창을 늘린다(메시지 상자가 글 길이에 맞춰 커지는 것과 같이)
    const W = 820, H = Math.max(300, Math.round(n * lh + 190)), x = (DW - W) / 2, y = (DH - H) / 2;
    sprite(ctx, 'UI_Popup_BG_01', x, y, W, H) || rect(ctx, x, y, W, H, SHARE_BG);
    text(ctx, t.text, DW / 2, y + 40 + (H - 124 - 40) / 2, { size: 28, align: 'center', lh: 1.45 });
    yellowButton(ctx, DW / 2, y + H - 62, '확인', () => { SQ.toast = null; }, 0.7);
  }

  // ---- 입력 칸(진짜 글 입력: 붙여 넣기·지우기). 글자는 캔버스가 줄을 나눠 그리고 입력 칸 자체는 투명
  function ensureInput(v) {
    if (!SQ.input) {
      const ta = document.createElement('textarea'); ta.spellcheck = false; ta.setAttribute('aria-label', '공유 코드 입력');
      ta.style.cssText = 'position:absolute;background:transparent;color:transparent;caret-color:#ffd200;border:0;outline:0;resize:none;font:32px monospace;z-index:2';
      SQ.el.appendChild(ta); SQ.input = ta;
    }
    SQ.input.value = v; setTimeout(() => SQ.input && SQ.input.focus(), 0);
  }
  function placeInput(x, y, w, h) { const ta = SQ.input; if (!ta) return; ta.style.left = (SQ.ox + x * SQ.k) + 'px'; ta.style.top = (SQ.oy + y * SQ.k) + 'px'; ta.style.width = (w * SQ.k) + 'px'; ta.style.height = (h * SQ.k) + 'px'; }
  function removeInput() { if (SQ.input) { SQ.input.remove(); SQ.input = null; } }

  // ---- 그리기 루프
  function frame(now) {
    if (!SQ.running) return;
    requestAnimationFrame(frame);
    draw(now);
  }
  function draw(now) {
    const win = WM.wins.squad; if (SQ.alone ? !SQ.el.offsetParent : (!win || win.hidden || win.min || !SQ.cv.isConnected)) { removeInput(); return; }
    const dt = Math.min(0.1, (now - (SQ.last || now)) / 1000); SQ.last = now;
    const host = SQ.el, bw = host.clientWidth, bh = host.clientHeight, dpr = window.devicePixelRatio || 1;
    if (SQ.cv.width !== Math.round(bw * dpr) || SQ.cv.height !== Math.round(bh * dpr)) { SQ.cv.width = Math.round(bw * dpr); SQ.cv.height = Math.round(bh * dpr); SQ.cv.style.width = bw + 'px'; SQ.cv.style.height = bh + 'px'; }
    SQ.k = Math.min(bw / DW, bh / DH); SQ.ox = (bw - DW * SQ.k) / 2; SQ.oy = (bh - DH * SQ.k) / 2;
    const ctx = SQ.ctx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#05080c'; ctx.fillRect(0, 0, SQ.cv.width, SQ.cv.height);
    ctx.setTransform(SQ.k * dpr, 0, 0, SQ.k * dpr, SQ.ox * dpr, SQ.oy * dpr);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, DW, DH); ctx.clip();
    SQ.hits = [];
    const g = ctx.createLinearGradient(0, 0, 0, DH); g.addColorStop(0, '#1d2a38'); g.addColorStop(1, '#0d141c'); ctx.fillStyle = g; ctx.fillRect(0, 0, DW, DH);
    const menuOpen = !!SQ.menu;
    drawFloor(ctx, menuOpen); drawMembers(ctx, now, dt, menuOpen); drawTopLeft(ctx);
    if (!menuOpen) drawTopRight(ctx);
    text(ctx, '체험판 · 실제 계정의 스쿼드는 바뀌지 않습니다', 24, DH - 30, { size: 20, alpha: 0.4 });
    if (MOCK() && !menuOpen) SQ.mock.drawExamples(ctx); // 테스트용 코드 예시 버튼(V1.53, 유니티에 없음)
    if (SQ.mock) SQ.mock.drawCharMenu(ctx); // 전투원을 누르면 뜨는 메뉴(UISquadInfoCreatureSelect), 전투 시뮬레이션도 같음(V1.53)
    drawMenu(ctx);
    if (SQ.mock) SQ.mock.drawInven(ctx); // 전투원 선택 창(Panel_AndroidInventory)
    drawPopup(ctx); drawToast(ctx);
    if (SQ.input) SQ.input.style.pointerEvents = SQ.toast ? 'none' : ''; // 알림이 떠 있으면 투명 입력 칸이 알림 버튼의 클릭을 가로채지 않게 한다
    ctx.restore();
  }
  function pointer(ev) { const r = SQ.cv.getBoundingClientRect(), sx = r.width / (SQ.cv.width / (window.devicePixelRatio || 1)); return { x: ((ev.clientX - r.left) / sx - SQ.ox) / SQ.k, y: ((ev.clientY - r.top) / sx - SQ.oy) / SQ.k }; }
  const topHit = (p) => { for (let i = SQ.hits.length - 1; i >= 0; i--) { const h = SQ.hits[i]; if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h; } return null; };

  SQ.mount = function (el) {
    SQ.el = el; el.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#05080c';
    SQ.cv = document.createElement('canvas'); SQ.cv.style.display = 'block'; el.appendChild(SQ.cv); SQ.ctx = SQ.cv.getContext('2d');
    SQ.cv.addEventListener('click', (ev) => { draw(performance.now()); const h = topHit(pointer(ev)); if (h && h.fn) h.fn(); draw(performance.now()); }); // 화면이 쉬고 있었어도(창이 가려져 그리기가 늦어짐) 지금 모습 기준으로 누른 곳을 찾는다
    SQ.cv.addEventListener('mousemove', (ev) => { const h = topHit(pointer(ev)); SQ.cv.style.cursor = h ? h.cursor : 'default'; });
    loadState();
    C.on('setup', () => { if (state) pullFromSetup(); });
    SQ.running = true; requestAnimationFrame(frame);
  };
  SQ.open = () => { if (window.WM && WM.wins.squad) WM.show('squad'); };
  // 코드 테스트 모드(V1.50): 편성 화면을 창에서 꺼내 전체 화면 칸으로 옮긴다. 뒤로 가기는 onBack(대문)으로.
  SQ.standalone = function (host, onBack) {
    if (!SQ.el) return;
    if (!SQ.home) SQ.home = SQ.el.parentElement;
    SQ.alone = true; SQ.onBack = onBack; SQ.menu = null; SQ.popup = null; SQ.toast = null; SQ.sel = -1;
    if (SQ.mock) SQ.mock.init();
    host.appendChild(SQ.el); SQ.redraw();
  };
  // ESC(V1.54): 맨 위에 떠 있는 것부터 하나씩 닫는다. 닫은 게 있으면 true(없으면 부르는 쪽이 창을 닫거나 대문으로 간다)
  SQ.escape = function () {
    const M = SQ.mock, P = SQ.popup, done = () => { SQ.redraw(); return true; };
    if (SQ.toast) { SQ.toast = null; return done(); } // 알림: [확인]과 같다
    if (P) { if (P.kind === 'detail' && (P.tip || P.card)) { P.tip = null; P.card = null; } else SQ.popup = null; return done(); } // 코드 창·입력 창·불러오기 창: [닫기]/[취소]와 같다
    if (M && M.inv) { if (M.sortOpen) M.sortOpen = false; else M.inv = null; return done(); } // 전투원 선택 창(정렬 목록부터)
    if (M && (M.cmenu || M.moveFrom >= 0)) { M.cmenu = null; M.moveFrom = -1; return done(); } // 전투원 메뉴·자리 옮기기
    if (SQ.menu) { SQ.menu = null; return done(); } // 공유·스쿼드 메뉴
    return false;
  };
  SQ.dock = function () { // 원래 창으로 되돌림
    if (!SQ.el || !SQ.alone) return;
    SQ.alone = false; SQ.onBack = null; SQ.popup = null; SQ.toast = null; removeInput();
    if (SQ.home) SQ.home.appendChild(SQ.el);
  };
  // 확인용(브라우저 시험): 코드 만들기·읽기·화면 상태
  SQ.encode = encodeShare; SQ.decode = decodeShare; SQ.build = buildFromCurrent; SQ.apply = applyShare; SQ.state = () => state; SQ.redraw = () => draw(performance.now()); SQ.pointer = pointer; SQ.cellCenter = (pos) => { const q = cellQuad(pos, !!SQ.menu); return [q.cx, q.cy]; }; SQ.click = (x, y) => { draw(performance.now()); const h = topHit({ x, y }); if (h && h.fn) h.fn(); draw(performance.now()); return !!h; };
  // 코드 테스트 목업 모듈(sandbox-squad-mock.js)이 쓰는 그리기 도구·공유 코드 변환
  SQ._ = { DW, DH, img, spr, sprite, text, rect, hit, msg, cellQuad, yellowButton, flatButton, removeInput, firstPos, clone, specToShare, shareToSpec, skillSlotTypes, favorMaxPoint, ENCH, MEMBER_MAX, A, LEAD, MOCK, commitAlly, applyShare, buildFromCurrent, cur, saveState, SHARE_BG, SHARE_GO, SHARE_BTN, REGION_DOMESTIC };
  window.SQUAD = SQ;
})();
