// =====================================================================================================
//  씬 화면 — 인게임 전투 화면(Scene_StageBattle + Panel_StageBattle)과 같은 구성을 1920x1080 캔버스에 그린다.
//  칸 좌표는 Scene_StageBattle.unity 의 spot(line1~3 / line1-1~3) 월드 좌표를 원근 투영한 값이고,
//  UI 는 Panel_StageBattle.prefab 의 구성(턴 순서 바, 스킬 패널, 행동 개시 버튼, 승인 버튼, 스킬 미리보기 창,
//  적 행동 예측 표식)을 원작 아틀라스 스프라이트(ui/sprites)로 따라 그린다. SD 는 라켓몬스터 방식(sandbox-sd.js).
// =====================================================================================================
(function () {
  const C = window.CORE, L = C.L, TT = C.TT, num = C.num, str = C.str;
  let W = 1920, H = 1080;
  const AP_FULL = () => L.C.AP_MAX || 20, AP_ACT = () => L.C.ACTIVE_ROUND || 10; // 라운드제 AP: 라운드 시작 상한 20, 행동 기준 10
  const SCENE = { canvas: null, ctx: null, zoom: 1, host: null, mouse: { x: -1, y: -1 }, hits: [], pops: [], last: 0, t: 0, status: '', statusUntil: 0, imgs: {}, tints: {}, running: false, hoverUnit: null };

  // ---------------------------------------------------------------- 그림 자료
  const img = (path) => PACKED.cached(SCENE.imgs, path); // 배포판은 ImageBitmap(개발자 도구에 그림이 남지 않음)
  const sprite = (name) => img('ui/sprites/' + name + '.png');
  const skillImg = (icon) => img('ui/skill/' + icon + '.png');
  const faceImg = (u) => { const n = C.tbarIcon(u); return n ? img('ui/tbar/' + n + '.png') : null; };
  function tinted(name, color) { // 흰색 스프라이트에 색을 입힌 사본(NGUI UISprite.color 와 같음)
    const key = name + '|' + color; let cv = SCENE.tints[key];
    if (cv !== undefined) return cv;
    const im = sprite(name); if (!im) return null;
    cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, cv.width, cv.height); g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0);
    SCENE.tints[key] = cv; return cv;
  }
  function drawSliced(ctx, name, x, y, w, h, opts) { // 9분할(테두리 값은 ui/sprites.json)
    opts = opts || {};
    const src = opts.color ? tinted(name, opts.color) : sprite(name); if (!src) return;
    const info = C.SPRITES[name], b = info ? info.b : [0, 0, 0, 0];
    const [l, t, r, bt] = b, sw = src.width, sh = src.height;
    ctx.save(); ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    if (!l && !t && !r && !bt) { ctx.drawImage(src, x, y, w, h); ctx.restore(); return; }
    const cw = Math.max(0, sw - l - r), ch = Math.max(0, sh - t - bt), dw = Math.max(0, w - l - r), dh = Math.max(0, h - t - bt);
    const parts = [[0, 0, l, t, x, y, l, t], [l, 0, cw, t, x + l, y, dw, t], [sw - r, 0, r, t, x + w - r, y, r, t],
      [0, t, l, ch, x, y + t, l, dh], [l, t, cw, ch, x + l, y + t, dw, dh], [sw - r, t, r, ch, x + w - r, y + t, r, dh],
      [0, sh - bt, l, bt, x, y + h - bt, l, bt], [l, sh - bt, cw, bt, x + l, y + h - bt, dw, bt], [sw - r, sh - bt, r, bt, x + w - r, y + h - bt, r, bt]];
    for (const p of parts) if (p[2] > 0 && p[3] > 0 && p[6] > 0 && p[7] > 0) ctx.drawImage(src, p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
    ctx.restore();
  }
  function drawImg(ctx, im, cx, cy, w, h, alpha) { if (!im) return; ctx.save(); if (alpha != null) ctx.globalAlpha = alpha; ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h); ctx.restore(); }
  function text(ctx, s, x, y, o) {
    o = o || {}; ctx.save();
    ctx.font = `${o.weight || 700} ${o.size || 20}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
    ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.base || 'middle';
    if (o.outline !== false) { ctx.lineJoin = 'round'; ctx.lineWidth = o.lw || 3; ctx.strokeStyle = o.outlineColor || 'rgba(0,0,0,.8)'; ctx.strokeText(s, x, y); }
    ctx.fillStyle = o.color || '#fff'; ctx.fillText(s, x, y);
    const w = ctx.measureText(s).width; ctx.restore(); return w;
  }
  function circleClip(ctx, im, cx, cy, d) { if (!im) return; ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, d / 2, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(im, cx - d / 2, cy - d / 2, d, d); ctx.restore(); }
  const hit = (x, y, w, h, kind, data, cursor) => SCENE.hits.push({ x, y, w, h, kind, data, cursor: cursor || 'pointer' });

  // ---------------------------------------------------------------- 전장 좌표 (Scene_StageBattle.unity spot 기준, 원근 투영)
  const PC_X = [[-32.73, -21.94, -11.44], [-34.61, -23.26, -12.10], [-36.52, -24.64, -12.83]];
  const MOB_X = [[12.49, 23.18, 33.68], [13.40, 24.49, 35.54], [14.19, 25.95, 37.45]];
  const ROW_Y = [6.17, -0.68, -8.41], ROW_Z = [34.4, 33.03, 32.15];
  const GY = 590, SX = 21, SY = 22, UNIT_H = 190;
  function cellPos(team, pos) { const r = Math.floor(pos / 3), c = pos % 3; const X = (team === 1 ? PC_X : MOB_X)[r][c]; const fieldScale = Math.min(1, (W - 100) / 1700, (H - 420) / 600); const f = 33 / ROW_Z[r] * fieldScale; const centerY = Math.min(H / 2 + 50, H - 315 - 190 * fieldScale); return { x: W / 2 + X * SX * f, y: centerY - ROW_Y[r] * SY * f, f, r, c }; }
  const unitPos = (u) => cellPos(u.team === 1 ? 1 : 0, u.gridPos);
  const unitBox = (u) => { const p = unitPos(u); const h = UNIT_H * p.f, w = 120 * p.f; return { x: p.x - w / 2, y: p.y - h, w, h, p }; };
  // 대상 선택 표식(빨간·초록 회전 삼각형)의 중심. 승인 버튼도 이 점에 맞춘다.
  const markCenter = (u) => { const bx = unitBox(u); return { x: bx.p.x, y: bx.y + bx.h * 0.55 }; };

  // ---------------------------------------------------------------- 캔버스
  SCENE.setWidth = function (w) { C.setup.autoResolution = !w; if (w) C.setup.aspect = w; SCENE.fit(); };
  SCENE.mount = function (host) {
    SCENE.host = host;
    W = +(C.setup.aspect || 1920); if (window.UI) { UI.width = W; UI.height = H; }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'scene-canvas';
    host.appendChild(cv); SCENE.canvas = cv; SCENE.ctx = cv.getContext('2d');
    const toLocal = (ev) => { const r = window.VIEW ? VIEW.rect(cv) : cv.getBoundingClientRect(), p = window.VIEW ? VIEW.point(ev) : { x: ev.clientX, y: ev.clientY }; return { x: (p.x - r.left) * W / r.width, y: (p.y - r.top) * H / r.height }; };
    cv.addEventListener('mousemove', (ev) => { SCENE.mouse = toLocal(ev); const h = hitAt(SCENE.mouse); cv.style.cursor = h ? h.cursor : 'default'; onHover(h); });
    cv.addEventListener('mouseleave', () => { SCENE.mouse = { x: -1, y: -1 }; onHover(null); });
    cv.addEventListener('mousedown', (ev) => { if (ev.button !== 0) return; SCENE.pressAt = toLocal(ev); });
    cv.addEventListener('mouseup', (ev) => { if (ev.button !== 0) return; if (SCENE.longPressed) { SCENE.longPressed = false; return; } const p = toLocal(ev); const d = SCENE.pressAt ? Math.hypot(p.x - SCENE.pressAt.x, p.y - SCENE.pressAt.y) : 0; if (d < 24) onClick(hitAt(p)); });
    // 길게 누르기(ObjectPicker 0.3초, 손가락도 같음): 유닛 위에서 누른 채 움직이지 않으면 상세 정보창(sandbox-detail.js)
    const stopPress = () => { clearTimeout(SCENE.pressTimer); SCENE.pressTimer = null; };
    cv.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !window.DETAIL || DETAIL.unit) return;
      SCENE.longPressed = false; stopPress(); const p0 = toLocal(ev); SCENE.pressStart = p0;
      const h0 = hitAt(p0); SCENE.pressUnit = h0 && h0.kind === 'unit' ? h0.data : null; SCENE.pressT0 = performance.now(); // 누르는 동안 로딩 고리(drawPressRing)
      SCENE.pressTimer = setTimeout(() => { SCENE.pressTimer = null; const h = hitAt(p0); if (h && h.kind === 'unit' && DETAIL.open(h.data)) SCENE.longPressed = true; }, DETAIL.LONG_PRESS);
    });
    cv.addEventListener('pointermove', (ev) => { if (SCENE.pressTimer && SCENE.pressStart) { const p = toLocal(ev); if (Math.hypot(p.x - SCENE.pressStart.x, p.y - SCENE.pressStart.y) >= 24) stopPress(); } });
    cv.addEventListener('pointerup', stopPress); cv.addEventListener('pointercancel', stopPress);
    cv.addEventListener('contextmenu', (ev) => { if (SCENE.longPressed || SCENE.pressTimer) ev.preventDefault(); });
    cv.addEventListener('wheel', (ev) => { if (window.DETAIL && DETAIL.unit && DETAIL.wheel(toLocal(ev), ev.deltaY, W, H)) ev.preventDefault(); }, { passive: false });
    SCENE.fit();
    if (!SCENE.running) { SCENE.running = true; tick(); }
  };
  SCENE.fit = function () {
    const host = SCENE.host, cv = SCENE.canvas; if (!host || !cv) return;
    const body = host.closest('.win-body') || host;
    const hw = Math.max(1, body.clientWidth || 800), hh = Math.max(1, body.clientHeight || 450);
    let cssW, cssH;
    if (C.setup.autoResolution !== false) {
      // 창 전체를 채우고 조작부는 기준 해상도에 맞춰 균일하게 확대·축소한다.
      //  원작 UIRoot 기준(1920x1080)보다 좁아지지 않게 해야 왼쪽 아래 턴 순서 바와 오른쪽 아래 스킬 패널이 원작처럼 떨어져 있다.
      const scale = Math.min(hw / 1920, hh / 1080);
      W = hw / scale; H = hh / scale; cssW = hw; cssH = hh;
    } else {
      W = +(C.setup.aspect || 2340); H = 1080;
      const scale = Math.min(hw / W, hh / H); cssW = W * scale; cssH = H * scale;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxW = Math.max(1, Math.round(cssW * dpr)), pxH = Math.max(1, Math.round(cssH * dpr));
    if (cv.width !== pxW || cv.height !== pxH) { cv.width = pxW; cv.height = pxH; }
    cv.style.width = cssW * SCENE.zoom + 'px'; cv.style.height = cssH * SCENE.zoom + 'px';
    if (window.UI) { UI.width = W; UI.height = H; }
    SCENE.resolution = { width: pxW, height: pxH, logicalWidth: W, logicalHeight: H, automatic: C.setup.autoResolution !== false };
  };
  function hitAt(p) { for (let i = SCENE.hits.length - 1; i >= 0; i--) { const h = SCENE.hits[i]; if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h; } return null; }
  function onHover(h) {
    const m = C.S.manual; SCENE.hoverUnit = h && h.kind === 'unit' ? h.data : null;
    if (!m || m.sel) return;
    if (h && h.kind === 'unit' && m.mode === 'skill' && m.cands) {
      const t = h.data;
      if (m.cands.kind === 'unit' && m.cands.units.includes(t)) { C.manualHover({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: t.aid, targetGridPos: 255 }); return; }
      if (m.cands.kind === 'cell' && m.cands.fixed === null && (t.team === 1) === (m.cands.side === 1) && m.cands.cells.includes(t.gridPos)) { C.manualHover({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: 0, targetGridPos: t.gridPos }); return; }
    }
    if (h && h.kind === 'cell' && m.mode === 'skill' && m.cands && m.cands.kind === 'cell' && m.cands.fixed === null && h.data.team === m.cands.side) { C.manualHover({ aid: m.unit.aid, skillKey: m.skill.key, targetAid: 0, targetGridPos: h.data.pos }); return; }
    if (m.hover) C.manualHover(null);
  }
  function onClick(h) {
    try { onClickInner(h); } catch (e) { console.error(e); SCENE.setStatus('선택을 처리하지 못했습니다. 다시 선택해 주세요.'); }
  }
  function onClickInner(h) {
    if (window.DETAIL && DETAIL.unit) { DETAIL.click(h); return; } // 상세 정보창이 떠 있으면 그 창만 누를 수 있다
    const S = C.S, m = S.manual;
    // V1.47: 라운드 되돌리기(유니티 방식). 선택 바가 떠 있으면 바 버튼·되돌리기 버튼·행동 개시·자동 전투만 누를 수 있다
    if (h && h.kind === 'rewind') { if (S.rw) C.rwClose(); else if (!C.rwOpen(false)) { const why = C.rwBlockReason(); if (why === 'no uses left') SCENE.setStatus(`되돌리기는 한 스테이지에 ${C.REWIND_MAX}회까지입니다.`); } return; }
    if (S.rw) {
      if (h && h.kind === 'rwPrev') C.rwStep(-1); else if (h && h.kind === 'rwNext') C.rwStep(1);
      else if (h && h.kind === 'rwCancel') C.rwClose(); else if (h && h.kind === 'rwGo') C.rwConfirm();
      else if (h && !S.rw.defeat && (h.kind === 'play' || h.kind === 'auto')) { /* 아래에서 처리: 지금 보이는 라운드로 확정 */ }
      else return;
    }
    if (h && (h.kind === 'unit' || h.kind === 'tslot')) C.inspect({ kind: 'unit', unit: h.data });
    if (h && h.kind === 'skill' && h.data) C.inspect({ kind: 'skill', skill: h.data, unit: m ? m.unit : (S.pending && S.pending.unit) || (S.lastAction && S.lastAction.actor) });
    if (!h) { if (m && m.sel && m.mode !== 'wait') C.manualCancelTarget(); return; } // 빈 곳 탭: 대상 선택 취소(ConfirmCancel)
    switch (h.kind) {
      case 'skill': if (m && h.data && !h.data.cooldownLeft) C.manualChooseSkill(h.data); break;
      case 'move': if (m) C.manualChooseMove(); break;
      case 'wait': if (m) C.manualChooseWait(); break;
      case 'confirm': if (m && m.sel && (!m.needPlay || (m.mode === 'move' && C.sysOn('moveConfirm')))) C.manualExecute(); break;
      case 'play': C.playConfirmed(); break;
      case 'pvEffects': SCENE.pvEffOpen = !SCENE.pvEffOpen; break;
      case 'pvExpand': SCENE.pvOpen = SCENE.pvOpen === h.data ? null : h.data; break; // V1.45: 잘린 줄 펼치기·접기(한 번에 한 줄)
      case 'restart': C.startBattle(); break;
      case 'auto': C.setAuto(!C.isAuto()); break;
      case 'speed': cycleSpeed(); break;
      case 'tslot': if (S.round) C.manualSelectUnit(h.data); break;
      case 'unit':
        if (m && C.manualClickUnit(h.data)) break;
        if (S.round && C.isPC(h.data) && C.manualSelectUnit(h.data)) break; // 구형: 아군을 누르면 그 전투원의 행동을 (다시) 고른다
        if (m && m.sel && m.mode !== 'wait') C.manualCancelTarget();
        break;
      case 'cell': if (m) C.manualClickCell(h.data.team, h.data.pos); break;
      case 'log': if (window.WM) WM.show('log'); break;
      default: break;
    }
  }
  SCENE.setStatus = (s) => { SCENE.status = s; SCENE.statusUntil = performance.now() + 4000; };
  C.on('status', SCENE.setStatus);
  // 피해 숫자는 동작 중간(hitDelay)에 뜨고, 그때까지 체력 막대는 이전 값을 유지한다(인게임 타이밍)
  SCENE.hp = new Map(); SCENE.hpHold = new Map();
  SCENE.actionArrows = [];
  C.on('rewind', () => { SCENE.hp = new Map(); SCENE.hpHold = new Map(); SCENE.actionArrows = []; SCENE.pops = []; SCENE.track = { pos: new Map(), enter: new Map(), winner: null, ruid: 0 }; });
  C.on('action', (info) => {
    addActionArrows(info);
    const at = performance.now() + (info.hitDelay || 0) * 1000;
    for (const p of info.pops) SCENE.pops.push({ aid: p.aid, text: p.text, cls: p.cls, t0: at, dy: (Math.random() - 0.5) * 20 });
    const b = C.S.battle; if (b) for (const u of b.units) { if (!SCENE.hp.has(u.aid)) SCENE.hp.set(u.aid, u.hp); SCENE.hpHold.set(u.aid, at); }
  });
  // 실행 당시의 칸을 저장하여 이동·사망 뒤에도 행동 경로를 유지한다.
  function addActionArrows(info) {
    const b = C.S.battle, a = info.actor, rec = info.rec;
    if (SCENE.arrowBattle !== b) { SCENE.arrowBattle = b; SCENE.actionArrows = []; }
    const point = (team, pos) => ({ team, pos });
    const start = point(a.team, rec.kind === 'move' ? rec.from : a.gridPos);
    const label = rec.kind === 'skill' ? C.skillName(rec.skill) : rec.kind === 'move' ? '이동' : '대기';
    let routes = info.routes || [];
    if (rec.kind === 'move') routes = [{ point: point(a.team, rec.to), kind: 'move' }];
    if (!routes.length) routes = [{ point: start, kind: 'self' }];
    const t0 = performance.now(), duration = Math.max(2200, (info.animDur || 0) * 1000 + 500);
    routes.forEach((r, i) => {
      const target = r.point ? null : C.byAid(r.aid);
      if (!r.point && !target) return;
      SCENE.actionArrows.push({ from: start, to: r.point || point(target.team, target.gridPos), label: C.unitName(a) + ' · ' + label + (r.kind === 'miss' ? ' · 회피' : ''), color: r.kind === 'move' ? '#7dc9ff' : r.kind === 'heal' || (target && target.team === a.team) ? '#8ef2b1' : a.team === 1 ? '#ffd36a' : '#ff8989', t0, duration, lane: i });
    });
    SCENE.actionArrows = SCENE.actionArrows.slice(-24);
  }
  function drawActionArrows(ctx, now) {
    if (SCENE.arrowBattle !== C.S.battle) { SCENE.actionArrows = []; return; }
    SCENE.actionArrows = SCENE.actionArrows.filter(a => now < a.t0 + a.duration);
    for (const a of SCENE.actionArrows) {
      const age = now - a.t0, fade = Math.min(1, age / 100, (a.duration - age) / 450);
      const p = cellPos(a.from.team, a.from.pos), q = cellPos(a.to.team, a.to.pos);
      const same = a.from.team === a.to.team && a.from.pos === a.to.pos;
      const x0 = p.x, y0 = p.y - 85 * p.f, x1 = same ? q.x + 28 : q.x, y1 = q.y - 100 * q.f;
      const cx = same ? x0 + 145 : (x0 + x1) / 2, cy = Math.min(y0, y1) - (same ? 160 : Math.min(190, 65 + Math.abs(x1 - x0) * 0.15)) - a.lane * 22;
      const t = Math.min(1, age / 320), ax = x0 + (cx - x0) * t, ay = y0 + (cy - y0) * t;
      const bx = cx + (x1 - cx) * t, by = cy + (y1 - cy) * t;
      const ex = ax + (bx - ax) * t, ey = ay + (by - ay) * t, angle = Math.atan2(by - ay, bx - ax);
      ctx.save(); ctx.globalAlpha = Math.max(0, fade); ctx.lineCap = 'round';
      const path = () => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(ax, ay, ex, ey); };
      path(); ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 9; ctx.stroke();
      path(); ctx.strokeStyle = a.color; ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - 18 * Math.cos(angle - .45), ey - 18 * Math.sin(angle - .45)); ctx.lineTo(ex - 18 * Math.cos(angle + .45), ey - 18 * Math.sin(angle + .45)); ctx.closePath(); ctx.fillStyle = a.color; ctx.fill();
      if (t > .6) {
        const lx = (x0 + 2 * cx + x1) / 4, ly = (y0 + 2 * cy + y1) / 4 - 19;
        ctx.font = '700 20px "Malgun Gothic", sans-serif'; const w = ctx.measureText(a.label).width + 22;
        ctx.fillStyle = 'rgba(15,20,28,.88)'; ctx.beginPath(); ctx.roundRect(lx - w / 2, ly - 16, w, 32, 7); ctx.fill();
        text(ctx, a.label, lx, ly, { size: 20, align: 'center', color: a.color, outline: false });
      }
      ctx.restore();
    }
  }
  function shownHp(u, now, dt) {
    let v = SCENE.hp.has(u.aid) ? SCENE.hp.get(u.aid) : u.hp;
    const hold = SCENE.hpHold.get(u.aid) || 0;
    if (now >= hold) { v += (u.hp - v) * Math.min(1, dt * 8); if (Math.abs(u.hp - v) < 1) v = u.hp; }
    SCENE.hp.set(u.aid, v); return v;
  }
  // AP 연출 단계 (Panel_StageBattle.coTurnApEffectEndCheck → coArrangeApTrackSlots). 단계 목록은 sandbox-core apPresentation 이 만든다
  function apPhase(now) {
    const an = C.S.apAnim; if (!an || !an.phases || !an.phases.length) return null;
    if (now < an.t0) return { name: 'wait', p: 0, an };
    let t = now - an.t0;
    for (const ph of an.phases) { if (t < ph.dur) return { name: ph.name, p: ph.dur > 0 ? t / ph.dur : 1, an }; t -= ph.dur; }
    return { name: 'done', p: 1, an };
  }
  // 게이지에 보일 AP: 경주 단계에서만 이전 값 → 현재 값으로 채운다. 경주를 생략한 라운드는 처음부터 현재 값
  function gaugeAp(pre, cur, ph) {
    if (!ph || ph.name === 'done' || ph.name === 'lineup' || ph.name === 'final' || ph.name === 'hold') return cur;
    const racing = ph.an.phases.some((p) => p.name === 'advance');
    if (ph.name === 'advance') return pre + (cur - pre) * ph.p;
    return racing ? pre : cur;
  }
  function shownAp(u, now) { const pre = u.preTurnPos === undefined ? u.turnPos : u.preTurnPos; return gaugeAp(pre, u.turnPos, apPhase(now)); }

  // ---------------------------------------------------------------- 매 프레임
  function tick() {
    setTimeout(tick, 33); // 가려진 창에서도 진행
    const now = performance.now(); const dt = Math.min(0.05, Math.max(0, (now - (SCENE.last || now)) / 1000)); SCENE.last = now; SCENE.t += dt;
    if (!SCENE.ctx) return;
    SCENE.dt = dt;
    renderSD(dt, now);
    draw(now);
  }
  function renderSD(dt, now) {
    const S = C.S, b = S.battle;
    if (!b || !C.sysOn('sd') || !window.SDL || !SDL.ok) return;
    const items = [];
    for (const u of b.units) {
      if (u.removed && !C.isPC(u)) continue;
      const rig = SDL.rigOf(u); if (!rig || SDL.failed[rig]) continue;
      if (!SDL.ready(rig)) continue;
      let an = S.anims.get(u.aid) || {};
      // 부활하면 사망 표시 상태를 되돌린다.
      if (u.hp > 0) { u._deathVisualAt = null; u._deathVisualDone = false; if (an.name === 'die') { S.anims.delete(u.aid); an = {}; } }
      if (u.hp <= 0) {
        if (u._deathVisualDone) { u._sdSlot = null; continue; }
        if (u._deathVisualAt == null) u._deathVisualAt = an.startedAt == null ? now : an.startedAt;
        const clip = u._sd && u._sd.tpl.data.clips.die;
        const duration = clip ? clip.dur * 1000 : 1500;
        const elapsed = now - u._deathVisualAt;
        if (elapsed > duration + 450) { u._deathVisualDone = true; u._sdSlot = null; SDL.release(u); continue; }
        an = { ...an, name: elapsed < 0 ? 'idle' : 'die' };
        u._deathVisualAlpha = elapsed > duration ? Math.max(0, 1 - (elapsed - duration) / 450) : 1;
      }
      if (an.until && now > an.until) { S.anims.delete(u.aid); an.name = null; }
      if (!an.name && an.tintUntil && now > an.tintUntil) S.anims.delete(u.aid);
      items.push({ holder: u, key: rig, anim: an.name || 'idle', h: 110, flip: C.isPC(u) ? C.optOn('sd', 'flipAlly') : C.optOn('sd', 'flipEnemy'),
        tint: an.tintUntil && now < an.tintUntil ? [1, 0.45, 0.45] : null, alpha: u.hp <= 0 ? u._deathVisualAlpha : 1, onEnd: () => { const cur = S.anims.get(u.aid); if (cur && cur.name !== 'move') S.anims.delete(u.aid); } });
    }
    SDL.renderFrame(items, dt);
  }

  // ---------------------------------------------------------------- 그리기
  function draw(now) {
    const ctx = SCENE.ctx, S = C.S, b = S.battle;
    ctx.setTransform(SCENE.canvas.width / W, 0, 0, SCENE.canvas.height / H, 0, 0);
    SCENE.hits = [];
    // 배경
    const bg = img('ui/bg/' + (C.setup.bg || 'route') + '.jpg');
    if (bg) { const k = Math.max(W / bg.width, H / bg.height); ctx.drawImage(bg, (W - bg.width * k) / 2, (H - bg.height * k) / 2, bg.width * k, bg.height * k); } else { ctx.fillStyle = '#1a2230'; ctx.fillRect(0, 0, W, H); }
    const grd = ctx.createLinearGradient(0, 300, 0, H); grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(0,0,0,.45)'); ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
    if (!b) { drawIdle(ctx); drawHud(ctx, now, null, null, []); return; }
    const m = S.manual, pv = S.preview, markers = C.intentMarkers();
    drawCells(ctx, m, pv);
    // 유닛(먼 줄부터)
    const units = b.units.filter((u) => !(u.removed && !C.isPC(u))).sort((x, y) => Math.floor(x.gridPos / 3) - Math.floor(y.gridPos / 3) || x.gridPos - y.gridPos);
    for (const u of units) drawUnit(ctx, u, now, m, pv, markers);
    drawPredictMarkers(ctx, markers); // 체력 바·이름표보다 아래 층에 그려 가리지 않게 한다 (V1.33)
    for (const u of units) drawUnitHud(ctx, u, m, pv, markers);
    for (const u of units) drawTurnIndicator(ctx, u);
    drawActionArrows(ctx, now);
    drawPops(ctx, now);
    drawHud(ctx, now, m, pv, markers);
    drawTopInfo(ctx);
    drawRewindPopup(ctx);
    if (S.result) drawResult(ctx, S.result);
    drawPressRing(ctx, now);
    if (window.DETAIL && DETAIL.unit) { SCENE.hits = []; DETAIL.draw(ctx, W, H, hit); } // 길게 누르기 상세 정보창(맨 위, 뒤는 누를 수 없음)
    if (SCENE.status && now < SCENE.statusUntil) text(ctx, SCENE.status, 24, H - 24, { size: 22, color: '#ffd86e' });
  }
  // 길게 누르기 로딩 연출: 유닛 위를 누르고 있는 동안 누른 자리에 속이 빈 흰 고리가 돌면서 정보창이 뜰 때까지 차오른다
  function drawPressRing(ctx, now) {
    if (!SCENE.pressTimer || !SCENE.pressUnit || !SCENE.pressStart || !window.DETAIL || DETAIL.unit) return;
    const k = Math.max(0, Math.min(1, (now - SCENE.pressT0) / DETAIL.LONG_PRESS)), p = SCENE.pressStart, R = 34;
    const a0 = -Math.PI / 2 + (now - SCENE.pressT0) / 1000 * Math.PI * 4; // 1초에 두 바퀴 회전
    ctx.save(); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 9; ctx.stroke(); // 바탕 그림자
    ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 5; ctx.stroke(); // 흐린 고리
    ctx.beginPath(); ctx.arc(p.x, p.y, R, a0, a0 + Math.PI * 2 * Math.max(0.08, k)); ctx.strokeStyle = '#fff'; ctx.lineWidth = 5; ctx.stroke(); // 차오르는 고리
    ctx.restore();
  }
  function drawIdle(ctx) {
    text(ctx, '배치 창에서 아군·적을 정하고 행동 개시(또는 오른쪽 창의 전투 시작)를 누르세요', W / 2, H / 2, { size: 30, align: 'center', color: '#dfe7f0' });
    for (let p = 0; p < 9; p++) { for (const team of [1, 0]) { const c = cellPos(team, p); drawCellMark(ctx, c, team === 1 ? 'rgba(90,200,120,.5)' : 'rgba(230,90,90,.5)'); text(ctx, String(p + 1), c.x, c.y - 10, { size: 18, align: 'center', color: '#fff' }); } }
  }
  function drawCellMark(ctx, c, color, strong) {
    const rx = 46 * c.f, ry = 16 * c.f;
    ctx.save(); ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2); ctx.strokeStyle = color; ctx.lineWidth = strong ? 4 : 2; ctx.stroke();
    if (strong) { ctx.fillStyle = color.replace(/[\d.]+\)$/, '.18)'); ctx.fill(); } ctx.restore();
  }
  // V1.43: 범위 스킬 피격 칸 표시(원작 StageMapData.SetGridViewSplashTarget → UI_Grid_Hit_Area). 대상(칸)을 고르면 스킬이 맞히는 칸을
  //  빈 칸까지 모두 켠다. 적 쪽 칸은 빨강(UI_Grid_enemy_Hit_Area), 아군 쪽 칸은 어두운 청록(UI_Grid_player_Hit_Area).
  //  열마다 0.1초씩 늦게 살짝 튀어 오르며 켜진다(CreatureTouchHit delay = Cell % 열 수 × 0.1).
  function hitAreaCells(m) {
    if (!m || !m.sel || m.sel.skillKey === C.MOVE || m.sel.skillKey === C.WAIT) return null;
    const u = m.unit, sk = u && (C.activeSkills(u).find((s) => s.key === m.sel.skillKey));
    if (!sk) return null;
    const tt = C.num(sk.table, 'TargetType'), grid = C.L.T('Table_Grid', C.str(sk.levelTable, 'GridIndex'));
    if (!grid) return null;
    const gd = C.L.combat.gridData(grid);
    let side, center;
    if (tt === TT.ENEMY_GRID || tt === TT.OUR_GRID) {
      if (m.sel.targetGridPos === undefined || m.sel.targetGridPos === 255) return null;
      side = m.cands && m.cands.side !== undefined ? m.cands.side : (tt === TT.ENEMY_GRID ? (C.isMob(u) ? 1 : 0) : (C.isMob(u) ? 0 : 1)); center = m.sel.targetGridPos;
    } else {
      const t = m.sel.targetAid ? C.byAid(m.sel.targetAid) : null; if (!t || gd.length < 2) return null; // 단일 대상은 표시하지 않는다
      side = t.team; center = t.oriGridPos !== undefined ? t.oriGridPos : t.gridPos;
    }
    const sp = C.num(grid, 'StandardPoint'), use = C.num(grid, 'UsePoint');
    const dr = (Math.floor(center / 3) + 1) - (Math.floor(sp / 3) + 1), dc = (center % 3) - (sp % 3);
    const cells = [];
    for (const g of gd) { const r = Math.floor((g.pos - 1) / 3) + 1 + (use ? dr : 0), c = (g.pos - 1) % 3 + (use ? dc : 0); if (c >= 0 && c <= 2 && r >= 1 && r <= 3) { const slot = (r - 1) * 3 + c; if (!cells.includes(slot)) cells.push(slot); } }
    return cells.length ? { side, cells, key: [m.sel.skillKey, side, center].join('|') } : null;
  }
  function drawHitArea(ctx, ha, now) {
    if (!SCENE._ha || SCENE._ha.key !== ha.key) SCENE._ha = { key: ha.key, t0: now };
    const cols = new Set(ha.cells.map((s) => s % 3)).size;
    const enemy = ha.side === 0;
    const fill = enemy ? [200, 36, 18] : [33, 84, 103], edge = enemy ? 'rgba(255,90,60,.95)' : 'rgba(90,200,230,.95)';
    for (const slot of ha.cells) {
      const c = cellPos(ha.side, slot), t = (now - SCENE._ha.t0) / 1000 - (slot % 3) % cols * 0.1;
      if (t <= 0) continue;
      const k = t < 0.12 ? t / 0.12 * 1.12 : t < 0.25 ? 1.12 - (t - 0.12) / 0.13 * 0.12 : 1; // 튀어 오름
      const pulse = 0.8 + 0.2 * Math.sin(now / 260);
      const rx = 68 * c.f * k, ry = 26 * c.f * k;
      ctx.save(); ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.shadowColor = edge; ctx.shadowBlur = 18 * c.f; ctx.fillStyle = `rgba(${fill[0]},${fill[1]},${fill[2]},${(0.78 * pulse).toFixed(3)})`; ctx.fill();
      ctx.shadowBlur = 0; ctx.lineWidth = 4; ctx.strokeStyle = edge; ctx.stroke(); ctx.restore();
    }
  }
  function drawCells(ctx, m, pv) {
    const b = C.S.battle;
    const ha = hitAreaCells(m); SCENE._haRects = ha ? ha.cells.map((slot) => { const c = cellPos(ha.side, slot); return { x: c.x - 72 * c.f, y: c.y - 30 * c.f, w: 144 * c.f, h: 60 * c.f }; }) : null;
    if (ha) drawHitArea(ctx, ha, performance.now()); else SCENE._ha = null;
    // 이동 후보 / 범위형 스킬 기준 칸 후보
    if (m && m.mode === 'move' && m.cands) for (const p of m.cands.cells) { const c = cellPos(1, p); drawCellMark(ctx, c, 'rgba(120,230,140,.9)', true); hit(c.x - 46 * c.f, c.y - 16 * c.f, 92 * c.f, 32 * c.f, 'cell', { team: 1, pos: p }); }
    if (m && m.mode === 'skill' && m.cands && m.cands.kind === 'cell' && m.cands.fixed === null && !m.sel) for (const p of m.cands.cells) { const c = cellPos(m.cands.side, p); drawCellMark(ctx, c, 'rgba(255,120,80,.9)', true); hit(c.x - 46 * c.f, c.y - 16 * c.f, 92 * c.f, 32 * c.f, 'cell', { team: m.cands.side, pos: p }); }
    if (m && m.sel && m.sel.skillKey === C.MOVE) { const c = cellPos(1, m.sel.targetGridPos); drawCellMark(ctx, c, 'rgba(120,230,140,1)', true); const im = faceImg(m.unit); if (im) circleClip(ctx, im, c.x, c.y - 40 * c.f, 60 * c.f); text(ctx, '이동', c.x, c.y + 20 * c.f, { size: 16, align: 'center', color: '#8ce62e' }); }
    // 미리보기 범위 칸(격자 배율)
    if (pv && C.sysOn('preview')) {
      for (const r of pv.targets) { if (r.dmgN === undefined && !r.ally) continue; const c = unitPos(r.unit); if (!ha) drawCellMark(ctx, c, r.ally ? 'rgba(120,200,255,.8)' : 'rgba(255,170,60,.9)', true); if (r.gridRate) text(ctx, Math.round(r.gridRate * 100) + '%', c.x, c.y + 24 * c.f, { size: 16, align: 'center', color: '#ffd86e' }); }
      if (!ha && pv.gridPos !== undefined && pv.gridPos !== 255 && (pv.tt === TT.ENEMY_GRID || pv.tt === TT.OUR_GRID)) { const side = pv.tt === TT.ENEMY_GRID ? (C.isMob(pv.actor) ? 1 : 0) : (C.isMob(pv.actor) ? 0 : 1); const c = cellPos(side, pv.gridPos); drawCellMark(ctx, c, 'rgba(255,230,120,1)', true); }
    }
    // 수동 선택 중 후보 유닛 칸
    if (m && m.mode === 'skill' && m.cands && m.cands.kind === 'unit' && !m.sel) for (const t of m.cands.units) { const c = unitPos(t); drawCellMark(ctx, c, 'rgba(255,90,70,.9)', true); }
    // 행동 중 유닛 칸
    const act = C.S.pending && C.S.pending.unit; if (act && b) { const c = unitPos(act); drawCellMark(ctx, c, 'rgba(255,255,255,.9)', true); }
  }
  function drawUnit(ctx, u, now, m, pv, markers) {
    if (u.hp <= 0 && u._deathVisualDone) return;
    const bx = unitBox(u), p = bx.p, dead = u.hp <= 0;
    const an = C.S.anims.get(u.aid) || {};
    let drawn = false;
    u._infoPt = null;
    if (C.sysOn('sd') && window.SDL && SDL.ok) {
      const k = (UNIT_H * p.f) / 110; // 칸 안 사람형 110px → 화면 유닛 높이
      drawn = SDL.drawTo(ctx, u, p.x, p.y, k, dead && an.name !== 'die' ? 0.35 : 1);
      if (drawn) u._infoPt = SDL.nodePoint(u, 'buffIcon', p.x, p.y, k); // UICreatureInfo 기준점(_buffIcon 특수 위치)
      // 큰 몬스터(빅 칙 등)는 리그의 기준점이 몸 가운데라 체력 바가 앞뒤 줄과 겹친다. 그림 꼭대기에서 일정 거리(보통 전투원과 같은 높이)보다 아래면 그만큼 올린다 (V1.35)
      if (u._infoPt && SDL.topY) { const top = SDL.topY(u, p.y, k); if (top != null) u._infoPt.y = Math.min(u._infoPt.y, top + 0.52 * UNIT_H * p.f); }
    }
    if (!drawn) { // 리그 없음: 실루엣 + 이름표
      const im = faceImg(u);
      ctx.save(); ctx.globalAlpha = dead ? 0.35 : 1;
      ctx.fillStyle = u.team === 1 ? 'rgba(80,160,110,.55)' : 'rgba(170,70,70,.55)'; ctx.beginPath(); ctx.roundRect(bx.x + bx.w * 0.2, bx.y + bx.h * 0.15, bx.w * 0.6, bx.h * 0.85, 12); ctx.fill();
      if (im) circleClip(ctx, im, p.x, bx.y + bx.h * 0.35, 90 * p.f); else text(ctx, C.unitName(u), p.x, bx.y + bx.h * 0.5, { size: 18 * p.f, align: 'center' });
      ctx.restore();
    }
    hit(bx.x, bx.y, bx.w, bx.h, 'unit', u);
  }
  function drawUnitHud(ctx, u, m, pv, markers) {
    const bx = unitBox(u), p = bx.p, dead = u.hp <= 0, S = C.S;
    const hud = C.sysOn('hud');
    // 펼친 정보(SelectView): 행동 차례인 아군(BattleSelectCreature)과 승인 대상(SKillConfirm)
    const selected = !!(m && m.sel && m.sel.targetAid === u.aid) || !!(S.pending && S.pending.unit === u && C.isPC(u));
    if (hud && !dead) drawCreatureInfo(ctx, u, m, pv, selected);
    if (false) {
      const bw = 96 * p.f, bh = 8 * p.f, x = p.x - bw / 2, y = p.y + 8 * p.f;
      ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(x - 1, y - 1, bw + 2, bh + 2);
      const hpv = shownHp(u, performance.now(), SCENE.dt || 0);
      ctx.fillStyle = u.team === 1 ? '#19c05a' : '#ff1a1a'; ctx.fillRect(x, y, bw * Math.max(0, Math.min(1, hpv / u.maxHp)), bh);
      if (pv && C.sysOn('preview')) { const r = pv.targets.find((t) => t.unit === u && t.dmgN !== undefined); if (r) { const left = Math.max(0, u.hp - r.dmgN); ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillRect(x + bw * (left / u.maxHp), y, bw * ((u.hp - left) / u.maxHp), bh); } }
      if (C.optOn('hud', 'names')) text(ctx, `Lv.${u.level} ${C.unitName(u)}`, p.x, y + bh + 12 * p.f, { size: 15 * p.f, align: 'center', color: '#fff' });
      // 효과 아이콘(최대 5개)
      const icons = (u.buffs || []).filter((b) => !b.isItem).slice(0, 5);
      icons.forEach((bf, i) => { const ic = (C.ICONS.buff[bf.key] || [])[0]; const im = ic ? sprite(ic) : null; if (im) ctx.drawImage(im, x + i * 22 * p.f, y - 26 * p.f, 20 * p.f, 20 * p.f); });
    }
    // 후보·선택 표시 (UI_Battle_main_Field_cursor_r / selectIcon)
    // 칸 대상 스킬(그리폰 화염 폭격 등)도 단일 대상처럼: 후보 칸에 선 전투원에게 후보 표식, 고른 칸의 범위에 드는 전투원(미리보기 결과, 없으면 그 칸의 전투원)에게 대상 표식 (V1.34)
    const cellSide = (side) => (u.team === 1) === (side === 1);
    const cellCand = m && !m.sel && m.mode === 'skill' && m.cands && m.cands.kind === 'cell' && m.cands.fixed === null && cellSide(m.cands.side) && m.cands.cells.includes(u.gridPos);
    const cellSel = m && m.sel && !m.sel.targetAid && m.sel.targetGridPos !== 255 && m.sel.skillKey !== C.MOVE && m.cands && m.cands.kind === 'cell' && cellSide(m.cands.side)
      && (pv && C.sysOn('preview') ? pv.targets.some((t) => t.unit === u && (t.dmgN !== undefined || t.ally)) : u.gridPos === m.sel.targetGridPos);
    const isCand = !dead && ((m && !m.sel && m.mode === 'skill' && m.cands && m.cands.kind === 'unit' && m.cands.units.includes(u)) || cellCand);
    const isSel = !dead && ((m && m.sel && m.sel.targetAid === u.aid) || cellSel);
    // UI_Cha_select_icon_Enemy 프리팹: 회전하지 않는 역삼각형(조각 3개 + 외곽선) + 가운데 TARGET 글자 + 아래 커서(0.5초 위아래 왕복).
    //  나타날 때 TweenScale 0 → 1 (0.5초). 화면 좌표는 아래가 양수이므로 원본의 세로 위치와 회전 부호를 뒤집는다.
    if (isCand || isSel) {
      const now = performance.now(); if (u._markT0 == null) u._markT0 = now;
      const g = u.team === 1 ? 'g' : 'r';
      const im = sprite('UI_Battle_Main_Field_Frame_selectIcon_' + g), ol = sprite('UI_Battle_Main_Field_Frame_selectIcon_outline_' + g);
      const tx = sprite('UI_Battle_Main_Field_Frame_select_onlyText_' + (g === 'r' ? 'R' : 'g')), cur = sprite('UI_Battle_main_Field_cursor_' + g);
      const pieces = [[32.4, -13.3, 0], [-3.4, 41.5, 120], [-32.6, -16.2, 240]];
      const grow = Math.min(1, (now - u._markT0) / 500);
      const scale = 0.85 * p.f * grow;
      const mc = markCenter(u);
      ctx.save(); ctx.translate(mc.x, mc.y); ctx.scale(scale, scale);
      ctx.save(); ctx.translate(0, -0.2);
      for (const [x, y, angle] of pieces) {
        ctx.save(); ctx.translate(x, -y); ctx.rotate(-angle * Math.PI / 180);
        if (im) ctx.drawImage(im, -36, -58, 72, 116);
        if (ol) ctx.drawImage(ol, -36, -58, 72, 116);
        ctx.restore();
      }
      ctx.restore();
      if (tx) ctx.drawImage(tx, -0.5 - 28, -8.8 - 9, 56, 18);
      const ph = (now / 500) % 2, by = -20 + 7.9 * (ph < 1 ? ph : 2 - ph); // TweenPosition y -20 ↔ -12.1 왕복
      if (cur) ctx.drawImage(cur, 0.4 - 11, -by - 13, 22, 26);
      ctx.restore();
    } else u._markT0 = null;
    if (false) { // (UICreatureInfo 프리팹으로 대체)
      const w = 190 * 1, x = p.x - w / 2, y = bx.y - 62;
      drawSliced(ctx, 'UI_Battle_Main_Field_Frame_mini', x, y, w, 20, { color: '#9c9c9c' });
      text(ctx, 'Lv.', x + 6, y + 10, { size: 13, color: '#ffd400' }); text(ctx, String(u.level), x + 28, y + 10, { size: 13, color: '#ffd100' }); text(ctx, C.unitName(u), x + 54, y + 10, { size: 13 });
      const r0 = pv && pv.targets.find((t) => t.unit === u && t.dmgN !== undefined); const dmg = r0 ? (C.optOn('preview', 'exact') ? r0.dmgN : r0.clientDmg) : 0;
      ctx.fillStyle = '#000'; ctx.fillRect(x + 4, y + 24, w - 8, 10); ctx.fillStyle = '#ff0303'; ctx.fillRect(x + 6, y + 25, (w - 12) * Math.max(0, Math.min(1, u.hp / u.maxHp)), 8);
      if (dmg) { ctx.fillStyle = 'rgba(255,255,255,.8)'; const left = Math.max(0, u.hp - dmg); ctx.fillRect(x + 6 + (w - 12) * (left / u.maxHp), y + 25, (w - 12) * ((u.hp - left) / u.maxHp), 8); if (left <= 0) { ctx.fillStyle = '#ffb000'; ctx.fillRect(x + 6, y + 23, 4, 12); } }
      text(ctx, 'HP', x + 6, y + 44, { size: 12 }); text(ctx, `${Math.max(0, Math.round(u.hp)).toLocaleString()} / ${Math.round(u.maxHp).toLocaleString()}`, x + 32, y + 44, { size: 12 });
      if (r0) { const hx = p.x, hy = y - 28; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.moveTo(hx - 70, hy - 18); ctx.lineTo(hx + 70, hy - 18); ctx.lineTo(hx + 56, hy + 18); ctx.lineTo(hx - 56, hy + 18); ctx.closePath(); ctx.fill(); text(ctx, '예상', hx - 44, hy - 2, { size: 16 }); text(ctx, Math.round(r0.hit * 100) + '%', hx + 30, hy, { size: 30, align: 'center' }); }
    }
    const hov = m && m.hover && m.hover.targetAid === u.aid; if (hov) { ctx.save(); ctx.strokeStyle = 'rgba(255,220,120,.9)'; ctx.lineWidth = 3; ctx.strokeRect(bx.x, bx.y, bx.w, bx.h); ctx.restore(); }
    // 원본 이미지는 이미 아래를 향한다. 원근 배율에 맞춰 머리 위에 표시한다.
    // 대기 표시(원작 WaitLb)
    const la = S.lastAction; if (la && la.rec.kind === 'wait' && la.actor === u && performance.now() - la.t0 < 1200) text(ctx, '대기', p.x, bx.y + bx.h * 0.4, { size: 35, align: 'center' });
    // 사망: 피해 반영 시점까지 살아 있는 모습으로 두었다가 쓰러진다
    void dead;
  }
  // 적 행동 예측 표식 (EnemyPredict.DrawEnemyPrediction): 대상 아군 머리 위 "예상 적이름 → 스킬명"
  function drawTurnIndicator(ctx, u) {
    const S = C.S, bx = unitBox(u), p = bx.p, dead = u.hp <= 0;
    const actingNow = S.round ? (S.manual ? S.manual.unit : null) : S.pending ? S.pending.unit : S.lastAction && performance.now() < S.lastAction.t0 + S.lastAction.animDur * 1000 ? S.lastAction.actor : null;
    if (!dead && actingNow === u) {
      {
        const scale = p.f, w = 64 * scale, h = 34 * scale;
        const bob = Math.sin(SCENE.t * 4) * 4 * scale;
        const x = p.x - w / 2, y = bx.y - 16 * scale - h + bob;
        ctx.save();
        ctx.shadowColor = '#ffb800'; ctx.shadowBlur = (8 + Math.sin(SCENE.t * 4) * 3) * scale;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w / 2, y + h); ctx.closePath();
        ctx.fillStyle = '#ffcf24'; ctx.fill();
        ctx.shadowBlur = 0; ctx.lineJoin = 'round'; ctx.lineWidth = 4 * scale; ctx.strokeStyle = '#29200b'; ctx.stroke();
        const badgeW = 96 * scale, badgeH = 29 * scale;
        roundPath(ctx, p.x - badgeW / 2, y - badgeH - 7 * scale, badgeW, badgeH, 6 * scale);
        ctx.fillStyle = 'rgba(25,20,8,0.96)'; ctx.fill(); ctx.lineWidth = 2 * scale; ctx.strokeStyle = '#ffcf24'; ctx.stroke();
        text(ctx, '현재 턴', p.x, y - badgeH / 2 - 7 * scale, { size: 22 * scale, align: 'center', color: '#ffdf62', outline: false });
        ctx.restore();
      }
    }
  }
  // 적 행동 예측 표식(V1.32): 몬스터 옆에 다음 행동의 스킬 아이콘을 둥글게 표시한다(붉은 테 = 공격, 푸른 테 = 이동·대기, 녹색 테 = 자기편 대상).
  // 대상이 정해진 행동이면 그 대상 머리 위에 같은 아이콘을 작게 겹쳐 보여 누가 맞을지 알린다. 글자 표식("예상 ○○ → 스킬")은 없앴다.
  function drawPredictMarkers(ctx, markers) {
    const stack = new Map();
    const drawIcon = (cx, cy, d, mk, ring) => {
      const im = skillImg(mk.icon);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, d / 2 + 3, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fill();
      if (im) circleClip(ctx, im, cx, cy, d); else { ctx.beginPath(); ctx.arc(cx, cy, d / 2, 0, Math.PI * 2); ctx.fillStyle = '#333'; ctx.fill(); }
      ctx.beginPath(); ctx.arc(cx, cy, d / 2 + 1.5, 0, Math.PI * 2); ctx.strokeStyle = ring; ctx.lineWidth = 3; ctx.stroke();
      ctx.restore();
    };
    for (const mk of markers) {
      if (mk.enemy.hp <= 0) continue;
      const tt = mk.skill ? num(mk.skill.table, 'TargetType') : -1;
      const friendly = tt === TT.SELF || tt === TT.OUR || tt === TT.OUR_GRID || tt === 8;
      const ring = mk.isMove || mk.isWait ? '#5ec8f0' : friendly ? '#8ce62e' : '#ff5a4a';
      const bx = unitBox(mk.enemy), f = bx.p.f;
      // 슬롯(칸) 기준 위치: 칸의 왼쪽, 발 높이보다 조금 위. 몬스터 크기와 무관하고 뒷줄 전투원의 체력 바(발 아래)와 겹치지 않는다 (V1.34)
      const d = 50 * f, cx = bx.p.x - 88 * f, cy = bx.p.y - 48 * f;
      drawIcon(cx, cy, d, mk, ring);
      if (mk.target && mk.target.hp > 0 && mk.target !== mk.enemy) {
        const tb = unitBox(mk.target);
        const key = mk.target.aid; const n = stack.get(key) || 0; stack.set(key, n + 1);
        const td = 34 * tb.p.f, tx = tb.p.x - 24 * tb.p.f + n * (td + 4), ty = Math.max(200, tb.y - 22 * tb.p.f);
        drawIcon(tx, ty, td, mk, ring);
      } else if (mk.targetGridPos !== 255 && !mk.target) {
        const c = cellPos(1, mk.targetGridPos);
        drawIcon(c.x, c.y - 40 * c.f, 40 * c.f, mk, ring);
      }
    }
  }
  function drawPops(ctx, now) {
    SCENE.pops = SCENE.pops.filter((p) => now - p.t0 < 1000);
    for (const p of SCENE.pops) { const u = C.byAid(p.aid); if (!u) continue; const bx = unitBox(u); const k = (now - p.t0) / 1000; const y = bx.y + bx.h * 0.45 - k * 60 + p.dy; const a = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8; text(ctx, p.text, bx.p.x, y, { size: p.cls === 'crit' ? 40 : p.cls === 'miss' ? 26 : 32, align: 'center', color: p.cls === 'heal' ? '#8ce62e' : p.cls === 'crit' ? '#ffb22e' : p.cls === 'miss' ? '#cfd8e3' : '#ff6e5a', outlineColor: `rgba(0,0,0,${0.8 * a})`, lw: 5 }); }
  }
  // 턴 순서 바 (wrapper/sprTurnBar + UIBattleCreature)
  // =====================================================================================================
  //  원작 프리팹 UI: Panel_StageBattle / UIBattleCreature / UICreatureInfo 의 위젯 배치를 그대로 그린다 (sandbox-ui.js)
  // =====================================================================================================
  // AP 트랙 상수: UIBattleCreature.cs AP_TRACK_LEFT_X -920 / RIGHT_X -15 / ALLY_Y 150 / ENEMY_Y 50 / FIRST_Y 100, _apWinnerScale 0.85,
  //  Panel_StageBattle._turnApSlotSpacing 102, _apWinnerSlotExtraSpacing 14, _turnApWaveEntryDuration 0.7, _turnApWaveEntryInterval 0.1, UIConstants.Scale65
  //  칸은 UI_BattleCreatureScroll/ScrollView(화면 왼쪽 아래 고정) 기준이고, ScrollView 패널의 잘림 영역(중심 -555,155 크기 1150x310) 밖은 그리지 않는다.
  const AP_TRACK = { LEFT_X: -920, RIGHT_X: -15, ALLY_Y: 150, ENEMY_Y: 50, FIRST_Y: 100, SLOT: 102, WINNER_GAP: 14, SCALE: 0.65, WINNER_SCALE: 0.85, WAVE_ENTRY: 0.7, WAVE_INTERVAL: 0.1, CLIP: [-555, 155, 1150, 310] };
  function hitFromUi(o, rect, kind) { hit(rect.x, rect.y, rect.w, rect.h, kind.kind || kind, kind.data); }
  // 배속 버튼(2026-10-31): 오른쪽 위, 원작의 쓰지 않는 화면 버튼(btnScreen) 자리. 누를 때마다 x1 → x2 → x5 → MAX. 설정 패널의 연출 속도와 같은 값
  const SPEED_LABEL = { 1: 'x1', 2: 'x2', 3: 'x5', 4: 'MAX' };
  function drawSpeedButton(ctx) {
    const spd = SPEED_LABEL[+C.setup.speed] ? +C.setup.speed : 1;
    const bx = W / 2 + 843, by = H / 2 - 432, bw = 175, bh = 64;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = spd === 1 ? 'rgba(223,231,240,.7)' : '#ffd166'; ctx.lineWidth = 2; ctx.strokeRect(bx + 1, by + 1, bw - 2, bh - 2);
    ctx.restore();
    text(ctx, '배속', bx + 16, by + bh / 2, { size: 20, color: '#dfe7f0' });
    text(ctx, SPEED_LABEL[spd], bx + bw - 16, by + bh / 2, { size: 30, align: 'right', color: spd === 1 ? '#fff' : '#ffd166' });
    hit(bx, by, bw, bh, 'speed', null);
  }
  // V1.47: 라운드 되돌리기 버튼 — 유니티 클라처럼 상단 아이콘 줄(battleBtnGrid)의 BGM 버튼 왼쪽에 같은 원형 버튼(UI_Icon_Rotate 좌우 반전),
  //  오른쪽 아래에 남은 횟수(0이면 빨강). 쓸 수 없을 때는 흐리게(UIButton 비활성).
  function drawRewindButton(ctx) {
    const S = C.S; if (!S.battle) return;
    const bgm = UI.find('battle', 'battleBGMSetting/battleBGMSetting'), br = bgm ? bgm.rect : [303, 443, 357, 497]; // BGM 버튼 한 칸(90) 왼쪽, 그리드 맨 앞
    const cx = W / 2 + (br[0] + br[2]) / 2 - 90, cy = H / 2 - (br[1] + br[3]) / 2, left = S.rewindLeft == null ? C.REWIND_MAX : S.rewindLeft;
    const usable = !!S.rw || !C.rwBlockReason();
    ctx.save(); if (!usable) ctx.globalAlpha = 0.45;
    const glow = sprite('glow'); if (glow) { ctx.save(); ctx.globalAlpha *= 0.253; ctx.filter = 'brightness(0)'; ctx.drawImage(glow, cx - 57, cy - 57, 114, 114); ctx.restore(); }
    const bg = sprite('circle_128');
    if (bg) { ctx.save(); ctx.globalAlpha *= 0.49; ctx.filter = 'brightness(0.57)'; ctx.drawImage(bg, cx - 27, cy - 27, 54, 54); ctx.restore(); }
    else { ctx.fillStyle = 'rgba(146,146,146,.49)'; ctx.beginPath(); ctx.arc(cx, cy, 27, 0, Math.PI * 2); ctx.fill(); }
    const ic = sprite('UI_Icon_Rotate');
    if (ic) { ctx.save(); ctx.translate(cx, cy); ctx.scale(-1, 1); ctx.drawImage(ic, -16, -17, 32, 34); ctx.restore(); }
    else { // 아이콘이 없을 때: 반시계 화살표
      ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(cx, cy, 11, -Math.PI * 0.15, Math.PI * 1.35); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); const ax = cx + 11 * Math.cos(-Math.PI * 0.15), ay = cy + 11 * Math.sin(-Math.PI * 0.15); ctx.moveTo(ax + 7, ay - 2); ctx.lineTo(ax - 4, ay - 8); ctx.lineTo(ax - 2, ay + 5); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    ctx.restore();
    text(ctx, String(left), cx + 54 * 0.38, cy + 54 * 0.38, { size: 22, align: 'center', color: left > 0 ? '#fff' : '#ff5959' });
    hit(cx - 30, cy - 30, 60, 60, 'rewind', null);
  }
  // 선택 바(RoundRewindBar): 화면 가운데 400x224. 남은 횟수 / [◀] N라운드 [▶] / [취소] [되돌리기]
  function drawRewindPopup(ctx) {
    const S = C.S, R = S.rw;
    if (S.rwBanner) { const t = (performance.now() - S.rwBanner.t0) / 1000; if (t > 1.4) S.rwBanner = null; else { ctx.save(); ctx.globalAlpha = t < 0.2 ? t / 0.2 : t > 1.1 ? (1.4 - t) / 0.3 : 1; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, H / 2 - 60, W, 120); ctx.restore(); text(ctx, `Round ${String(S.rwBanner.round).padStart(2, '0')}`, W / 2, H / 2, { size: 64, align: 'center', color: '#ffd200', lw: 6 }); } }
    if (!R || !S.battle) return;
    const BW = 400, BH = 224, cx = W / 2, cy = H / 2, X = (x) => cx + x, Y = (y) => cy - y;
    const BTN = 'rgba(64,64,64,.95)', GO = 'rgb(242,184,13)', DIS = 'rgba(64,64,64,.4)';
    hit(cx - BW / 2, cy - BH / 2, BW, BH, 'rwPanel', null, 'default');
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(cx - BW / 2, cy - BH / 2, BW, BH); ctx.restore();
    const box = (x, y, w, h, col, kind) => { ctx.save(); ctx.fillStyle = col; ctx.fillRect(X(x) - w / 2, Y(y) - h / 2, w, h); ctx.restore(); if (kind) hit(X(x) - w / 2, Y(y) - h / 2, w, h, kind); };
    // 남은 횟수
    { const a = '남은 횟수 ', n = String(S.rewindLeft), c = ` / ${C.REWIND_MAX}`; ctx.save(); ctx.font = '700 26px "Noto Sans KR", "Malgun Gothic", sans-serif'; const w = ctx.measureText(a + n + c).width; ctx.restore();
      let px = X(0) - w / 2; px += text(ctx, a, px, Y(82), { size: 26 }); px += text(ctx, n, px, Y(82), { size: 26, color: '#ffd200' }); text(ctx, c, px, Y(82), { size: 26 }); }
    // ◀ N라운드 ▶
    const i = R.index, last = R.list.length - 1, e = R.list[i];
    box(-148, 22, 72, 64, i > 0 ? BTN : DIS, 'rwPrev'); text(ctx, '◀', X(-148), Y(22), { size: 30, align: 'center' });
    box(148, 22, 72, 64, i < last ? BTN : DIS, 'rwNext'); text(ctx, '▶', X(148), Y(22), { size: 30, align: 'center' });
    if (i === last && R.defeat) text(ctx, '패배', X(0), Y(22), { size: 36, align: 'center', color: '#ff5050' });
    else if (i === last) { ctx.save(); ctx.font = '700 36px "Noto Sans KR", "Malgun Gothic", sans-serif'; const w1 = ctx.measureText(`${e.round}라운드 `).width; ctx.font = '700 36px "Noto Sans KR", "Malgun Gothic", sans-serif'; const w2 = ctx.measureText('(현재)').width; ctx.restore();
      const px = X(0) - (w1 + w2) / 2; text(ctx, `${e.round}라운드 `, px, Y(22), { size: 36 }); text(ctx, '(현재)', px + w1, Y(22), { size: 36, color: '#aaaaaa' }); }
    else text(ctx, `${e.round}라운드`, X(0), Y(22), { size: 36, align: 'center', color: '#ffd200' });
    box(0, -22, BW - 40, 2, 'rgba(255,255,255,.15)');
    box(-90, -66, 164, 64, BTN, 'rwCancel'); text(ctx, '취소', X(-90), Y(-66), { size: 30, align: 'center' });
    box(90, -66, 164, 64, GO, 'rwGo'); text(ctx, '되돌리기', X(90), Y(-66), { size: 30, align: 'center', color: '#000', outline: false });
  }
  function cycleSpeed() {
    const order = [1, 2, 3, 4]; const cur = order.includes(+C.setup.speed) ? +C.setup.speed : 1;
    C.setup.speed = order[(order.indexOf(cur) + 1) % order.length]; C.saveSetup();
    const sel = document.getElementById('speed'); if (sel) sel.value = String(C.setup.speed); // 설정 패널의 연출 속도 선택과 맞춤
    SCENE.setStatus('연출 속도 ' + SPEED_LABEL[C.setup.speed] + (C.setup.speed === 4 ? ' (연출 없음)' : ''));
  }
  // 오른쪽 아래 스킬 패널 — 라이브 전투 화면(2400x1200 캡처)에서 잰 배치를 설계 좌표(1080 기준)로 환산해 화면 오른쪽 아래에 붙인다.
  //  패널 바탕(사다리꼴) → 헤더 띠("스킬명 : …", 속성 아이콘) → 오른쪽 버프 띠 → "AP n" → 버튼 4개(원형 아이콘 + AP 배지 + 3x3 범위 격자)
  const SKP = { pitch: 122.4, grid0: -513, circleDx: -18, circleY: -166, circleR: 41, ringR: 36, iconD: 70, boxW: 76, boxBottom: -14, badgeY: -113, badgeW: 68, badgeH: 25, cell: 18, cellPitch: 21.6, gridTopY: -83 };
  function roundPath(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function drawSkillPanel(ctx, now, m, who) {
    const R = W, B = H, S = C.S, u = S.pending && S.pending.unit;
    ctx.save();
    // 바탕
    ctx.beginPath(); ctx.moveTo(R - 612, B - 288); ctx.lineTo(R, B - 288); ctx.lineTo(R, B); ctx.lineTo(R - 693, B); ctx.closePath();
    ctx.fillStyle = 'rgba(30,36,46,0.74)'; ctx.fill();
    ctx.strokeStyle = 'rgba(120,130,145,0.35)'; ctx.lineWidth = 2; ctx.stroke();
    // 헤더 띠 (왼쪽 끝 사선) + 속성 아이콘 + 글자
    const curSk = m && m.skill;
    ctx.beginPath(); ctx.moveTo(R - 616, B - 279); ctx.lineTo(R - 345, B - 279); ctx.lineTo(R - 330, B - 236); ctx.lineTo(R - 639, B - 236); ctx.closePath();
    ctx.fillStyle = 'rgba(206,211,218,0.88)'; ctx.fill();
    const attr = curSk ? (['UI_Battle_Atktype_normal', 'UI_Battle_Atktype_fire', 'UI_Battle_Atktype_ice', 'UI_Battle_Atktype_electric'][num(curSk.levelTable, 'MagicSkillAttrType')] || 'UI_Battle_Atktype_normal') : 'UI_Battle_Atktype_normal';
    const at = sprite(attr); if (at) ctx.drawImage(at, R - 623, B - 278, 40, 40);
    const head = m ? (curSk ? `스킬명 : ${C.skillName(curSk.key)}` : m.mode === 'move' ? '이동' : m.mode === 'wait' ? '대기' : '전술 정보') : (u ? `${C.unitName(u)} 행동 중` : '전술 정보');
    text(ctx, head, R - 576, B - 257, { size: 27, color: '#2a2e36', outline: false });
    // 오른쪽 버프 띠 (스킬 효과 아이콘)
    ctx.beginPath(); ctx.moveTo(R - 333, B - 261); ctx.lineTo(R, B - 261); ctx.lineTo(R, B - 219); ctx.lineTo(R - 318, B - 219); ctx.closePath();
    ctx.fillStyle = 'rgba(170,178,190,0.80)'; ctx.fill();
    const effs = curSk && who ? C.effectsOf(who, curSk).filter((e) => e.icon).slice(0, 5) : [];
    effs.forEach((e, i) => { const im = sprite(e.icon); if (im) ctx.drawImage(im, R - 290 + i * 40, B - 257, 34, 34); });
    // 총 AP (total_AP: "AP n 행동점수") — 고른 칸의 남은 AP
    if (m && m.slot) { text(ctx, 'AP', R - 735, B - 205, { size: 24, color: '#5ec8f0' }); text(ctx, (Math.round(m.slot.ap * 100) / 100).toString(), R - 695, B - 210, { size: 38, color: '#fff' }); text(ctx, '행동점수', R - 735, B - 172, { size: 19, color: '#c8d2de' }); }
    // 버튼 4개
    const skills = who ? C.activeSkills(who) : [];
    const s1 = skills.find((s) => C.slotOf(s) === 1), s2 = skills.find((s) => C.slotOf(s) === 2);
    const btns = [['skill', s1], ['skill', s2], ['move', null], ['wait', null]];
    const enabled = !!m;
    btns.forEach(([kind, sk], k) => {
      const gx = R + SKP.grid0 + k * SKP.pitch, cx = gx + SKP.circleDx, cy = B + SKP.circleY;
      const sel = m && ((kind === 'skill' && sk && m.skill === sk) || (kind === 'move' && m.mode === 'move') || (kind === 'wait' && m.mode === 'wait'));
      const cd = kind === 'skill' && sk && sk.cooldownLeft > 0;
      const usable = enabled && !cd && (kind !== 'skill' || !!sk) && !(kind === 'move' && S.pending && S.pending.turn && S.pending.turn.isMoveFollowup);
      const icon = kind === 'skill' ? (sk ? skillImg(C.skillIcon(sk.key)) : null) : skillImg(kind === 'move' ? 'SkillIconCircle_Move' : 'SkillIconCircle_Wait');
      ctx.save(); ctx.globalAlpha = usable ? 1 : 0.5;
      // 아래 상자 (선택 시 금색 발광)
      const bx = gx - SKP.boxW / 2, by = cy, bh = (B + SKP.boxBottom) - by;
      if (sel) { ctx.shadowColor = 'rgba(255,190,70,0.9)'; ctx.shadowBlur = 28; }
      roundPath(ctx, bx, by, SKP.boxW, bh, 12); ctx.fillStyle = sel ? 'rgba(232,160,44,0.92)' : 'rgba(26,28,34,0.9)'; ctx.fill(); ctx.shadowBlur = 0;
      ctx.strokeStyle = sel ? 'rgba(255,220,120,0.9)' : 'rgba(90,95,105,0.8)'; ctx.lineWidth = 2; ctx.stroke();
      // 원형 아이콘
      ctx.beginPath(); ctx.arc(cx, cy, SKP.circleR, 0, Math.PI * 2); ctx.fillStyle = sel ? '#e9a62e' : '#101216'; ctx.fill();
      if (icon) circleClip(ctx, icon, cx, cy, SKP.iconD); else { ctx.fillStyle = '#2a2d35'; ctx.beginPath(); ctx.arc(cx, cy, SKP.iconD / 2, 0, Math.PI * 2); ctx.fill(); }
      ctx.beginPath(); ctx.arc(cx, cy, SKP.ringR, 0, Math.PI * 2); ctx.strokeStyle = sel ? '#fff1b0' : '#e8b830'; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, SKP.circleR - 1, -Math.PI * 0.62, Math.PI * 0.12); ctx.strokeStyle = 'rgba(255,244,210,0.95)'; ctx.lineWidth = 3; ctx.stroke();
      if (sel) { ctx.beginPath(); ctx.arc(cx, cy, SKP.circleR + 4, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,200,80,0.7)'; ctx.lineWidth = 4; ctx.stroke(); }
      // 확인 대상 스킬(주소 인자 focusSkill): 하늘색 겹테로 강조하고 상자 밑에 "확인 대상" 표기
      if (kind === 'skill' && sk && C.setup.focusSkill === sk.key) {
        ctx.save(); ctx.globalAlpha = 1; ctx.shadowColor = 'rgba(94,200,240,0.9)'; ctx.shadowBlur = 18;
        ctx.beginPath(); ctx.arc(cx, cy, SKP.circleR + 9, 0, Math.PI * 2); ctx.strokeStyle = '#5ec8f0'; ctx.lineWidth = 4; ctx.stroke(); ctx.shadowBlur = 0;
        text(ctx, '확인 대상', cx, cy - SKP.circleR - 16, { size: 18, align: 'center', color: '#5ec8f0' });
        ctx.restore();
      }
      // 쿨다운 배지
      if (cd) { ctx.beginPath(); ctx.arc(cx + 45, cy + 27, 13, 0, Math.PI * 2); ctx.fillStyle = '#15171c'; ctx.fill(); ctx.strokeStyle = '#e8b830'; ctx.lineWidth = 2; ctx.stroke(); text(ctx, String(sk.cooldownLeft), cx + 45, cy + 28, { size: 18, align: 'center', outline: false }); }
      // AP 배지 / Move / Wait
      const bcx = gx + 16, bcy = B + SKP.badgeY;
      roundPath(ctx, bcx - SKP.badgeW / 2, bcy - SKP.badgeH / 2, SKP.badgeW, SKP.badgeH, 12); ctx.fillStyle = 'rgba(14,15,19,0.95)'; ctx.fill(); ctx.strokeStyle = 'rgba(200,170,90,0.9)'; ctx.lineWidth = 1.5; ctx.stroke();
      const apBadge = true; // 구형: 스킬 버튼마다 소모 AP(skill_AP_box) 표시
      if (kind === 'skill' && apBadge) { const ap = sk && who ? L.battle.actionCost(who, sk.key) : 0; const w1 = text(ctx, 'AP', bcx - 24, bcy + 1, { size: 19, color: '#5ec8f0', outline: false }); text(ctx, `-${ap}`, bcx - 24 + w1 + 4, bcy + 1, { size: 23, color: '#fff', outline: false }); }
      else if (kind === 'skill') text(ctx, `Skill${k + 1}`, bcx, bcy + 1, { size: 21, align: 'center', color: '#fff', outline: false });
      else if (kind === 'move') { const w1 = text(ctx, 'AP', bcx - 24, bcy + 1, { size: 19, color: '#5ec8f0', outline: false }); text(ctx, '-' + (L.C.TURN_POINT_MOVE || 2), bcx - 24 + w1 + 4, bcy + 1, { size: 23, color: '#fff', outline: false }); }
      else if (kind === 'wait') { const w1 = text(ctx, 'AP', bcx - 24, bcy + 1, { size: 19, color: '#5ec8f0', outline: false }); text(ctx, '-' + (L.C.TURN_POINT_WAIT || 1), bcx - 24 + w1 + 4, bcy + 1, { size: 23, color: '#fff', outline: false }); }
      else text(ctx, kind === 'move' ? 'Move' : 'Wait', bcx, bcy + 1, { size: 23, align: 'center', color: '#fff', outline: false });
      // 3x3 범위 격자
      let on = [];
      if (kind === 'skill' && sk) { const gd = L.combat.gridData(L.T('Table_Grid', str(sk.levelTable, 'GridIndex'))); on = gd.filter((g) => g.persent).map((g) => g.pos - 1); }
      else if (kind === 'move' && who && S.battle) on = L.ai.emptyGridPosList(S.battle, who).slice();
      else if (kind === 'wait' && who) on = [who.gridPos];
      for (let i = 0; i < 9; i++) { const c = i % 3, r = Math.floor(i / 3); const x = gx + (c - 1) * SKP.cellPitch - SKP.cell / 2, y = B + SKP.gridTopY + r * SKP.cellPitch - SKP.cell / 2; ctx.fillStyle = on.includes(i) ? '#f5c518' : (sel ? 'rgba(120,80,20,0.7)' : 'rgba(62,66,74,0.95)'); ctx.fillRect(x, y, SKP.cell, SKP.cell); }
      ctx.restore();
      if (usable || (kind === 'skill' && sk)) hit(gx - 50, cy - 48, 100, (B + SKP.boxBottom) - (cy - 48), kind, sk);
    });
    ctx.restore();
  }
  function drawHud(ctx, now, m, pv, markers) {
    const lay = UI.layout('battle'); if (!lay.length) return;
    const S = C.S, b = S.battle, u = S.pending && S.pending.unit;
    const ov = {};
    ov['UI_penel_rightTop/btnScreen'] = { active: false };
    ov['UI_penel_rightTop/btnAnomaly'] = { active: false };
    ov['btnBattleLog/Label (1)'] = { text: '기록' };
    // 실행 중 쓰지 않거나 숨겨 두는 것들(원작 코드가 끄거나 화면 밖에 두는 것)
    for (const k of ['Panel_StageBattle/lblScreenRound', 'UICreatureTooltip', 'Panel_StageBattle/lblBtnT', 'lblCenterDesc', 'targetCutIn', 'targetCut_ori', 'CutIn1', 'CutIn2', 'CutIn3', 'Panel_StageBattle/GameObject', 'btnStepBytStep', 'player_squad', 'UI_penel_bottom/skill_penel', 'delayWrapper', 'transLine1_2', 'transLine2_3', 'skill_icon_frame (2)', 'skill_icon_frame (3)', 'tactic_viewer', 'speed_control', 'btnBattleLog/bg']) ov[k] = { active: false };
    // 오른쪽 위: 자동 전투 토글 (BattleAutoActive / BattleAutoLock), LOG
    const auto = C.isAuto();
    ov['battleAuto/BattleAutoActive'] = { active: auto, hit: 'auto' }; ov['battleAuto/BattleAutoLock'] = { active: !auto, hit: 'auto' };
    ov['BattleAutoActive/BgSp'] = { hit: 'auto' }; ov['BattleAutoLock/BgSp'] = { hit: 'auto' };
    ov['UI_penel_rightTop/btnBattleLog'] = { hit: 'log' };
    // 행동 개시 (이동·대기 확정 시에만 켜짐: UpdateCurrentRoundPlayButton)
    const moveConfirm = false; // 구형: 이동은 칸을 누르면 바로 예약된다
    const canPlay = !b || !!S.result || !!(S.round && S.round.ready); // 구형: 모든 전투원의 행동을 고르면 켜짐(SetPlayButtonCheck)
    ov['wrapper/round_label_main'] = { active: !!b, text: 'Round' }; ov['round_label_main/round_label_count'] = { active: !!b, text: b ? String(b.round).padStart(2, '0') : '' }; // SetRoundText
    ov['UI_penel_right/play_btn_Eye guidance/play_btn_root'] = { active: canPlay }; // 실행할 행동(이동·대기 확정)이 있을 때만 표시
    ov['play_btn_root/play_btn'] = { hit: canPlay ? (!b || S.result ? 'restart' : 'play') : null };
    ov['play_btn_root/play_btn label'] = { text: !b ? '전투 시작' : S.result ? '다시 시작' : '행동 개시' };
    ov['play_btn_Eye guidance/play_btn_Eye guidance'] = { active: canPlay, alpha: 0.6 + 0.3 * Math.sin(now / 250) };
    ov['play_btn_Eye guidance/play_btn_Eye guidance/play_btn_Eye guidance2'] = { active: canPlay, alpha: 0.35 + 0.25 * Math.sin(now / 250) };
    const who = m ? m.unit : u || (S.lastAction && S.lastAction.actor);
    // 승인 버튼 (UI_ATK_Confirm): 버튼 중심을 대상 선택 표식(회전 삼각형) 중심에, 이동 확정은 목적지 칸에 맞춘다
    if (m && m.sel && (!m.needPlay || moveConfirm)) {
      const t = m.sel.targetAid ? C.byAid(m.sel.targetAid) : null;
      // 칸을 고르는 스킬(화염 폭격 등)은 고른 칸 위에 승인 버튼을 둔다. 시전자 위에 뜨던 문제 수정 (2026-10-31)
      const cellSel = m.mode === 'skill' && !m.sel.targetAid && m.sel.targetGridPos !== 255 && m.cands && m.cands.kind === 'cell';
      const cellCenter = () => { const c = cellPos(m.cands.side, m.sel.targetGridPos); return { x: c.x, y: c.y - 70 * c.f }; };
      const center = moveConfirm ? cellPos(m.unit.team, m.sel.targetGridPos) : cellSel ? cellCenter() : markCenter(t || m.unit);
      const button = UI.find('battle', 'UI_ATK_Confirm/UI_ATK_Confirm_BTN_BG');
      const rx = button ? (button.rect[0] + button.rect[2]) / 2 : 344, ry = button ? (button.rect[1] + button.rect[3]) / 2 : 33;
      ov['Panel_StageBattle/UI_ATK_Confirm'] = { active: true, move: [center.x - W / 2 - rx, (H / 2 - center.y) - ry] };
      ov['UI_ATK_Confirm/UI_ATK_Confirm_BTN_BG'] = { hit: 'confirm' };
      ov['UI_ATK_Confirm/Confirm_btn_Eye guidance'] = { active: true, alpha: 0.6 + 0.3 * Math.sin(now / 250) };
    } else ov['Panel_StageBattle/UI_ATK_Confirm'] = { active: false };
    UI.draw(ctx, lay, { W, H, ox: 0, oy: 0, scale: 1, ov, hit: hitFromUi });
    drawSpeedButton(ctx);
    drawRewindButton(ctx);
    drawSkillPanel(ctx, now, m, who);
    drawTrack(ctx, now, markers);
    // 수동 대상 선택 중 미리보기 창 (SkillPreview: 승인 버튼 옆)
    if (m && m.sel && !m.needPlay && pv && C.sysOn('preview')) { const h = SCENE.hits.find((x) => x.kind === 'confirm'); if (h) drawPreviewPanel(ctx, pv, h.x + h.w / 2, h.y + h.h / 2, h.x + h.w / 2 > W * 0.62); }
  }
  // 턴 순서 바 (구형 Panel_StageBattle: UI_penel_bottom/wrapper/sprTurnBar/ScrollView/Anchor 의 UITableCreature)
  //  라운드 시작 때 받은 턴 목록(BattleRoundCreature: 이번 라운드 → 다음 라운드 → 그 뒤 순)을 Anchor 에서 왼쪽으로 126 간격으로 늘어놓고,
  //  이번 라운드와 다음 라운드 칸 뒤에 구분선(transLine1_2 / transLine2_3)을 둔다. 칸 위의 AP 칸(1~10 아랫줄, 11~20 윗줄)은
  //  하늘색이 남는 AP, 노란색이 고른 행동이 쓸 AP(TurnApUse). 행동을 마친 칸은 사라지고, 스킬 승인 뒤 AP 가 10 이상 남으면 두 번째 칸이 생긴다.
  const TBAR = { STEP: 126, PAD: 3, LINE: 16, Y: 3 };
  function turnBarEntries(b) {
    const S = C.S, R = S.round, out = [];
    const list = (b.s && b.s.turnList ? b.s.turnList : []).filter((t) => t.creature && C.alive(t.creature) && !t.creature.removed);
    const done = new Set();
    for (const t of list) {
      const u = t.creature;
      if (R && !t.isReserve && t.reserveRound === b.round && C.isPC(u)) {
        if (done.has(u)) continue; done.add(u);
        const mine = R.slots.filter((x) => x.unit === u);
        if (mine.length) { for (const x of mine) out.push({ unit: u, rr: b.round, ap: x.ap, slot: x }); continue; }
      }
      out.push({ unit: u, rr: t.reserveRound, ap: t.turnPos, reserve: t.isReserve ? t.reserve : null, predicted: !!t.predicted, first: !t.predicted });
    }
    return out;
  }
  function drawTrack(ctx, now, markers) {
    const b = C.S.battle; if (!b) return;
    const S = C.S, lay = UI.layout('tbar'); if (!lay.length) return;
    const anc = UI.find('battle', 'sprTurnBar/ScrollView/Anchor');
    const ax = anc ? anc.rect[0] : 319 - (2340 - W) / 2, ay = anc ? anc.rect[1] : -491;
    const clip = UI.find('battle', 'sprTurnBar/dragScrollView');
    const cr = clip ? clip.rect : [ax - 1212, ay - 12, ax + 38, ay + 198];
    const entries = turnBarEntries(b);
    // 칸·구분선 배치(오른쪽 → 왼쪽)
    let x = -TBAR.PAD; const cells = [], lines = [];
    const group = (e) => Math.max(0, Math.min(2, e.rr - b.round));
    const pushLines = (g) => { while (lines.length < g) { lines.push(x); x -= TBAR.LINE; } };
    for (const e of entries) { pushLines(group(e)); cells.push({ e, x }); x -= TBAR.STEP; }
    pushLines(2);
    // 라운드 시작 연출 중(게이지가 차오르는 동안)에는 칸 위 AP 를 숨겼다가, 끝나면 칸으로 옮겨 온 것처럼 보인다
    const ph = apPhase(now), intro = ph && (ph.name === 'wait' || ph.name === 'advance' || ph.name === 'hold') && ph.an.round === b.round;
    const m = S.manual;
    const actingNow = S.pending ? S.pending.unit : S.lastAction && now < S.lastAction.t0 + (S.lastAction.animDur || 0) * 1000 ? S.lastAction.actor : null;
    const previewCost = () => {
      if (!m) return 0;
      if (m.sel) return L.battle.actionCost(m.unit, m.sel.skillKey);
      if (m.mode === 'skill' && m.skill) return L.battle.actionCost(m.unit, m.skill.key);
      if (m.mode === 'move') return L.C.TURN_POINT_MOVE || 2;
      return 0;
    };
    ctx.save(); ctx.beginPath(); ctx.rect(W / 2 + cr[0], H / 2 - cr[3], cr[2] - cr[0], cr[3] - cr[1]); ctx.clip();
    // 구분선 (transLine1_2 / transLine2_3 의 sprLine: 폭 10 높이 50)
    for (const lx of lines) { const cx = W / 2 + ax + lx, cy = H / 2 - ay; ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(cx - 10, cy - 25 - TBAR.Y, 10, 50); }
    let actMarked = false;
    for (const { e, x: px } of cells) {
      const u = e.unit, face = faceImg(u), tag = monsterTag(u);
      const cur = e.rr === b.round;
      const selected = !!(m && e.slot && m.slot === e.slot);
      const acting = !actMarked && !S.round && cur && actingNow === u && !e.predicted;
      if (acting) actMarked = true;
      const apInt = Math.max(0, Math.floor(e.ap + 1e-6));
      const used = e.slot ? (e.slot.sel ? Math.round(e.slot.cost) : selected ? Math.round(previewCost()) : 0) : 0;
      const keep = Math.max(0, apInt - used);
      const bubbleSel = e.slot && e.slot.sel ? e.slot.sel : null;
      const mk = !bubbleSel && !e.reserve && cur && !e.predicted ? markers.find((q) => q.enemy === u) : null;
      const bubbleIcon = bubbleSel ? (bubbleSel.skillKey === C.MOVE ? 'SkillIconCircle_Move' : bubbleSel.skillKey === C.WAIT ? 'SkillIconCircle_Wait' : C.skillIcon(bubbleSel.skillKey)) : mk ? mk.icon : null;
      const ov = {
        'UIBattleCreature/TbarIcon': { texture: e.reserve ? skillImg(C.skillIcon(e.reserve.skillKey)) : face, fillStyle: face ? undefined : (C.isPC(u) ? '#2a4d3a' : '#4d2a2a'), alpha: cur || e.reserve ? 1 : 0.85, hit: { kind: C.isPC(u) && cur && S.round ? 'tslot' : 'unit', data: u } },
        'TbarIcon/uiLable': { active: false }, 'TbarIcon/taget_label': { text: tag, active: !!tag },
        'TbarIcon/Tbar_select': { active: selected || acting },
        'TbarIcon/Tbar_outline': { color: C.isPC(u) || (u.type === 'SUMMON' && u.team === 1) ? [1, 0.7655, 0, 1] : [1, 0.35, 0.3, 1] },
        'TbarIcon/texDelaySkill': { active: !!e.reserve, texture: e.reserve ? face : null },
        'TbarIcon/ActionBubble': { active: !!bubbleIcon }, 'ActionBubble/ActionBubble_skillIcon': { active: !!bubbleIcon, texture: bubbleIcon ? skillImg(bubbleIcon) : null, circle: true },
        'ActionBubble/ActionBubble_disable': { active: false }, 'ActionBubble_disable/ActionBubble_disable (1)': { active: false },
        'TbarIcon/UI_Cha_select_icon_Enemy': { active: false }, 'TbarIcon/UI_Cha_select_icon_player2': { active: false }, 'TbarIcon/UI_ATK_Confirm': { active: false },
        'UIBattleCreature/TurnApEffect': { active: !e.reserve && !intro && C.optOn('hud', 'apBars') },
        'TurnAp/Top': { active: apInt >= AP_ACT() },
      };
      for (let i = 1; i <= 20; i++) {
        const row = i <= 10 ? 'Bottom' : 'Top';
        ov[`${row}/Ap/ApSp${i}`] = { active: i <= keep };
        ov[`${row}/UseAp/UseAp${i}`] = { active: i > keep && i <= apInt };
      }
      UI.draw(ctx, lay, { W, H, ox: ax + px, oy: ay + TBAR.Y, scale: 1, ov, hit: hitFromUi });
    }
    ctx.restore();
  }
  // 유닛 정보 (UICreatureInfo): 발밑 체력 막대(LineView), 선택 시 상태 창(SelectState) + 예상 명중률(SelectTarget)
  // 체력 바 바로 위 AP 게이지(V1.35): 아군·적 공통, 턴 순서 바와 같은 값(경주 연출 중에는 연출 값). 100이 되면 행동
  function drawApGauge(ctx, u, selected, ox, oy, sc) {
    if (!C.optOn('hud', 'apGauge')) return;
    const dx = selected && C.isMob(u) ? 8 : 0; // ShowSelectCreatureInfo: 몬스터는 SelectView x = 8
    const r = selected ? [21.3 + dx, 21.5, 164.3 + dx, 27.5] : [23.3, 18.6, 108.3, 23.6]; // 체력 바(SliderLineHpBgSp / SliderSelectHpBgSp) 바로 위
    const x = W / 2 + ox + r[0] * sc, y = H / 2 - oy - r[3] * sc, w = (r[2] - r[0]) * sc, h = (r[3] - r[1]) * sc;
    const raw = shownAp(u, performance.now()), ap = Math.max(0, Math.min(1, raw / AP_FULL()));
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = raw >= AP_ACT() ? '#ffd166' : '#5ec8f0'; ctx.fillRect(x, y, w * ap, h);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(x + w * (AP_ACT() / AP_FULL()) - 1, y - 1, 2, h + 2); // 행동 기준 AP 10 표시선
    ctx.restore();
  }
  function drawCreatureInfo(ctx, u, m, pv, selected) {
    const lay = UI.layout('cinfo'); if (!lay.length) return;
    const bx = unitBox(u), p = bx.p;
    const r = pv && pv.targets.find((t) => t.unit === u && t.dmgN !== undefined); const dmg = r ? (C.optOn('preview', 'exact') ? r.dmgN : r.clientDmg) : 0;
    const hpv = shownHp(u, performance.now(), SCENE.dt || 0);
    const ratio = Math.max(0, Math.min(1, hpv / u.maxHp)), left = Math.max(0, Math.min(1, (u.hp - dmg) / u.maxHp));
    const ov = {
      'Wrapper/LineView': { active: !selected }, 'Wrapper/SelectView': { active: !!selected }, 'Wrapper/WaitLb': { active: false }, 'Wrapper/BuffOverSp': { active: false },
      'LineView/CreatureTagLb': { text: monsterTag(u) },
      'SliderLineHpInfo/SliderLineHpSp': { fill: ratio }, 'SliderLineHpInfo/SliderLineHpPreviewSp': { fill: dmg ? left : ratio, color: dmg ? [0.45, 0, 0, 1] : undefined },
      'LineView/LineTarget': { active: false }, // MarkDestroySp(노란 눈금)는 코드가 건드리지 않아 프리팹대로 항상 보인다
      'SelectState/SliderSelectHpSp': { fill: ratio }, 'SelectState/SliderSelectPreviewHpSp': { fill: dmg ? left : ratio, color: dmg ? [0.45, 0, 0, 1] : undefined },
      'TextWrapper/CreatureNameLb': { text: C.unitName(u) }, 'TextWrapper/CreatureLvLb': { text: String(u.level) }, 'TextWrapper/CreatureHpLb': { text: `${Math.max(0, Math.round(u.hp)).toLocaleString()} / ${Math.round(u.maxHp).toLocaleString()}` },
      'SelectView/SelectTarget': { active: !!(selected && r) }, 'SelectTarget/HiRateLb': { text: r ? Math.round(r.hit * 100) + '%' : '' }, 'SelectTarget/DefLb': { active: false },
    };
    if (selected && C.isMob(u)) ov['Wrapper/SelectView'].move = [8, 0]; // ShowSelectCreatureInfo: 몬스터는 SelectView x = 8
    // 기준점: 리그의 _buffIcon 특수 위치(Common.SetViewPoint). 리그가 없으면 몸 가운데 오른쪽. 화면 UI 라 원근 배율 없이 전장 배율만 따른다
    const pt = u._infoPt || { x: p.x + bx.w * 0.1, y: bx.y + bx.h * 0.55 };
    const sc = Math.min(1, (W - 100) / 1700, (H - 420) / 600);
    const ox = pt.x - W / 2, oy = H / 2 - pt.y;
    // 효과 아이콘(UIBuffIcon 35x35, TableBuffIcon: 4열·아래 방향·왼쪽 위 기준·여백 1.25). 7개까지, 넘치면 BuffOverSp 에 남은 수
    const showSkills = C.sysOn('buffView2'); // V1.54: 체력 막대 밑 표기도 '버프 보기2' 하나로 바꾼다(끄면 원작처럼 버프 종류 아이콘)
    const list = (u.buffs || []).slice().sort((a, b) => (b.key === BUFF_PRIORITY) - (a.key === BUFF_PRIORITY));
    const groups = showSkills ? buffSources(list) : null;
    const count = groups ? groups.length : list.length, over = count > 7;
    ov['Wrapper/BuffOverSp'] = { active: over }; ov['BuffOverSp/BuffOverLb'] = { text: over ? String(count - 7) : '' };
    UI.draw(ctx, lay, { W, H, ox, oy, scale: sc, ov });
    drawApGauge(ctx, u, selected, ox, oy, sc);
    const tbl = selected ? [15.9, -19.1] : [7.9, -6], ER = C.E.BUFFEFFECT_ERASE_TYPE, pad = 1.25, size = 35, pitch = size + pad * 2;
    const at = (col, row) => ({ x: W / 2 + ox + (tbl[0] + pad + size / 2 + col * pitch) * sc, y: H / 2 - oy - (tbl[1] - pad - size / 2 - row * pitch) * sc });
    // 초 단위 버프(실험 '버프 지속 시간화')는 남은 3초부터 깜빡인다
    const lastTurn = (bf) => (bf.leftSec !== undefined ? bf.leftSec <= 3 : (bf.eraseType === ER.ROUND || bf.eraseType === ER.TURN) && bf.left <= 1 && num(bf.row, 'BuffEffectLeftCount' + bf.sortIndex) !== 0);
    const blinkA = () => { const ph = (performance.now() / 800) % 2; return 1 - 0.7 * (ph < 1 ? ph : 2 - ph); }; // TweenAlpha 1 → 0.3 (0.8초 왕복)
    if (groups) { // 시험: 효과 아이콘 대신 그 효과를 건 스킬 아이콘(정보창 새 방식과 같은 묶음: 같은 효과·시전자·남은 턴). 2중첩 이상이면 중첩 수
      groups.slice(0, 7).forEach((e, i) => {
        const q = at(i % 4, Math.floor(i / 4)), d = size * sc, im = e.icon ? skillImg(e.icon) : null;
        ctx.save(); ctx.globalAlpha = e.buffs.some(lastTurn) ? blinkA() : 1;
        ctx.beginPath(); ctx.arc(q.x, q.y, d / 2, 0, Math.PI * 2); ctx.fillStyle = '#101216'; ctx.fill();
        if (im) circleClip(ctx, im, q.x, q.y, d - 2 * sc);
        ctx.beginPath(); ctx.arc(q.x, q.y, d / 2 - 1, 0, Math.PI * 2); ctx.strokeStyle = e.debuff ? '#e0483a' : '#3fa9f5'; ctx.lineWidth = 2 * sc; ctx.stroke();
        ctx.restore();
        if (e.stack > 1) text(ctx, String(e.stack), q.x + d * 0.36, q.y + d * 0.34, { size: 15 * sc, align: 'center', color: '#fff' });
      });
      return;
    }
    let n = 0;
    for (const bf of list.slice(0, 7)) {
      const name = (C.ICONS.buff[bf.key] || [])[bf.sortIndex - 1]; if (!name) continue; // 아이콘 없는 효과는 표에서 빠진다(ignoreTabel)
      const im = sprite(name); const col = n % 4, row = Math.floor(n / 4); n++;
      if (!im) continue;
      // 지속 턴 효과의 마지막 턴: TweenAlpha 1 → 0.3 (0.8초 왕복)
      const blink = lastTurn(bf);
      const ph = (performance.now() / 800) % 2, a = blink ? 1 - 0.7 * (ph < 1 ? ph : 2 - ph) : 1;
      const cx = tbl[0] + pad + size / 2 + col * pitch, cy = tbl[1] - pad - size / 2 - row * pitch;
      drawImg(ctx, im, W / 2 + ox + cx * sc, H / 2 - oy - cy * sc, size * sc, size * sc, a);
    }
  }
  const BUFF_PRIORITY = 'Effect_MP_Ravager_Challenge4_1'; // Const.BuffPriorityText: 항상 첫 칸
  // 시험 '체력 막대 밑 효과를 스킬 아이콘으로': 걸린 효과를 정보창 새 방식처럼 같은 효과·시전자·남은 턴으로 묶고,
  //  아이콘은 효과 그룹(BuffEffectGroup)의 스킬 아이콘, 그룹이 없으면 그 효과를 건 스킬의 아이콘
  function buffSources(list) {
    const dd = window.DETAIL && DETAIL.data, out = [], idx = new Map();
    for (const bf of list) {
      const k = bf.key + '|' + bf.fromAid + '|' + bf.left;
      let e = idx.get(k);
      if (!e) {
        const ek = dd && ((dd.effectGroupOf || {})[bf.key] || str(bf.row || {}, 'BuffEffectGroup'));
        const g = ek && dd.effectGroups && dd.effectGroups[ek];
        const icon = g && g.icon && g.icon !== '0' ? g.icon : bf.skillKey ? C.skillIcon(bf.skillKey) : null;
        idx.set(k, e = { buffs: [], icon, debuff: num(bf.row || {}, 'BuffAttrType') === 1 }); out.push(e);
      }
      e.buffs.push(bf);
    }
    for (const e of out) { const c = {}; for (const b of e.buffs) c[b.sortIndex] = (c[b.sortIndex] || 0) + 1; e.stack = Math.max(...Object.values(c)); }
    return out;
  }
  // 몬스터 구분 글자(Creature.GetUIIdentifier + Common.NumberToAlphabet): 전투에 들어온 몬스터 순번, 한 번 정하면 자리를 옮겨도 유지
  function monsterTag(u) {
    if (!C.isMob(u)) return '';
    if (!u._uiId) { const b = C.S.battle; const list = ((b && (b.allUnits || b.units)) || []).filter((x) => C.isMob(x)); u._uiId = list.indexOf(u) + 1; }
    let n = u._uiId, s = '';
    while (n > 0) { n--; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
    return s;
  }

  // ---------------------------------------------------------------- V1.45: 번역 길이 대응(예측 팝업)
  //  모든 글 줄을 같은 규칙으로 맞춘다: 줄바꿈(한중일은 글자 단위, 그 밖은 단어 단위) → 글자 축소(최소 85%) → 그래도 넘치면 말줄임(…▼).
  //  잘린 줄은 눌러서 그 자리에서 펼친다(한 번에 한 줄만, 다시 누르면 접힘). 손가락 터치 영역은 최소 44px.
  const FONT = (size, weight) => `${weight || 700} ${size}px "Noto Sans KR", "Malgun Gothic", sans-serif`;
  const CJK = /[぀-ヿ㐀-鿿豈-﫿＀-￯]/;
  function wrapAt(ctx, s, maxW) {
    const toks = String(s).match(/[぀-ヿ㐀-鿿豈-﫿＀-￯][、。，．！？」』）)\]…ー]*|[^\s぀-ヿ㐀-鿿豈-﫿＀-￯]+\s*|\s+/g) || [];
    const lines = []; let cur = '';
    const push = () => { if (cur.trim()) lines.push(cur.trimEnd()); cur = ''; };
    for (let t of toks) {
      if (!cur && !t.trim()) continue;
      if (ctx.measureText(cur + t.trimEnd()).width <= maxW) { cur += t; continue; }
      if (cur) push();
      if (!t.trim()) continue;
      while (ctx.measureText(t.trimEnd()).width > maxW && t.length > 1) { // 한 낱말이 한 줄보다 길면 글자 단위로 끊는다
        let k = t.length; while (k > 1 && ctx.measureText(t.slice(0, k)).width > maxW) k--;
        lines.push(t.slice(0, k)); t = t.slice(k);
      }
      cur = t;
    }
    push();
    return lines.length ? lines : [''];
  }
  // {lines, size, cut}: size 에서 시작해 maxLines 안에 들도록 85%까지 줄이고, 그래도 넘치면 마지막 줄을 말줄임. open 이면 전부.
  function fitBlock(ctx, s, maxW, size, maxLines, open, noTap) {
    ctx.save();
    let res = null;
    for (const k of [1, 0.92, 0.85]) {
      const sz = Math.round(size * k); ctx.font = FONT(sz);
      const lines = wrapAt(ctx, s, maxW);
      if (lines.length <= maxLines) { res = { lines, size: sz, cut: false }; break; }
      if (k === 0.85) {
        if (open) res = { lines, size: sz, cut: false, opened: true };
        else {
          const keep = lines.slice(0, maxLines); let last = keep[maxLines - 1] + ' ' + lines.slice(maxLines).join(' ');
          const mark = noTap ? '…' : '… ▼', room = maxW - ctx.measureText(mark).width;
          while (last.length > 1 && ctx.measureText(last).width > room) last = last.slice(0, -1);
          keep[maxLines - 1] = last.trimEnd() + mark;
          res = { lines: keep, size: sz, cut: !noTap, clipped: true };
        }
      }
    }
    ctx.restore();
    return res;
  }
  const fitText = (ctx, s, maxW, size) => fitBlock(ctx, s, maxW, size, 1, false, true).lines[0];
  // 가짜 번역(확인용): 글 길이 1.5배, 띄어쓰기 없는 언어 흉내
  function pseudo(s) {
    s = String(s == null ? '' : s); if (!s) return s;
    if (window.PSEUDO_X > 1) { const k = window.PSEUDO_X; let o = s; while (o.length < s.length * k) o += ' ' + s; s = o.slice(0, Math.ceil(s.length * k)); } // V1.46: 화면 옵션은 빼고 콘솔에서만(PSEUDO_X = 1.5, PSEUDO_NOSPACE = true)
    if (window.PSEUDO_NOSPACE) s = s.replace(/ /g, '');
    return s;
  }
  // V1.40: 효과 줄의 상태 문구(조건·확률). V1.41: 적용·미적용 글자는 빼고 색(회색)으로 구분.
  function effStatusText(e) {
    const cond = e.cond ? '조건: ' + e.cond : '';
    const parts = e.status === 'crit' ? ['치명타 시', cond] : e.status === 'chance' ? [`확률 ${Math.round(e.rate * 100)}%`, cond] : e.status === 'off' ? [e.reason || ''] : [cond];
    if (e.noSim) parts.push('시뮬 미구현');
    return { s: parts.filter(Boolean).join(' · '), color: e.status === 'on' ? '#8ce62e' : e.status === 'off' ? '#9aa4ae' : '#ffd86e' };
  }
  function drawPreviewPanel(ctx, pv, bx, by, placeLeft) {
    const PAD = 18, TAB = 42; // TAB: 위에 붙는 '예측' 표시
    const sk = pv.skill, exact = C.optOn('preview', 'exact'), main = pv.main;
    const P = pseudo;
    const pvKey = sk.key + '|' + (pv.mainTarget ? pv.mainTarget.aid : '') + '|' + pv.gridPos; if (SCENE._pvKey !== pvKey) { SCENE._pvKey = pvKey; SCENE.pvOpen = null; } // 대상·스킬이 바뀌면 펼친 줄을 접는다
    const openId = SCENE.pvOpen || null;
    // 줄 목록(폭에 상관없는 내용)
    const src = [];
    src.push({ kind: 'title', name: P(C.skillName(sk.key)), ap: `${num(sk.levelTable, 'NeedActionPoint')}${pv.cd ? `  ${P('재사용')} ${pv.cd}${P('턴')}` : ''}`, attr: num(sk.levelTable, 'MagicSkillAttrType') });
    const tname = pv.tt === TT.SELF ? `${C.unitName(pv.actor)} (${P('자신')})` : main ? C.unitName(main.unit) : pv.mainTarget ? C.unitName(pv.mainTarget) : (pv.gridPos !== undefined && pv.gridPos !== 255 ? P(`${pv.gridPos + 1}번 칸`) : '');
    src.push({ kind: 'target', label: P('대상'), text: P(tname) });
    if (pv.summon) src.push({ kind: 'stat', text: P('소환 스킬: 피해 없음') });
    else if (pv.rate > 0) {
      if (main) {
        const dmg = exact ? main.dmgN : main.clientDmg, left = Math.max(0, main.hp - dmg);
        src.push({ kind: 'dmg', label: P('예상 피해'), value: main.immune ? P('무적 방어막') : dmg.toLocaleString() + (dmg >= main.hp && main.hp > 0 ? '  ' + P('격파') : ''), immune: main.immune, hp: main.hp, maxHp: main.maxHp, left, bar: `${main.hp.toLocaleString()}  →  ${left.toLocaleString()}  (${main.maxHp ? Math.round(left * 100 / main.maxHp) : 0}%)` });
        src.push({ kind: 'parts', parts: [[P('명중') + ' ', '#b8c6d4'], [`${Math.round(main.hit * 100)}%`, main.hit >= 0.9 ? '#8ce62e' : main.hit >= 0.6 ? '#ffc14d' : '#ff6e5a'], ['     ' + P('치명타') + ' ', '#b8c6d4'], [`${Math.round(main.crit * 100)}%`, main.crit >= 0.5 ? '#8ce62e' : '#ffd86e'], [main.crit > 0 ? ` (1.5${P('배')})` : '', '#b8c6d4']] });
        const others = pv.targets.filter((r) => r !== main && !r.ally && r.dmgN !== undefined);
        if (others.length) src.push({ kind: 'others', id: 'others', text: P('함께 맞음') + '  ' + others.map((r) => `${P(C.unitName(r.unit))} ${r.immune ? P('무적') : (exact ? r.dmgN : r.clientDmg).toLocaleString()}`).join(' · ') });
        if (main.protects) src.push({ kind: 'note', id: 'protect', text: P(`${C.unitName(main.protects)} 대신 맞음(보호)`) });
      } else src.push({ kind: 'stat', text: P('맞는 대상이 없습니다') });
    } else if (pv.tt !== TT.SELF) src.push({ kind: 'stat', text: P('피해 없음 · 효과만 적용') });
    pv.notes.forEach((n, i) => src.push({ kind: 'note', id: 'note' + i, text: P(n) }));
    const effs = pv.effects;
    if (effs.length) {
      src.push({ kind: 'etitle', label: `${SCENE.pvEffOpen ? '▼' : '▶'} ${P('적용 효과')} ${effs.filter((e) => e.status === 'on' || e.status === 'crit' || e.status === 'chance').length}/${effs.length}`, btn: P(SCENE.pvEffOpen ? '접기' : '펼치기') });
      if (SCENE.pvEffOpen) effs.forEach((e, i) => {
        const tail = e.turns > 0 ? ` (${e.turns}${P('턴')})` : '';
        const sn = C.skillName(sk.key) + ' : ', et = e.text.startsWith(sn) ? e.text.slice(sn.length) : e.text; // 같은 스킬 이름 머리말은 생략
        const st = effStatusText(e);
        src.push({ kind: 'effect', e, id: 'eff' + i, target: P(e.target), name: P(et) + tail, st: P(st.s), stColor: st.color });
      });
    }
    // 폭에 맞춰 배치: 440 으로 해 보고 잘리는 줄이 있으면 520(화면 안)까지 넓힌다
    const layout = (PW) => {
      const inner = PW - PAD * 2; let cut = false;
      const rows = src.map((r) => {
        const o = Object.assign({}, r);
        if (r.kind === 'title') {
          ctx.save(); ctx.font = FONT(22); o.apW = ctx.measureText(r.ap).width + ctx.measureText('AP').width + 8; ctx.restore();
          o.blk = fitBlock(ctx, r.name, inner - 46 - o.apW - 12, 26, 1, openId === 'title'); o.id = 'title'; o.h = Math.max(48, 20 + o.blk.lines.length * 30);
        } else if (r.kind === 'target') {
          ctx.save(); ctx.font = FONT(22); o.lw = ctx.measureText(r.label + '  ').width; ctx.restore();
          o.blk = fitBlock(ctx, r.text, inner - o.lw, 22, 2, openId === 'target'); o.id = 'target'; o.h = 8 + o.blk.lines.length * 26;
        } else if (r.kind === 'dmg') {
          o.lb = fitBlock(ctx, r.label, 110, 20, 1, false, true); ctx.save(); ctx.font = FONT(20); o.lw = Math.min(110, ctx.measureText(o.lb.lines[0]).width) + 12; ctx.restore();
          o.vb = fitBlock(ctx, r.value, inner - o.lw, 34, 1, false, true); o.h = 76;
        } else if (r.kind === 'parts') {
          ctx.save(); ctx.font = FONT(22); const w = r.parts.reduce((a, [s]) => a + ctx.measureText(s).width, 0); ctx.restore();
          o.size = Math.max(16, Math.min(22, Math.floor(22 * inner / Math.max(1, w)))); o.h = 30;
        } else if (r.kind === 'stat') { o.blk = fitBlock(ctx, r.text, inner, 22, 2, openId === 'stat'); o.id = 'stat'; o.h = 6 + o.blk.lines.length * 26; }
        else if (r.kind === 'others' || r.kind === 'note') { o.blk = fitBlock(ctx, r.text, inner, 17, 2, openId === r.id); o.h = 8 + o.blk.lines.length * 21; }
        else if (r.kind === 'etitle') { ctx.save(); ctx.font = FONT(17); o.bw = ctx.measureText(r.btn).width + 8; ctx.restore(); o.blk = fitBlock(ctx, r.label, inner - o.bw, 19, 1, false, true); o.h = 30; }
        else if (r.kind === 'effect') {
          const tx = r.e.icon ? 50 : 0;
          ctx.save(); ctx.font = FONT(20); o.tw = ctx.measureText(r.target).width + 8; ctx.restore();
          o.nb = fitBlock(ctx, r.name, inner - tx - o.tw, 20, 2, openId === r.id + 'n'); o.idN = r.id + 'n';
          o.sb = r.st ? fitBlock(ctx, r.st, inner - tx, 18, 3, openId === r.id + 's') : { lines: [], size: 18, cut: false }; o.idS = r.id + 's';
          o.h = Math.max(48, 10 + o.nb.lines.length * 24 + o.sb.lines.length * 22);
        }
        if ([o.blk, o.nb, o.sb, o.vb, o.lb].some((b) => b && (b.cut || b.clipped))) cut = true;
        return o;
      });
      return { PW, rows, cut };
    };
    let L1 = layout(440);
    if (L1.cut) { const wide = Math.min(520, W - 16); if (wide > 440) L1 = layout(wide); }
    const PW = L1.PW; let rows = L1.rows;
    // 높이 제한: 화면을 넘으면 효과 줄을 뒤에서부터 빼고 '외 n개'
    const maxH = H - 16 - TAB;
    let h = PAD * 2 + rows.reduce((a, r) => a + r.h, 0);
    let hidden = 0;
    while (h > maxH && rows.some((r) => r.kind === 'effect')) { const i = rows.map((r) => r.kind).lastIndexOf('effect'); h -= rows[i].h; rows.splice(i, 1); hidden++; }
    if (hidden) { rows.push({ kind: 'more', h: 28, text: `${P('외')} ${hidden}${P('개')}` }); h += 28; }
    const clampY = (yy) => Math.max(8 + TAB, Math.min(H - 8 - h, yy));
    let x = placeLeft ? bx - 104 - PW - 92 : bx + 104, y = clampY(by - 60);
    // V1.44: 범위 스킬 피격 칸(바닥 표시)을 가리지 않는 자리로 옮긴다. 후보 자리 중 화면 안이면서 칸과 겹침이 가장 적은 곳.
    const rects = SCENE._haRects;
    if (rects && rects.length) {
      const minX = Math.min(...rects.map((r) => r.x)), maxX = Math.max(...rects.map((r) => r.x + r.w)), minY = Math.min(...rects.map((r) => r.y)), maxY = Math.max(...rects.map((r) => r.y + r.h));
      const overlap = (px, py) => rects.reduce((sum, r) => sum + Math.max(0, Math.min(px + PW, r.x + r.w) - Math.max(px, r.x)) * Math.max(0, Math.min(py + h, r.y + r.h) - Math.max(py - TAB, r.y)), 0);
      const xs = [x, placeLeft ? bx + 104 : bx - 104 - PW - 92, minX - PW - 24, maxX + 24], ys = [y, clampY(minY - h - 16), clampY(maxY + TAB + 16)];
      let best = null;
      for (const yy of ys) for (const xx of xs) { if (xx < 8 || xx + PW > W - 8) continue; const o = overlap(xx, yy); if (!best || o < best.o - 1) best = { x: xx, y: yy, o }; }
      if (best) { x = best.x; y = best.y; }
    }
    x = Math.max(8, Math.min(W - 8 - PW, x));
    hit(x, y - TAB, PW, h + TAB, 'pvPanel', null, 'default'); // 패널 안을 눌러도 대상 선택이 풀리지 않게
    // '예측' 머리 줄: 팝업 맨 위 전체 폭을 쓰는 표의 첫 줄처럼 붙인다(V1.39)
    drawSliced(ctx, 'Bg_Dot_3', x, y - TAB, PW, h + TAB, { color: '#111111', alpha: 0.92 });
    drawSliced(ctx, 'Text_Board_RightGradation_1', x, y, PW, h, { color: '#07345a', alpha: 0.75 });
    ctx.fillStyle = '#ffc01c'; ctx.fillRect(x, y - TAB, PW, TAB);
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(x, y - 2, PW, 2);
    text(ctx, fitText(ctx, P('예 측'), PW - 24, 28), x + PW / 2, y - TAB / 2 + 1, { size: 28, weight: 900, align: 'center', color: '#000', outline: false });
    drawSliced(ctx, 'Square-frame_2', x, y - TAB, PW, h + TAB);
    // 잘렸거나 펼친 줄은 눌러서 접고 펼친다(터치 영역 최소 44px)
    const tapRow = (id, blk, ry, rh) => { if (!blk || !(blk.cut || blk.opened)) return; const th = Math.max(44, rh); hit(x, ry + rh / 2 - th / 2, PW, th, 'pvExpand', id); };
    const lines = (blk, lx, ly, lh, o) => blk.lines.forEach((ln, i) => text(ctx, ln, lx, ly + i * lh, Object.assign({ size: blk.size }, o)));
    let cy = y + PAD;
    for (const r of rows) {
      const lx = x + PAD, rh = r.h;
      if (r.kind === 'title') {
        const at = sprite(['UI_Battle_Atktype_normal', 'UI_Battle_Atktype_fire', 'UI_Battle_Atktype_ice', 'UI_Battle_Atktype_electric'][r.attr] || 'UI_Battle_Atktype_normal');
        if (at) ctx.drawImage(at, lx, cy, 36, 36);
        lines(r.blk, lx + 46, cy + 18, 30, { color: '#ffc01c' });
        const wAp = text(ctx, r.ap, x + PW - PAD, cy + 18, { size: 22, align: 'right' }); text(ctx, 'AP', x + PW - PAD - wAp - 8, cy + 18, { size: 22, align: 'right', color: '#15e4ff' });
        ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(lx, cy + rh - 4, PW - PAD * 2, 2);
        tapRow('title', r.blk, cy, rh);
      } else if (r.kind === 'target') { text(ctx, r.label, lx, cy + 14, { size: 22, color: '#b8c6d4' }); lines(r.blk, lx + r.lw, cy + 14, 26, {}); tapRow('target', r.blk, cy, rh); }
      else if (r.kind === 'dmg') {
        text(ctx, r.lb.lines[0], lx, cy + 18, { size: r.lb.size, color: '#b8c6d4' }); text(ctx, r.vb.lines[0], lx + r.lw, cy + 16, { size: r.vb.size, color: r.immune ? '#b8c6d4' : '#ff735a' });
        if (!r.immune && r.maxHp > 0) { const bw = PW - PAD * 2, bh = 18, byy = cy + 46; ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(lx, byy, bw, bh); ctx.fillStyle = 'rgba(255,82,56,.95)'; ctx.fillRect(lx, byy, bw * Math.min(1, r.hp / r.maxHp), bh); ctx.fillStyle = 'rgb(140,229,0)'; ctx.fillRect(lx, byy, bw * Math.min(1, r.left / r.maxHp), bh); drawSliced(ctx, 'UI_Battle_gauge_outline_base', lx - 1, byy - 1, bw + 2, bh + 2); text(ctx, r.bar, lx + bw / 2, byy + bh / 2, { size: 15, align: 'center' }); }
      } else if (r.kind === 'parts') { let px2 = lx; for (const [s, col] of r.parts) px2 += text(ctx, s, px2, cy + 14, { size: r.size, color: col }); }
      else if (r.kind === 'stat') { lines(r.blk, lx, cy + 14, 26, { color: '#b8c6d4' }); tapRow('stat', r.blk, cy, rh); }
      else if (r.kind === 'others' || r.kind === 'note') { lines(r.blk, lx, cy + 14, 21, { color: r.kind === 'note' ? '#ffd86e' : '#b8c6d4' }); tapRow(r.id, r.blk, cy, rh); }
      else if (r.kind === 'more') text(ctx, r.text, lx, cy + 14, { size: 17, color: '#b8c6d4' });
      else if (r.kind === 'etitle') { text(ctx, r.blk.lines[0], lx, cy + 14, { size: r.blk.size, color: '#b8c6d4' }); text(ctx, r.btn, x + PW - PAD, cy + 14, { size: 17, align: 'right', color: '#15e4ff' }); hit(lx - 4, cy + rh / 2 - 22, PW - PAD * 2 + 8, 44, 'pvEffects'); }
      else if (r.kind === 'effect') {
        const e = r.e, off = e.status === 'off'; ctx.save(); if (off) ctx.globalAlpha = 0.45;
        const ic = e.icon ? sprite(e.icon) : null; if (ic) ctx.drawImage(ic, lx, cy + 2, 40, 40); const tx = lx + (ic ? 50 : 0);
        text(ctx, r.target, tx, cy + 14, { size: 20, color: e.debuff ? '#ff6e5a' : '#8ce62e' });
        lines(r.nb, tx + r.tw, cy + 14, 24, {});
        ctx.restore();
        lines(r.sb, tx, cy + 14 + r.nb.lines.length * 24, 22, { color: r.stColor });
        // 한 줄이 잘렸으면 그 줄 전체를 누르는 영역으로(이름·조건 중 잘린 쪽을 연다)
        const nbOpen = r.nb.cut || r.nb.opened, sbOpen = r.sb.cut || r.sb.opened;
        if (nbOpen || sbOpen) { const th = Math.max(44, rh); hit(x, cy + rh / 2 - th / 2, PW, th, 'pvExpand', (r.nb.opened ? r.idN : r.sb.opened ? r.idS : nbOpen ? r.idN : r.idS)); }
      }
      cy += rh;
    }
  }
  function drawTopInfo(ctx) {
    const b = C.S.battle; if (!b) return;
    text(ctx, `웨이브 ${Math.min(b.waveIndex + 1, b.waves.length)}/${b.waves.length} · 행동 ${b.totalActions}` + (C.sysOn('realTimeBuffs') ? ` · 전투 시간 ${(b.clock || 0).toFixed(1)}초` : ''), 24, 30, { size: 20, color: '#dfe7f0' });
    const on = C.SYSTEMS.filter((s) => s.test && s.on).map((s) => s.name).join(' · ');
    if (on) text(ctx, '시험 중: ' + on, 24, H - 56, { size: 17, color: '#ffd86e' });
  }
  function drawResult(ctx, r) {
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, H / 2 - 110, W, 220);
    text(ctx, C.OUT_KO[r.outcome] || r.outcome, W / 2, H / 2 - 20, { size: 90, align: 'center', color: r.outcome === 'win' ? '#ffd86e' : '#ff6e5a', lw: 8 });
    text(ctx, `총 행동 ${r.totalActions}회`, W / 2, H / 2 + 60, { size: 22, align: 'center', color: '#dfe7f0' });
  }
  window.SCENE = SCENE;
})();
