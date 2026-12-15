// 배틀 리포트 목업(V1.54): 전투가 끝난 뒤 여는 "전투 결과 상세" 창.
//  바탕은 유니티 전투 결과 상세 창(제목 노란 세로줄, 오른쪽 위 [닫기], 왼쪽 [가한 피해][받은 피해][보호 횟수] 탭과 전투원 목록,
//  오른쪽 고른 전투원 상세)이고 (보호 횟수 탭은 사용자 요청으로 화면에서 뺐다), 기획서(배틀 리포트 UI 1·2슬라이드)에서 더한 것:
//   - 위쪽 [전체 · N라운드] 옆에 웨이브 탭([1 웨이브] …). 누르면 그 웨이브만, [전체]는 모든 웨이브 합.
//   - 가한 피해: 상세 위에 "총 가한 피해량" 칸, 그 밑 "총 공격횟수 / 유효 공격횟수 / 적중률" 3칸, 아래 스킬 기록(유지).
//   - 받은 피해: 상세 위에 "총 받은 피해량" 칸, 그 밑 "총 공격받은 횟수 / 유효 공격받은 횟수 / 회피율" 3칸,
//     스킬 기록 자리에는 "공격한 적 목록"(적 아이콘 + 그 적에게 받은 피해, 많은 순).
//  셈 규칙(이 목업의 정의):
//   - 공격 1회 = 적 대상 1명에 대한 명중 판정 1회(스킬 하나가 3명을 노리면 3회). 자기편 대상은 세지 않는다.
//   - 유효 공격 = 명중한 공격(피해 0 이어도 명중이면 유효, 면역도 명중으로 본다). 적중률 = 유효 공격횟수 / 총 공격횟수.
//   - 유효 공격받은 횟수 = 나에게 명중한 적의 공격. 회피율 = 회피한 횟수 / 총 공격받은 횟수
//     (기획서 주석의 "유효 / 총" 은 명중당한 비율이라, 이름에 맞게 회피한 비율로 계산한다. 회피 + 유효 = 총).
//   - 가한 피해·받은 피해 = 체력이 실제로 줄어든 피해(스킬 명중, 효과 피해, 지속 피해). 자기 자신에게 준 피해는 가한 피해에서 뺀다.
//   - 보호 = 보호기가 다른 아군 대신 맞은 명중. 보호 횟수는 대신 맞은 횟수, 막아 낸 피해는 그때 받은 피해.
//   - 스킬 사용 = 그 스킬로 한 행동 수, 스킬 피해 = 그 스킬의 명중 피해 합.
//  자료: 엔진 전투 기록과 같은 모양(action · hit · miss · immune · damage · dot · wave)의 보여주기용 기록(아래 mock).
//  화면에 들어가면 상세 창이 바로 떠 있고 닫히지 않는다. 위쪽 줄에는 대문 버튼만 있다.
(function () {
  'use strict';
  const C = window.CORE, L = C.L;
  const DW = 1920, DH = 1080;
  const TOTAL = 0;
  const YEL = 'rgb(255,207,4)', YEL_TXT = 'rgb(255,214,64)', NAVY = 'rgb(17,24,36)', PANEL = 'rgb(26,35,50)', CELL = 'rgb(33,44,62)';
  const TAB_OFF = 'rgb(52,60,74)', TXT_OFF = 'rgb(160,168,180)', SUB = 'rgb(150,160,175)', LINE = 'rgba(255,255,255,0.08)';
  const FONT = (s, w) => `${w || 500} ${s}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
  const TABS = [['dealt', '가한 피해'], ['taken', '받은 피해']]; // V1.54: 보호 횟수 탭은 뺐다(집계는 남김)
  const R = { el: null, cv: null, ctx: null, hits: [], open: false, wave: TOTAL, tab: 'dealt', sel: null, stats: null, src: '', stage: 'Ch01Stage04Ex',
    imgs: {}, down: null, scrollL: 0, scrollR: 0, onBack: null, areas: {} };
  window.REPORT = R;

  // ---------------------------------------------------------------- 집계
  const blank = (u) => ({ aid: u.aid, key: u.key, name: u.name || C.pcName(u.key), enemy: u.team !== 1, unit: u,
    dealt: 0, taken: 0, atk: 0, hit: 0, recv: 0, recvHit: 0, evade: 0, prot: 0, protDmg: 0, protFor: {}, skills: {}, from: {} });
  function collect(b) {
    const waves = new Map(), order = [], rounds = new Map();
    const unitOf = (aid) => b.allUnits.find((u) => u.aid === aid) || (b.units || []).find((u) => u.aid === aid);
    let wave = 1;
    const entry = (ref) => {
      if (!ref) return null; const u = unitOf(ref.aid); if (!u) return null;
      if (!waves.has(wave)) waves.set(wave, new Map());
      const dic = waves.get(wave);
      if (!dic.has(u.aid)) { dic.set(u.aid, blank(u)); if (!order.includes(u.aid)) order.push(u.aid); }
      return dic.get(u.aid);
    };
    const foe = (e) => e.src && e.dst && e.src.team !== e.dst.team;
    for (const e of b.log) {
      if (e.t === 'wave') { wave = Math.max(1, e.wave | 0); continue; }
      if (e.t === 'action') {
        rounds.set(wave, Math.max(rounds.get(wave) || 0, e.waveRound || 0));
        if (e.kind === 'skill' && e.skill && e.actor) { const a = entry(e.actor); if (a) { const s = a.skills[e.skill] || (a.skills[e.skill] = { uses: 0, dmg: 0 }); s.uses++; } }
        continue;
      }
      if (e.t === 'hit' || e.t === 'damage' || e.t === 'dot') {
        const d = Math.max(0, e.dmg | 0);
        const t = entry(e.dst); if (t) t.taken += d;
        if (d && e.src && e.dst && e.src.aid !== e.dst.aid) {
          const s = entry(e.src); if (s) { s.dealt += d; if (e.t === 'hit' && e.skill) { const k = s.skills[e.skill] || (s.skills[e.skill] = { uses: 0, dmg: 0 }); k.dmg += d; } }
          if (t && foe(e)) t.from[e.src.aid] = (t.from[e.src.aid] || 0) + d;
        }
        if (e.t === 'hit' && foe(e)) {
          const a = entry(e.src); if (a) { a.atk++; a.hit++; }
          if (t) { t.recv++; t.recvHit++; }
          if (e.prot && t) { t.prot++; t.protDmg += d; t.protFor[e.prot.aid] = (t.protFor[e.prot.aid] || 0) + 1; }
        }
      } else if (e.t === 'miss' || e.t === 'immune') {
        if (!foe(e)) continue;
        const a = entry(e.src), t = entry(e.dst);
        if (a) { a.atk++; if (e.t === 'immune') a.hit++; }
        if (t) { t.recv++; if (e.t === 'immune') t.recvHit++; else t.evade++; }
      }
    }
    return { waves, order, rounds, totalRounds: [...rounds.values()].reduce((s, v) => s + v, 0), /* 웨이브마다 라운드가 1부터 다시 세어지므로 웨이브별 라운드 합 */ ended: !!b.result, result: b.result };
  }
  function merge(t, e) {
    for (const k of ['dealt', 'taken', 'atk', 'hit', 'recv', 'recvHit', 'evade', 'prot', 'protDmg']) t[k] += e[k];
    for (const [k, v] of Object.entries(e.skills)) { const s = t.skills[k] || (t.skills[k] = { uses: 0, dmg: 0 }); s.uses += v.uses; s.dmg += v.dmg; }
    for (const [k, v] of Object.entries(e.from)) t.from[k] = (t.from[k] || 0) + v;
    for (const [k, v] of Object.entries(e.protFor)) t.protFor[k] = (t.protFor[k] || 0) + v;
  }
  function entries(st, wave, enemy) { // 그 웨이브(또는 전체)의 한 편 목록, 처음 기록된 순서
    const out = new Map();
    for (const [w, dic] of st.waves) {
      if (wave !== TOTAL && w !== wave) continue;
      for (const e of dic.values()) { if (e.enemy !== enemy) continue; let t = out.get(e.aid); if (!t) out.set(e.aid, (t = blank(e.unit))); merge(t, e); }
    }
    return st.order.filter((aid) => out.has(aid)).map((aid) => out.get(aid));
  }
  const valueOf = (e, tab) => (tab === 'dealt' ? e.dealt : tab === 'taken' ? e.taken : e.prot);

  // ---------------------------------------------------------------- 보여주기용 기록(V1.54)
  //  배틀 리포트 화면은 늘 같은 기록을 보여 준다: 기본 아군 5명이 4웨이브 전투를 치른 가상 기록.
  //  실제 엔진 기록과 같은 모양(wave · action · hit · miss)으로 만들어 위의 집계를 그대로 거치므로
  //  [전체] = 웨이브 합, 유효 + 회피 = 총은 저절로 맞는다. 전투원마다 스킬 3~4개, 공격한 적 3~4마리가 나오게 짰다.
  const MOCK_ALLY = [['Char_BR_PA00EL_N', 5], ['Char_BR_Amy_N', 2], ['Char_PECS_MightyR_N', 8], ['Char_3P_ConstantiaS2_N', 4], ['Char_3P_Daphne_N', 1]];
  const MOCK_FOES = ['MOB_MP_NightChickEX_TU', 'MOB_MP_NightChickMEX_TU', 'MOB_MP_NightChickSP_N', 'MOB_MP_NightChickSI_TU2', 'MOB_MP_NightChickDE_TU2', 'MOB_MP_BigChickEX_TU'];
  const MOCK_WAVES = [[0, 2, 3], [0, 1, 4, 2], [1, 3, 2, 4], [5, 0, 1, 2]]; // 웨이브별 적(위 목록 번호)
  const MOCK_ROUNDS = [3, 3, 4, 4];
  const MOCK_HIT_BY = [[0, 1, 2, 5], [1, 2, 3], [2, 3, 4, 0], [3, 4, 5], [4, 5, 0, 1]]; // 아군별로 공격해 오는 적 종류(위 목록 번호)
  const MOCK_HIT = [0.93, 0.78, 0.62, 1, 0.85]; // 전투원별 적중 확률(적중률이 고르게 갈리게)
  const MOCK_DODGE = [0.3, 0.12, 0.22, 0.4, 0.18]; // 전투원별 회피 확률
  const MOCK_WAVE_K = [1, 0.92, 1.05, 0.88]; // 웨이브마다 조금씩 다르게
  const MOCK_POW = [1300, 1650, 1100, 1250, 800]; // 전투원별 1회 피해 기준값
  function mock() {
    let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    let aid = 1; const units = [];
    const allies = MOCK_ALLY.map(([k, pos]) => { const u = { aid: aid++, key: k, name: C.pcName(k), team: 1, type: 'CHARACTER', pos }; units.push(u); return u; });
    const ref = (u) => ({ aid: u.aid, key: u.key, pos: u.pos, team: u.team });
    const log = [];
    MOCK_WAVES.forEach((list, wi) => {
      const foes = list.map((n, i) => { const u = { aid: aid++, key: MOCK_FOES[n], name: C.mobName(MOCK_FOES[n]), team: 2, type: 'MONSTER', pos: i + 1 }; units.push(u); return u; });
      log.push({ t: 'wave', wave: wi + 1, monsters: foes.map(ref) });
      for (let r = 1; r <= MOCK_ROUNDS[wi]; r++) {
        allies.forEach((a, ai) => {
          // 1번 스킬 위주, 2번은 가끔, 3·4번(자동 스킬)은 연계 발동으로 가끔
          const slot = rnd() < 0.3 ? 2 : 1;
          const fire = (s, n, mul) => {
            const skill = a.key.replace(/^Char_/, 'Skill_') + '_' + s;
            log.push({ t: 'action', round: r, waveRound: r, wave: wi + 1, actor: ref(a), kind: 'skill', skill });
            for (let k = 0; k < n; k++) {
              const d = foes[ri(0, foes.length - 1)];
              if (MOCK_HIT[ai] >= 1 || rnd() < MOCK_HIT[ai] * MOCK_WAVE_K[wi]) log.push({ t: 'hit', src: ref(a), dst: ref(d), skill, dmg: Math.round(MOCK_POW[ai] * mul * (0.8 + rnd() * 0.5)), crit: rnd() < 0.2, round: r });
              else log.push({ t: 'miss', src: ref(a), dst: ref(d), skill, hitRate: 0.8, round: r });
            }
          };
          fire(slot, slot === 2 ? 2 : 1, slot === 2 ? 1.3 : 1);
          if (rnd() < 0.3) fire(ri(3, 4), 1, 0.6);
        });
        foes.forEach((f, fi) => { // 적은 라운드마다 아군 한 명을 노린다(종류마다 노리는 아군을 정해 둬 아군마다 공격한 적이 3~4종)
          const n = MOCK_FOES.indexOf(f.key), cand = allies.filter((x, i) => MOCK_HIT_BY[i].includes(n));
          const t = cand[(fi + r + wi) % cand.length];
          if (rnd() >= MOCK_DODGE[allies.indexOf(t)] * MOCK_WAVE_K[wi]) log.push({ t: 'hit', src: ref(f), dst: ref(t), skill: '', dmg: ri(120, 420), crit: false, round: r });
          else log.push({ t: 'miss', src: ref(f), dst: ref(t), skill: '', hitRate: 0.75, round: r });
        });
      }
    });
    const b = { log, allUnits: units, units, result: 'win' };
    R.battle = b; R.stats = collect(b); R.src = '보여주기용 기록';
  }

  // ---------------------------------------------------------------- 그리기 도구(화면 픽셀, 왼쪽 위 원점)
  const img = (p) => { let i = R.imgs[p]; if (!i) { i = R.imgs[p] = new Image(); i.onload = () => draw(); i.onerror = () => { i.bad = true; }; if (window.PACKED) PACKED.setSrc(i, p); else i.src = p; } return i.complete && i.naturalWidth && !i.bad ? i : null; };
  function box(x, y, w, h, color) { R.ctx.fillStyle = color; R.ctx.fillRect(x, y, w, h); }
  function text(s, x, y, o) {
    o = o || {}; const c = R.ctx; let size = o.size || 24; c.font = FONT(size, o.weight);
    if (o.w) while (c.measureText(s).width > o.w && size > 10) { size--; c.font = FONT(size, o.weight); }
    c.textAlign = o.align || 'left'; c.textBaseline = 'middle'; c.fillStyle = o.color || '#fff'; c.fillText(s, x, y);
  }
  function hit(x, y, w, h, fn, id) { R.hits.push({ x, y, w, h, fn, id }); }
  function tabBtn(id, label, x, y, w, h, on, fn, size) {
    box(x, y, w, h, on ? YEL : (R.down === id ? 'rgb(40,47,60)' : TAB_OFF));
    text(label, x + w / 2, y + h / 2, { size: size || 26, align: 'center', color: on ? '#111' : TXT_OFF, weight: 700, w: w - 16 });
    hit(x, y, w, h, fn, id);
  }
  function face(u, x, y, s) { // 초상화(턴 순서 바 얼굴 그림), 없으면 이름 첫 글자
    const n = u ? C.tbarIcon(u) : '', im = n ? img('ui/tbar/' + n + '.png') : null;
    box(x, y, s, s, 'rgb(10,14,22)');
    if (im) { const k = Math.max(s / im.width, s / im.height), w = im.width * k, h = im.height * k; const c = R.ctx; c.save(); c.beginPath(); c.rect(x, y, s, s); c.clip(); c.drawImage(im, x + (s - w) / 2, y + (s - h) / 2, w, h); c.restore(); }
    else text((u && (u.name || u.key) || '?').slice(0, 1), x + s / 2, y + s / 2, { size: s * 0.45, align: 'center', color: SUB });
    R.ctx.strokeStyle = 'rgba(255,255,255,0.18)'; R.ctx.lineWidth = 2; R.ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
  }
  function roundFace(u, cx, cy, r) { // 동그란 적 아이콘
    const n = u ? C.tbarIcon(u) : '', im = n ? img('ui/tbar/' + n + '.png') : null, c = R.ctx;
    c.save(); c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fillStyle = 'rgb(10,14,22)'; c.fill(); c.clip();
    if (im) { const k = Math.max(2 * r / im.width, 2 * r / im.height); c.drawImage(im, cx - im.width * k / 2, cy - im.height * k / 2, im.width * k, im.height * k); }
    c.restore(); c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,90,80,0.75)'; c.lineWidth = 3; c.stroke();
  }
  function bar(x, y, w, h, ratio, color) { box(x, y, w, h, 'rgba(255,255,255,0.08)'); box(x, y, Math.max(0, Math.min(1, ratio)) * w, h, color || YEL); }
  const fmt = (n) => Math.round(n).toLocaleString('ko-KR');
  const pct = (a, b) => (b > 0 ? (a / b * 100).toFixed(1) + '%' : '-');
  const roleOf = (u) => { const m = (u && (C.PCMAP[u.key] || C.MOBMAP[u.key])) || {}; return m.role != null ? C.ROLE_KO[m.role] || '' : ''; };

  // ---------------------------------------------------------------- 화면
  function draw() {
    if (!R.ctx) return;
    const c = R.ctx; R.hits = []; R.areas = {};
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, DW, DH);
    const bg = img('ui/bg/' + (C.setup.bg || 'route') + '.jpg') || img('ui/bg/forest.jpg');
    if (bg) c.drawImage(bg, 0, 0, DW, DH); else box(0, 0, DW, DH, '#1b2530');
    box(0, 0, DW, 92, 'rgba(5,8,12,0.78)');
    if (R.stats) popup(); // 상세 창은 늘 떠 있고 닫히지 않는다(닫기 버튼 없음, ESC 도 무시)
    testBar(); // 상세 창의 어두운 바닥 판보다 위에 그려야 대문 버튼이 눌린다
  }
  function testBar() { // 위쪽 줄은 대문 버튼만 둔다(V1.54). V1.57: 돌아갈 곳이 없으면 그리지 않는다
    if (!R.onBack) return;
    box(20, 20, 150, 52, 'rgba(255,255,255,0.08)'); text('◀ 대문', 95, 46, { size: 22, align: 'center', color: '#e6edf5' }); hit(20, 20, 150, 52, () => R.onBack && R.onBack());
  }

  const WX = 110, WY = 110, WW = 1700, WH = 930;
  function popup() {
    const st = R.stats, c = R.ctx;
    box(0, 0, DW, DH, 'rgba(0,0,0,0.6)'); hit(0, 0, DW, DH, () => {});
    box(WX, WY, WW, WH, NAVY); c.strokeStyle = 'rgba(255,255,255,0.1)'; c.lineWidth = 2; c.strokeRect(WX + 1, WY + 1, WW - 2, WH - 2);
    // 제목 · 닫기
    box(WX + 30, WY + 28, 8, 44, YEL);
    text('전투 결과 상세', WX + 54, WY + 50, { size: 36, weight: 700 });
    text('체험판은 예시 전투 기록입니다 · 실제 게임에서는 방금 치른 전투의 기록이 나옵니다', WX + WW - 30, WY + 50, { size: 22, align: 'right', color: SUB, w: WW - 480 });
    // 웨이브 탭: [전체 · N라운드] [1 웨이브] …
    const ws = [...st.waves.keys()].sort((a, b) => a - b);
    if (R.wave !== TOTAL && !ws.includes(R.wave)) R.wave = TOTAL;
    let x = WX + 30; const ty = WY + 100;
    tabBtn('wt', `전체 · ${st.totalRounds}라운드`, x, ty, 220, 54, R.wave === TOTAL, () => setWave(TOTAL)); x += 232;
    for (const w of ws) { tabBtn('w' + w, `${w} 웨이브`, x, ty, 150, 54, R.wave === w, () => setWave(w)); x += 160; }
    if (R.wave !== TOTAL) text(`${st.rounds.get(R.wave) || 0}라운드`, x + 10, ty + 27, { size: 22, color: SUB });
    left(); right();
  }
  function setWave(w) { R.wave = w; R.scrollL = 0; R.scrollR = 0; }
  const LX = WX + 30, LY = WY + 172, LW = 720, LH = WH - 172 - 30;
  const RX = LX + LW + 24, RW = WX + WW - 30 - (LX + LW + 24);
  function list() { return entries(R.stats, R.wave, false); }
  function selected(rows) {
    let e = rows.find((r) => r.aid === R.sel);
    if (!e) { e = rows.slice().sort((a, b) => valueOf(b, R.tab) - valueOf(a, R.tab))[0]; R.sel = e ? e.aid : null; }
    return e;
  }
  function left() {
    const c = R.ctx, rows = list();
    TABS.forEach(([id, name], i) => tabBtn('tab' + id, name, LX + i * (LW + 6) / TABS.length, LY, (LW + 6) / TABS.length - 6, 60, R.tab === id, () => { R.tab = id; R.scrollR = 0; }));
    const top = LY + 76, h = LH - 76, rowH = 104;
    box(LX, top, LW, h, PANEL);
    const total = rows.reduce((s, e) => s + valueOf(e, R.tab), 0), max = Math.max(1, ...rows.map((e) => valueOf(e, R.tab)));
    const sorted = rows.slice().sort((a, b) => valueOf(b, R.tab) - valueOf(a, R.tab));
    R.maxL = Math.max(0, sorted.length * rowH + 8 - h); R.scrollL = Math.max(0, Math.min(R.maxL, R.scrollL));
    R.areas.L = { x: LX, y: top, w: LW, h };
    c.save(); c.beginPath(); c.rect(LX, top, LW, h); c.clip();
    sorted.forEach((e, i) => {
      const y = top + 8 + i * rowH - R.scrollL, on = e.aid === R.sel, v = valueOf(e, R.tab);
      box(LX + 8, y, LW - 16, rowH - 8, on ? 'rgba(255,207,4,0.12)' : CELL);
      if (on) { c.strokeStyle = YEL; c.lineWidth = 3; c.strokeRect(LX + 9.5, y + 1.5, LW - 19, rowH - 11); }
      face(e.unit, LX + 20, y + 8, 80);
      text(e.name, LX + 116, y + 30, { size: 26, weight: 700, w: 300 });
      text(R.tab === 'prot' ? v + '회' : fmt(v), LX + LW - 120, y + 30, { size: 28, weight: 700, align: 'right', color: YEL_TXT });
      text(pct(v, total), LX + LW - 24, y + 30, { size: 22, align: 'right', color: SUB });
      bar(LX + 116, y + 62, LW - 140, 14, v / max);
      if (y + rowH > top && y < top + h) hit(LX + 8, Math.max(top, y), LW - 16, Math.min(y + rowH - 8, top + h) - Math.max(top, y), () => { R.sel = e.aid; R.scrollR = 0; });
    });
    if (!sorted.length) text('기록 없음', LX + LW / 2, top + 60, { size: 24, align: 'center', color: SUB });
    c.restore();
  }
  function right() {
    const c = R.ctx, rows = list(), e = selected(rows), x = RX, y = LY;
    box(x, y, RW, LH, PANEL);
    if (!e) { text('전투원을 고르세요', x + RW / 2, y + 80, { size: 26, align: 'center', color: SUB }); return; }
    // 머리: 초상화 · 이름 · 역할 + 총량 칸
    face(e.unit, x + 24, y + 24, 128);
    text(e.name, x + 172, y + 64, { size: 34, weight: 700, w: 330 });
    text(roleOf(e.unit), x + 172, y + 112, { size: 24, color: SUB });
    const bx = x + 520, bw = RW - 544;
    const head = R.tab === 'dealt' ? ['총 가한 피해량', fmt(e.dealt)] : R.tab === 'taken' ? ['총 받은 피해량', fmt(e.taken)] : ['총 보호 횟수', e.prot + '회'];
    box(bx, y + 24, bw, 128, CELL); text(head[0], bx + 24, y + 56, { size: 24, color: SUB }); text(head[1], bx + bw - 24, y + 112, { size: 52, weight: 700, align: 'right', color: YEL_TXT, w: bw - 48 });
    // 3칸
    const cells = R.tab === 'dealt' ? [['총 공격횟수', e.atk + '회'], ['유효 공격횟수', e.hit + '회'], ['적중률', pct(e.hit, e.atk)]]
      : R.tab === 'taken' ? [['총 공격받은 횟수', e.recv + '회'], ['유효 공격받은 횟수', e.recvHit + '회'], ['회피율', pct(e.evade, e.recv)]]
        : [['보호한 횟수', e.prot + '회'], ['막아 낸 피해', fmt(e.protDmg)], ['보호받은 아군', Object.keys(e.protFor).length + '명']];
    const cy = y + 172, cw = (RW - 48 - 2 * 16) / 3;
    cells.forEach(([lb, v], i) => { const cx = x + 24 + i * (cw + 16); box(cx, cy, cw, 116, CELL); text(lb, cx + cw / 2, cy + 32, { size: 22, align: 'center', color: SUB, w: cw - 16 }); text(v, cx + cw / 2, cy + 80, { size: 36, weight: 700, align: 'center', color: YEL_TXT, w: cw - 16 }); });
    // 아래 목록: 스킬 기록 / 공격한 적 목록 / 보호한 아군
    const ly = cy + 140, lh = y + LH - 20 - ly;
    const titles = { dealt: ['스킬 기록', '사용', '가한 피해'], taken: ['공격한 적 목록', '', '받은 피해'], prot: ['보호한 아군', '', '보호 횟수'] }[R.tab];
    text(titles[0], x + 24, ly + 18, { size: 26, weight: 700 });
    if (titles[1]) text(titles[1], x + RW - 360, ly + 18, { size: 22, align: 'center', color: SUB });
    text(titles[2], x + RW - 24, ly + 18, { size: 22, align: 'right', color: SUB });
    box(x + 24, ly + 40, RW - 48, 2, LINE);
    let items;
    if (R.tab === 'dealt') items = Object.entries(e.skills).map(([k, s]) => ({ kind: 'skill', key: k, name: C.skillName(k), uses: s.uses, v: s.dmg })).sort((a, b) => b.v - a.v || b.uses - a.uses);
    else if (R.tab === 'taken') { // 공격한 적 목록: 같은 종류의 적은 한 줄로 묶는다
      const by = new Map();
      for (const [aid, v] of Object.entries(e.from)) { const u = R.battle.allUnits.find((q) => q.aid === +aid); const k = u ? u.key : aid; const it = by.get(k) || { kind: 'foe', unit: u, name: u ? u.name || C.mobName(u.key) : aid, v: 0 }; it.v += v; by.set(k, it); }
      items = [...by.values()].sort((a, b) => b.v - a.v);
    }
    else items = Object.entries(e.protFor).map(([aid, v]) => { const u = R.battle.allUnits.find((q) => q.aid === +aid); return { kind: 'ally', unit: u, name: u ? u.name : aid, v }; }).sort((a, b) => b.v - a.v);
    const top = ly + 50, h = lh - 50, rowH = 76, max = Math.max(1, ...items.map((i) => i.v));
    R.maxR = Math.max(0, items.length * rowH - h); R.scrollR = Math.max(0, Math.min(R.maxR, R.scrollR));
    R.areas.R = { x: x, y: top, w: RW, h };
    c.save(); c.beginPath(); c.rect(x, top, RW, h); c.clip();
    items.forEach((it, i) => {
      const ry = top + i * rowH - R.scrollR, mid = ry + rowH / 2;
      if (i % 2 === 0) box(x + 24, ry, RW - 48, rowH, 'rgba(255,255,255,0.03)');
      if (it.kind === 'skill') { const im = img('ui/skill/' + C.skillIcon(it.key) + '.png'); if (im) c.drawImage(im, x + 32, mid - 28, 56, 56); }
      else if (it.kind === 'foe') roundFace(it.unit, x + 60, mid, 28);
      else face(it.unit, x + 32, mid - 28, 56);
      text(it.name, x + 104, mid - (it.kind === 'skill' ? 0 : 12), { size: 24, w: it.kind === 'skill' ? RW - 560 : RW - 400 });
      if (it.kind === 'skill') text(it.uses + '회', x + RW - 360, mid, { size: 24, align: 'center' });
      else bar(x + 104, mid + 14, RW - 400, 12, it.v / max, it.kind === 'foe' ? 'rgb(255,120,100)' : YEL);
      text(it.kind === 'ally' ? it.v + '회' : fmt(it.v), x + RW - 24, mid, { size: 26, weight: 700, align: 'right', color: YEL_TXT });
    });
    if (!items.length) text(R.tab === 'dealt' ? '쓴 스킬이 없습니다' : R.tab === 'taken' ? '공격받지 않았습니다' : '보호한 적이 없습니다', x + RW / 2, top + 50, { size: 24, align: 'center', color: SUB });
    c.restore();
  }

  // ---------------------------------------------------------------- 입력
  function pt(ev) { const b = R.cv.getBoundingClientRect(), k = Math.min(b.width / DW, b.height / DH), r = { left: b.left + (b.width - DW * k) / 2, top: b.top + (b.height - DH * k) / 2, width: DW * k, height: DH * k }; /* 캔버스는 비율을 지켜 가운데에 그려진다(object-fit: contain): 그려진 자리 기준으로 바꾼다 */ return { x: (ev.clientX - r.left) * DW / r.width, y: (ev.clientY - r.top) * DH / r.height }; }
  function top(p) { for (let i = R.hits.length - 1; i >= 0; i--) { const h = R.hits[i]; if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h; } return null; }
  const inArea = (a, p) => a && p.x >= a.x && p.x <= a.x + a.w && p.y >= a.y && p.y <= a.y + a.h;
  R.tabs = TABS;
  let fling = 0;
  function stopFling() { if (fling) cancelAnimationFrame(fling); fling = 0; }
  function startFling(side, v) { // v: 화면 픽셀/밀리초. 감속하다 끝에 닿으면 멈춘다(그리기에서 0~끝으로 맞춘다)
    stopFling(); if (Math.abs(v) < 0.05) return; let last = performance.now();
    const step = (now) => { const dt = Math.min(40, now - last); last = now; v *= Math.pow(0.996, dt); const k = 'scroll' + side, b = R[k]; R[k] = b + v * dt; draw(); fling = Math.abs(v) < 0.02 || R[k] === b ? 0 : requestAnimationFrame(step); };
    fling = requestAnimationFrame(step);
  }
  R.click = (x, y) => { draw(); const h = top({ x, y }); if (h && h.fn) h.fn(); draw(); return !!h; };
  R.redraw = () => draw();
  R.collect = collect; R.entries = entries;

  R.enter = function (host, onBack) {
    R.onBack = onBack;
    if (!R.el) {
      R.el = document.createElement('div'); R.el.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#05080c';
      R.cv = document.createElement('canvas'); R.cv.width = DW; R.cv.height = DH; R.cv.style.cssText = 'max-width:100%;max-height:100%;aspect-ratio:16/9;width:100%;object-fit:contain';
      R.ctx = R.cv.getContext('2d'); R.el.appendChild(R.cv);
      // 누른 채 끌기(V1.54, 모바일 방식): 왼쪽 전투원 목록·오른쪽 기록 목록을 손을 따라 넘기고, 놓으면 관성으로 미끄러진다.
      //  10px 넘게 움직이면 끌기로 보고 누름 표시를 지우며, 손을 뗄 때 누름(탭)은 무시한다.
      let drag = null;
      R.cv.style.touchAction = 'none';
      R.cv.addEventListener('pointerdown', (ev) => {
        stopFling(); const p = pt(ev), h = top(p); R.down = h && h.id ? h.id : null;
        const side = inArea(R.areas.L, p) ? 'L' : inArea(R.areas.R, p) ? 'R' : null;
        drag = { x: p.x, y: p.y, side, s0: side ? R['scroll' + side] : 0, moved: false, trail: [{ y: p.y, t: performance.now() }] };
        try { R.cv.setPointerCapture(ev.pointerId); } catch (e) { /* 무시 */ }
        draw();
      });
      R.cv.addEventListener('pointermove', (ev) => {
        if (!drag) return; const p = pt(ev);
        if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) > 10) { drag.moved = true; if (R.down) { R.down = null; draw(); } }
        if (!drag.moved || !drag.side) return;
        const now = performance.now(); drag.trail.push({ y: p.y, t: now }); while (drag.trail.length > 2 && now - drag.trail[0].t > 100) drag.trail.shift();
        R['scroll' + drag.side] = drag.s0 - (p.y - drag.y); draw();
      });
      R.cv.addEventListener('pointerup', (ev) => {
        const d = drag; drag = null; R.down = null;
        if (d && d.moved) { if (!d.side) { draw(); return; } const a = d.trail[0], b = d.trail[d.trail.length - 1], dt = b.t - a.t; if (dt > 0 && performance.now() - b.t < 80) startFling(d.side, -(b.y - a.y) / dt); draw(); return; }
        const h = top(pt(ev)); if (h && h.fn) h.fn(); draw();
      });
      R.cv.addEventListener('pointercancel', () => { drag = null; R.down = null; draw(); });
      R.cv.addEventListener('wheel', (ev) => {
        ev.preventDefault(); const p = pt(ev);
        if (inArea(R.areas.L, p)) R.scrollL += ev.deltaY * 0.5; else if (inArea(R.areas.R, p)) R.scrollR += ev.deltaY * 0.5; draw();
      }, { passive: false });
    }
    host.appendChild(R.el);
    mock();
    R.open = true; R.wave = TOTAL; R.tab = 'dealt'; R.sel = null;
    draw();
  };
})();
