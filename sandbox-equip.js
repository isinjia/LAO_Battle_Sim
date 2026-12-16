// 장비 도감 목업(V1.54): 유니티 전투원 도감 화면(Panel_CharacterBook)의 "장비" 탭과 장비 정보 창 덧붙임(UIEquipBook.cs)을 옮긴 화면.
//  좌표는 1920×1080 화면 픽셀(왼쪽 위 원점, 아래로 +y). 프리팹 기준점 값을 1920×1080 에 넣어 계산한 값이다.
//  목록: 칩·OS·보조장비 가운데 강화 재료 전용 모듈이 아니고 얻을 곳이 있는 장비(자기 또는 승급 전 단계에 승급 말고 획득처가 있음).
//   유니티처럼 모두 "획득함"으로 그린다(서버에 장비 획득 기록이 없어 회색 칸은 쓰이지 않음).
//  획득하는 곳 글은 tools/export_equip_book.py 가 유니티와 같은 규칙으로 미리 만든 ui/equip_book.json 을 쓴다.
//  목업 계정의 진행도: 본편·외부 통신·일일 훈련·전술 훈련실은 갈 수 있음(링크), 이벤트는 열린 것 없음(회색), 상자는 가진 것 없음(주황).
(function () {
  'use strict';
  const C = window.CORE, L = C.L;
  const DW = 1920, DH = 1080;
  const YEL = 'rgb(255,207,4)', GRAY_TAB = 'rgb(156,157,158)';
  const FONT = (s, w) => `${w || 700} ${s}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
  const T = (t, k) => L.T(t, k);
  const num = (o, k, d) => { const v = o && o[k]; return v === undefined || v === null || v === '' ? (d || 0) : +v; };
  const GRADES = ['B', 'A', 'S', 'SS', 'SSS'];
  const SORTS = [['grade', '등급'], ['enchant', '강화 레벨'], ['get', '획득'], ['name', '이름']];
  const E = { el: null, cv: null, ctx: null, hits: [], data: null, list: [], scroll: 0, maxScroll: 0,
    sort: 'grade', desc: true, sortOpen: false, filterOn: false, f: { grade: [true, true, true, true, true], type: [true, true, true], excl: true }, query: '',
    tip: null, toast: null, onBack: null, imgs: {} };
  window.EQUIP = E;
  const X = () => window.SQUAD._, MK = () => window.SQUAD.mock;

  // ---------------------------------------------------------------- 그리기 도구
  const img = (p) => { let i = E.imgs[p]; if (!i) { i = E.imgs[p] = new Image(); i.onload = () => draw(); i.onerror = () => { i.bad = true; }; if (window.PACKED) PACKED.setSrc(i, p); else i.src = p; } return i.complete && i.naturalWidth && !i.bad ? i : null; };
  function sp(name, x, y, w, h, o) { return X().sprite(E.ctx, name, x, y, w, h, o || {}); } // 왼쪽 위 기준, 늘림형(9칸)
  function spc(name, cx, cy, w, h, o) { return sp(name, cx - w / 2, cy - h / 2, w, h, o); }
  function box(x, y, w, h, color) { E.ctx.fillStyle = color; E.ctx.fillRect(x, y, w, h); }
  function text(s, x, y, o) {
    o = o || {}; const c = E.ctx; let size = o.size || 24; c.font = FONT(size, o.weight);
    if (o.w) while (c.measureText(s).width > o.w && size > 8) { size--; c.font = FONT(size, o.weight); }
    c.textAlign = o.align || 'left'; c.textBaseline = o.base || 'middle';
    if (o.outline) { c.lineJoin = 'round'; c.lineWidth = o.outline; c.strokeStyle = o.oc || 'rgba(0,0,0,0.85)'; c.strokeText(s, x, y); }
    c.fillStyle = o.color || '#fff'; c.fillText(s, x, y); return c.measureText(s).width;
  }
  const strip = (s) => String(s || '').replace(/\[(?:[0-9a-fA-F]{6}|-|\/?[ubic]|\/?url(?:=[^\]]*)?)\]/g, '');
  function wrap(s, size, width, weight) { // 글자 단위 줄바꿈(NGUI 처럼 한글은 글자마다 끊길 수 있음)
    const c = E.ctx; c.font = FONT(size, weight); const out = [];
    for (const para of String(s).split('\n')) { let line = ''; for (const ch of Array.from(para)) { const nx = line + ch; if (c.measureText(nx).width > width && line) { out.push(line); line = ch; } else line = nx; } out.push(line); }
    return out;
  }
  function fitBlock(s, cx, cy, w, h, size, o) { // UILabel ShrinkContent: 상자 안에 들어갈 때까지 글자를 줄인다
    let sz = size, lines;
    for (; sz >= 10; sz--) { lines = wrap(s, sz, w, o && o.weight); if (lines.length * sz * 1.18 <= h) break; }
    const lh = sz * 1.18, y0 = cy - (lines.length - 1) * lh / 2;
    lines.forEach((ln, i) => text(ln, cx, y0 + i * lh, Object.assign({ size: sz, align: 'center' }, o || {})));
  }
  function hit(x, y, w, h, fn) { E.hits.push({ x, y, w, h, fn }); }

  // ---------------------------------------------------------------- 자료
  const rateTypes = () => { const A = L.E.ACTOR_ATTR_TYPE; return [A.APPLY, A.EVADE, A.CRI, A.FIRE_RESIST, A.ICE_RESIST, A.LIGHTNING_RESIST]; };
  const csFloat = (v) => String(+Math.fround(v).toPrecision(7)); // C# float.ToString()
  const fmt = (s, args) => String(s).replace(/\{(\d+)(:[^}]*)?\}/g, (m, i) => (args[+i] !== undefined ? args[+i] : m));
  const arr = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
  function attrArgs(te, lv) { // EquipBookInfo.AttrValues: 비율 능력치는 100 을 곱하고 % (Common.GetEquippedItemAttrValue · IsRateValue)
    const types = arr(te.DefaultAttrType).map(Number), vals = arr(te['Lv' + lv + '_DefaultAttrValue']).map(Number);
    if (types.length !== vals.length) return [];
    return types.map((t, i) => { const rate = rateTypes().includes(t); return csFloat(rate ? Math.fround(vals[i]) * 100 : vals[i]) + (rate ? '%' : ''); });
  }
  const tx = () => (MK() && MK().text) || {};
  function descOf(key, te, lv) { const s = (tx().itemDesc || {})[key] || ''; const a = attrArgs(te, lv); return a.length ? fmt(s, a) : s; }
  function detailOf(key, te, lv) { // 머리글(그 단계 수치) + 그 단계 버프 문구(효과 값 + 단계당 값 × (n−1))
    const head = (tx().itemDetail || {})[key] || ''; const a = attrArgs(te, lv); let out = a.length ? fmt(head, a) : head;
    const rows = (tx().equipBuff || {})[te['Lv' + lv + '_BuffIndex']];
    if (rows) for (const r of rows) {
      if (!r) continue; const [t, o, v0, vl] = r;
      if (o === 2) { out += '\n' + t; continue; }
      let v = v0 + vl * (lv - 1); if (o === 1) v *= 100;
      let s = d2(Math.abs(v)); if (v > 0) s = '+' + s; else if (v < 0) s = '-' + s;
      out += '\n' + fmt(t, [s]);
    }
    return out.replace(/\[\/?c\]/g, '').replace(/_x000D_/g, '');
  }
  const d2 = (v) => { const r = Math.round(v * 100) / 100; return String(r); };
  const itemIcon = (key) => { const m = MK() && MK().items; return m && m[key] ? img('ui/items/' + m[key] + '.png') : null; };
  const faceId = {};
  function pcFace(pcKey) { // 전용 전투원 얼굴(PCInvenIconID)
    if (faceId[pcKey] === undefined) { const m = Object.values((E.data && E.data.meta) || {}).find((v) => v[2] === pcKey); const tb = (C.ICONS.pcTbar || {})[pcKey] || ''; faceId[pcKey] = (m && m[3]) || (tb ? tb.replace(/^TbarIcon_/, 'InvenIcon_') : ''); }
    return faceId[pcKey] ? img('ui/inven/' + faceId[pcKey] + '.png') : null;
  }
  const limitPc = (key) => { const m = E.data && E.data.meta && E.data.meta[key]; const pc = m && m[2]; return pc && T('Table_PC', pc) ? pc : null; };

  function build() { // 목록 거르기 · 정렬 (EquipBookInfo 목록 규칙)
    const all = T('Table_ItemEquip') || {}, has = (E.data && E.data.has) || {}, meta = (E.data && E.data.meta) || {}, q = E.query.trim().toLowerCase(), out = [];
    for (const key of Object.keys(all)) {
      const te = all[key], m = meta[key]; if (!m || !has[key]) continue; // 목록 대상(칩·OS·보조장비, 강화 재료 모듈 아님)만 meta 에 있다
      const type = m[0], g = m[1];
      if (g < 2 || g > 6 || !E.f.grade[g - 2]) continue;
      const ex = !!limitPc(key);
      if (!ex && !E.f.type[[0, 2, 1][type]]) continue; // 단추 순서 칩·보조장비·OS, 전용 장비는 종류 거르기를 무시
      if (ex && !E.f.excl) continue;
      const name = L.name(te.ItemName, key);
      if (q && !(name.toLowerCase().includes(q) || String((tx().itemDesc || {})[key] || '').toLowerCase().includes(q))) continue;
      out.push({ key, te, name, type, g, ex });
    }
    const d = E.desc ? -1 : 1;
    out.sort((a, b) => {
      if (E.sort === 'name') return d * a.name.localeCompare(b.name, 'ko') || b.g - a.g || b.type - a.type;
      if (E.sort === 'grade') return d * (a.g - b.g) || a.name.localeCompare(b.name, 'ko') || b.type - a.type;
      return b.g - a.g || a.name.localeCompare(b.name, 'ko') || b.type - a.type; // 강화 레벨·획득: 도감 칸은 늘 0 이라 같은 값
    });
    E.list = out;
  }

  // ---------------------------------------------------------------- 화면
  function draw() {
    if (!E.ctx) return;
    const c = E.ctx; E.hits = [];
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, DW, DH);
    const bg = img('ui/sprites/Texture_Bg_01.png'); if (bg) c.drawImage(bg, 0, 0, DW, DH); else box(0, 0, DW, DH, '#1a2230');
    hit(0, 0, DW, DH, () => { E.sortOpen = false; });
    // 목록 뒤판
    sp('box_G_11', 225, 117, 1422, 940);
    drawList(); drawToolbar(); drawTabs(); if (E.onBack) drawBack(); // V1.57: 대문으로 가는 뒤로 단추는 돌아갈 곳이 있을 때만. V1.54: 오른쪽 위 개수 칸(지금 목록의 장비 수)은 뺐다
    if (E.filterOn) drawFilter();
    if (E.tip) drawTip();
    if (E.toast) drawToast();
  }
  function drawBack() {
    sp('UI_Base_Back', 89 - 110, 69 - 51, 220, 102);
    spc('UI_Common_Main_HUD_Btn_Close02_V2', 44, 69, 36, 38, { slice: false });
    text('뒤로', 77, 69, { size: 37, color: '#000' });
    hit(0, 18, 200, 102, () => E.onBack && E.onBack());
  }
  function drawCount() {
    sp('UI_Expendables_Frame06', 1694, 59, 244, 84);
    text(String(E.list.length), 1817, 132, { size: 37, align: 'center', base: 'bottom' });
  }
  function drawTabs() {
    const tabs = [['바이오로이드', 271], ['AGS 로봇', 372], ['분대 보기', 477], ['장비', 582]];
    for (const [name, cy] of tabs) {
      const on = name === '장비';
      sp('UI_Friend_Tab_btn_deactive_101', 1686, cy - 51, 246, 102);
      if (on) sp('UI_Friend_Tab_btn_active_101', 1686, cy - 51, 246, 102);
      text(name, 1809, cy, { size: 32, align: 'center', color: on ? '#000' : GRAY_TAB });
      hit(1686, cy - 51, 246, 102, () => { if (!on) toast('체험판에서는 장비 탭만 볼 수 있습니다.\n실제 게임에서는 전투원 도감의 그 탭으로 바뀝니다.'); });
    }
  }
  function drawToolbar() {
    sp('btn_icon_deco01', 408 - 150, 159 - 31, 300, 62); sp('frame_box_outline_glow', 408 - 150, 159 - 31, 300, 62);
    spc('Icon_Detail', 288, 161, 40, 40, { slice: false });
    if (!E.input) text(E.query || '장비 검색', 316, 159, { size: 30, color: E.query ? '#fff' : 'rgb(186,186,186)', w: 220 });
    hit(258, 128, 300, 62, () => openInput());
    const yb = (label, cx, fn) => { sp('Btn_round_small', cx - 55, 129, 110, 60, { tint: YEL }); text(label, cx, 159, { size: 30, align: 'center', color: '#000' }); hit(cx - 55, 129, 110, 60, fn); };
    yb('검색', 633, () => { commitInput(); resetFilters(); });
    yb('초기화', 763, () => { E.query = ''; if (E.input) E.input.value = ''; resetFilters(); });
    text('FILTER', 1310, 159, { size: 24, align: 'right' });
    sp('btn_round_deco', 1482 - 128, 159 - 25, 256, 50);
    const offX = 1418, onX = 1546;
    sp('btn_round_yellow_glow', (E.filterOn ? onX : offX) - 73, 159 - 33, 146, 66);
    text('OFF', offX, 159, { size: 28, align: 'center', color: E.filterOn ? 'rgba(255,255,255,0.39)' : '#000' });
    text('ON', onX, 159, { size: 28, align: 'center', color: E.filterOn ? '#000' : 'rgba(255,255,255,0.39)' });
    hit(1354, 134, 256, 50, () => { E.filterOn = !E.filterOn; E.sortOpen = false; });
  }
  function resetFilters() { E.f = { grade: [true, true, true, true, true], type: [true, true, true], excl: true }; E.scroll = 0; build(); }
  function drawList() {
    const c = E.ctx, x0 = 236, y0 = 199, cw = 1400, ch = 850;
    const rows = Math.ceil(E.list.length / 6);
    E.maxScroll = Math.max(0, 10 + rows * 320 - ch); E.scroll = Math.max(0, Math.min(E.maxScroll, E.scroll));
    c.save(); c.beginPath(); c.rect(x0, y0, cw, ch); c.clip();
    const r0 = Math.max(0, Math.floor((E.scroll - 10) / 320)), r1 = Math.min(rows, Math.ceil((E.scroll + ch) / 320) + 1);
    for (let r = r0; r < r1; r++) for (let col = 0; col < 6; col++) {
      const it = E.list[r * 6 + col]; if (!it) continue;
      cell(it, 248 + col * 230, 209 + r * 320 - E.scroll);
    }
    c.restore();
    if (!E.list.length) text('조건에 맞는 장비가 없습니다.', 936, 600, { size: 28, align: 'center', color: 'rgb(170,170,170)' });
    // 세로 스크롤 막대
    sp('UI_Event_Scroll_2', 1637 - 9, 196, 18, 858, { tint: '#000' });
    if (E.maxScroll > 0) { const hh = Math.max(60, 858 * 850 / (850 + E.maxScroll)), hy = 196 + (858 - hh) * (E.scroll / E.maxScroll); sp('Hexagon_03', 1637 - 9, hy, 18, hh); }
  }
  function cell(it, x, y) { // UIInvenItem 을 빌린 도감 칸(230×310)
    const te = it.te, g = GRADES[Math.max(0, Math.min(4, it.g - 2))];
    sp('UI_CombatReinforInven_CharaFrame_' + g, x + 20, y + 16, 210, 278);
    const ic = itemIcon(it.key); if (ic) E.ctx.drawImage(ic, x + 130.4 - 96.5, y + 114.9 - 96.5, 193, 193);
    box(x + 131.1 - 97, y + 207.2 - 15, 194, 30, 'rgb(37,37,37)');
    text(it.name, x + 130, y + 208, { size: 18, align: 'center', w: 192 });
    fitBlock(strip(descOf(it.key, te, 0)), x + 130, y + 257, 192, 67, 22);
    sp('UI_Icon_Item_' + ['Chip', 'OS', 'Item'][it.type] + g + '_Small', x + 53.2, y + 20.6, 108, 98, { slice: false });
    if (it.ex) { spc('UI_Icon_Core', x + 172, y + 110, 88, 88); const f = pcFace(limitPc(it.key)); if (f) E.ctx.drawImage(f, x + 172 - 39, y + 110 - 39, 78, 78); }
    if (y + 310 > 199 && y < 1049) hit(x, Math.max(199, y), 230, Math.min(y + 310, 1049) - Math.max(199, y), () => openTip(it));
  }
  function drawFilter() { // 정렬·거르기 창(Bg_Filter, 오른쪽 끝)
    box(1605, 109, 315, 971, 'rgba(8,12,18,0.9)'); sp('Bg_Filter', 1605, 109, 315, 1650, { alpha: 0.706 }); hit(1605, 109, 315, 971, () => { E.sortOpen = false; });
    const yb = (cx, cy, w, h, label, on, fn, size) => { if (on) sp('Btn_round_small', cx - w / 2, cy - h / 2, w, h, { tint: YEL }); else sp('Btn_round_small', cx - w / 2, cy - h / 2, w, h, { tint: 'rgb(41,41,41)' }); text(label, cx, cy, { size: size || 32, align: 'center', color: on ? '#000' : 'rgb(127,127,127)' }); hit(cx - w / 2, cy - h / 2, w, h, fn); };
    // 정렬 단추 · 방향
    sp('Btn_round_small', 1763 - 122, 194 - 33, 245, 66, { tint: YEL });
    text((SORTS.find((s) => s[0] === E.sort) || SORTS[0])[1], 1740, 194, { size: 30, align: 'center', color: '#000' });
    E.ctx.fillStyle = '#fff'; E.ctx.beginPath(); E.ctx.arc(1855, 194, 29, 0, Math.PI * 2); E.ctx.fill(); spc('UI_Icon_Menu02', 1855, 194, 34, 34, { slice: false, tint: '#000' });
    hit(1641, 161, 245, 66, () => { E.sortOpen = !E.sortOpen; });
    sp('Btn_round_small', 1763 - 122, 276 - 33, 245, 67, { tint: YEL });
    text(E.desc ? '내림차순' : '오름차순', 1745, 276, { size: 30, align: 'center', color: '#000' });
    { const c = E.ctx, d = E.desc ? 1 : -1; c.fillStyle = '#000'; c.beginPath(); c.moveTo(1850 - 13, 276 - 10 * d); c.lineTo(1850 + 13, 276 - 10 * d); c.lineTo(1850, 276 + 11 * d); c.closePath(); c.fill(); } // 내림차순 ▼, 오름차순 ▲
    hit(1641, 243, 245, 67, () => { E.desc = !E.desc; build(); });
    text('등급', 1642, 384, { size: 28, color: 'rgb(186,186,186)', base: 'bottom' });
    yb(1763, 423, 156, 60, 'SSS', E.f.grade[4], () => tg('grade', 4));
    yb(1700, 489, 116, 60, 'SS', E.f.grade[3], () => tg('grade', 3)); yb(1828, 489, 116, 60, 'S', E.f.grade[2], () => tg('grade', 2));
    yb(1700, 555, 116, 60, 'A', E.f.grade[1], () => tg('grade', 1)); yb(1828, 555, 116, 60, 'B', E.f.grade[0], () => tg('grade', 0));
    text('종류', 1642, 640, { size: 28, color: 'rgb(186,186,186)', base: 'bottom' });
    [['칩', 'UI_Icon_ItemSlot_Chip_L', 1680], ['보조장비', 'UI_Icon_ItemSlot_Item_L', 1765], ['OS', 'UI_Icon_ItemSlot_OS_L', 1849]].forEach(([nm, icon, cx], i) => {
      const on = E.f.type[i];
      sp('Btn_round_small', cx - 37, 689 - 37, 74, 74, { tint: on ? YEL : 'rgb(41,41,41)' });
      spc(icon, cx, 689 - 14, 40, 40, { slice: false, tint: on ? '#000' : 'rgb(127,127,127)' });
      text(nm, cx, 689 + 22, { size: 22, align: 'center', color: on ? '#000' : 'rgb(127,127,127)', w: 70 });
      hit(cx - 37, 652, 74, 74, () => tg('type', i));
    });
    text('기타', 1642, 790, { size: 28, color: 'rgb(186,186,186)', base: 'bottom' });
    yb(1699, 827, 116, 60, '전용', E.f.excl, () => { E.f.excl = !E.f.excl; E.scroll = 0; build(); });
    if (E.sortOpen) { // 정렬 종류 펼침
      SORTS.forEach(([id, nm], i) => {
        const cy = 181 + 72 * i + 90, on = id === E.sort; // 정렬 단추 아래로 펼친다
        box(1756 - 136, cy - 34, 272, 68, on ? YEL : 'rgba(10,12,16,0.94)');
        text(nm, 1756, cy, { size: 30, align: 'center', color: on ? '#000' : 'rgb(211,213,220)' });
        hit(1756 - 136, cy - 34, 272, 68, () => { E.sort = id; E.sortOpen = false; build(); });
      });
    }
  }
  function tg(k, i) { E.f[k][i] = !E.f[k][i]; E.scroll = 0; build(); }

  // ---------------------------------------------------------------- 장비 정보 창(Panel_ItemTooltip + EquipBookTooltip)
  function openTip(it) { E.tip = { it, lv: 0, scroll: 0, srcScroll: 0, links: [] }; }
  function drawTip() {
    const t = E.tip, it = t.it, te = it.te, g = GRADES[Math.max(0, Math.min(4, it.g - 2))];
    box(0, 0, DW, DH, 'rgba(0,0,0,0.6)'); hit(0, 0, DW, DH, () => {});
    box(640, 244, 640, 708, 'rgb(20,28,38)'); sp('Bg_Popup_Bg', 640, 244, 640, 708, { alpha: 0.9 });
    sp('Bg_Popup_TitleBg', 952 - 338, 218 - 39, 676, 78);
    text('항목 상세정보', 952, 218, { size: 34, align: 'center', color: 'rgb(24,49,75)' });
    spc('Btn_Icon_Close', 1244, 220, 30, 30, { slice: false }); hit(1214, 190, 60, 60, () => { E.tip = null; });
    text(it.name, 960, 307, { size: 34, align: 'center', color: YEL, w: 540 });
    sp('Bg_Square_Small', 960 - 225, 460 - 90, 450, 180, { alpha: 0.116 });
    spc('btn_icon_deco01', 960, 460, 128, 128);
    spc('UI_CombatReinforInven_CharaFrame_' + g + '_Small', 960, 460, 140, 140);
    const ic = itemIcon(it.key); if (ic) E.ctx.drawImage(ic, 900, 400, 120, 120);
    sp('UI_Icon_Item_' + ['Chip', 'OS', 'Item'][it.type] + g + '_Small', 860, 355, 90, 82, { slice: false });
    if (t.lv > 0) text('+' + t.lv, 1023, 504, { size: 30, align: 'right', outline: 4, oc: '#000' });
    // 전용 전투원
    const pc = limitPc(it.key);
    if (pc) { const f = pcFace(pc); if (f) E.ctx.drawImage(f, 1108 - 36, 438 - 36, 72, 72); fitBlock(L.name((T('Table_PC', pc) || {}).Name, pc) + '\n전용', 1108, 506, 140, 52, 22, { color: 'rgb(255,209,74)' }); }
    // 강화 단계 막대(0~10, 11칸)
    text('강화 +' + t.lv, 679, 594, { size: 26, w: 150 });
    box(864, 588, 360, 12, 'rgb(51,56,71)'); box(864, 588, 360 * t.lv / 10, 12, 'rgb(255,199,26)');
    box(864 + 360 * t.lv / 10 - 9, 575, 18, 38, '#fff');
    hit(850, 570, 390, 50, null); E.slider = { x: 864, w: 360 };
    // 설명(넘김 영역 y 624~824)
    const c = E.ctx; c.save(); c.beginPath(); c.rect(660, 624, 600, 200); c.clip();
    let y = 638 - t.scroll;
    for (const ln of wrap(strip(descOf(it.key, te, t.lv)), 28, 540)) { text(ln, 960, y + 14, { size: 28, align: 'center', color: 'rgb(255,226,184)' }); y += 34; }
    y += 6;
    const det = detailOf(it.key, te, t.lv);
    for (const ln of wrapRich(det, 25, 560)) { drawRich(ln, 689, y + 13, 25); y += 28; }
    c.restore(); t.descH = y + t.scroll - 638;
    // 확인 단추 · 아래 장식
    sp('Bg_Popup_Deco', 640, 897 - 49, 640, 98);
    sp('UI_btn_02', 960 - 140, 886 - 56, 280, 112); text('확인', 960, 886, { size: 38, align: 'center', color: '#000' }); hit(820, 830, 280, 112, () => { E.tip = null; });
    box(640, 946, 640, 4, 'rgb(211,213,220)'); sp('glow', 640, 933, 640, 30, { tint: 'rgb(211,213,220)', alpha: 0.784 });
    // 획득하는 곳(창 오른쪽)
    box(1290, 244, 440, 708, 'rgb(20,28,38)'); sp('Bg_Popup_Bg', 1290, 244, 440, 708, { alpha: 0.9 });
    text('획득하는 곳', 1510, 290, { size: 30, align: 'center', color: 'rgb(255,209,74)' });
    const src = ((E.data && E.data.sources) || {})[it.key] || '획득하는 곳 정보가 없습니다.';
    c.save(); c.beginPath(); c.rect(1305, 334, 410, 588); c.clip();
    let sy = 346 - t.srcScroll; t.links = [];
    for (const ln of wrapRich(src, 24, 390)) { drawRich(ln, 1315, sy + 14, 24, t.links, 334, 922); sy += 30; }
    c.restore(); t.srcH = sy + t.srcScroll - 346;
    { const mx = Math.max(0, t.srcH - 560); if (mx > 0) { const hh = Math.max(50, 588 * 560 / t.srcH), hy = 334 + (588 - hh) * Math.min(1, t.srcScroll / mx); box(1719, 334, 6, 588, 'rgba(255,255,255,0.08)'); box(1719, hy, 6, hh, 'rgba(255,209,74,0.85)'); } } // 넘김 위치 막대
    for (const l of t.links) hit(l.x, l.y, l.w, l.h, () => toast(linkText(l.url)));
  }
  function linkText(url) {
    const k = url.split(':')[0];
    const where = { stage: '그 스테이지의 지역 지도', make: '장비 제작', promo: '장비 강화·승급', exshop: '교환소', shop: '상점', box: '교환소 상자 탭', tr: '전술 훈련실', bp: '배틀패스', at: '출석' }[k] || '그 화면';
    return `실제 게임에서는 ${where} 화면으로 이동합니다.\n체험판에서는 이동하지 않습니다.`;
  }
  // NGUI 글 꾸밈: [rrggbb]…[-], [u]…[/u], [url=…]…[/url]
  function parseRich(s) {
    const runs = []; const st = [{ color: '#fff' }]; let u = false, url = null, buf = '';
    const push = () => { if (buf) runs.push({ t: buf, color: st[st.length - 1].color, u, url }); buf = ''; };
    const re = /\[([0-9a-fA-F]{6}|-|u|\/u|url=[^\]]*|\/url)\]/g; let last = 0, m;
    while ((m = re.exec(s))) { buf += s.slice(last, m.index); push(); const tag = m[1]; if (tag === '-') { if (st.length > 1) st.pop(); } else if (tag === 'u') u = true; else if (tag === '/u') u = false; else if (tag.startsWith('url=')) url = tag.slice(4); else if (tag === '/url') url = null; else st.push({ color: '#' + tag }); last = re.lastIndex; }
    buf += s.slice(last); push(); return runs;
  }
  function wrapRich(s, size, width) { // 줄마다 runs 목록
    const c = E.ctx; c.font = FONT(size, 500); const lines = [];
    let cur = [], w = 0;
    const flush = () => { lines.push(cur); cur = []; w = 0; };
    for (const r of parseRich(String(s))) {
      const parts = r.t.split('\n');
      parts.forEach((p, pi) => {
        if (pi > 0) flush();
        let piece = '';
        for (const ch of Array.from(p)) { const cw = c.measureText(ch).width; if (w + cw > width && (piece || cur.length)) { if (piece) cur.push(Object.assign({}, r, { t: piece })); piece = ''; flush(); } piece += ch; w += cw; }
        if (piece) cur.push(Object.assign({}, r, { t: piece }));
      });
    }
    flush(); return lines;
  }
  function drawRich(runs, x, y, size, links, clipT, clipB) {
    const c = E.ctx; c.font = FONT(size, 500); c.textAlign = 'left'; c.textBaseline = 'middle';
    for (const r of runs) {
      const w = c.measureText(r.t).width; c.fillStyle = r.color; c.fillText(r.t, x, y);
      if (r.u) c.fillRect(x, y + size / 2, w, 2);
      if (r.url && links && y > clipT && y < clipB) links.push({ x, y: y - size / 2, w, h: size + 4, url: r.url });
      x += w;
    }
  }

  // ---------------------------------------------------------------- 알림 · 검색 입력
  function toast(msg) { E.toast = msg; }
  function drawToast() {
    box(0, 0, DW, DH, 'rgba(0,0,0,0.35)'); hit(0, 0, DW, DH, () => {});
    const n = String(E.toast).split('\n').length, W = 820, H = Math.max(300, n * 41 + 190), x = (DW - W) / 2, y = (DH - H) / 2;
    sp('UI_Popup_BG_01', x, y, W, H) || box(x, y, W, H, '#22303e');
    String(E.toast).split('\n').forEach((ln, i) => text(ln, DW / 2, y + 40 + (H - 164) / 2 - (n - 1) * 20.5 + i * 41, { size: 28, align: 'center' }));
    sp('UI_btn_02', DW / 2 - 120, y + H - 110, 240, 96); text('확인', DW / 2, y + H - 62, { size: 32, align: 'center', color: '#000' }); hit(DW / 2 - 120, y + H - 110, 240, 96, () => { E.toast = null; });
  }
  function openInput() {
    if (E.input) { E.input.focus(); return; }
    const inp = document.createElement('input'); inp.value = E.query; inp.setAttribute('aria-label', '장비 검색');
    const r = view(), host = E.el.getBoundingClientRect(), k = r.width / DW;
    inp.style.cssText = `position:absolute;left:${r.left - host.left + 312 * k}px;top:${r.top - host.top + 132 * k}px;width:${236 * k}px;height:${54 * k}px;font:700 ${30 * k}px "Noto Sans KR",sans-serif;color:#fff;background:transparent;border:0;outline:none`;
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { commitInput(); resetFilters(); draw(); } });
    E.el.appendChild(inp); E.input = inp; inp.focus(); draw();
  }
  function commitInput() { if (E.input) { E.query = E.input.value; E.input.remove(); E.input = null; } }

  // ---------------------------------------------------------------- 입력
  function view() { const b = E.cv.getBoundingClientRect(), k = Math.min(b.width / DW, b.height / DH), r = { left: b.left + (b.width - DW * k) / 2, top: b.top + (b.height - DH * k) / 2, width: DW * k, height: DH * k }; /* 캔버스는 비율을 지켜 가운데에 그려진다(object-fit: contain): 그려진 자리 기준으로 바꾼다 */ return r; }
  function pt(ev) { const r = view(); return { x: (ev.clientX - r.left) * DW / r.width, y: (ev.clientY - r.top) * DH / r.height }; }
  function top(p) { for (let i = E.hits.length - 1; i >= 0; i--) { const h = E.hits[i]; if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h; } return null; }
  function sliderAt(p) { const s = E.slider; return Math.max(0, Math.min(10, Math.round((p.x - s.x) / s.w * 10))); }
  E.click = (x, y) => { draw(); const p = { x, y }; if (E.tip && !E.toast && p.y > 565 && p.y < 625 && p.x > 850 && p.x < 1240) { E.tip.lv = sliderAt(p); } else { const h = top(p); if (h && h.fn) h.fn(); } draw(); return true; };
  E.redraw = () => draw();
  // 끌어서 넘기기(V1.54, 모바일 방식): 누른 채 끌면 손을 따라 넘어가고, 놓으면 관성으로 미끄러지다 끝에서 멈춘다.
  //  누른 뒤 DRAG_PX 넘게 움직이면 끌기로 보고, 손을 뗄 때 누름(탭)은 무시한다. 휠은 그대로 쓴다.
  const DRAG_PX = 10;
  function areaAt(p) { // 그 자리에서 끌면 넘어가는 칸(획득하는 곳 · 설명 · 장비 목록)
    if (E.toast) return null;
    if (E.tip) {
      if (p.x >= 1290 && p.x <= 1730 && p.y >= 334 && p.y <= 922) return { get: () => E.tip.srcScroll, set: (v) => { E.tip.srcScroll = v; }, max: () => Math.max(0, (E.tip.srcH || 0) - 560) };
      if (p.x >= 660 && p.x <= 1260 && p.y >= 624 && p.y <= 824) return { get: () => E.tip.scroll, set: (v) => { E.tip.scroll = v; }, max: () => Math.max(0, (E.tip.descH || 0) - 180) };
      return null;
    }
    if (E.sortOpen || (E.filterOn && p.x >= 1605) || p.y < 190 || p.x > 1650) return null;
    return { get: () => E.scroll, set: (v) => { E.scroll = v; }, max: () => E.maxScroll };
  }
  const clampA = (a, v) => Math.max(0, Math.min(a.max(), v));
  let fling = 0;
  function stopFling() { if (fling) cancelAnimationFrame(fling); fling = 0; }
  function startFling(a, v) { // v: 화면 픽셀/밀리초. 매 프레임 감속하며 끝에 닿으면 멈춘다
    stopFling(); if (Math.abs(v) < 0.05) return; let last = performance.now();
    const step = (now) => { const dt = Math.min(40, now - last); last = now; v *= Math.pow(0.996, dt); const b = a.get(); a.set(clampA(a, b + v * dt)); draw(); fling = Math.abs(v) < 0.02 || a.get() === b ? 0 : requestAnimationFrame(step); };
    fling = requestAnimationFrame(step);
  }
  E.areaAt = areaAt;
  E.escape = function () { // ESC(V1.54): 알림 → 정보 창 → 정렬 목록 → 필터 창 → 검색 칸 순으로 하나씩 닫는다. 닫은 게 없으면 false(대문으로)
    if (E.toast) E.toast = null; else if (E.tip) E.tip = null; else if (E.sortOpen) E.sortOpen = false; else if (E.filterOn) E.filterOn = false;
    else if (E.input) { commitInput(); build(); } else return false;
    draw(); return true;
  };

  E.enter = async function (host, onBack) {
    E.onBack = onBack ? () => { commitInput(); onBack(); } : null;
    if (!E.el) {
      E.el = document.createElement('div'); E.el.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#05080c';
      E.cv = document.createElement('canvas'); E.cv.width = DW; E.cv.height = DH; E.cv.style.cssText = 'max-width:100%;max-height:100%;aspect-ratio:16/9;width:100%;object-fit:contain';
      E.ctx = E.cv.getContext('2d'); E.el.appendChild(E.cv);
      let drag = null;
      E.cv.style.touchAction = 'none'; // 터치로 끌 때 브라우저가 화면을 넘기거나 확대하지 않게
      E.cv.addEventListener('pointerdown', (ev) => {
        stopFling(); const p = pt(ev); const area = areaAt(p);
        drag = { y: p.y, x: p.x, area, s0: area ? area.get() : 0, moved: false, trail: [{ y: p.y, t: performance.now() }], slider: !!(E.tip && !E.toast && p.y > 565 && p.y < 625 && p.x > 850 && p.x < 1240) };
        try { E.cv.setPointerCapture(ev.pointerId); } catch (e) { /* 무시 */ }
        if (drag.slider) { E.tip.lv = sliderAt(p); draw(); }
      });
      E.cv.addEventListener('pointermove', (ev) => {
        if (!drag) return; const p = pt(ev);
        if (drag.slider) { E.tip.lv = sliderAt(p); draw(); return; }
        if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) > DRAG_PX) drag.moved = true;
        if (!drag.moved || !drag.area) return;
        const now = performance.now(); drag.trail.push({ y: p.y, t: now }); while (drag.trail.length > 2 && now - drag.trail[0].t > 100) drag.trail.shift();
        drag.area.set(clampA(drag.area, drag.s0 - (p.y - drag.y))); draw();
      });
      E.cv.addEventListener('pointerup', (ev) => {
        const d = drag; drag = null; if (!d || d.slider) return;
        if (d.moved) { if (!d.area) return; const a = d.trail[0], b = d.trail[d.trail.length - 1], dt = b.t - a.t; if (dt > 0 && performance.now() - b.t < 80) startFling(d.area, -(b.y - a.y) / dt); return; } // 끌었으면 누름으로 보지 않고, 놓는 속도로 미끄러진다
        const h = top(pt(ev)); if (h && h.fn) { if (E.input && !(h.x === 258 && h.y === 128)) commitInput(); h.fn(); } draw();
      });
      E.cv.addEventListener('pointercancel', () => { drag = null; });
      E.cv.addEventListener('wheel', (ev) => {
        ev.preventDefault(); const p = pt(ev);
        if (E.tip) { if (p.x > 1290) E.tip.srcScroll = Math.max(0, Math.min(Math.max(0, (E.tip.srcH || 0) - 560), E.tip.srcScroll + ev.deltaY * 0.6)); else E.tip.scroll = Math.max(0, Math.min(Math.max(0, (E.tip.descH || 0) - 180), E.tip.scroll + ev.deltaY * 0.5)); }
        else E.scroll += ev.deltaY; draw();
      }, { passive: false });
    }
    host.appendChild(E.el);
    if (!E.data) { try { E.data = await (await fetch('ui/equip_book.json', { cache: window.DATA_CACHE || 'no-store' })).json(); } catch (e) { E.data = { has: {}, sources: {} }; } }
    E.tip = null; E.toast = null; E.sortOpen = false; build(); draw();
    setTimeout(draw, 600);
  };
})();
