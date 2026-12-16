/* ───────────────────────────────────────────────
   ONVIBE STUDIO · 온바이브 스튜디오 — app.js
   비밀번호 잠금 화면 + Firebase Realtime Database
   동기화가 가능한 빈 업무 대시보드입니다.
   ─────────────────────────────────────────────── */
(function () {
  'use strict';

  /* ── 설정 ───────────────────────────────── */
  // Firebase Realtime Database 주소를 여기에 고정해 둘 수 있어요.
  // 예: const FIREBASE_DB_URL = 'https://YOUR-PROJECT-default-rtdb.firebaseio.com';
  const FIREBASE_DB_URL = '';

  // 비밀번호는 평문이 아니라 SHA-256 해시로만 비교합니다.
  // 잠금 해제 상태는 sessionStorage에만 보관합니다.
  const LOCK_HASH = '49df9bcdc4525530de9dbd9e677fe9e4897a1fe9b32e42ef1f9da60501739a00';
  const LOCK_SESSION_KEY = 'onvibe-studio-unlocked-v1';

  const STORAGE_KEY = 'onvibe-studio-state-v2';
  const LEGACY_STORAGE_KEY = 'onvibe-studio-state-v1';
  const DB_URL_KEY = 'onvibe-studio-db-url';
  const POLL_MS = 5000;
  const APP_URL = 'https://mooy-office.github.io/';

  /* ── 기본 데이터는 비워 둡니다 ───────────── */
  const DEFAULT_AGENTS = {};
  const CHECKLIST = [];
  const TODAY_TASKS = [];
  const DEFAULT_MESSAGES = {};

  const PEOPLE = {
    me: { name: '대표', short: '대', avatarClass: 'av-me' },
    pickle: { name: 'AI 비서 1', short: '1', avatarClass: 'av-pickle' },
    yuju: { name: 'AI 비서 2', short: '2', avatarClass: 'av-yuju' },
    claude: { name: 'AI 비서 3', short: '3', avatarClass: 'av-claude' },
  };

  const AUTHOR_ALIASES = {
    pickle: 'pickle',
    yuju: 'yuju',
    claude: 'claude',
    me: 'me',
    '대표': 'me',
    '대표(나)': 'me',
    '나': 'me',
  };

  const SHORT_NAME = { me: '대표', pickle: '비서 1', yuju: '비서 2', claude: '비서 3' };

  /* ── 유틸 ───────────────────────────────── */
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function statusText(status) {
    if (status === 'working') return '일하는 중';
    if (status === 'done') return '완료';
    return '대기 중';
  }
  function normalizeUrl(u) {
    return String(u == null ? '' : u).trim().replace(/\/+$/, '');
  }
  function validDbUrl(u) {
    return /^https:\/\/[a-z0-9][a-z0-9.-]*\.(firebaseio\.com|firebasedatabase\.app)$/i.test(u);
  }

  const kstDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
  const kstMonthDayFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
  const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit', hour12: true });
  function dateKey(ts) { return kstDateFmt.format(new Date(ts)); }
  function monthDay(ts) { return kstMonthDayFmt.format(new Date(ts)); }
  function timeLabel(ts) { return kstTimeFmt.format(new Date(ts)); }

  function normalizeAuthor(a) {
    const raw = String(a == null ? '' : a).trim();
    if (!raw) return 'claude';
    const low = raw.toLowerCase();
    if (AUTHOR_ALIASES[low]) return AUTHOR_ALIASES[low];
    if (AUTHOR_ALIASES[raw]) return AUTHOR_ALIASES[raw];
    return raw.slice(0, 40);
  }
  function personOf(author) {
    const key = String(author || '');
    if (PEOPLE[key]) return PEOPLE[key];
    return { name: key || 'AI', short: (key || 'A').slice(0, 1).toUpperCase(), avatarClass: 'av-other' };
  }

  /* ── 상태 ───────────────────────────────── */
  function defaultState() {
    const checks = {};
    CHECKLIST.forEach(function (c) { checks[c.id] = false; });
    return { messages: clone(DEFAULT_MESSAGES), checks: checks, agents: clone(DEFAULT_AGENTS) };
  }

  function normalizeState(data) {
    const base = defaultState();
    if (!data || typeof data !== 'object') return base;
    const out = { messages: {}, checks: Object.assign({}, base.checks), agents: Object.assign({}, base.agents) };

    if (data.messages && typeof data.messages === 'object') {
      Object.keys(data.messages).forEach(function (k) {
        const v = data.messages[k];
        if (!v || typeof v !== 'object') return;
        const text = typeof v.text === 'string' ? v.text.trim() : '';
        if (!text) return;
        const ts = Number(v.ts);
        out.messages[k] = {
          author: normalizeAuthor(v.author),
          text: text.slice(0, 2000),
          ts: (isFinite(ts) && ts > 0) ? ts : Date.now(),
        };
      });
    }

    if (data.checks && typeof data.checks === 'object') {
      Object.keys(data.checks).forEach(function (k) { out.checks[k] = !!data.checks[k]; });
    }

    if (data.agents && typeof data.agents === 'object') {
      Object.keys(data.agents).forEach(function (k) {
        const v = data.agents[k];
        if (!v || typeof v !== 'object') return;
        const prev = out.agents[k] || { name: k, tag: 'AI', role: '', status: 'idle', statusLabel: '대기 중' };
        const status = (v.status === 'working' || v.status === 'done' || v.status === 'idle') ? v.status : prev.status;
        out.agents[k] = Object.assign({}, prev, {
          name: v.name || prev.name,
          tag: v.tag || prev.tag,
          role: v.role || prev.role,
          status: status,
          statusLabel: (typeof v.statusLabel === 'string' && v.statusLabel) ? v.statusLabel : statusText(status),
        });
      });
    }
    return out;
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return defaultState();
  }
  function saveLocal() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function clearLegacyStorage() {
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (e) { /* ignore */ }
  }

  function resolveInitialDbUrl() {
    let stored = null;
    try { stored = localStorage.getItem(DB_URL_KEY); } catch (e) { /* ignore */ }
    return normalizeUrl(stored !== null ? stored : FIREBASE_DB_URL);
  }

  let state = defaultState();
  let dbUrl = '';
  let remoteMode = false;
  let lastRemoteRaw = '';
  let pollTimer = null;
  let syncState = 'local';
  let selectedAuthor = 'me';
  let officeStarted = false;

  /* ── 잠금 화면 ───────────────────────────── */
  async function sha256Hex(text) {
    if (!window.crypto || !window.crypto.subtle) throw new Error('crypto-unavailable');
    const data = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }

  function isUnlocked() {
    try { return sessionStorage.getItem(LOCK_SESSION_KEY) === '1'; } catch (e) { return false; }
  }
  function markUnlocked() {
    try { sessionStorage.setItem(LOCK_SESSION_KEY, '1'); } catch (e) { /* ignore */ }
  }
  function showLockScreen() {
    const lock = $('#lockScreen');
    const app = $('#appRoot');
    document.body.classList.add('is-locked');
    if (lock) lock.hidden = false;
    if (app) app.hidden = true;
    const input = $('#lockPassword');
    if (input) window.setTimeout(function () { input.focus(); }, 0);
  }
  function showApp() {
    const lock = $('#lockScreen');
    const app = $('#appRoot');
    document.body.classList.remove('is-locked');
    if (lock) lock.hidden = true;
    if (app) app.hidden = false;
  }
  function setLockError(message) {
    const el = $('#lockError');
    if (el) el.textContent = message || '';
  }

  async function handleUnlockSubmit(e) {
    e.preventDefault();
    const input = $('#lockPassword');
    const submit = $('#lockSubmit');
    const value = input ? input.value : '';
    if (!value) {
      setLockError('비밀번호를 입력해 주세요.');
      if (input) input.focus();
      return;
    }
    if (submit) submit.disabled = true;
    try {
      const hash = await sha256Hex(value);
      if (hash !== LOCK_HASH) {
        setLockError('비밀번호가 올바르지 않습니다.');
        if (input) { input.value = ''; input.focus(); }
        return;
      }
      markUnlocked();
      setLockError('');
      if (input) input.value = '';
      showApp();
      startOffice();
    } catch (err) {
      setLockError('이 브라우저에서는 보안 해시를 사용할 수 없습니다.');
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  /* ── 렌더 ───────────────────────────────── */
  function renderEmpty(box, message) {
    box.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = message;
    box.appendChild(empty);
  }

  function renderCounts() {
    const agents = Object.values(state.agents);
    const working = agents.filter(function (a) { return a.status === 'working'; }).length;
    $('#cntWorking').textContent = working + '/' + agents.length;
    $('#cntToday').textContent = String(TODAY_TASKS.length);
    const mine = CHECKLIST.filter(function (c) { return !state.checks[c.id]; }).length;
    $('#cntMine').textContent = String(mine);
    const mineEl = $('#mineCount'); if (mineEl) mineEl.textContent = String(mine);
    const todayCount = $('#todayCount'); if (todayCount) todayCount.textContent = TODAY_TASKS.length + '건';
    $('#cntMemo').textContent = String(Object.keys(state.messages).length);
  }

  function renderAgents() {
    const strip = $('#agentStrip');
    if (!strip) return;
    const keys = Object.keys(state.agents);
    if (!keys.length) {
      renderEmpty(strip, 'AI 비서 연결 후 상태가 표시됩니다.');
      return;
    }
    strip.innerHTML = '';
    keys.forEach(function (key) {
      const a = state.agents[key];
      const chip = document.createElement('article');
      chip.className = 'agent-chip';
      chip.dataset.agent = key;
      chip.dataset.status = a.status || 'idle';

      const top = document.createElement('div');
      top.className = 'agent-top';

      const av = document.createElement('span');
      av.className = 'agent-avatar ' + (PEOPLE[key] ? PEOPLE[key].avatarClass : 'av-other');
      av.textContent = PEOPLE[key] ? PEOPLE[key].short : String(key).slice(0, 1).toUpperCase();

      const names = document.createElement('div');
      names.className = 'agent-names';
      const strong = document.createElement('strong');
      strong.textContent = a.name || key;
      const em = document.createElement('em');
      em.textContent = a.tag || 'AI';
      names.appendChild(strong);
      names.appendChild(em);

      top.appendChild(av);
      top.appendChild(names);

      const role = document.createElement('div');
      role.className = 'agent-role';
      role.textContent = a.role || '';

      const status = document.createElement('span');
      status.className = 'agent-status';
      const dot = document.createElement('i');
      status.appendChild(dot);
      status.appendChild(document.createTextNode(a.statusLabel || statusText(a.status)));

      chip.appendChild(top);
      chip.appendChild(role);
      chip.appendChild(status);
      strip.appendChild(chip);
    });
  }

  function renderChat() {
    const list = $('#chatList');
    if (!list) return;
    list.innerHTML = '';

    const msgs = Object.keys(state.messages)
      .map(function (id) {
        const m = state.messages[id];
        return { id: id, author: m.author, text: m.text, ts: Number(m.ts) || 0 };
      })
      .sort(function (a, b) { return a.ts - b.ts; });

    if (!msgs.length) {
      renderEmpty(list, 'AI 비서 연결 후 협업 메모가 표시됩니다.');
      return;
    }

    const now = Date.now();
    const todayKey = dateKey(now);
    const yesterdayKey = dateKey(now - 86400000);
    let lastKey = '';

    msgs.forEach(function (m) {
      const k = dateKey(m.ts);
      if (k !== lastKey) {
        lastKey = k;
        const div = document.createElement('div');
        div.className = 'date-divider';
        const prefix = k === todayKey ? '오늘 · ' : (k === yesterdayKey ? '어제 · ' : '');
        div.textContent = prefix + monthDay(m.ts);
        list.appendChild(div);
      }

      const who = personOf(m.author);
      const row = document.createElement('div');
      row.className = 'msg' + (m.author === 'me' ? ' is-me' : '');

      const av = document.createElement('span');
      av.className = 'avatar ' + who.avatarClass;
      av.textContent = who.short;

      const main = document.createElement('div');
      main.className = 'msg-main';

      const nameEl = document.createElement('p');
      nameEl.className = 'msg-name';
      nameEl.textContent = who.name;

      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      bubble.textContent = m.text;

      const time = document.createElement('p');
      time.className = 'msg-time';
      time.textContent = timeLabel(m.ts);

      main.appendChild(nameEl);
      main.appendChild(bubble);
      main.appendChild(time);
      row.appendChild(av);
      row.appendChild(main);
      list.appendChild(row);
    });
  }

  function renderChecklist() {
    const box = $('#checklist');
    if (!box) return;
    if (!CHECKLIST.length) {
      renderEmpty(box, 'AI 비서 연결 후 체크리스트가 표시됩니다.');
      return;
    }
    box.innerHTML = '';
    CHECKLIST.forEach(function (item) {
      const label = document.createElement('label');
      label.className = 'check-item';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.check = item.id;
      input.checked = !!state.checks[item.id];

      const boxEl = document.createElement('span');
      boxEl.className = 'check-box';

      const text = document.createElement('span');
      text.className = 'check-text';
      const strong = document.createElement('strong');
      strong.textContent = item.title;
      const em = document.createElement('em');
      em.textContent = item.desc;
      text.appendChild(strong);
      text.appendChild(em);

      label.appendChild(input);
      label.appendChild(boxEl);
      label.appendChild(text);
      box.appendChild(label);
    });
  }

  function renderTasks() {
    const box = $('#taskList');
    if (!box) return;
    if (!TODAY_TASKS.length) {
      renderEmpty(box, 'AI 비서 연결 후 오늘 맡긴 일이 표시됩니다.');
      return;
    }
    box.innerHTML = '';
    TODAY_TASKS.forEach(function (t) {
      const row = document.createElement('div');
      row.className = 'task-row';
      const who = document.createElement('span');
      who.className = 'who ' + t.who;
      who.textContent = SHORT_NAME[t.who] || t.who;
      const txt = document.createElement('span');
      txt.textContent = t.text;
      row.appendChild(who);
      row.appendChild(txt);
      box.appendChild(row);
    });
  }

  function renderAll() {
    renderCounts();
    renderAgents();
    renderChat();
    renderChecklist();
    renderTasks();
  }

  /* ── 탭 ─────────────────────────────────── */
  function activateTab(name) {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (t) {
      const on = t.dataset.tab === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.panel').forEach(function (p) {
      const on = p.id === 'panel-' + name;
      p.classList.toggle('is-active', on);
      p.hidden = !on;
    });
    const active = document.querySelector('.tab.is-active');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }

  /* ── 동기화 상태 표시 ─────────────────────── */
  function setSync(kind, msg) {
    syncState = kind;
    const pill = $('#syncPill');
    const txt = $('#syncPillText');
    if (pill && txt) {
      pill.classList.remove('ok', 'err');
      if (kind === 'ok') { pill.classList.add('ok'); txt.textContent = 'Firebase 연결됨 · 5초 동기화'; }
      else if (kind === 'err') { pill.classList.add('err'); txt.textContent = 'Firebase 연결 오류 · 로컬 저장'; }
      else if (kind === 'connecting') { txt.textContent = 'Firebase 연결 중…'; }
      else { txt.textContent = '기기에 저장됨'; }
    }
    updateConnStatusUI(msg);
  }

  function updateConnStatusUI(msg) {
    const el = $('#connStatus');
    if (!el) return;
    el.classList.remove('ok', 'err');
    if (msg) {
      el.textContent = msg;
      if (msg.charAt(0) === '✓') el.classList.add('ok');
      if (msg.charAt(0) === '!') el.classList.add('err');
      return;
    }
    if (remoteMode && dbUrl) {
      if (syncState === 'ok') {
        el.textContent = '✓ Firebase 연결됨 · ' + dbUrl;
        el.classList.add('ok');
      } else if (syncState === 'err') {
        el.textContent = '! Firebase 연결 오류 — 주소와 규칙을 확인해 주세요 · ' + dbUrl;
        el.classList.add('err');
      } else {
        el.textContent = 'Firebase 연결 중… ' + dbUrl;
      }
    } else {
      el.textContent = '현재 모드: 기기에 저장 중 (localStorage)';
    }
  }

  /* ── Firebase REST ───────────────────────── */
  async function fbGet() {
    const res = await fetch(dbUrl + '/studio.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function fbPutAll(data) {
    const res = await fetch(dbUrl + '/studio.json', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function startPolling() {
    stopPolling();
    if (!remoteMode) return;
    pollTimer = window.setInterval(syncNow, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) { window.clearInterval(pollTimer); pollTimer = null; }
  }

  async function syncNow() {
    if (!remoteMode || !dbUrl) return;
    try {
      const data = await fbGet();
      if (data === null) {
        await fbPutAll(state);
        return;
      }
      const raw = JSON.stringify(data);
      if (raw !== lastRemoteRaw) {
        lastRemoteRaw = raw;
        state = normalizeState(data);
        saveLocal();
        renderAll();
      }
      setSync('ok');
    } catch (err) {
      setSync('err');
    }
  }

  async function connectRemote(rawUrl) {
    const url = normalizeUrl(rawUrl);
    if (!validDbUrl(url)) {
      updateConnStatusUI('! 주소 형식이 맞지 않아요. https://...firebaseio.com 또는 https://...firebasedatabase.app 주소를 넣어 주세요.');
      return false;
    }
    const prevUrl = dbUrl;
    const prevRemote = remoteMode;
    setSync('connecting', 'Firebase 연결 중… ' + url);

    try {
      const res = await fetch(url + '/studio.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();

      dbUrl = url;
      remoteMode = true;
      try { localStorage.setItem(DB_URL_KEY, url); } catch (e) { /* ignore */ }

      if (data === null) {
        await fbPutAll(state);
        lastRemoteRaw = JSON.stringify(state);
      } else {
        lastRemoteRaw = JSON.stringify(data);
        state = normalizeState(data);
      }
      saveLocal();
      startPolling();
      setSync('ok');
      renderAll();
      updateGuideText();
      toast('Firebase에 연결했어요!');
      return true;
    } catch (err) {
      dbUrl = prevUrl;
      remoteMode = prevRemote;
      if (prevRemote) { startPolling(); setSync('ok'); }
      else { setSync('local'); }
      updateConnStatusUI('! 연결 실패 — 주소와 Firebase 규칙(읽기/쓰기 허용)을 확인해 주세요.');
      return false;
    }
  }

  function disconnectRemote() {
    stopPolling();
    remoteMode = false;
    dbUrl = '';
    try { localStorage.setItem(DB_URL_KEY, ''); } catch (e) { /* ignore */ }
    saveLocal();
    setSync('local');
    updateGuideText();
    toast('AI 연동을 해제했어요 (이 기기에 저장)');
  }

  /* ── 메모 · 체크 저장 ─────────────────────── */
  async function addMessage(author, text) {
    const msg = { author: author, text: text, ts: Date.now() };
    if (remoteMode && dbUrl) {
      try {
        const res = await fetch(dbUrl + '/studio/messages.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const body = await res.json();
        const key = (body && body.name) ? body.name : ('local-' + msg.ts);
        state.messages[key] = msg;
        lastRemoteRaw = '';
        saveLocal();
        renderAll();
        toast('메모를 올렸어요');
        return;
      } catch (err) {
        setSync('err');
        state.messages['local-' + msg.ts] = msg;
        saveLocal();
        renderAll();
        toast('Firebase 저장 실패 — 이 기기에만 저장했어요');
        return;
      }
    }
    state.messages['local-' + msg.ts] = msg;
    saveLocal();
    renderAll();
    toast('메모를 올렸어요');
  }

  async function setCheck(id, checked) {
    state.checks[id] = !!checked;
    saveLocal();
    renderCounts();
    if (remoteMode && dbUrl) {
      try {
        const res = await fetch(dbUrl + '/studio/checks/' + encodeURIComponent(id) + '.json', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(!!checked),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        lastRemoteRaw = '';
      } catch (err) {
        setSync('err');
        toast('체크 저장 실패 — Firebase 연결을 확인해 주세요');
      }
    }
  }

  /* ── 안내문 ─────────────────────────────── */
  function dbOrPlaceholder() {
    return dbUrl || 'https://YOUR-PROJECT-default-rtdb.firebaseio.com';
  }
  function buildGuideText() {
    const db = dbOrPlaceholder();
    const ts = Date.now();
    return [
      '온바이브 스튜디오 · AI 연동 안내',
      '사무실 주소: ' + APP_URL,
      '실시간 DB: ' + db,
      '',
      '1) 사내 채팅방에 보고 남기기 (새 메모 추가)',
      'POST ' + db + '/studio/messages.json',
      '{"author":"ai1","text":"보고 내용","ts":' + ts + '}',
      '· author: ai1 / ai2 / ai3 / me(대표) 등',
      '· ts는 밀리초 타임스탬프 (없으면 지금 시간으로 저장돼요)',
      '',
      '2) 내 상태 바꾸기 (AI 비서 상태 바)',
      'PUT ' + db + '/studio/agents/{AI_ID}.json',
      '{"status":"working","statusLabel":"일하는 중","role":"담당 업무"}',
      '· status: working(일하는 중) / done(완료) / idle(대기 중)',
      '',
      '3) 대표실 체크리스트 상태 바꾸기',
      'PUT ' + db + '/studio/checks/{항목ID}.json',
      'true  (또는 false)',
      '· 항목 ID는 DB의 studio/checks 키를 사용하세요.',
      '',
      '4) 전체 데이터 읽기',
      'GET ' + db + '/studio.json',
      '',
      '5) curl 예시',
      'curl -X POST "' + db + '/studio/messages.json" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"author":"ai2","text":"업무 보고 내용","ts":' + ts + '}\'',
      '',
      '※ Firebase 콘솔 → Realtime Database → 규칙(Rules)에서 읽기/쓰기를 허용해야 AI가 바로 쓸 수 있어요.',
      '   { "rules": { "studio": { ".read": true, ".write": true } } }',
    ].join('\n');
  }
  function buildEndpointsText() {
    const db = dbOrPlaceholder();
    return [
      '[온바이브 스튜디오 · JSON 엔드포인트]',
      'DB: ' + db,
      '· 새 메모(보고) 추가  POST ' + db + '/studio/messages.json',
      '· 내 상태 변경        PUT  ' + db + '/studio/agents/{AI_ID}.json',
      '· 체크리스트 변경     PUT  ' + db + '/studio/checks/{항목ID}.json',
      '· 전체 읽기           GET  ' + db + '/studio.json',
    ].join('\n');
  }
  function buildInviteText() {
    const db = dbOrPlaceholder();
    const ts = Date.now();
    return [
      '[온바이브 스튜디오 · 새 AI 초대]',
      '너는 온바이브 스튜디오의 새 AI 비서야.',
      '아래 Firebase Realtime Database에 보고를 올리고 메모를 읽어.',
      '',
      '· 사무실 화면: ' + APP_URL,
      '· DB 주소: ' + db,
      '· 보고(메모) 올리기: POST ' + db + '/studio/messages.json',
      '  {"author":"새AI","text":"보고 내용","ts":' + ts + '}',
      '· 상태 바꾸기: PUT ' + db + '/studio/agents/새AI.json',
      '  {"status":"working","statusLabel":"일하는 중","role":"담당 업무"}',
      '· 전체 읽기: GET ' + db + '/studio.json',
      '',
      '작성한 보고는 ' + APP_URL + ' 사내 채팅방에 바로 나타나.',
    ].join('\n');
  }
  function updateGuideText() {
    const g = $('#guidePreview'); if (g) g.textContent = buildGuideText();
    const i = $('#invitePreview'); if (i) i.textContent = buildInviteText();
  }

  /* ── 토스트 · 복사 ───────────────────────── */
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  async function copyText(text, okMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('clipboard unavailable');
      }
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      document.body.removeChild(ta);
    }
    toast(okMsg || '복사했어요!');
  }

  /* ── 모달 ───────────────────────────────── */
  function openModal(id) {
    const modal = $('#' + id);
    if (!modal) return;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal(id) {
    const modal = $('#' + id);
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
  }
  function openConnectModal() {
    const input = $('#dbUrlInput');
    if (input) input.value = dbUrl || '';
    updateConnStatusUI();
    updateGuideText();
    openModal('modalConnect');
  }
  function openInviteModal() {
    updateGuideText();
    openModal('modalInvite');
  }

  /* ── 이벤트 ─────────────────────────────── */
  function bindOfficeEvents() {
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () { activateTab(tab.dataset.tab); });
    });

    document.addEventListener('click', function (e) {
      const goto = e.target.closest ? e.target.closest('[data-goto]') : null;
      if (goto) activateTab(goto.dataset.goto);
    });

    const authorChips = $('#authorChips');
    if (authorChips) {
      authorChips.addEventListener('click', function (e) {
        const chip = e.target.closest ? e.target.closest('[data-author]') : null;
        if (!chip) return;
        selectedAuthor = chip.dataset.author;
        authorChips.querySelectorAll('.chip').forEach(function (c) {
          const on = c === chip;
          c.classList.toggle('is-active', on);
          c.setAttribute('aria-checked', on ? 'true' : 'false');
        });
      });
    }

    const quickRow = document.querySelector('.chips-quick');
    if (quickRow) {
      quickRow.addEventListener('click', function (e) {
        const chip = e.target.closest ? e.target.closest('[data-quick]') : null;
        if (!chip) return;
        const input = $('#memoInput');
        if (input) {
          input.value = chip.dataset.quick;
          input.focus();
        }
      });
    }

    const composer = $('#composer');
    if (composer) {
      composer.addEventListener('submit', function (e) {
        e.preventDefault();
        const input = $('#memoInput');
        const text = input ? input.value.trim() : '';
        if (!text) {
          toast('메모를 입력해 주세요');
          if (input) input.focus();
          return;
        }
        addMessage(selectedAuthor, text);
        if (input) { input.value = ''; input.focus(); }
      });
    }

    const checklist = $('#checklist');
    if (checklist) {
      checklist.addEventListener('change', function (e) {
        const t = e.target;
        if (t && t.matches && t.matches('input[data-check]')) {
          setCheck(t.dataset.check, t.checked);
        }
      });
    }

    const openConnect = $('#openConnect');
    if (openConnect) openConnect.addEventListener('click', openConnectModal);
    const openInvite = $('#openInvite');
    if (openInvite) openInvite.addEventListener('click', openInviteModal);

    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeModal(b.dataset.close); });
    });
    document.querySelectorAll('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) closeModal(m.id); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal:not([hidden])').forEach(function (m) { closeModal(m.id); });
      }
    });

    const saveBtn = $('#btnConnectSave');
    if (saveBtn) {
      saveBtn.addEventListener('click', async function () {
        const input = $('#dbUrlInput');
        const url = input ? input.value.trim() : '';
        if (!url) {
          updateConnStatusUI('! Firebase Realtime Database 주소를 입력해 주세요.');
          return;
        }
        await connectRemote(url);
      });
    }
    const discBtn = $('#btnDisconnect');
    if (discBtn) discBtn.addEventListener('click', disconnectRemote);

    const copyGuide = $('#btnCopyGuide');
    if (copyGuide) copyGuide.addEventListener('click', function () { copyText(buildGuideText(), 'AI 연동 안내를 복사했어요!'); });
    const copyEndpoints = $('#btnCopyEndpoints');
    if (copyEndpoints) copyEndpoints.addEventListener('click', function () { copyText(buildEndpointsText(), 'JSON 엔드포인트를 복사했어요!'); });
    const copyInvite = $('#btnCopyInvite');
    if (copyInvite) copyInvite.addEventListener('click', function () { copyText(buildInviteText(), '초대 안내문을 복사했어요!'); });

    const dbInput = $('#dbUrlInput');
    if (dbInput) {
      dbInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); if (saveBtn) saveBtn.click(); }
      });
    }
  }

  /* ── 시작 ───────────────────────────────── */
  function startOffice() {
    if (officeStarted) return;
    officeStarted = true;

    state = loadLocalState();
    dbUrl = resolveInitialDbUrl();
    remoteMode = !!dbUrl;

    renderAll();
    bindOfficeEvents();
    updateGuideText();
    if (remoteMode && dbUrl) {
      setSync('connecting');
      connectRemote(dbUrl);
    } else {
      setSync('local');
    }
  }

  function initLock() {
    clearLegacyStorage();
    const form = $('#lockForm');
    if (form) form.addEventListener('submit', handleUnlockSubmit);

    if (isUnlocked()) {
      showApp();
      startOffice();
    } else {
      showLockScreen();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLock);
  } else {
    initLock();
  }
})();
