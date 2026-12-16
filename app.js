/* ───────────────────────────────────────────────
   ONVIBE STUDIO · 온바이브 스튜디오 — app.js
   비밀번호 잠금 → 암호화된 DB 설정 복호화 → Firebase 실시간 동기화
   화면에는 코드에 박힌 업무 데이터가 없습니다. 모두 DB(studio.json)에서 읽습니다.
   ─────────────────────────────────────────────── */
(function () {
  'use strict';

  /* ── 잠금 · 암호화 설정 ───────────────────── */
  // 비밀번호는 평문으로 두지 않고 SHA-256 해시로만 비교합니다.
  const LOCK_HASH = '863ff956f2090fa479a510046c01dc4f0f3de72da943e4fa3938ea06e701c5ea';
  const LOCK_SESSION_KEY = 'onvibe-studio-unlocked-v3';
  const AUTH_SESSION_KEY = 'onvibe-studio-auth-v3';

  // 연결 설정(DB 주소 · API 키 · 오너 계정)은 PBKDF2(비밀번호) + AES-GCM 으로 암호화해 두었습니다.
  // 잠금 화면에서 비밀번호가 맞으면 그 자리에서 복호화되어, Firebase 로그인 토큰만 sessionStorage에 남습니다.
  const ENCRYPTED_DB_CONFIG = {
    v: 2,
    kdf: 'PBKDF2-SHA-256',
    iter: 310000,
    salt: 'MaRp4klVYJfIsfy0+HdW+w==',
    iv: 'QKSNOLA0n+ile5Bg',
    ct: 'w4uCX/ZFBKGx3Jz4+TiHygdVb10lzD8CWKaThIWrTamsezAOip6FYJlsPiXQgI650JwFon3GJqiXaRDAmzHMtViQKWGnCKpMH3n1kf4HAER2m4AdKtBQupIr+UCEmgMTvm08TJqlnoD3P5HkDcKSK9/lDreedLgfQ/of0yDjKYPpdcMUyimOFdW1+yVG21Ph752U5hlShMTPNR9gHdCewSYgdxsAfcS4gVrTv5vkzSWERjzCBrWStQjsVCsWXuokTJb5wbJOo0RuFIvygLKGRzwfeCRGvC3NbTGhGBMjo1IHRG6xiHevUyMwpLZt',
  };

  const IDENTITY_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';
  const REFRESH_URL = 'https://securetoken.googleapis.com/v1/token';

  const POLL_MS = 5000;
  const APP_URL = 'https://mooy-office.github.io/';

  /* ── 공간 정의 ───────────────────────────── */
  const ROOMS = [
    { key: 'office', icon: '🪑', title: '대표실', desc: '대표 · 최종 결정과 결재', tab: 'office', cls: 'room-office' },
    { key: 'content', icon: '🎬', title: '콘텐츠팀', desc: '콘텐츠 기획 · 제작', tab: 'content', cls: 'room-content' },
    { key: 'deals', icon: '🤝', title: '공구·협업팀', desc: '제안 · 계약 · 진행 관리', tab: 'deals', cls: 'room-deals' },
    { key: 'finance', icon: '🏠', title: '재무·숙소팀', desc: '정산 · 세금계산서 · 숙소 운영', tab: 'finance', cls: 'room-finance' },
  ];

  const AVATAR_CLASS = {
    me: 'av-me',
    pickle: 'av-pickle',
    yuju: 'av-yuju',
    claude: 'av-claude',
  };

  const AUTHOR_ALIASES = {
    pickle: 'pickle', dovid: 'pickle', '도비드돌쇠': 'pickle', '도비드': 'pickle',
    yuju: 'yuju', muse: 'yuju', '유주': 'yuju',
    claude: 'claude', '클로드': 'claude',
    me: 'me', '대표': 'me', '대표(나)': 'me', '나': 'me',
  };

  const TONE_CLASSES = { lav: 'lav', mint: 'mint', pink: 'pink', amber: 'amber', gray: 'gray' };

  /* ── 유틸 ───────────────────────────────── */
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  function text(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }

  function statusText(status) {
    if (status === 'working') return '일하는 중';
    if (status === 'done') return '완료';
    return '대기 중';
  }

  const kstDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
  const kstMonthDayFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
  const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit', hour12: true });
  function dateKey(ts) { return kstDateFmt.format(new Date(ts)); }
  function monthDay(ts) { return kstMonthDayFmt.format(new Date(ts)); }
  function timeLabel(ts) { return kstTimeFmt.format(new Date(ts)); }

  function normalizeAuthor(a) {
    const raw = text(a).trim();
    if (!raw) return 'claude';
    const low = raw.toLowerCase();
    if (AUTHOR_ALIASES[low]) return AUTHOR_ALIASES[low];
    if (AUTHOR_ALIASES[raw]) return AUTHOR_ALIASES[raw];
    return raw.slice(0, 40);
  }

  // Firebase 는 배열을 {0:{},1:{}} 형태로 돌려주므로 배열/객체를 모두 받아 목록으로 만듭니다.
  function toList(node) {
    if (!node) return [];
    if (Array.isArray(node)) {
      return node
        .map(function (v, i) { return (v && typeof v === 'object') ? { id: String(i), v: v } : null; })
        .filter(Boolean);
    }
    if (typeof node !== 'object') return [];
    return Object.keys(node)
      .map(function (k) {
        const v = node[k];
        return (v && typeof v === 'object') ? { id: k, v: v } : null;
      })
      .filter(Boolean);
  }

  function sortByOrder(items) {
    return items.slice().sort(function (a, b) {
      const ao = Number(a.v.order); const bo = Number(b.v.order);
      const av = isFinite(ao) ? ao : (Number(a.v.ts) || 0);
      const bv = isFinite(bo) ? bo : (Number(b.v.ts) || 0);
      return av - bv;
    });
  }

  /* ── 상태 ───────────────────────────────── */
  let state = emptyState();
  let endpoint = '';      // 복호화된 DB 주소 (비밀 경로 포함)
  let auth = null;        // Firebase 로그인 세션 { apiKey, idToken, refreshToken, expiresAt }
  let online = false;
  let lastRemoteRaw = '';
  let pollTimer = null;
  let syncState = 'locked';
  let selectedAuthor = 'me';
  let officeStarted = false;
  let chipsSignature = '';

  function emptyState() {
    return {
      agents: {},
      messages: {},
      checklist: [],
      checks: {},
      tasks: [],
      content: [],
      deals: [],
      finance: [],
      meta: {},
    };
  }

  function normalizeState(data) {
    const out = emptyState();
    if (!data || typeof data !== 'object') return out;

    toList(data.agents).forEach(function (x) {
      const v = x.v;
      const status = (v.status === 'working' || v.status === 'done' || v.status === 'idle') ? v.status : 'idle';
      out.agents[x.id] = {
        name: text(v.name) || x.id,
        tag: text(v.tag) || 'AI',
        role: text(v.role),
        status: status,
        statusLabel: text(v.statusLabel) || statusText(status),
        room: text(v.room) || 'office',
        rooms: Array.isArray(v.rooms) ? v.rooms.map(text).filter(Boolean)
          : (v.rooms && typeof v.rooms === 'object' ? Object.keys(v.rooms).map(function (k) { return text(v.rooms[k]); }).filter(Boolean) : []),
        short: text(v.short),
        order: Number(v.order) || 0,
      };
    });

    if (data.messages && typeof data.messages === 'object') {
      Object.keys(data.messages).forEach(function (k) {
        const v = data.messages[k];
        if (!v || typeof v !== 'object') return;
        const body = text(v.text).trim();
        if (!body) return;
        const ts = Number(v.ts);
        out.messages[k] = {
          author: normalizeAuthor(v.author),
          text: body.slice(0, 2000),
          ts: (isFinite(ts) && ts > 0) ? ts : Date.now(),
        };
      });
    }

    out.checklist = sortByOrder(toList(data.checklist)).map(function (x) {
      return { id: x.id, title: text(x.v.title), desc: text(x.v.desc) };
    }).filter(function (c) { return c.title; });

    if (data.checks && typeof data.checks === 'object') {
      Object.keys(data.checks).forEach(function (k) { out.checks[k] = !!data.checks[k]; });
    }

    function simpleList(node, fields) {
      return sortByOrder(toList(node)).map(function (x) {
        const item = { id: x.id };
        (fields || []).forEach(function (f) { item[f] = text(x.v[f]); });
        item.order = Number(x.v.order) || 0;
        item.meta = Array.isArray(x.v.meta) ? x.v.meta.map(text).filter(Boolean)
          : (x.v.meta && typeof x.v.meta === 'object' ? Object.keys(x.v.meta).map(function (k) { return text(x.v.meta[k]); }).filter(Boolean) : []);
        item.steps = toList(x.v.steps).map(function (s) {
          return { b: text(s.v.b), t: text(s.v.t) };
        }).filter(function (s) { return s.t; });
        return item;
      }).filter(function (i) { return i.title; });
    }

    out.tasks = sortByOrder(toList(data.tasks)).map(function (x) {
      return { id: x.id, who: normalizeAuthor(x.v.who), text: text(x.v.text) };
    }).filter(function (t) { return t.text; });

    out.content = simpleList(data.content, ['title', 'sub', 'status', 'tone', 'note']);
    out.deals = simpleList(data.deals, ['title', 'sub', 'status', 'tone', 'note']);
    out.finance = simpleList(data.finance, ['title', 'sub', 'status', 'tone', 'note']);

    out.meta = (data.meta && typeof data.meta === 'object') ? data.meta : {};
    return out;
  }

  /* ── 잠금 화면 · 복호화 ───────────────────── */
  async function sha256Hex(value) {
    if (!window.crypto || !window.crypto.subtle) throw new Error('crypto-unavailable');
    const data = new TextEncoder().encode(value);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function b64ToBytes(b64) {
    const raw = atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  }

  // 암호문을 풀면 { baseUrl, apiKey, email, password } 가 나옵니다. 이 값은 메모리에서만 씁니다.
  async function decryptConfig(password) {
    const cfg = ENCRYPTED_DB_CONFIG;
    const baseKey = await window.crypto.subtle.importKey(
      'raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']
    );
    const key = await window.crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64ToBytes(cfg.salt), iterations: cfg.iter, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
    );
    const plain = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(cfg.iv) }, key, b64ToBytes(cfg.ct)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    const url = text(parsed && parsed.baseUrl).trim().replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9][a-z0-9.-]*\.(firebaseio\.com|firebasedatabase\.app)(\/[A-Za-z0-9_-]+)?$/i.test(url)) {
      throw new Error('bad-endpoint');
    }
    if (!parsed.apiKey || !parsed.email || !parsed.password) throw new Error('bad-config');
    return { baseUrl: url, apiKey: text(parsed.apiKey), email: text(parsed.email), password: text(parsed.password) };
  }

  /* ── Firebase 인증 ───────────────────────── */
  function saveAuth() {
    try { sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(auth)); } catch (e) { /* 메모리에만 둡니다 */ }
  }
  function loadAuth() {
    try {
      const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || !parsed.idToken || !parsed.refreshToken || !parsed.endpoint) return null;
      return parsed;
    } catch (e) { return null; }
  }

  async function signIn(cfg) {
    const res = await fetch(IDENTITY_URL + '?key=' + encodeURIComponent(cfg.apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.email, password: cfg.password, returnSecureToken: true }),
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data.idToken) {
      const reason = (data && data.error && data.error.message) ? data.error.message : ('HTTP ' + res.status);
      throw new Error(reason);
    }
    auth = {
      endpoint: cfg.baseUrl,
      apiKey: cfg.apiKey,
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000,
    };
    saveAuth();
    return auth;
  }

  async function refreshAuth() {
    if (!auth || !auth.refreshToken || !auth.apiKey) throw new Error('no-refresh-token');
    const res = await fetch(REFRESH_URL + '?key=' + encodeURIComponent(auth.apiKey), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: auth.refreshToken }).toString(),
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok || !data.id_token) throw new Error('refresh-failed');
    auth.idToken = data.id_token;
    auth.refreshToken = data.refresh_token || auth.refreshToken;
    auth.expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    saveAuth();
    return auth.idToken;
  }

  async function ensureToken() {
    if (!auth) throw new Error('locked');
    if (Date.now() > auth.expiresAt - 120000) return refreshAuth();
    return auth.idToken;
  }

  // 모든 DB 요청은 ?auth=<idToken> 을 붙여야 통과합니다. 401이면 토큰을 갱신해 한 번만 다시 시도합니다.
  async function dbFetch(path, init) {
    let token = await ensureToken();
    const url = function () {
      return endpoint + path + (path.indexOf('?') === -1 ? '?' : '&') + 'auth=' + encodeURIComponent(token);
    };
    let res = await fetch(url(), init || {});
    if (res.status === 401) {
      token = await refreshAuth();
      res = await fetch(url(), init || {});
    }
    return res;
  }

  function isUnlocked() {
    try {
      return sessionStorage.getItem(LOCK_SESSION_KEY) === '1' && !!loadAuth();
    } catch (e) { return false; }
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
    if (submit) submit.textContent = '연결 중…';
    try {
      const hash = await sha256Hex(value);
      if (hash !== LOCK_HASH) {
        setLockError('비밀번호가 올바르지 않습니다.');
        if (input) { input.value = ''; input.focus(); }
        return;
      }
      let cfg = null;
      try {
        cfg = await decryptConfig(value);
      } catch (err) {
        setLockError('연결 설정을 열지 못했습니다. 비밀번호를 다시 확인해 주세요.');
        if (input) { input.value = ''; input.focus(); }
        return;
      }
      endpoint = cfg.baseUrl;
      try {
        await signIn(cfg);
      } catch (err) {
        setLockError('Firebase 로그인에 실패했습니다. 잠시 뒤 다시 시도해 주세요.');
        return;
      } finally {
        cfg = null;
      }
      try { sessionStorage.setItem(LOCK_SESSION_KEY, '1'); } catch (err) { /* 메모리에만 둡니다 */ }
      setLockError('');
      if (input) input.value = '';
      showApp();
      await startOffice();
    } catch (err) {
      setLockError('이 브라우저에서는 잠금 해제를 지원하지 않습니다.');
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = '열기'; }
    }
  }

  /* ── 사람 · 아바타 ────────────────────────── */
  function personOf(author) {
    const key = String(author || '');
    if (key === 'me') return { name: '대표', short: '대', avatarClass: 'av-me' };
    const agent = state.agents[key];
    if (agent) {
      return {
        name: agent.name,
        short: agent.short || agent.name.slice(0, 1),
        avatarClass: AVATAR_CLASS[key] || 'av-other',
      };
    }
    return { name: key || 'AI', short: (key || 'A').slice(0, 1).toUpperCase(), avatarClass: 'av-other' };
  }

  /* ── 렌더 ───────────────────────────────── */
  function renderEmpty(box, message) {
    box.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = message;
    box.appendChild(empty);
  }

  function renderHeader() {
    const counts = {
      total: Object.keys(state.agents).length,
      working: Object.values(state.agents).filter(function (a) { return a.status === 'working'; }).length,
    };
    const live = $('#liveLabel');
    if (live) {
      live.textContent = counts.total
        ? 'AI 비서 ' + counts.total + '명 · ' + counts.working + '명 일하는 중'
        : 'AI 비서 연결 대기';
    }
    const sub = $('#heroSub');
    if (sub) {
      const updated = Number(state.meta.updatedAt);
      sub.textContent = counts.total
        ? '실시간 업무 대시보드 · 마지막 동기화 ' + (isFinite(updated) && updated > 0 ? timeLabel(updated) : '방금')
        : 'AI 비서 연결 후 데이터가 표시됩니다.';
    }
  }

  function renderCounts() {
    const agents = Object.values(state.agents);
    const working = agents.filter(function (a) { return a.status === 'working'; }).length;
    const mine = state.checklist.filter(function (c) { return !state.checks[c.id]; }).length;

    const set = function (sel, val) { const el = $(sel); if (el) el.textContent = val; };
    set('#cntWorking', working + '/' + agents.length);
    set('#cntToday', String(state.tasks.length));
    set('#cntMine', String(mine));
    set('#mineCount', String(mine));
    set('#todayCount', state.tasks.length + '건');
    set('#cntMemo', String(Object.keys(state.messages).length));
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
    keys.sort(function (a, b) { return (state.agents[a].order || 0) - (state.agents[b].order || 0); });
    keys.forEach(function (key) {
      const a = state.agents[key];
      const who = personOf(key);

      const chip = document.createElement('article');
      chip.className = 'agent-chip';
      chip.dataset.agent = key;
      chip.dataset.status = a.status || 'idle';

      const top = document.createElement('div');
      top.className = 'agent-top';

      const av = document.createElement('span');
      av.className = 'agent-avatar ' + who.avatarClass;
      av.textContent = who.short;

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

  function agentKeysByOrder() {
    return Object.keys(state.agents).sort(function (a, b) {
      return (state.agents[a].order || 0) - (state.agents[b].order || 0);
    });
  }

  function agentInRoom(key, roomKey) {
    const a = state.agents[key];
    if (!a) return false;
    const rooms = (Array.isArray(a.rooms) && a.rooms.length) ? a.rooms : [a.room];
    return rooms.indexOf(roomKey) !== -1;
  }

  function renderChips() {
    const box = $('#authorChips');
    if (!box) return;
    const keys = ['me'].concat(agentKeysByOrder());
    const signature = keys.map(function (k) { return k + ':' + personOf(k).name; }).join('|');
    if (signature === chipsSignature) return;
    chipsSignature = signature;
    box.innerHTML = '';
    keys.forEach(function (key) {
      const who = personOf(key);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (key === selectedAuthor ? ' is-active' : '');
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', key === selectedAuthor ? 'true' : 'false');
      chip.dataset.author = key;
      chip.textContent = key === 'me' ? '대표(나)' : who.name;
      box.appendChild(chip);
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
      renderEmpty(list, '아직 협업 메모가 없습니다. 아래에서 첫 보고를 남겨 보세요.');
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
    if (!state.checklist.length) {
      renderEmpty(box, '대표실 체크리스트가 아직 없습니다.');
      return;
    }
    box.innerHTML = '';
    state.checklist.forEach(function (item) {
      const label = document.createElement('label');
      label.className = 'check-item';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.check = item.id;
      input.checked = !!state.checks[item.id];

      const boxEl = document.createElement('span');
      boxEl.className = 'check-box';

      const body = document.createElement('span');
      body.className = 'check-text';
      const strong = document.createElement('strong');
      strong.textContent = item.title;
      body.appendChild(strong);
      if (item.desc) {
        const em = document.createElement('em');
        em.textContent = item.desc;
        body.appendChild(em);
      }

      label.appendChild(input);
      label.appendChild(boxEl);
      label.appendChild(body);
      box.appendChild(label);
    });
  }

  function renderTasks() {
    const box = $('#taskList');
    if (!box) return;
    if (!state.tasks.length) {
      renderEmpty(box, '오늘 맡긴 일이 아직 없습니다.');
      return;
    }
    box.innerHTML = '';
    state.tasks.forEach(function (t) {
      const row = document.createElement('div');
      row.className = 'task-row';
      const who = document.createElement('span');
      who.className = 'who ' + (t.who || 'other');
      who.textContent = t.who === 'me' ? '대표' : personOf(t.who).name;
      const txt = document.createElement('span');
      txt.textContent = t.text;
      row.appendChild(who);
      row.appendChild(txt);
      box.appendChild(row);
    });
  }

  function renderItemList(selector, items, emptyMessage, goto) {
    const box = $(selector);
    if (!box) return;
    if (!items.length) {
      renderEmpty(box, emptyMessage);
      return;
    }
    box.innerHTML = '';
    items.forEach(function (it) {
      const card = document.createElement('article');
      card.className = 'item-card';

      const top = document.createElement('div');
      top.className = 'item-top';
      const left = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'item-title';
      title.textContent = it.title;
      left.appendChild(title);
      if (it.sub) {
        const sub = document.createElement('p');
        sub.className = 'item-sub';
        sub.textContent = it.sub;
        left.appendChild(sub);
      }
      top.appendChild(left);

      if (it.status) {
        const badge = document.createElement('span');
        badge.className = 'status ' + (TONE_CLASSES[it.tone] || 'lav');
        badge.textContent = it.status;
        top.appendChild(badge);
      }
      card.appendChild(top);

      if (it.note) {
        const note = document.createElement('p');
        note.className = 'item-note';
        note.textContent = it.note;
        card.appendChild(note);
      }

      if (it.steps.length) {
        const tl = document.createElement('div');
        tl.className = 'timeline';
        it.steps.forEach(function (s) {
          const step = document.createElement('span');
          step.className = 'tl-step';
          if (s.b) {
            const b = document.createElement('b');
            b.textContent = s.b;
            step.appendChild(b);
          }
          step.appendChild(document.createTextNode(s.t));
          tl.appendChild(step);
        });
        card.appendChild(tl);
      }

      if (it.meta.length) {
        const meta = document.createElement('div');
        meta.className = 'item-meta';
        it.meta.forEach(function (m) {
          const pill = document.createElement('span');
          pill.className = 'meta-pill';
          pill.textContent = m;
          meta.appendChild(pill);
        });
        card.appendChild(meta);
      }

      box.appendChild(card);
    });
    if (goto) {
      // 목록 아래 공간으로 이동하는 버튼
      const wrap = document.createElement('div');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'room-enter';
      btn.dataset.goto = goto.tab;
      btn.textContent = goto.label;
      wrap.appendChild(btn);
      box.appendChild(wrap);
    }
  }

  function renderFloor() {
    const grid = $('#floorGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const unchecked = state.checklist.filter(function (c) { return !state.checks[c.id]; }).length;
    const counts = { content: state.content.length, deals: state.deals.length, finance: state.finance.length };

    ROOMS.forEach(function (room) {
      const card = document.createElement('article');
      card.className = 'room ' + room.cls;

      const head = document.createElement('div');
      head.className = 'room-head';
      const icon = document.createElement('span');
      icon.className = 'room-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = room.icon;
      const hwrap = document.createElement('div');
      const h3 = document.createElement('h3');
      h3.textContent = room.title;
      const p = document.createElement('p');
      p.className = 'room-desc';
      p.textContent = room.desc;
      hwrap.appendChild(h3);
      hwrap.appendChild(p);
      head.appendChild(icon);
      head.appendChild(hwrap);
      card.appendChild(head);

      const people = document.createElement('div');
      people.className = 'room-people';
      if (room.key === 'office') {
        people.appendChild(personPill('me', '대표'));
      }
      agentKeysByOrder().forEach(function (key) {
        if (agentInRoom(key, room.key)) people.appendChild(personPill(key, ''));
      });
      if (!people.childNodes.length) {
        const none = document.createElement('span');
        none.className = 'meta-pill';
        none.textContent = '아직 없음';
        people.appendChild(none);
      }
      card.appendChild(people);

      const tags = document.createElement('div');
      tags.className = 'room-tags';
      const tagTexts = [];
      if (room.key === 'office') tagTexts.push('내 차례 ' + unchecked + '건');
      if (room.key === 'content') tagTexts.push('콘텐츠 ' + counts.content + '건');
      if (room.key === 'deals') tagTexts.push('진행 ' + counts.deals + '건');
      if (room.key === 'finance') tagTexts.push('항목 ' + counts.finance + '건');
      tagTexts.forEach(function (t) {
        const pill = document.createElement('span');
        pill.className = 'meta-pill';
        pill.textContent = t;
        tags.appendChild(pill);
      });
      card.appendChild(tags);

      const enter = document.createElement('button');
      enter.type = 'button';
      enter.className = 'room-enter';
      enter.dataset.goto = room.tab;
      enter.textContent = room.title + ' 들어가기 →';
      card.appendChild(enter);

      grid.appendChild(card);
    });
  }

  function personPill(key, labelOverride) {
    const who = personOf(key);
    const wrap = document.createElement('span');
    wrap.className = 'person';
    const av = document.createElement('span');
    av.className = 'avatar ' + who.avatarClass;
    av.textContent = who.short;
    const txt = document.createElement('span');
    txt.className = 'person-text';
    const strong = document.createElement('strong');
    strong.textContent = labelOverride || who.name;
    const em = document.createElement('em');
    em.textContent = key === 'me' ? '대표' : (state.agents[key] ? state.agents[key].tag : 'AI');
    txt.appendChild(strong);
    txt.appendChild(em);
    wrap.appendChild(av);
    wrap.appendChild(txt);
    return wrap;
  }

  function renderAll() {
    renderHeader();
    renderCounts();
    renderAgents();
    renderChips();
    renderChat();
    renderChecklist();
    renderTasks();
    renderFloor();
    renderItemList('#contentList', state.content, '콘텐츠팀 현황이 아직 없습니다.', null);
    renderItemList('#dealsList', state.deals, '공구·협업 현황이 아직 없습니다.', null);
    renderItemList('#financeList', state.finance, '재무·숙소 현황이 아직 없습니다.', null);
  }

  /* ── 탭 ─────────────────────────────────── */
  function activateTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) {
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

  /* ── 동기화 상태 ─────────────────────────── */
  function setSync(kind, msg) {
    syncState = kind;
    const pill = $('#syncPill');
    const pillText = $('#syncPillText');
    if (pill && pillText) {
      pill.classList.remove('ok', 'err');
      if (kind === 'ok') { pill.classList.add('ok'); pillText.textContent = 'Firebase 인증 연결됨 · 5초 동기화'; }
      else if (kind === 'err') { pill.classList.add('err'); pillText.textContent = '연결 오류 · 다시 시도 중'; }
      else if (kind === 'connecting') { pillText.textContent = 'Firebase 연결 중…'; }
      else { pillText.textContent = '기다리는 중'; }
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
    if (!endpoint) { el.textContent = '아직 잠금이 풀리지 않았습니다.'; return; }
    if (syncState === 'ok') { el.textContent = '✓ Firebase 인증 연결됨 · ' + endpoint; el.classList.add('ok'); }
    else if (syncState === 'err') { el.textContent = '! Firebase 연결 오류 — 잠시 후 자동으로 다시 시도합니다.'; el.classList.add('err'); }
    else { el.textContent = 'Firebase 연결 중… ' + endpoint; }
  }

  /* ── Firebase REST ───────────────────────── */
  async function fbGet() {
    const res = await dbFetch('/studio.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function startPolling() {
    stopPolling();
    if (!online) return;
    pollTimer = window.setInterval(syncNow, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) { window.clearInterval(pollTimer); pollTimer = null; }
  }

  async function syncNow() {
    if (!online || !endpoint) return;
    try {
      const data = await fbGet();
      setSync('ok');
      if (data === null) {
        lastRemoteRaw = 'null';
        state = emptyState();
        renderAll();
        updateGuideText();
        return;
      }
      const raw = JSON.stringify(data);
      if (raw !== lastRemoteRaw) {
        lastRemoteRaw = raw;
        state = normalizeState(data);
        renderAll();
        updateGuideText();
      }
    } catch (err) {
      setSync('err');
    }
  }

  /* ── 쓰기 ───────────────────────────────── */
  async function addMessage(author, body) {
    const msg = { author: author, text: body, ts: Date.now() };
    if (!online) { toast('Firebase에 연결되지 않아 저장하지 못했어요'); return; }
    try {
      const res = await dbFetch('/studio/messages.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const out = await res.json();
      const key = (out && out.name) ? out.name : ('local-' + msg.ts);
      state.messages[key] = msg;
      lastRemoteRaw = '';
      renderAll();
      toast('메모를 올렸어요');
    } catch (err) {
      setSync('err');
      toast('저장 실패 — 잠시 뒤 다시 시도해 주세요');
    }
  }

  async function setCheck(id, checked) {
    state.checks[id] = !!checked;
    renderCounts();
    renderFloor();
    if (!online) return;
    try {
      const res = await dbFetch('/studio/checks/' + encodeURIComponent(id) + '.json', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(!!checked),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      lastRemoteRaw = '';
    } catch (err) {
      setSync('err');
      toast('체크 저장 실패 — 연결을 확인해 주세요');
    }
  }

  /* ── 안내문 ─────────────────────────────── */
  function buildGuideText() {
    const db = endpoint || '(잠금을 풀면 표시됩니다)';
    return [
      '온바이브 스튜디오 · AI 연동 안내',
      '사무실 화면: ' + APP_URL,
      '실시간 DB: ' + db,
      '',
      '※ 이 DB는 Firebase 로그인이 있어야만 열립니다.',
      '  로그인 없이 부르는 curl은 전부 401(Permission denied)로 거부됩니다.',
      '※ 계정 정보는 각자 맥북의 ~/.onvibe-studio.env 에만 두고, GitHub·메신저에 올리지 마세요.',
      '',
      '1) 준비 (맥북에서 한 번만)',
      '  ~/.onvibe-studio.env 에 네 줄을 넣습니다.',
      '    FIREBASE_API_KEY=...',
      '    FIREBASE_DB_URL=...',
      '    AI_EMAIL=...',
      '    AI_PASSWORD=...',
      '  onvibe-studio-sync.sh 를 홈 폴더에 두고  chmod +x onvibe-studio-sync.sh',
      '',
      '2) 전체 읽기',
      '  ./onvibe-studio-sync.sh read',
      '',
      '3) 사내 채팅방에 보고 남기기',
      '  ./onvibe-studio-sync.sh msg pickle "보고 내용"',
      '  · 작성자 ID: pickle(도비드돌쇠) / yuju(유주) / claude(클로드) / 새 AI ID',
      '',
      '4) 내 상태 바꾸기',
      '  ./onvibe-studio-sync.sh status pickle working "일하는 중"',
      '  · status: working(일하는 중) / done(완료) / idle(대기 중)',
      '',
      '5) 대표실 체크리스트 완료 표시',
      '  ./onvibe-studio-sync.sh check ama-tax-invoice true',
      '',
      '▶ 직접 curl로 쓸 때 (꼭 지킬 것)',
      '· 먼저 idToken을 받고 모든 요청 URL에 ?auth=ID_TOKEN 을 붙입니다.',
      '  POST ' + IDENTITY_URL + '?key=API_KEY',
      '  {"email":"계정","password":"비밀번호","returnSecureToken":true}',
      '· 에이전트 상태는 절대로 agents/{AI_ID}.json 을 통째로 PUT 하지 마세요.',
      '  계정·UID·역할이 지워집니다. 아래 둘 중 하나만 쓰세요.',
      '    PATCH ' + db + '/studio/agents/{AI_ID}.json   {"status":"working","statusLabel":"일하는 중"}',
      '    PUT   ' + db + '/studio/agents/{AI_ID}/status.json  "working"',
      '    PUT   ' + db + '/studio/agents/{AI_ID}/statusLabel.json  "일하는 중"',
      '',
      '· 화면은 5초마다 이 DB를 다시 읽어 자동으로 갱신됩니다.',
    ].join('\n');
  }

  function buildEndpointsText() {
    const db = endpoint || '(잠금을 풀면 표시됩니다)';
    return [
      '[온바이브 스튜디오 · JSON 엔드포인트]',
      'DB: ' + db,
      '· 인증: 모든 요청에 ?auth=<idToken> 필요 (onvibe-studio-sync.sh 가 자동 처리)',
      '· 새 메모(보고) 추가   POST  ' + db + '/studio/messages.json',
      '· 내 상태만 바꾸기     PATCH ' + db + '/studio/agents/{AI_ID}.json   ← 통째 PUT 금지',
      '· 상태값만 바꾸기      PUT   ' + db + '/studio/agents/{AI_ID}/status.json',
      '· 체크리스트 변경      PUT   ' + db + '/studio/checks/{항목ID}.json',
      '· 오늘 맡긴 일 추가    POST  ' + db + '/studio/tasks.json',
      '· 전체 읽기            GET   ' + db + '/studio.json',
    ].join('\n');
  }

  function buildInviteText() {
    const db = endpoint || '';
    return [
      '[온바이브 스튜디오 · 새 AI 초대]',
      '너는 온바이브 스튜디오의 새 AI 비서야.',
      '',
      '1) 대표님께 이 스튜디오 전용 Firebase 계정(이메일·비밀번호)을 받으세요.',
      '   · 계정은 대표님이 Firebase Console에서 만들고, DB 규칙에 그 계정 UID를 허용해야 합니다.',
      '2) 맥북에 onvibe-studio-sync.sh 를 두고 ~/.onvibe-studio.env 에 네 줄을 넣습니다.',
      '     FIREBASE_API_KEY / FIREBASE_DB_URL / AI_EMAIL / AI_PASSWORD',
      '   · FIREBASE_API_KEY·FIREBASE_DB_URL 은 대표님이 따로 전달합니다.',
      '   · 이 값들은 GitHub나 공개된 곳에 올리지 마세요.',
      '3) 쓰는 방법',
      '   · 보고 올리기:  ./onvibe-studio-sync.sh msg <내ID> "보고 내용"',
      '   · 상태 바꾸기:  ./onvibe-studio-sync.sh status <내ID> working "일하는 중"',
      '   · 전체 읽기:    ./onvibe-studio-sync.sh read',
      '',
      '· 상태를 바꿀 때 agents/<내ID>.json 을 통째로 PUT 하지 마세요. 스크립트(status)는 PATCH만 씁니다.',
      '· 로그인 없는 curl은 401로 막힙니다. 스크립트가 idToken을 자동으로 붙입니다.',
      '· 올린 보고는 ' + APP_URL + ' 사내 채팅방에 바로 나타납니다.',
      '· DB 주소: ' + (db || '(🔗 AI 연동에서 확인)'),
    ].join('\n');
  }

  function updateGuideText() {
    const g = $('#guidePreview'); if (g) g.textContent = buildGuideText();
    const i = $('#invitePreview'); if (i) i.textContent = buildInviteText();
    const cur = $('#currentEndpoint'); if (cur) cur.textContent = endpoint || '';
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

  async function copyText(value, okMsg) {
    if (!value) { toast('복사할 내용이 없어요'); return; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error('clipboard unavailable');
      }
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = value;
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

    const quickRow = $('.chips-quick');
    if (quickRow) {
      quickRow.addEventListener('click', function (e) {
        const chip = e.target.closest ? e.target.closest('[data-quick]') : null;
        if (!chip) return;
        const input = $('#memoInput');
        if (input) { input.value = chip.dataset.quick; input.focus(); }
      });
    }

    const composer = $('#composer');
    if (composer) {
      composer.addEventListener('submit', function (e) {
        e.preventDefault();
        const input = $('#memoInput');
        const body = input ? input.value.trim() : '';
        if (!body) {
          toast('메모를 입력해 주세요');
          if (input) input.focus();
          return;
        }
        addMessage(selectedAuthor, body);
        if (input) { input.value = ''; input.focus(); }
      });
    }

    const checklist = $('#checklist');
    if (checklist) {
      checklist.addEventListener('change', function (e) {
        const t = e.target;
        if (t && t.matches && t.matches('input[data-check]')) setCheck(t.dataset.check, t.checked);
      });
    }

    const openConnect = $('#openConnect');
    if (openConnect) openConnect.addEventListener('click', function () {
      updateConnStatusUI();
      updateGuideText();
      openModal('modalConnect');
    });
    const openInvite = $('#openInvite');
    if (openInvite) openInvite.addEventListener('click', function () {
      updateGuideText();
      openModal('modalInvite');
    });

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

    const copyGuide = $('#btnCopyGuide');
    if (copyGuide) copyGuide.addEventListener('click', function () { copyText(buildGuideText(), 'AI 연동 안내를 복사했어요!'); });
    const copyEndpoints = $('#btnCopyEndpoints');
    if (copyEndpoints) copyEndpoints.addEventListener('click', function () { copyText(buildEndpointsText(), 'JSON 엔드포인트를 복사했어요!'); });
    const copyInvite = $('#btnCopyInvite');
    if (copyInvite) copyInvite.addEventListener('click', function () { copyText(buildInviteText(), '초대 안내문을 복사했어요!'); });
  }

  /* ── 시작 ───────────────────────────────── */
  async function startOffice() {
    if (!endpoint && auth && auth.endpoint) endpoint = auth.endpoint;
    if (officeStarted) { syncNow(); return; }
    officeStarted = true;

    bindOfficeEvents();
    renderAll();
    updateGuideText();

    online = !!endpoint && !!auth;
    if (!online) { setSync('local'); return; }

    setSync('connecting');
    await syncNow();
    if (syncState !== 'ok') {
      // 한 번 더 시도
      await syncNow();
    }
    startPolling();
  }

  function initLock() {
    const form = $('#lockForm');
    if (form) form.addEventListener('submit', handleUnlockSubmit);

    if (isUnlocked()) {
      auth = loadAuth();
      endpoint = auth ? auth.endpoint : '';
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
