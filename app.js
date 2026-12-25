'use strict';
/* 해탈견과 번뇌고양이 | 명상상담소 — 재생기와 차례 */
(() => {
  const STORE_KEY = 'thought_clinic_gh_v1';
  const SPEEDS = [0.8, 1.0, 1.15, 1.25, 1.5];
  const HEADINGS = new Set(['보내온 편지.', '답장.', '오늘 밤 해 볼 한 가지.', '한 걸음 더.', '왜 그런가요.']);
  const HEAD_RE = /^(실패한 명상가의 잡념 상담소\.|제\d+부\..*|제\d+화\..*|프롤로그\..*|에필로그\.|오늘도 나는 실패했다\.)$/;

  const state = {
    cat: null,
    scripts: null,
    scriptsPromise: null,
    byId: new Map(),
    order: [],
    partsByNo: new Map(),
    currentId: null,
    currentPart: 1,
    openScripts: new Set(),
    playerScriptOpen: false,
    speed: 1.0,
    autoNext: true,
    sleepDeadline: 0,
    sleepTick: null,
    scrubbing: false,
    pendingSeek: null,
    lastSave: 0,
    playerVisible: true,
    save: { lastId: null, pos: {}, rate: 1.0, autoNext: true }
  };

  const $ = (id) => document.getElementById(id);
  const els = {};
  let audio;
  let toastTimer = null;

  /* ── 작은 도구 ─────────────────────────── */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    return m + ':' + String(s).padStart(2, '0');
  }

  function fmtDurLong(sec) {
    sec = Math.round(Number(sec) || 0);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return h + '시간 ' + m + '분';
    if (m > 0) return s ? m + '분 ' + s + '초' : m + '분';
    return s + '초';
  }

  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3400);
  }

  /* ── 저장소 (localStorage) ─────────────── */
  function loadSave() {
    try {
      const o = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (o && typeof o === 'object') {
        state.save = {
          lastId: (typeof o.lastId === 'number' ? o.lastId : null),
          pos: (o.pos && typeof o.pos === 'object') ? o.pos : {},
          rate: (typeof o.rate === 'number' ? o.rate : 1.0),
          autoNext: o.autoNext !== false
        };
      }
    } catch (e) { /* 저장소를 쓸 수 없으면 이어 듣기 없이 동작 */ }
  }

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state.save)); } catch (e) { /* 무시 */ }
  }

  function getPos(id) {
    const t = state.save.pos[id];
    return (typeof t === 'number' && isFinite(t)) ? t : 0;
  }

  function setPos(id, t) {
    if (id == null) return;
    if (!(t > 1)) delete state.save.pos[id];
    else state.save.pos[id] = Math.round(t * 10) / 10;
    state.save.lastId = id;
  }

  function saveCurrentPos() {
    if (state.currentId == null) return;
    if (audio.readyState > 0 && !audio.ended) setPos(state.currentId, audio.currentTime);
    persist();
  }

  /* ── 시작 ──────────────────────────────── */
  async function init() {
    els.tabs = $('partTabs');
    els.partPanel = $('partPanel');
    els.partHead = $('partHead');
    els.epList = $('epList');
    els.nowKicker = $('nowKicker');
    els.nowTitle = $('nowTitle');
    els.nowChips = $('nowChips');
    els.seekBar = $('seekBar');
    els.curTime = $('curTime');
    els.durTime = $('durTime');
    els.playBtn = $('playBtn');
    els.prevBtn = $('prevBtn');
    els.nextBtn = $('nextBtn');
    els.back15Btn = $('back15Btn');
    els.fwd15Btn = $('fwd15Btn');
    els.speedGroup = $('speedGroup');
    els.sleepSel = $('sleepSel');
    els.sleepNote = $('sleepNote');
    els.autoNext = $('autoNext');
    els.glimpseCard = $('glimpseCard');
    els.glimpseTitle = $('glimpseTitle');
    els.glimpseGuide = $('glimpseGuide');
    els.playerScriptBtn = $('playerScriptBtn');
    els.playerScript = $('playerScript');
    els.playerScriptKicker = $('playerScriptKicker');
    els.playerScriptBody = $('playerScriptBody');
    els.heroMeta = $('heroMeta');
    els.ytLink = $('ytLink');
    els.resumeBtn = $('resumeBtn');
    els.miniBar = $('miniBar');
    els.miniProg = $('miniProg');
    els.miniLabel = $('miniLabel');
    els.miniName = $('miniName');
    els.miniPlay = $('miniPlay');
    els.miniTitleBtn = $('miniTitleBtn');
    els.toast = $('toast');
    els.player = $('player');
    audio = $('audio');

    loadSave();
    state.speed = SPEEDS.includes(state.save.rate) ? state.save.rate : 1.0;
    state.autoNext = state.save.autoNext !== false;

    try {
      const res = await fetch('data/catalog.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.cat = await res.json();
    } catch (err) {
      renderLoadError();
      return;
    }

    state.byId = new Map(state.cat.episodes.map((e) => [e.id, e]));
    state.order = state.cat.episodes.map((e) => e.id).sort((a, b) => a - b);
    state.cat.parts.forEach((p) => state.partsByNo.set(p.no, p));

    applyStaticText();
    buildTabs();
    wireControls();
    wireAudio();

    const hashPart = readHashPart();
    const lastEp = state.save.lastId != null ? state.byId.get(state.save.lastId) : null;
    const startPart = hashPart || (lastEp ? lastEp.part : 1);
    selectPart(startPart, false);

    markSpeed();
    els.autoNext.checked = state.autoNext;
    setupObserver();

    if (lastEp) restoreLast();
    window.addEventListener('pagehide', saveCurrentPos);
    window.addEventListener('beforeunload', saveCurrentPos);
  }

  function applyStaticText() {
    const c = state.cat;
    els.heroMeta.textContent = '전 ' + c.partCount + '부 ' + c.episodeCount + '편 · 총 ' + fmtDurLong(c.totalDuration) + ' · 글림스 명상 포함';
    els.ytLink.href = c.youtube;
    const span = els.ytLink.querySelector('span:last-child');
    if (span && c.youtubeLabel) span.textContent = c.youtubeLabel;
    els.ytLink.setAttribute('aria-label', (c.youtubeLabel || '유튜브 채널') + ' (새 창에서 열림)');
  }

  function renderLoadError() {
    els.partPanel.innerHTML = '<p class="load-error">차례를 불러오지 못했습니다. 잠시 후 페이지를 새로고침해 주세요.</p>';
  }

  /* ── 부 탭 ─────────────────────────────── */
  function buildTabs() {
    els.tabs.innerHTML = '';
    state.cat.parts.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab';
      b.id = 'tab-' + p.no;
      b.dataset.part = String(p.no);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'partPanel');
      b.setAttribute('aria-selected', 'false');
      b.tabIndex = -1;
      b.title = p.no + '부 · ' + p.title;
      const name = document.createElement('span');
      name.textContent = p.no + '부';
      const cnt = document.createElement('span');
      cnt.className = 'tab-count';
      cnt.textContent = String(p.count);
      b.appendChild(name);
      b.appendChild(cnt);
      b.addEventListener('click', () => selectPart(p.no, true));
      b.addEventListener('keydown', onTabKey);
      els.tabs.appendChild(b);
    });
  }

  function onTabKey(e) {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const tabs = Array.from(els.tabs.querySelectorAll('.tab'));
    const i = tabs.indexOf(e.currentTarget);
    let n = i;
    if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
    if (e.key === 'Home') n = 0;
    if (e.key === 'End') n = tabs.length - 1;
    const no = Number(tabs[n].dataset.part);
    selectPart(no, true);
    tabs[n].focus();
  }

  function readHashPart() {
    const m = /^#p([1-7])$/.exec(location.hash || '');
    return m ? Number(m[1]) : null;
  }

  function selectPart(no, pushHash) {
    const p = state.partsByNo.get(no);
    if (!p) return;
    state.currentPart = no;
    els.tabs.querySelectorAll('.tab').forEach((b) => {
      const sel = Number(b.dataset.part) === no;
      b.setAttribute('aria-selected', String(sel));
      b.tabIndex = sel ? 0 : -1;
    });
    if (pushHash) {
      try { history.replaceState(null, '', '#p' + no); } catch (e) { /* 무시 */ }
    }
    renderPart(p);
  }

  /* ── 부 화면 ───────────────────────────── */
  function renderPart(p) {
    els.partPanel.setAttribute('aria-labelledby', 'tab-' + p.no);
    els.partHead.innerHTML = '';

    const img = document.createElement('img');
    img.src = p.cover;
    img.alt = p.no + '부 · ' + p.title + ' 표지';
    img.width = 640;
    img.height = 360;

    const info = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.textContent = p.no + '부 · ' + p.title;
    const meta = document.createElement('p');
    meta.className = 'part-meta';
    meta.textContent = p.count + '편 · ' + fmtDurLong(p.dur) + (p.range ? ' · ' + p.range : '');
    info.appendChild(h2);
    info.appendChild(meta);

    els.partHead.appendChild(img);
    els.partHead.appendChild(info);

    els.epList.innerHTML = '';
    const frag = document.createDocumentFragment();
    p.ids.forEach((id) => {
      const ep = state.byId.get(id);
      if (ep) frag.appendChild(renderEp(ep));
    });
    els.epList.appendChild(frag);

    refreshListState();

    p.ids.forEach((id) => {
      if (!state.openScripts.has(id)) return;
      setScriptUi(id);
      if (state.scripts) fillScript(id);
      else loadScripts().then(() => { if (state.openScripts.has(id)) fillScript(id); }).catch(() => {});
    });
  }

  const ICONS = '<svg class="ic-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>' +
    '<svg class="ic-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

  function renderEp(ep) {
    const li = document.createElement('li');
    li.className = 'ep';
    li.dataset.id = String(ep.id);

    const badges = [];
    if (ep.glimpse) {
      badges.push('<span class="badge">글림스 ' + esc((ep.glimpse.no || '') + ' ' + (ep.glimpse.name || '')) + '</span>');
    }
    if (ep.tail) {
      badges.push('<span class="badge bell">' + esc(ep.tail.text) + '</span>');
    }

    li.innerHTML =
      '<div class="ep-head"><span class="ep-no">' + esc(ep.label) + '</span><span class="ep-dur">' + fmtTime(ep.dur) + '</span></div>' +
      '<h3 class="ep-title">' + esc(ep.title) + '</h3>' +
      (ep.sub ? '<p class="ep-sub">' + esc(ep.sub) + '</p>' : '') +
      (badges.length ? '<div class="ep-badges">' + badges.join('') + '</div>' : '<div class="ep-badges"></div>') +
      '<div class="ep-progress" hidden><span></span></div>' +
      '<div class="ep-actions">' +
        '<button class="ep-play" type="button" data-act="play">' + ICONS + '<span class="ep-label">재생</span></button>' +
        '<button class="ep-script" type="button" data-act="script" aria-expanded="false" aria-controls="script-' + ep.id + '">대본 보기</button>' +
        '<span class="ep-resume-note"></span>' +
      '</div>' +
      '<div class="ep-script-panel" id="script-' + ep.id + '" hidden><div class="script-body"></div></div>';
    return li;
  }

  function refreshListState() {
    if (!els.epList) return;
    els.epList.querySelectorAll('li.ep').forEach((li) => {
      const id = Number(li.dataset.id);
      const ep = state.byId.get(id);
      if (!ep) return;
      const isCur = id === state.currentId;
      const playing = isCur && !audio.paused && !audio.ended;
      li.classList.toggle('is-current', isCur);
      li.classList.toggle('is-playing', playing);
      const btn = li.querySelector('.ep-play');
      const label = li.querySelector('.ep-label');
      if (label) label.textContent = isCur ? (playing ? '일시정지' : '계속 듣기') : '재생';
      if (btn) btn.setAttribute('aria-label', (isCur ? (playing ? '일시정지' : '이어 듣기') : '재생') + ': ' + ep.label + ' ' + ep.title);
      const pos = getPos(id);
      const prog = li.querySelector('.ep-progress');
      const note = li.querySelector('.ep-resume-note');
      const hasPos = pos > 3 && pos < ep.dur - 2;
      if (prog) {
        prog.hidden = !hasPos;
        const bar = prog.querySelector('span');
        if (bar) bar.style.width = (hasPos ? clamp(pos / ep.dur * 100, 0, 100) : 0).toFixed(1) + '%';
      }
      if (note) note.textContent = hasPos ? '듣던 곳 ' + fmtTime(pos) : '';
    });
  }

  function refreshListProgress() {
    if (!els.epList) return;
    els.epList.querySelectorAll('li.ep').forEach((li) => {
      const id = Number(li.dataset.id);
      const ep = state.byId.get(id);
      if (!ep) return;
      const pos = (id === state.currentId) ? audio.currentTime : getPos(id);
      const prog = li.querySelector('.ep-progress');
      const note = li.querySelector('.ep-resume-note');
      const hasPos = pos > 3 && pos < ep.dur - 2;
      if (prog) {
        prog.hidden = !hasPos;
        const bar = prog.querySelector('span');
        if (bar) bar.style.width = (hasPos ? clamp(pos / ep.dur * 100, 0, 100) : 0).toFixed(1) + '%';
      }
      if (note) note.textContent = hasPos ? '듣던 곳 ' + fmtTime(pos) : '';
    });
  }

  /* ── 재생기 ────────────────────────────── */
  function currentDuration() {
    if (isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    const ep = state.currentId != null ? state.byId.get(state.currentId) : null;
    return ep ? ep.dur : 0;
  }

  function selectEp(id, autoplay, opts) {
    opts = opts || {};
    const ep = state.byId.get(id);
    if (!ep) return;
    if (state.currentId !== id) {
      saveCurrentPos();
      state.currentId = id;
      const saved = opts.fromStart ? 0 : getPos(id);
      state.pendingSeek = (saved > 3 && saved < ep.dur - 2) ? saved : null;
      state.playerScriptOpen = false;
      audio.src = ep.src;
      try { audio.playbackRate = state.speed; } catch (e) { /* 무시 */ }
      audio.load();
      state.save.lastId = id;
      persist();
      renderNow(ep);
      renderPlayerScript();
      refreshListState();
      renderResumeBtn();
      updateMiniBar();
    } else if (opts.fromStart) {
      try { audio.currentTime = 0; } catch (e) { /* 무시 */ }
    }
    if (autoplay) playAudio();
  }

  function playAudio() {
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { /* 사용자 제스처가 없거나 불러오지 못한 경우 */ });
    }
  }

  function togglePlay() {
    if (state.currentId == null) {
      if (state.order.length) selectEp(state.order[0], true);
      return;
    }
    if (audio.paused || audio.ended) {
      if (audio.ended) { try { audio.currentTime = 0; } catch (e) { /* 무시 */ } }
      playAudio();
    } else {
      audio.pause();
    }
  }

  function goNext() {
    const i = state.order.indexOf(state.currentId);
    if (i < 0) { if (state.order.length) selectEp(state.order[0], true); return; }
    if (i < state.order.length - 1) selectEp(state.order[i + 1], true, { fromStart: true });
  }

  function goPrev() {
    const i = state.order.indexOf(state.currentId);
    if (i < 0) { if (state.order.length) selectEp(state.order[0], true); return; }
    if (audio.currentTime > 3) {
      try { audio.currentTime = 0; } catch (e) { /* 무시 */ }
      return;
    }
    if (i > 0) selectEp(state.order[i - 1], true, { fromStart: true });
  }

  function seekBy(delta) {
    if (state.currentId == null) return;
    const d = currentDuration();
    if (!(d > 0)) return;
    try { audio.currentTime = clamp(audio.currentTime + delta, 0, Math.max(0, d - 0.2)); } catch (e) { /* 무시 */ }
  }

  function setSeekFill(pct) {
    els.seekBar.style.setProperty('--fill', clamp(pct, 0, 100).toFixed(1) + '%');
  }

  function updateSeek(t, d) {
    const pct = d > 0 ? clamp(t / d * 100, 0, 100) : 0;
    if (!state.scrubbing) els.seekBar.value = String(Math.round(pct * 10));
    setSeekFill(pct);
    els.curTime.textContent = fmtTime(t);
    els.miniProg.style.width = pct.toFixed(1) + '%';
  }

  function renderNow(ep) {
    els.nowKicker.textContent = ep.part + '부 · ' + ep.label;
    els.nowTitle.textContent = ep.title;

    const chips = [];
    if (ep.sub) chips.push('<span class="chip chip-plain">' + esc(ep.sub) + '</span>');
    if (ep.glimpse) chips.push('<span class="chip">끝부분 · 글림스 ' + esc((ep.glimpse.no || '') + ' ' + (ep.glimpse.name || '')) + '</span>');
    if (ep.tail) chips.push('<span class="chip">' + esc(ep.tail.text) + '</span>');
    chips.push('<span class="chip chip-plain">' + fmtTime(ep.dur) + '</span>');
    els.nowChips.innerHTML = chips.join('');

    if (ep.glimpse) {
      els.glimpseTitle.textContent = '끝부분 · 글림스 ' + (ep.glimpse.no || '') + ' ' + (ep.glimpse.name || '');
      els.glimpseGuide.textContent = ep.glimpse.guide || '';
      els.glimpseCard.hidden = false;
    } else if (ep.tail) {
      els.glimpseTitle.textContent = ep.tail.text;
      els.glimpseGuide.textContent = ep.tail.guide || '';
      els.glimpseCard.hidden = false;
    } else {
      els.glimpseCard.hidden = true;
    }

    els.playerScriptBtn.hidden = false;
    els.durTime.textContent = fmtTime(ep.dur);
    const startAt = state.pendingSeek != null ? state.pendingSeek : 0;
    els.curTime.textContent = fmtTime(startAt);
    updateSeek(startAt, ep.dur);

    els.miniLabel.textContent = ep.label;
    els.miniName.textContent = ep.title;
    document.title = ep.label + ' ' + ep.title + ' — 해탈견과 번뇌고양이 | 명상상담소';
    setMediaSession(ep);
  }

  function renderResumeBtn() {
    const id = state.save.lastId;
    const ep = id != null ? state.byId.get(id) : null;
    const pos = ep ? getPos(id) : 0;
    if (!ep || !(pos > 5)) { els.resumeBtn.hidden = true; els.resumeBtn.innerHTML = ''; return; }
    els.resumeBtn.hidden = false;
    els.resumeBtn.innerHTML = '<span class="r-label">이어 듣기</span><span>' + esc(ep.label) + ' ' + esc(ep.title) + ' · ' + fmtTime(pos) + '</span>';
  }

  function restoreLast() {
    const ep = state.byId.get(state.save.lastId);
    if (!ep) return;
    selectEp(ep.id, false);
  }

  function setPlayingUI(playing) {
    document.body.classList.toggle('is-playing', playing);
    els.playBtn.setAttribute('aria-label', playing ? '일시정지' : '재생');
    els.miniPlay.setAttribute('aria-label', playing ? '일시정지' : '재생');
    refreshListState();
  }

  /* ── 이벤트 연결 ───────────────────────── */
  function wireAudio() {
    audio.addEventListener('loadedmetadata', () => {
      const ep = state.currentId != null ? state.byId.get(state.currentId) : null;
      if (!ep) return;
      els.durTime.textContent = fmtTime(currentDuration());
      if (state.pendingSeek != null) {
        const target = clamp(state.pendingSeek, 0, Math.max(0, currentDuration() - 1));
        try { audio.currentTime = target; } catch (e) { /* 무시 */ }
        state.pendingSeek = null;
      }
      try { audio.playbackRate = state.speed; } catch (e) { /* 무시 */ }
    });

    audio.addEventListener('timeupdate', () => {
      if (state.currentId == null) return;
      const d = currentDuration();
      if (!state.scrubbing) updateSeek(audio.currentTime, d);
      const now = Date.now();
      if (now - state.lastSave > 1500) {
        state.lastSave = now;
        setPos(state.currentId, audio.currentTime);
        persist();
        refreshListProgress();
        renderResumeBtn();
      }
    });

    audio.addEventListener('play', () => setPlayingUI(true));
    audio.addEventListener('pause', () => setPlayingUI(false));
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', () => {
      if (state.currentId != null) toast('음원을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    });
  }

  function onEnded() {
    const id = state.currentId;
    if (id == null) return;
    delete state.save.pos[id];
    persist();
    refreshListProgress();
    renderResumeBtn();
    const i = state.order.indexOf(id);
    const next = (i >= 0 && i < state.order.length - 1) ? state.order[i + 1] : null;
    if (state.autoNext && next != null) {
      selectEp(next, true, { fromStart: true });
    } else {
      try { audio.currentTime = 0; } catch (e) { /* 무시 */ }
      updateSeek(0, currentDuration());
    }
  }

  function wireControls() {
    els.playBtn.addEventListener('click', togglePlay);
    els.miniPlay.addEventListener('click', togglePlay);
    els.prevBtn.addEventListener('click', goPrev);
    els.nextBtn.addEventListener('click', goNext);
    els.back15Btn.addEventListener('click', () => seekBy(-15));
    els.fwd15Btn.addEventListener('click', () => seekBy(15));

    els.seekBar.addEventListener('pointerdown', () => { state.scrubbing = true; });
    els.seekBar.addEventListener('input', () => {
      const d = currentDuration();
      const pct = Number(els.seekBar.value) / 10;
      const t = pct / 100 * d;
      els.curTime.textContent = fmtTime(t);
      setSeekFill(pct);
      if (d > 0) { try { audio.currentTime = t; } catch (e) { /* 무시 */ } }
    });
    const endScrub = () => { state.scrubbing = false; };
    els.seekBar.addEventListener('pointerup', endScrub);
    els.seekBar.addEventListener('pointercancel', endScrub);
    els.seekBar.addEventListener('change', endScrub);
    els.seekBar.addEventListener('blur', endScrub);

    els.speedGroup.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        const v = Number(b.dataset.speed);
        if (!SPEEDS.includes(v)) return;
        state.speed = v;
        state.save.rate = v;
        persist();
        applySpeed();
        markSpeed();
      });
    });

    els.sleepSel.addEventListener('change', () => setSleepTimer(Number(els.sleepSel.value)));

    els.autoNext.checked = state.autoNext;
    els.autoNext.addEventListener('change', () => {
      state.autoNext = els.autoNext.checked;
      state.save.autoNext = state.autoNext;
      persist();
    });

    els.playerScriptBtn.addEventListener('click', async () => {
      if (state.currentId == null) return;
      state.playerScriptOpen = !state.playerScriptOpen;
      if (state.playerScriptOpen) {
        try { await loadScripts(); } catch (err) {
          state.playerScriptOpen = false;
          toast('대본을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
        }
      }
      renderPlayerScript();
    });

    els.resumeBtn.addEventListener('click', () => {
      const id = state.save.lastId;
      if (id == null || !state.byId.has(id)) return;
      if (state.currentId !== id) selectEp(id, true);
      else if (audio.paused || audio.ended) playAudio();
    });

    els.miniTitleBtn.addEventListener('click', () => {
      els.player.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try { els.playBtn.focus({ preventScroll: true }); } catch (e) { /* 무시 */ }
    });

    els.epList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const li = btn.closest('li.ep');
      if (!li) return;
      const id = Number(li.dataset.id);
      if (btn.dataset.act === 'play') {
        if (id === state.currentId) togglePlay();
        else selectEp(id, true);
      } else if (btn.dataset.act === 'script') {
        toggleScript(id);
      }
    });

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => playAudio());
        navigator.mediaSession.setActionHandler('pause', () => audio.pause());
        navigator.mediaSession.setActionHandler('previoustrack', goPrev);
        navigator.mediaSession.setActionHandler('nexttrack', goNext);
        navigator.mediaSession.setActionHandler('seekbackward', () => seekBy(-15));
        navigator.mediaSession.setActionHandler('seekforward', () => seekBy(15));
        navigator.mediaSession.setActionHandler('seekto', (det) => {
          if (det && typeof det.seekTime === 'number') { try { audio.currentTime = det.seekTime; } catch (e) { /* 무시 */ } }
        });
      } catch (e) { /* 지원하지 않으면 무시 */ }
    }
  }

  function applySpeed() {
    try {
      audio.playbackRate = state.speed;
      audio.defaultPlaybackRate = state.speed;
    } catch (e) { /* 무시 */ }
  }

  function markSpeed() {
    els.speedGroup.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === state.speed));
    });
  }

  function setMediaSession(ep) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ep.label + ' ' + ep.title,
        artist: '해탈견과 번뇌고양이 | 명상상담소',
        album: ep.part + '부'
      });
    } catch (e) { /* 무시 */ }
  }

  /* ── 수면 타이머 ───────────────────────── */
  function setSleepTimer(min) {
    if (state.sleepTick) { clearInterval(state.sleepTick); state.sleepTick = null; }
    state.sleepDeadline = 0;
    els.sleepNote.textContent = '';
    if (!min) return;
    state.sleepDeadline = Date.now() + min * 60000;
    tickSleep();
    state.sleepTick = setInterval(tickSleep, 1000);
  }

  function tickSleep() {
    const left = state.sleepDeadline - Date.now();
    if (left <= 0) {
      if (state.sleepTick) { clearInterval(state.sleepTick); state.sleepTick = null; }
      state.sleepDeadline = 0;
      els.sleepSel.value = '0';
      audio.pause();
      els.sleepNote.textContent = '수면 타이머가 끝나 재생을 멈췄습니다.';
      return;
    }
    const s = Math.ceil(left / 1000);
    const m = Math.floor(s / 60);
    const r = s % 60;
    els.sleepNote.textContent = '수면 타이머 ' + m + ':' + String(r).padStart(2, '0') + ' 남음';
  }

  /* ── 대본 ──────────────────────────────── */
  function loadScripts() {
    if (state.scripts) return Promise.resolve(state.scripts);
    if (!state.scriptsPromise) {
      state.scriptsPromise = fetch('data/scripts.json')
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then((d) => { state.scripts = d; return d; })
        .catch((err) => { state.scriptsPromise = null; throw err; });
    }
    return state.scriptsPromise;
  }

  function formatScript(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    for (const line of lines) {
      if (HEADINGS.has(line) || HEAD_RE.test(line)) {
        out.push('<p class="sp-h">' + esc(line) + '</p>');
      } else if (/^[“"『]/.test(line)) {
        out.push('<p class="sp-quote">' + esc(line) + '</p>');
      } else if (/^[—-]\s/.test(line)) {
        out.push('<p class="sp-sign">' + esc(line) + '</p>');
      } else {
        out.push('<p>' + esc(line) + '</p>');
      }
    }
    return out.join('');
  }

  function fillScript(id) {
    const panel = document.getElementById('script-' + id);
    if (!panel || !state.scripts) return false;
    const body = panel.querySelector('.script-body');
    if (body && body.dataset.filled !== '1') {
      body.innerHTML = formatScript(state.scripts[String(id)] || '');
      body.dataset.filled = '1';
    }
    return true;
  }

  function setScriptUi(id) {
    const open = state.openScripts.has(id);
    const panel = document.getElementById('script-' + id);
    if (!panel) return;
    panel.hidden = !open;
    const li = panel.closest('li.ep');
    if (li) {
      const btn = li.querySelector('.ep-script');
      if (btn) {
        btn.setAttribute('aria-expanded', String(open));
        btn.textContent = open ? '대본 닫기' : '대본 보기';
      }
    }
  }

  async function toggleScript(id) {
    if (state.openScripts.has(id)) {
      state.openScripts.delete(id);
      setScriptUi(id);
      return;
    }
    state.openScripts.add(id);
    setScriptUi(id);
    try {
      await loadScripts();
    } catch (err) {
      state.openScripts.delete(id);
      setScriptUi(id);
      toast('대본을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    if (state.openScripts.has(id)) {
      fillScript(id);
      setScriptUi(id);
    }
  }

  function renderPlayerScript() {
    const ep = state.currentId != null ? state.byId.get(state.currentId) : null;
    const open = !!(ep && state.playerScriptOpen);
    els.playerScriptBtn.hidden = !ep;
    els.playerScriptBtn.setAttribute('aria-expanded', String(open));
    els.playerScriptBtn.textContent = open ? '대본 닫기' : '이 편 대본 보기';
    if (!open) { els.playerScript.hidden = true; return; }
    els.playerScriptKicker.textContent = ep.label + ' · ' + ep.title;
    els.playerScriptBody.innerHTML = formatScript(state.scripts ? state.scripts[String(ep.id)] : '');
    els.playerScript.hidden = false;
    els.playerScript.scrollTop = 0;
  }

  /* ── 하단 미니 바 ──────────────────────── */
  function setupObserver() {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((entries) => {
      const e = entries[0];
      state.playerVisible = e.isIntersecting;
      updateMiniBar();
    }, { threshold: 0.05 });
    io.observe(els.player);
  }

  function updateMiniBar() {
    els.miniBar.hidden = !(state.currentId != null && state.playerVisible === false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
