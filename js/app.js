// =============================================================
//  app.js — 화면 그리기와 버튼 동작
//  로그인한 계정이 센터 직원이면 센터 화면, 보호자면 보호자 화면이 떠요.
//  버튼에는 data-action="이름"을 붙이고, 아래 actions 객체에서 처리해요.
// =============================================================
(function () {
  const $app = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- 날짜 도우미 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => ymd(new Date());
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const fmtDate = (s) => { const d = parse(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`; };
  const fmtTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtAgo = (iso) => {
    const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '방금'; if (m < 60) return `${m}분 전`; if (m < 1440) return `${Math.floor(m / 60)}시간 전`;
    const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const slotName = (t) => (t < '11:00' ? '오전' : t < '14:00' ? '점심' : t < '17:00' ? '오후' : '저녁');
  const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(y, m, 0).getDate())}`; };
  const addMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const fmtMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return `${y}년 ${m}월`; };
  const daysLabel = (days) => (days === '0123456' ? '매일' : days === '12345' ? '평일' : days.split('').map((i) => WD[i]).join('·'));

  // ---------- 상태 ----------
  const st = {
    booting: true, me: null, data: null, logs: new Map(), months: new Set(),
    authRole: 'center', authMode: 'login', authErr: '', busy: false,
    tab: 'today', view: null, modal: null, date: today(), filter: 'all', month: today().slice(0, 7),
    reqTab: 'pending', elderSel: null, search: '', recDay: null, toast: '',
  };
  const D = () => st.data || { centers: [], profiles: [], elders: [], links: [], meds: [], requests: [] };
  const elderById = (id) => D().elders.find((e) => e.id === id);
  const medById = (id) => D().meds.find((m) => m.id === id);
  const myCenter = () => D().centers.find((c) => c.id === st.me?.center_id);
  // 디스펜서 기기
  const hubs = () => D().hubs || [];
  const mods = () => D().modules || [];
  const hubById = (id) => hubs().find((h) => h.id === id);
  const modOfElder = (id) => mods().find((x) => x.elder_id === id);
  const newMods = () => mods().filter((x) => x.attached && !x.elder_id);
  const hubLabel = (x) => (x.attached && hubById(x.hub_id) ? `${esc(hubById(x.hub_id).name)} ${x.slot}번 자리` : '빠져 있음');
  // 카트리지는 본체 옆에 붙이는 만큼 칸이 늘어남 (본체 하나에 최대 MAX_SLOTS개)
  const MAX_SLOTS = 12;
  const slotCount = (h) => Math.min(MAX_SLOTS, Math.max(0, ...mods().filter((x) => x.attached && x.hub_id === h.id).map((x) => x.slot || 0)) + 1);
  const DEMO_MODS = Array.from({ length: 8 }, (_, i) => `BM-M-${String(i + 1).padStart(4, '0')}`);
  let logIdx = new Map();
  const reindex = () => { logIdx = new Map([...st.logs.values()].map((l) => [`${l.med_id}|${l.date}`, l])); };
  const logOf = (medId, date) => logIdx.get(`${medId}|${date}`);

  // 그날 드려야 하는 약
  function dueOn(date, elderId) {
    const wd = String(parse(date).getDay());
    return D().meds.filter((m) => m.active && (!elderId || m.elder_id === elderId) && m.start_date <= date && (!m.end_date || m.end_date >= date) && m.days.includes(wd) && elderById(m.elder_id)?.active)
      .sort((a, b) => a.time.localeCompare(b.time) || elderById(a.elder_id).name.localeCompare(elderById(b.elder_id).name));
  }
  // 약 한 건의 상태: given 복용 완료 / partial 일부 복용 / refused 거부 / held 보류 / late 시간 지남 / todo 예정 / missed 기록 없음(지난 날)
  function stateOf(med, date) {
    const log = logOf(med.id, date);
    if (log) return { s: log.status, log };
    const t = today();
    if (date < t) return { s: 'missed' };
    if (date > t) return { s: 'todo' };
    const now = new Date(), [h, mi] = med.time.split(':').map(Number);
    return { s: now.getHours() * 60 + now.getMinutes() > h * 60 + mi + 30 ? 'late' : 'todo' };
  }
  // 기간 복약률 (보류는 빼고 계산)
  function stats(elderId, from, to) {
    const r = { due: 0, given: 0, partial: 0, refused: 0, held: 0, missed: 0 };
    const end = to < today() ? to : today();
    for (let d = from; d <= end; d = addDays(d, 1)) {
      for (const m of dueOn(d, elderId)) {
        const s = stateOf(m, d).s;
        if (s === 'todo' || (s === 'dispensed' && d === today())) continue;
        r.due++;
        if (s === 'given') r.given++; else if (s === 'partial') r.partial++; else if (s === 'dispensed') r.missed++; else if (s === 'refused') r.refused++; else if (s === 'held') r.held++; else r.missed++;
      }
    }
    const base = r.due - r.held;
    r.rate = base > 0 ? Math.round((r.given / base) * 100) : null;
    return r;
  }

  // ---------- 서버에서 불러오기 ----------
  async function loadMonths(list) {
    const need = list.filter((ym) => !st.months.has(ym));
    if (!need.length) return;
    const rows = (await Promise.all(need.map((ym) => API.loadLogs(`${ym}-01`, monthEnd(ym))))).flat();
    need.forEach((ym) => st.months.add(ym));
    rows.forEach((l) => st.logs.set(l.id, l));
    reindex();
  }
  async function refresh(quiet) {
    try {
      st.me = await API.me();
      if (!st.me) { st.data = null; return render(); }
      st.data = await API.loadAll();
      const months = [...st.months];
      st.months = new Set(); st.logs = new Map();
      await loadMonths([...new Set([...months, today().slice(0, 7), addMonth(today().slice(0, 7), -1)])]);
      if (st.me.role === 'guardian') {
        const mine = D().links.filter((l) => l.guardian_id === st.me.id).map((l) => l.elder_id);
        if (!mine.includes(st.elderSel)) st.elderSel = mine[0] || null;
      }
    } catch (e) { if (!quiet) toast(e.message); }
    render();
    checkNewLogs();
    checkDispensed();
  }
  async function run(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); }
    catch (e) { toast(e.message === 'DUP' ? '이미 다른 직원이 기록했어요. 화면을 새로 불러왔어요.' : e.message); }
    await refresh(true);
  }
  let toastT;
  function toast(msg) {
    st.toast = msg; render();
    clearTimeout(toastT); toastT = setTimeout(() => { st.toast = ''; render(); }, 2600);
  }

  // ---------- 아이콘 ----------
  const I = {
    today: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="m9 15 2 2 4-4"/></svg>',
    pill: '<svg viewBox="0 0 24 24"><rect x="2.8" y="8.2" width="18.4" height="7.6" rx="3.8" transform="rotate(-45 12 12)"/><path d="m8.5 8.5 7 7"/></svg>',
    people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M17 14.5c2.4 0 4 1.6 4.5 4"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/></svg>',
    chat: '<svg viewBox="0 0 24 24"><path d="M4 5.5h16v10.5H9l-5 4z"/><path d="M8 10h8"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/></svg>',
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.2 4-6.5 8-6.5s7.2 2.3 8 6.5"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  };
  const STATUS = {
    dispensed: ['복용 확인 대기', 'mid'], given: ['복용 완료', 'ok'], partial: ['일부 복용', 'mid'], refused: ['거부', 'bad'], held: ['보류', 'mid'], late: ['시간 지남', 'bad'], todo: ['예정', 'none'], missed: ['기록 없음', 'bad'],
  };
  // 약 종류: 약포지만 디스펜서에 넣고, 나머지는 앱으로만 관리
  const FORM = { pouch: '약포지', liquid: '물약', bottle: '통에 든 약', etc: '기타' };
  const FORM_HINT = { pouch: '봉지약 · 디스펜서', liquid: '시럽 · 물약', bottle: '알약 통', etc: '연고 · 패치 · 흡입기' };
  const formTag = (m) => `<span class="ftag f-${m.form || 'pouch'}">${FORM[m.form || 'pouch']}</span>`;
  const camIcon = '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const photoBtn = (path, label = '사진') => (path ? `<button type="button" class="photo-chip" data-action="photo-view" data-path="${esc(path)}">${camIcon}${label}</button>` : '');
  const outAt = (log) => (log?.dispensed_at ? `배출 ${fmtTime(log.dispensed_at)}` : '');
  const careWord = (c) => (c?.kind === 'visit' ? '방문' : '센터');
  const KIND_C = { day: '주야간보호', visit: '방문요양' };
  const KIND = { change: '약 변경', add: '약 추가', stop: '약 중단', etc: '기타' };
  const REQ = { pending: ['확인 전', 'mid'], done: ['반영 완료', 'ok'], rejected: ['반려', 'none'] };
  const av = (name, cls = '') => `<span class="av ${cls}">${esc((name || '?').slice(0, 1))}</span>`;
  const pill = (s, map = STATUS) => `<span class="st ${map[s][1]}">${map[s][0]}</span>`;

  // =========================================================
  //  화면: 로그인
  // =========================================================
  function viewAuth() {
    const signup = st.authMode === 'signup', center = st.authRole === 'center';
    return `<div class="auth-wrap"><aside class="auth-intro">
      <div class="intro-mark">${I.pill}</div>
      <p class="intro-big">센터에서 드린 약,<br>집에서도<br>같이 봐요.</p>
      <p class="intro-sub">직원이 드림을 누르면 기록되고<br>보호자 휴대폰에 바로 보여요.</p>
    </aside><div class="auth">
      <div class="logo">${I.pill}</div>
      <h1 class="auth-title gap-b">복약메이트</h1>
      <div class="seg role-seg">
        <button class="${center ? 'on' : ''}" data-action="auth-role" data-role="center">${I.people}<span>센터 직원</span></button>
        <button class="${!center ? 'on' : ''}" data-action="auth-role" data-role="guardian">${I.user}<span>보호자</span></button>
      </div>
      <form class="auth-form" data-form="${signup ? 'signup' : 'login'}">
        <input name="username" placeholder="아이디 (영어 소문자·숫자 4~16자)" autocomplete="username" autocapitalize="off" required>
        <input name="password" type="password" placeholder="비밀번호 (6자 이상)" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="6">
        ${signup ? `<input name="name" placeholder="${center ? '이름 (예: 김요양)' : '이름 (예: 박보호)'}" maxlength="20" required>` : ''}
        ${st.authErr ? `<p class="error">${esc(st.authErr)}</p>` : ''}
        <button class="btn primary big" ${st.busy ? 'disabled' : ''}>${center ? '센터 직원' : '보호자'} ${signup ? '회원가입' : '로그인'}</button>
      </form>
      <button class="link" data-action="auth-mode">${signup ? '이미 계정이 있어요 → 로그인' : '처음이에요 → 회원가입'}</button>
      ${API.mode === 'demo' ? `<div class="demo-box">
        <div><b>체험 모드</b> · 데이터는 이 브라우저에만 저장돼요</div>
        <div class="row gap">
          <button class="btn sm ghost" data-action="demo-login" data-u="demo_center">센터 직원으로 체험</button>
          <button class="btn sm ghost" data-action="demo-login" data-u="demo_family">보호자로 체험</button>
        </div>
        <button class="link small" data-action="demo-reset">체험 데이터 처음으로</button>
      </div>` : ''}
    </div></div>`;
  }

  // =========================================================
  //  화면: 센터 연결 전 (센터 만들기 / 참여 / 승인 대기)
  // =========================================================
  function viewCenterSetup() {
    const c = myCenter();
    if (st.me.center_id && !st.me.approved) {
      return `<div class="auth">
        <div class="logo wait">⏳</div>
        <h1 class="auth-title sm">승인 기다리는 중</h1>
        <p class="auth-sub">${esc(c?.name || '센터')} 관리자가 승인하면 바로 쓸 수 있어요</p>
        <button class="btn primary big w340" data-action="refresh">다시 확인</button>
        <button class="link" data-action="cancel-join">참여 취소</button>
        <button class="link" data-action="logout">로그아웃</button>
      </div>`;
    }
    return `<div class="auth">
      <h1 class="auth-title sm">${esc(st.me.name)}님, 센터를 연결해주세요</h1>
      <p class="auth-sub">처음 쓰는 센터면 등록하고, 이미 등록된 센터면 코드로 참여해요</p>
      <form class="card w340" data-form="create-center">
        <div class="label">새 기관 등록 (관리자)</div>
        <div class="seg kind-seg"><label><input type="radio" name="kind" value="day" checked><span>주야간보호</span></label><label><input type="radio" name="kind" value="visit"><span>방문요양</span></label></div>
        <input name="name" placeholder="기관 이름 (예: 햇살 주야간보호센터)" maxlength="40" required>
        <input name="org_no" placeholder="장기요양기관 기호 11자리" inputmode="numeric" maxlength="11" pattern="[0-9]{11}" title="숫자 11자리" required>
        <input name="key" placeholder="가입 승인 코드" autocapitalize="characters" maxlength="20" required>
        <p class="hint">가입 승인 코드는 복약메이트와 계약한 기관에 발급돼요</p>
        <button class="btn primary full">등록하기</button>
      </form>
      <form class="card w340" data-form="join-center">
        <div class="label">기존 센터에 참여 (직원)</div>
        <input name="code" placeholder="직원 초대 코드 8자리 또는 센터 코드 6자리" maxlength="8" autocapitalize="characters" required>
        <p class="hint">초대 코드는 바로 들어가고, 센터 코드는 관리자 승인 후 들어가요</p>
        <button class="btn ghost full">참여하기</button>
      </form>
      <button class="link" data-action="logout">로그아웃</button>
    </div>`;
  }

  // =========================================================
  //  화면: 보호자 연결 전
  // =========================================================
  function viewGuardianSetup() {
    return `<div class="auth">
      <h1 class="auth-title sm">${esc(st.me.name)}님, 어르신을 연결해주세요</h1>
      <p class="auth-sub">센터에서 받은 <b>8자리 연결 코드</b>를 넣으면 복약 기록을 볼 수 있어요</p>
      ${linkForm()}
      <button class="link" data-action="logout">로그아웃</button>
    </div>`;
  }
  const linkForm = () => `<form class="card w340" data-form="link-elder">
      <input name="code" placeholder="연결 코드 8자리" maxlength="8" autocapitalize="characters" required>
      <input name="relation" placeholder="어르신과의 관계 (예: 딸, 아들, 배우자)" maxlength="10">
      <button class="btn primary full">연결하기</button>
    </form>`;

  // =========================================================
  //  공통 틀
  // =========================================================
  function topbar(title, { back, right = '' } = {}) {
    return `<header class="topbar">
      ${back ? `<button class="icon-btn" data-action="back" aria-label="뒤로">${I.back}</button>` : ''}
      <h1 class="${back ? 'sm' : ''}">${esc(title)}</h1>${right}
    </header>`;
  }
  function tabbar(tabs) {
    const place = st.me.role === 'center' ? myCenter()?.name : '보호자';
    return `<nav class="tabbar" style="--n:${tabs.length}"><div class="brand"><span class="brand-mark">${I.pill}</span><div><div class="brand-name">복약메이트</div><div class="brand-sub">${esc(place || '')}</div></div></div>${tabs.map(([k, label, icon, badge]) =>
      `<button class="${st.tab === k && !st.view ? 'on' : ''}" data-action="tab" data-tab="${k}">${icon}${badge ? `<span class="badge">${badge}</span>` : ''}<span>${label}</span></button>`).join('')}<div class="side-me">${esc(st.me.name)} · ${st.me.role === 'center' ? '센터 직원' : '보호자'}</div></nav>`;
  }
  const demoBar = () => (API.mode === 'demo' ? '<div class="demo-bar">체험 모드 · 데이터는 이 브라우저에만 저장돼요</div>' : '');

  // =========================================================
  //  센터 화면
  // =========================================================
  function viewCenter() {
    const pend = D().requests.filter((r) => r.status === 'pending').length;
    let body;
    if (st.view?.type === 'elder') body = centerElder(st.view.id);
    else if (st.view?.type === 'record') body = recordView(st.view.id, true);
    else if (st.view?.type === 'devices') body = devicesView();
    else if (st.view?.type === 'sim') body = simView(st.view.id);
    else body = ({ today: centerToday, elders: centerElders, records: centerRecords, requests: requestsView, settings: centerSettings }[st.tab] || centerToday)();
    return demoBar() + body + tabbar([
      ['today', '오늘 복약', I.today], ['elders', '어르신', I.people], ['records', '기록', I.chart],
      ['requests', '보호자 요청', I.chat, pend], ['settings', '설정', I.gear],
    ]);
  }

  function centerToday() {
    const d = st.date, t = today();
    const mineIds = new Set(D().elders.filter((e) => e.caregiver_id === st.me.id).map((e) => e.id));
    const scope = st.scope || (myCenter()?.kind === 'visit' && mineIds.size ? 'mine' : 'all');
    const items = dueOn(d).filter((m) => scope === 'all' || mineIds.has(m.elder_id)).map((m) => ({ m, e: elderById(m.elder_id), ...stateOf(m, d) }));
    const n = (f) => items.filter(f).length;
    const done = n((x) => x.log && x.s !== 'dispensed'), late = n((x) => x.s === 'late' || x.s === 'missed'), waiting = n((x) => x.s === 'dispensed');
    const shown = st.filter === 'left' ? items.filter((x) => !x.log || x.s === 'dispensed') : items;
    const groups = new Map();
    shown.forEach((x) => { if (!groups.has(x.m.time)) groups.set(x.m.time, []); groups.get(x.m.time).push(x); });
    const c = myCenter();
    return `${topbar(d === t ? '오늘 복약' : '복약 기록', { right: `<button class="icon-btn" data-action="refresh" aria-label="새로고침">${I.refresh}</button>` })}
    <main class="page">
      <p class="page-sub">${esc(c?.name || '')} · ${KIND_C[c?.kind || 'day']}</p>
      ${mineIds.size ? `<div class="seg mini"><button class="${scope === 'mine' ? 'on' : ''}" data-action="scope" data-s="mine">내 담당 어르신</button><button class="${scope === 'all' ? 'on' : ''}" data-action="scope" data-s="all">전체</button></div>` : ''}
      <div class="date-nav">
        <button class="icon-btn sm" data-action="day" data-n="-1" aria-label="전날">‹</button>
        <b>${fmtDate(d)}</b>
        <button class="icon-btn sm" data-action="day" data-n="1" aria-label="다음날">›</button>
        ${d !== t ? '<button class="btn sm ghost" data-action="day" data-n="0">오늘</button>' : ''}
      </div>
      <div class="sum">
        <div><span>챙길 약</span><b>${items.length}</b></div>
        <div><span>완료</span><b class="ok-t">${done}</b></div>
        <div><span>남음</span><b>${items.length - done}</b></div>
        <div><span>${d < t ? '기록 없음' : '시간 지남'}</span><b class="${late ? 'bad-t' : ''}">${late}</b></div>
      </div>
      <div class="progress"><div style="width:${items.length ? Math.round((done / items.length) * 100) : 0}%"></div></div>
      ${d === t && newMods().length ? `<button class="card notice" data-action="open-devices"><span class="dot-live"></span><span class="grow">새 디스펜서 카트리지 ${newMods().length}개가 붙었어요. 어느 어르신 것인지 골라주세요</span><span class="chev">›</span></button>` : ''}
      ${waiting ? `<div class="alert wait">약포지가 배출됐는데 아직 복용 확인을 안 한 약 <b>${waiting}건</b>이 있어요. 어르신께 드리고 복용 완료를 눌러주세요</div>` : ''}
      ${late ? `<div class="alert">⚠️ ${d < t ? '기록이 빠진 약' : '시간이 지났는데 아직 안 드린 약'} <b>${late}건</b>이 있어요</div>` : ''}
      <div class="seg mini">
        <button class="${st.filter === 'all' ? 'on' : ''}" data-action="filter" data-f="all">전체</button>
        <button class="${st.filter === 'left' ? 'on' : ''}" data-action="filter" data-f="left">남은 것만</button>
      </div>
      ${!items.length ? '<div class="empty">이 날은 드릴 약이 없어요</div>' : !shown.length ? '<div class="empty">🎉 모두 드렸어요</div>' : ''}
      <div class="slots">${[...groups].map(([time, list]) => {
        const all = items.filter((x) => x.m.time === time);
        return `<section class="slot">
          <div class="slot-head"><b>${time}</b><span>${slotName(time)}</span><span class="grow"></span><span class="cnt">${all.filter((x) => x.log).length}/${all.length}</span></div>
          ${list.map((x) => doseRow(x, d)).join('')}
        </section>`;
      }).join('')}</div>
    </main>`;
  }
  function doseRow({ m, e, s, log }, d) {
    const canAct = d <= today();
    return `<div class="dose s-${s}">
      ${av(e.name)}
      <button class="grow dose-main" data-action="open-elder" data-id="${e.id}">
        <div class="name">${esc(e.name)} <span class="muted small">${esc(e.grade)}</span></div>
        <div class="sub">${formTag(m)} ${esc(m.name)}${m.dose ? ' · ' + esc(m.dose) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div>
        ${s === 'dispensed' ? `<div class="who">${pill(s)} ${outAt(log)} · 디스펜서에서 나옴</div>`
          : log ? `<div class="who">${pill(s)} ${log.dispensed_at ? outAt(log) + ' → ' : ''}${fmtTime(log.given_at)} ${esc(log.given_by_name)} 확인${log.note ? ' · ' + esc(log.note) : ''}${log.photo ? ' · 사진' : ''}</div>`
          : s === 'late' || s === 'missed' ? `<div class="who">${pill(s)}</div>` : ''}
      </button>
      ${s === 'dispensed' && canAct ? `<button class="btn give" data-action="give" data-med="${m.id}">복용 완료</button><button class="icon-btn sm" data-action="dose-more" data-med="${m.id}" aria-label="일부 복용·거부·사진">${I.more}</button>`
        : log ? `<button class="icon-btn sm" data-action="dose-more" data-med="${m.id}" aria-label="기록 수정">${I.more}</button>`
        : canAct ? `<button class="btn give" data-action="give" data-med="${m.id}">완료</button><button class="icon-btn sm" data-action="dose-more" data-med="${m.id}" aria-label="사진·일부 복용·거부">${I.more}</button>`
        : '<span class="muted small">예정</span>'}
    </div>`;
  }

  function centerElders() {
    const q = st.search.trim();
    const list = D().elders.filter((e) => !q || e.name.includes(q));
    const t = today();
    const row = (e) => {
      const due = dueOn(t, e.id), done = due.filter((m) => logOf(m.id, t)).length;
      const g = D().links.filter((l) => l.elder_id === e.id).length;
      return `<button class="list-row" data-action="open-elder" data-id="${e.id}">
        ${av(e.name, e.active ? '' : 'off')}
        <div class="grow"><div class="name">${esc(e.name)} <span class="muted small">${esc(e.grade)}${e.birth_year ? ' · ' + e.birth_year + '년생' : ''}</span></div>
        <div class="sub">약 ${D().meds.filter((m) => m.elder_id === e.id && m.active).length}개 · 보호자 ${g}명${e.active ? '' : ' · 이용 종료'}</div></div>
        ${e.active && due.length ? `<span class="cnt ${done === due.length ? 'ok-t' : ''}">오늘 ${done}/${due.length}</span>` : ''}
      </button>`;
    };
    return `${topbar('어르신', { right: `<button class="btn sm ghost" data-action="bulk-form">엑셀 등록</button><button class="icon-btn" data-action="elder-form" aria-label="어르신 추가">${I.plus}</button>` })}
    <main class="page">
      <input class="search" id="search" placeholder="이름 검색" value="${esc(st.search)}" data-input="search">
      <div class="card list">${list.filter((e) => e.active).map(row).join('') || '<div class="empty">+ 버튼으로 어르신을 추가해주세요</div>'}</div>
      ${list.some((e) => !e.active) ? `<h3 class="section-title">이용 종료</h3><div class="card list">${list.filter((e) => !e.active).map(row).join('')}</div>` : ''}
    </main>`;
  }

  function centerElder(id) {
    const e = elderById(id);
    if (!e) { st.view = null; return centerElders(); }
    const meds = D().meds.filter((m) => m.elder_id === id);
    const links = D().links.filter((l) => l.elder_id === id);
    const s = stats(id, addDays(today(), -29), today());
    const medRow = (m) => `<button class="list-row" data-action="med-form" data-elder="${id}" data-id="${m.id}">
        <div class="time-badge">${m.time}</div>
        <div class="grow"><div class="name">${esc(m.name)} <span class="muted small">${esc(m.dose)}</span></div>
        <div class="sub">${formTag(m)} ${daysLabel(m.days)}${m.note ? ' · ' + esc(m.note) : ''}${m.end_date ? ' · ~' + m.end_date.slice(5).replace('-', '/') : ''}${m.photo ? ' · 처방 사진 있음' : ''}</div></div>
      </button>`;
    return `${topbar(e.name, { back: true, right: `<button class="btn sm ghost" data-action="elder-form" data-id="${id}">정보 수정</button>` })}
    <main class="page">
      <div class="card info">
        ${av(e.name, 'lg')}
        <div class="grow"><div class="name lg">${esc(e.name)}</div>
        <div class="sub">${esc(e.grade) || '등급 미입력'}${e.birth_year ? ' · ' + e.birth_year + '년생' : ''}${e.caregiver_id ? ' · 담당 ' + esc(D().profiles.find((p) => p.id === e.caregiver_id)?.name || '') : ''}</div>
        ${e.note ? `<div class="note">📝 ${esc(e.note)}</div>` : ''}</div>
      </div>
      <button class="card rate-card" data-action="open-record" data-id="${id}">
        <div><div class="label">최근 30일 복약률</div><div class="big-num">${s.rate ?? '-'}<span>%</span></div></div>
        <div class="mini-stats"><span>완료 ${s.given}</span><span>일부 ${s.partial}</span><span>거부 ${s.refused}</span><span>보류 ${s.held}</span><span class="${s.missed ? 'bad-t' : ''}">기록 없음 ${s.missed}</span></div>
        <span class="chev">›</span>
      </button>

      <div class="section-head"><h3>${careWord(myCenter())}에서 챙기는 약</h3><button class="btn sm primary" data-action="med-form" data-elder="${id}">+ 약 추가</button></div>
      <div class="card list">${meds.filter((m) => m.active).map(medRow).join('') || '<div class="empty">등록된 약이 없어요</div>'}</div>
      ${meds.some((m) => !m.active) ? `<div class="label pad">중단한 약</div><div class="card list dim">${meds.filter((m) => !m.active).map(medRow).join('')}</div>` : ''}

      <div class="section-head"><h3>약 디스펜서</h3></div>
      <div class="card">${(() => { const x = modOfElder(id); return x
        ? `<div class="list-row flat"><span class="dot-live ${x.attached ? '' : 'off'}"></span><div class="grow"><div class="name">카트리지 ${esc(x.uid)}</div><div class="sub">${hubLabel(x)}</div></div>
          <button class="btn sm ghost" data-action="open-devices">기기 관리</button><button class="btn sm danger-ghost" data-action="mod-unassign" data-uid="${esc(x.uid)}">연결 해제</button></div>`
        : `<div class="list-row flat"><div class="grow"><div class="name">연결된 카트리지가 없어요</div><div class="sub">본체에 카트리지를 붙이거나 카트리지 QR을 찍으면 연결돼요</div></div><button class="btn sm ghost" data-action="open-devices">기기 관리</button></div>`; })()}</div>

      <div class="section-head"><h3>보호자 연결</h3></div>
      <div class="card">
        <div class="code-box"><div><div class="label">연결 코드 (보호자에게 알려주세요)</div><div class="code">${esc(e.invite_code)}</div></div>
          <div class="col"><button class="btn sm ghost" data-action="copy" data-text="${esc(e.invite_code)}">복사</button>
          <button class="btn sm ghost" data-action="new-code" data-id="${id}">새 코드</button></div></div>
        <button class="btn outline full" data-action="copy-guide" data-id="${id}">보호자 안내 문구 복사 (카톡·문자용)</button>
        <div class="list">${links.map((l) => `<div class="list-row">${av(l.guardian_name)}<div class="grow"><div class="name">${esc(l.guardian_name)}</div><div class="sub">${esc(l.relation || '보호자')}</div></div>
          <button class="btn sm danger-ghost" data-action="unlink" data-g="${l.guardian_id}" data-e="${id}">연결 해제</button></div>`).join('') || '<div class="empty small">아직 연결된 보호자가 없어요</div>'}</div>
      </div>
    </main>`;
  }

  function centerRecords() {
    const ym = st.month, from = `${ym}-01`, to = monthEnd(ym);
    const elders = D().elders.filter((e) => e.active);
    const rows = elders.map((e) => ({ e, s: stats(e.id, from, to) }));
    const tot = rows.reduce((a, { s }) => ({ g: a.g + s.given, b: a.b + s.due - s.held, r: a.r + s.refused, m: a.m + s.missed }), { g: 0, b: 0, r: 0, m: 0 });
    return `${topbar('기록')}
    <main class="page">
      ${monthNav()}
      <div class="sum three">
        <div><span>센터 복약률</span><b>${tot.b ? Math.round((tot.g / tot.b) * 100) : '-'}%</b></div>
        <div><span>거부</span><b>${tot.r}</b></div>
        <div><span>기록 없음</span><b class="${tot.m ? 'bad-t' : ''}">${tot.m}</b></div>
      </div>
      <div class="card list">${rows.map(({ e, s }) => `<button class="list-row" data-action="open-record" data-id="${e.id}">
        ${av(e.name)}
        <div class="grow"><div class="name">${esc(e.name)}</div>
          <div class="bar"><div style="width:${s.rate ?? 0}%" class="${(s.rate ?? 100) < 80 ? 'warn' : ''}"></div></div>
          <div class="sub">완료 ${s.given} · 일부 ${s.partial} · 거부 ${s.refused} · 보류 ${s.held} · 기록 없음 ${s.missed}</div></div>
        <b class="pct">${s.rate ?? '-'}%</b>
      </button>`).join('') || '<div class="empty">어르신이 없어요</div>'}</div>
      <p class="hint">복약률 = 드림 ÷ (드릴 약 − 보류). 같은 기록이 보호자 앱에도 보여요.</p>
    </main>`;
  }
  const monthNav = () => `<div class="date-nav">
      <button class="icon-btn sm" data-action="month" data-n="-1" aria-label="이전 달">‹</button><b>${fmtMonth(st.month)}</b>
      <button class="icon-btn sm" data-action="month" data-n="1" aria-label="다음 달" ${st.month >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>`;

  // 어르신 한 분 월별 기록 (센터·보호자 같이 씀)
  function recordView(id, withTop) {
    const e = elderById(id);
    if (!e) return '';
    const ym = st.month, from = `${ym}-01`, to = monthEnd(ym), t = today();
    const s = stats(id, from, to);
    const first = parse(from).getDay(), last = parse(to).getDate();
    let cells = '<div class="cal-week">' + WD.map((w) => `<span>${w}</span>`).join('') + '</div><div class="cal">';
    for (let i = 0; i < first; i++) cells += '<span></span>';
    for (let day = 1; day <= last; day++) {
      const d = `${ym}-${pad(day)}`, due = dueOn(d, id);
      let cls = 'none';
      if (due.length && d <= t) {
        const ss = due.map((m) => { const x = stateOf(m, d).s; return x === 'dispensed' ? (d === t ? 'todo' : 'missed') : x; });
        const active = ss.filter((x) => x !== 'held' && x !== 'todo');
        cls = !active.length ? (ss.includes('todo') ? 'wait' : 'held') : active.every((x) => x === 'given') ? 'ok' : active.some((x) => x === 'given') ? 'mid' : 'bad';
        if (d === t && ss.includes('todo') && cls === 'ok') cls = 'wait';
      }
      cells += `<button class="cal-d ${cls} ${d === st.recDay ? 'sel' : ''} ${d === t ? 'today' : ''}" data-action="rec-day" data-d="${d}" ${due.length ? '' : 'disabled'}>${day}</button>`;
    }
    cells += '</div>';
    const sel = st.recDay && st.recDay.startsWith(ym) ? st.recDay : (t.startsWith(ym) ? t : null);
    const dayList = sel ? dueOn(sel, id).map((m) => {
      const x = stateOf(m, sel);
      return `<div class="tl ${x.s}"><div class="tl-time">${m.time}</div><div class="grow"><div class="name">${esc(m.name)} <span class="muted small">${esc(m.dose)}</span></div>
        <div class="sub">${x.log ? `${fmtTime(x.log.given_at)} · ${esc(x.log.given_by_name)}${x.log.note ? ' · ' + esc(x.log.note) : ''}` : x.s === 'todo' ? `${m.time} 예정` : ''}</div></div>${pill(x.s)}</div>`;
    }).join('') : '';
    return `${withTop ? topbar(`${e.name} 기록`, { back: true }) : ''}
    <main class="page">
      ${monthNav()}
      <div class="card rate-card plain">
        <div><div class="label">${fmtMonth(ym)} 복약률</div><div class="big-num">${s.rate ?? '-'}<span>%</span></div></div>
        <div class="mini-stats"><span>완료 ${s.given}</span><span>일부 ${s.partial}</span><span>거부 ${s.refused}</span><span>보류 ${s.held}</span><span class="${s.missed ? 'bad-t' : ''}">기록 없음 ${s.missed}</span></div>
      </div>
      <div class="card">${cells}
        <div class="legend"><span class="ok">모두 복용</span><span class="mid">일부</span><span class="bad">못 드림</span><span class="held">보류</span></div></div>
      ${sel ? `<h3 class="section-title">${fmtDate(sel)}</h3><div class="card list">${dayList || '<div class="empty small">이 날은 센터에서 드리는 약이 없어요</div>'}</div>` : ''}
    </main>`;
  }

  function requestsView() {
    const guardian = st.me.role === 'guardian';
    const all = D().requests.filter((r) => !guardian || r.guardian_id === st.me.id);
    const list = all.filter((r) => (st.reqTab === 'pending' ? r.status === 'pending' : r.status !== 'pending'));
    return `${topbar(guardian ? '센터에 알리기' : '보호자 요청', { right: guardian ? `<button class="icon-btn" data-action="req-form" aria-label="새 요청">${I.plus}</button>` : '' })}
    <main class="page">
      ${guardian ? '<p class="page-sub">병원에서 약이 바뀌었거나 새로 생기면 센터에 알려주세요. 센터가 확인하고 약 목록에 반영해요.</p>' : '<p class="page-sub">보호자가 보낸 약 변경 알림이에요. 확인 후 약 목록을 고치고 처리해주세요.</p>'}
      <div class="seg mini">
        <button class="${st.reqTab === 'pending' ? 'on' : ''}" data-action="req-tab" data-t="pending">확인 전 ${all.filter((r) => r.status === 'pending').length}</button>
        <button class="${st.reqTab === 'done' ? 'on' : ''}" data-action="req-tab" data-t="done">처리됨</button>
      </div>
      ${list.map((r) => {
        const e = elderById(r.elder_id), rel = D().links.find((l) => l.guardian_id === r.guardian_id && l.elder_id === r.elder_id)?.relation;
        return `<div class="card req">
          <div class="row"><span class="tag">${KIND[r.kind]}</span><b class="grow">${esc(e?.name || '')} 어르신</b>${pill(r.status, REQ)}</div>
          <p class="req-text">${esc(r.content)}</p>
          ${r.photo ? `<button class="req-photo" data-action="photo-view" data-path="${esc(r.photo)}"><img data-photo="${esc(r.photo)}" alt="첨부 사진"></button>` : ''}
          <div class="sub">${esc(r.guardian_name)}${rel ? ` (${esc(rel)})` : ''} · ${fmtAgo(r.created_at)}</div>
          ${r.reply || r.handled_at ? `<div class="reply">↳ ${esc(r.handled_by_name)}: ${esc(r.reply || (r.status === 'done' ? '반영했어요' : '확인했어요'))}</div>` : ''}
          ${!guardian && r.status === 'pending' ? `<div class="row gap end">
            <button class="btn sm ghost" data-action="open-elder" data-id="${r.elder_id}">약 목록 열기</button>
            <button class="btn sm primary" data-action="req-handle" data-id="${r.id}">처리하기</button></div>` : ''}
          ${guardian && r.status === 'pending' ? '<div class="row end"><button class="link small" data-action="req-del" data-id="' + r.id + '">요청 취소</button></div>' : ''}
        </div>`;
      }).join('') || `<div class="empty">${st.reqTab === 'pending' ? '확인할 요청이 없어요' : '처리된 요청이 없어요'}</div>`}
    </main>`;
  }

  function centerSettings() {
    const c = myCenter(), admin = st.me.is_admin;
    const staff = D().profiles.filter((p) => p.role === 'center');
    const invites = [...(D().invites || [])].sort((a, b) => (a.used_at ? 1 : 0) - (b.used_at ? 1 : 0) || b.created_at.localeCompare(a.created_at));
    return `${topbar('설정')}
    <main class="page">
      <div class="card">
        <div class="label">센터</div>
        ${admin ? `<form class="row gap" data-form="center-name"><input name="name" value="${esc(c?.name)}" maxlength="40" required><button class="btn sm ghost">저장</button></form>` : `<div class="name">${esc(c?.name)}</div>`}
        <div class="sub pad-t">${KIND_C[c?.kind || 'day']} · 장기요양기관 기호 ${esc(c?.org_no || '-')}</div>
        <div class="code-box top"><div><div class="label">센터 코드 (참여 요청 → 관리자 승인)</div><div class="code">${esc(c?.code)}</div></div>
        <button class="btn sm ghost" data-action="copy" data-text="${esc(c?.code)}">복사</button></div>
      </div>
      ${admin ? `<div class="section-head"><h3>직원 초대 코드</h3><button class="btn sm primary" data-action="new-invite">+ 초대 코드 만들기</button></div>
      <div class="card list">${invites.map((v) => `<div class="list-row">
        <div class="grow"><div class="code sm">${esc(v.code)}</div><div class="sub">${v.used_at ? `${esc(v.used_by_name)} 님이 사용함` : '아직 안 씀 · 1회용 · 쓰면 바로 승인'}</div></div>
        ${v.used_at ? '' : `<button class="btn sm ghost" data-action="copy" data-text="${esc(v.code)}">복사</button><button class="btn sm danger-ghost" data-action="del-invite" data-code="${esc(v.code)}">삭제</button>`}
      </div>`).join('') || '<div class="empty small">새 직원에게 줄 1회용 코드를 만들어 보세요</div>'}</div>` : ''}
      ${notifyCard('center')}
      <h3 class="section-title">약 디스펜서</h3>
      <button class="card list-row" data-action="open-devices"><div class="grow"><div class="name">기기 관리</div><div class="sub">본체 ${hubs().length}대 · 카트리지 ${mods().filter((x) => x.attached).length}개 붙음${newMods().length ? ` · <span class="bad-t">새 카트리지 ${newMods().length}개</span>` : ''}</div></div><span class="chev">›</span></button>
      <h3 class="section-title">직원</h3>
      <div class="card list">${staff.map((p) => `<div class="list-row">${av(p.name)}
        <div class="grow"><div class="name">${esc(p.name)} ${p.is_admin ? '<span class="tag">관리자</span>' : ''} ${p.id === st.me.id ? '<span class="muted small">(나)</span>' : ''}</div><div class="sub">@${esc(p.username)}${p.approved ? '' : ' · 승인 대기'}</div></div>
        ${admin && p.id !== st.me.id ? (p.approved ? `<button class="btn sm danger-ghost" data-action="staff" data-id="${p.id}" data-ok="0">내보내기</button>`
          : `<button class="btn sm ghost" data-action="staff" data-id="${p.id}" data-ok="0">거절</button><button class="btn sm primary" data-action="staff" data-id="${p.id}" data-ok="1">승인</button>`) : ''}
      </div>`).join('')}</div>
      ${myInfo()}
    </main>`;
  }
  // ---------- 약 디스펜서 기기 관리 ----------
  function devicesView() {
    const fresh = newMods();
    const ago = (iso) => (iso ? `마지막 신호 ${fmtAgo(iso)}` : '아직 신호 없음');
    const slotCell = (h, n) => {
      const x = mods().find((y) => y.attached && y.hub_id === h.id && y.slot === n);
      const e = x && elderById(x.elder_id);
      return `<div class="slot-cell ${x ? (e ? 'on' : 'new') : ''}"><span class="slot-n">${n}</span>${x ? `<b>${e ? esc(e.name) : '연결 필요'}</b><span class="muted">${esc(x.uid.slice(-4))}</span>` : '<span class="muted">다음 자리</span>'}</div>`;
    };
    const idle = mods().filter((x) => x.elder_id && !x.attached);
    return `${topbar('약 디스펜서', { back: true, right: '<button class="btn sm ghost" data-action="scan">QR 찍기</button>' })}
    <main class="page">
      <p class="page-sub">본체를 등록하고 카트리지를 하나씩 붙이면 어르신이 한 분씩 연결돼요. 디스펜서에는 약포지만 넣고, 물약·통에 든 약은 앱에서만 관리해요. 본체는 뒷면 QR을 찍거나 일련번호와 기기 PIN을 입력해서 등록해요.</p>
      ${fresh.length ? `<h3 class="section-title">새로 붙은 카트리지</h3>
      <div class="card list">${fresh.map((x) => `<div class="list-row"><span class="dot-live"></span><div class="grow"><div class="name">카트리지 ${esc(x.uid)}</div><div class="sub">${hubLabel(x)}</div></div>
        <button class="btn sm primary" data-action="mod-assign" data-uid="${esc(x.uid)}">어르신 고르기</button></div>`).join('')}</div>` : ''}
      <div class="section-head"><h3>본체</h3><button class="btn sm primary" data-action="hub-form">+ 본체 등록</button></div>
      ${hubs().map((h) => `<div class="card hub">
        <div class="row"><div class="grow"><div class="name">${esc(h.name)}</div><div class="sub">${esc(h.serial)} · ${ago(h.last_seen)}</div></div>
          <button class="btn sm ghost" data-action="open-sim" data-id="${h.id}">가상으로 붙여보기</button></div>
        <div class="slot-grid">${Array.from({ length: slotCount(h) }, (_, i) => slotCell(h, i + 1)).join('')}</div>
        ${st.me.is_admin ? `<div class="row end"><button class="link small" data-action="hub-remove" data-id="${h.id}">등록 해제</button></div>` : ''}
      </div>`).join('') || '<div class="card empty">아직 등록된 본체가 없어요. 본체 뒷면 QR을 찍거나 일련번호를 입력하세요</div>'}
      ${idle.length ? `<h3 class="section-title">빠져 있는 카트리지</h3>
      <div class="card list">${idle.map((x) => `<div class="list-row"><span class="dot-live off"></span><div class="grow"><div class="name">${esc(elderById(x.elder_id)?.name)}</div><div class="sub">카트리지 ${esc(x.uid)} · 다시 붙이면 자동으로 이어져요</div></div>
        <button class="btn sm ghost" data-action="mod-assign" data-uid="${esc(x.uid)}">바꾸기</button></div>`).join('')}</div>` : ''}
      <a class="link small center-block" href="qr.html" target="_blank" rel="noopener">시연용 QR 인쇄하기</a>
    </main>`;
  }
  // 가상 디스펜서: 진짜 본체가 하는 일(붙은 카트리지 목록 보내기)을 화면에서 흉내
  function simView(hubId) {
    const h = hubById(hubId);
    if (!h) { st.view = { type: 'devices' }; return devicesView(); }
    const on = mods().filter((x) => x.attached && x.hub_id === h.id);
    const used = new Set(mods().filter((x) => x.attached).map((x) => x.uid));
    const pool = DEMO_MODS.filter((u) => !used.has(u));
    const t = today(), now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
    const lit = (x) => x.elder_id && dueOn(t, x.elder_id).some((m) => {
      if ((m.form || 'pouch') !== 'pouch') return false; const [hh, mm] = m.time.split(':').map(Number); return !logOf(m.id, t) && hh * 60 + mm <= nowM + 30; });
    return `${topbar('가상 디스펜서', { back: true })}
    <main class="page">
      <p class="page-sub">${esc(h.name)} (${esc(h.serial)}). 아래 카트리지 상자에서 누르면 본체 옆 다음 자리에 붙고, 붙은 카트리지를 누르면 약포지가 배출돼요. 떼기를 누르면 떨어져요. 본체 하나에 ${MAX_SLOTS}개까지 붙일 수 있어요. 진짜 기기 없이 연결 과정을 보여주는 화면이에요.</p>
      <div class="rack">${Array.from({ length: slotCount(h) }, (_, i) => {
        const x = on.find((y) => y.slot === i + 1), e = x && elderById(x.elder_id);
        return x ? `<div class="rack-slot"><button class="rack-mod ${e ? '' : 'new'}" data-action="sim-out-pouch" data-hub="${h.id}" data-uid="${esc(x.uid)}" aria-label="${e ? esc(e.name) + ' 약포지 배출' : '연결 필요'}"><span class="led ${lit(x) ? 'on' : ''}"></span><span class="roll"></span><b>${e ? esc(e.name) : '?'}</b><span class="muted">${esc(x.uid.slice(-4))}</span></button><button class="link small" data-action="sim-out" data-uid="${esc(x.uid)}">떼기</button></div>`
          : `<div class="rack-empty"><span>${i + 1}</span></div>`;
      }).join('')}</div>
      <div class="legend-row"><span class="led on"></span> 불 켜진 카트리지를 누르면 약포지가 배출돼요 → 오늘 복약에서 직원이 복용 완료를 눌러요</div>
      <h3 class="section-title">카트리지 상자 (아직 안 붙인 카트리지)</h3>
      <div class="chips wrap">${pool.map((u) => `<button class="chipbtn" data-action="sim-in" data-hub="${h.id}" data-uid="${u}">${u}</button>`).join('') || '<span class="muted">카트리지를 다 꽂았어요</span>'}</div>
    </main>`;
  }

  const myInfo = () => `<h3 class="section-title">내 정보</h3>
      <div class="card">
        <form class="row gap" data-form="my-name"><input name="name" value="${esc(st.me.name)}" maxlength="20" required><button class="btn sm ghost">저장</button></form>
        <div class="sub pad-t">아이디 @${esc(st.me.username)} · ${st.me.role === 'center' ? '센터 직원' : '보호자'} 계정</div>
      </div>
      <button class="btn outline full" data-action="logout">로그아웃</button>
      ${API.mode === 'demo' ? '<button class="link small center-block" data-action="demo-reset">체험 데이터 처음으로</button>' : ''}`;

  // =========================================================
  //  보호자 화면
  // =========================================================
  function viewGuardian() {
    let body;
    if (st.tab === 'requests') body = requestsView();
    else if (st.tab === 'my') body = guardianMy();
    else if (st.tab === 'records') body = topbar('기록') + elderSwitch() + recordView(st.elderSel, false);
    else if (st.tab === 'meds') body = guardianMeds();
    else body = guardianToday();
    const done = D().requests.filter((r) => r.guardian_id === st.me.id && r.status !== 'pending' && Date.now() - Date.parse(r.handled_at || 0) < 3 * 86400e3).length;
    return demoBar() + body + tabbar([
      ['today', '오늘', I.today], ['meds', '약 목록', I.pill], ['records', '기록', I.chart], ['requests', '센터에 알리기', I.chat, done], ['my', 'MY', I.user],
    ]);
  }
  function elderSwitch() {
    const mine = D().links.filter((l) => l.guardian_id === st.me.id);
    if (mine.length < 2) return '';
    return `<div class="chips">${mine.map((l) => { const e = elderById(l.elder_id); return e ? `<button class="chipbtn ${st.elderSel === e.id ? 'on' : ''}" data-action="pick-elder" data-id="${e.id}">${esc(e.name)}</button>` : ''; }).join('')}</div>`;
  }
  function guardianToday() {
    const e = elderById(st.elderSel), t = today();
    if (!e) return topbar('오늘') + '<main class="page"><div class="empty">연결된 어르신 정보를 불러올 수 없어요</div></main>';
    const c = D().centers.find((x) => x.id === e.center_id);
    const items = dueOn(t, e.id).map((m) => ({ m, ...stateOf(m, t) }));
    const done = items.filter((x) => x.s === 'given' || x.s === 'partial').length;
    const outN = items.filter((x) => x.s === 'dispensed').length;
    const bad = items.filter((x) => x.s === 'refused' || x.s === 'partial').length;
    const cw = careWord(c);
    const msg = !items.length ? `오늘은 ${cw}에서 챙길 약이 없어요`
      : done === items.length && !bad ? `오늘 ${cw} 약을 모두 드셨어요`
      : bad ? '다 드시지 못한 약이 있어요. 아래 사유를 확인해주세요'
      : outN ? '약이 준비됐고 직원이 복용을 확인하고 있어요'
      : `${cw}에서 시간에 맞춰 챙겨드리고 있어요`;
    return `${topbar('오늘')}
    ${elderSwitch()}
    <main class="page">
      <p class="page-sub">${fmtDate(t)} · ${esc(c?.name || '')}</p>
      <div class="card hero ${items.length && done === items.length ? 'all' : ''}">
        ${av(e.name, 'lg')}
        <div class="grow"><div class="name lg">${esc(e.name)} 어르신</div><div class="sub wrap">${msg}</div></div>
        ${items.length ? `<div class="ring" style="--p:${Math.round((done / items.length) * 100)}"><b>${done}/${items.length}</b></div>` : ''}
      </div>
      ${items.length ? `<h3 class="section-title">${cw} 복약</h3><div class="card list">${items.map((x) => `<div class="tl ${x.s}">
        <div class="tl-time">${x.m.time}</div>
        <div class="grow"><div class="name">${esc(x.m.name)} <span class="muted small">${esc(x.m.dose)}</span></div>
        <div class="sub wrap">${x.s === 'dispensed' ? `${outAt(x.log)} 약포지 배출 · 직원이 복용 확인 중` : x.log ? `${fmtTime(x.log.given_at)} · ${esc(x.log.given_by_name)} 선생님 확인${x.log.dispensed_at ? ' · ' + outAt(x.log) : ''}${x.log.note ? ' · ' + esc(x.log.note) : ''}` : x.s === 'late' ? '아직 기록 전이에요' : `${slotName(x.m.time)} ${x.m.time}에 드릴 예정`}</div>
        ${x.log?.photo ? photoBtn(x.log.photo, '복용 사진') : ''}</div>
        ${x.s === 'late' || x.s === 'todo' ? '<span class="st none">기록 전</span>' : x.s === 'dispensed' ? '<span class="st mid">확인 중</span>' : pill(x.s)}
      </div>`).join('')}</div>` : ''}
      <p class="hint">직원이 복용을 확인하면 바로 여기에 기록돼요. ${notifyHint()}</p>
    </main>`;
  }
  function guardianMeds() {
    const e = elderById(st.elderSel);
    const meds = e ? D().meds.filter((m) => m.elder_id === e.id && m.active) : [];
    return `${topbar('약 목록')}
    ${elderSwitch()}
    <main class="page">
      <p class="page-sub">${e ? esc(e.name) + ` 어르신이 ${careWord(D().centers.find((x) => x.id === e.center_id))}에서 드시는 약이에요` : ''}</p>
      <div class="card list">${meds.map((m) => `<div class="list-row"><div class="time-badge">${m.time}</div>
        <div class="grow"><div class="name">${esc(m.name)} <span class="muted small">${esc(m.dose)}</span></div>
        <div class="sub">${formTag(m)} ${daysLabel(m.days)}${m.note ? ' · ' + esc(m.note) : ''}${m.end_date ? ' · ' + m.end_date.slice(5).replace('-', '/') + '까지' : ''}</div></div></div>`).join('') || '<div class="empty">등록된 약이 없어요</div>'}</div>
      <button class="btn primary full big" data-action="req-form">약이 바뀌었나요? 약봉투 사진 보내기</button>
    </main>`;
  }
  function guardianMy() {
    const mine = D().links.filter((l) => l.guardian_id === st.me.id);
    return `${topbar('MY')}
    <main class="page">
      <h3 class="section-title first">연결된 어르신</h3>
      <div class="card list">${mine.map((l) => { const e = elderById(l.elder_id), c = e && D().centers.find((x) => x.id === e.center_id);
        return `<div class="list-row">${av(e?.name)}<div class="grow"><div class="name">${esc(e?.name || '')}</div><div class="sub">${esc(c?.name || '')} · ${esc(l.relation || '보호자')}</div></div>
          <button class="btn sm danger-ghost" data-action="unlink" data-g="${st.me.id}" data-e="${l.elder_id}">연결 해제</button></div>`; }).join('')}</div>
      <h3 class="section-title">어르신 추가 연결</h3>
      ${linkForm().replace('card w340', 'card')}
      ${notifyCard('guardian')}
      ${myInfo()}
    </main>`;
  }

  // =========================================================
  //  팝업 (아래에서 올라오는 시트)
  // =========================================================
  function viewModal() {
    const m = st.modal;
    if (!m) return '';
    let inner = '';
    if (m.type === 'elder') {
      const e = m.id ? elderById(m.id) : {};
      const grades = ['1등급', '2등급', '3등급', '4등급', '5등급', '인지지원등급'];
      inner = `<h2>${m.id ? '어르신 정보 수정' : '어르신 추가'}</h2>
      <form data-form="elder" class="fields">
        <label class="field"><span>이름</span><input name="name" value="${esc(e.name)}" maxlength="20" required></label>
        <div class="two">
          <label class="field"><span>출생 연도</span><input name="birth_year" type="number" min="1900" max="2030" value="${esc(e.birth_year ?? '')}" placeholder="1942"></label>
          <label class="field"><span>장기요양 등급</span><select name="grade"><option value="">선택 안 함</option>${grades.map((g) => `<option ${e.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>담당 직원 ${myCenter()?.kind === 'visit' ? '(방문 요양보호사)' : '(선택)'}</span><select name="caregiver_id"><option value="">정하지 않음</option>${D().profiles.filter((p) => p.role === 'center' && p.approved).map((p) => `<option value="${p.id}" ${e.caregiver_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label class="field"><span>복약 메모 (직원끼리 공유)</span><input name="note" value="${esc(e.note)}" maxlength="200" placeholder="예: 삼킴이 느려 물과 함께 천천히"></label>
        <button class="btn primary big full">저장</button>
        ${m.id ? `<button type="button" class="btn ghost full" data-action="elder-active" data-id="${m.id}">${e.active ? '이용 종료로 바꾸기' : '다시 이용 중으로'}</button>
          ${st.me.is_admin ? `<button type="button" class="btn danger-ghost full" data-action="elder-del" data-id="${m.id}">어르신과 모든 기록 삭제</button>` : ''}` : ''}
      </form>`;
    } else if (m.type === 'med') {
      const x = m.id ? medById(m.id) : { days: '12345', time: '12:30', start_date: today(), form: 'pouch' };
      const fm = m.form || x.form || 'pouch';
      inner = `<h2>${m.id ? '약 수정' : '약 추가'}</h2><p class="page-sub">${esc(elderById(m.elderId)?.name)} 어르신 · ${careWord(myCenter())}에서 챙기는 약</p>
      <form data-form="med" class="fields">
        <div class="field"><span>약 종류</span><div class="form-pick">${Object.keys(FORM).map((k) => `<button type="button" class="${fm === k ? 'on' : ''}" data-action="med-form-kind" data-k="${k}"><b>${FORM[k]}</b><small>${FORM_HINT[k]}</small></button>`).join('')}</div>
        ${fm === 'pouch' ? '<p class="hint">약포지는 디스펜서 카트리지에 넣어 관리할 수 있어요</p>' : '<p class="hint">약포지가 아닌 약은 디스펜서 없이 앱 알림·기록으로 관리해요</p>'}</div>
        <label class="field"><span>약 이름</span><input name="name" value="${esc(x.name)}" maxlength="40" required placeholder="예: 점심 봉지약 (혈압)"></label>
        <div class="two">
          <label class="field"><span>용량</span><input name="dose" value="${esc(x.dose)}" maxlength="20" placeholder="1포, 1정"></label>
          <label class="field"><span>드리는 시간</span><input name="time" type="time" value="${esc(x.time)}" required></label>
        </div>
        <div class="presets">${['10:00', '12:30', '15:00', '17:30'].map((t) => `<button type="button" class="chipbtn sm" data-action="preset-time" data-t="${t}">${t} ${slotName(t)}</button>`).join('')}</div>
        <div class="field"><span>요일</span><div class="days">${WD.map((w, i) => `<label class="day"><input type="checkbox" name="d${i}" ${x.days.includes(String(i)) ? 'checked' : ''}><span>${w}</span></label>`).join('')}</div></div>
        <div class="two">
          <label class="field"><span>시작일</span><input name="start_date" type="date" value="${esc(x.start_date)}" required></label>
          <label class="field"><span>종료일 (선택)</span><input name="end_date" type="date" value="${esc(x.end_date || '')}"></label>
        </div>
        <label class="field"><span>메모</span><input name="note" value="${esc(x.note)}" maxlength="100" placeholder="예: 식후 30분"></label>
        ${photoField('처방 사진 (약봉투·복약 안내문)', x.photo)}
        <button class="btn primary big full">저장</button>
        ${m.id ? `<button type="button" class="btn ghost full" data-action="med-active" data-id="${m.id}">${x.active ? '복용 중단' : '다시 복용 시작'}</button>
          <button type="button" class="btn danger-ghost full" data-action="med-del" data-id="${m.id}">약과 기록 삭제</button>` : ''}
      </form>`;
    } else if (m.type === 'dose') {
      const med = medById(m.medId), e = elderById(med.elder_id), log = logOf(med.id, m.date);
      const cur = m.pick || (log && log.status !== 'dispensed' ? log.status : 'given');
      inner = `<h2>${esc(e.name)} · ${esc(med.name)}</h2><p class="page-sub">${fmtDate(m.date)} ${med.time} · ${esc(med.dose)}</p>
      ${log?.status === 'dispensed' ? `<div class="card soft">${outAt(log)}에 디스펜서에서 약포지가 나왔어요. 어르신께 드린 뒤 결과를 골라주세요</div>` : ''}
      ${log && log.status !== 'dispensed' ? `<div class="card soft">현재 기록: ${pill(log.status)} ${fmtTime(log.given_at)} · ${esc(log.given_by_name)}${log.note ? ' · ' + esc(log.note) : ''}</div>` : ''}
      <form data-form="dose" class="fields">
        <div class="seg four">${['given', 'partial', 'refused', 'held'].map((s) => `<button type="button" class="${cur === s ? 'on' : ''}" data-action="dose-pick" data-s="${s}">${STATUS[s][0]}</button>`).join('')}</div>
        <label class="field"><span>사유·메모 ${cur === 'given' ? '(선택)' : '(보호자에게 보여요)'}</span>
          <input name="note" value="${esc(m.note ?? log?.note ?? '')}" maxlength="100" placeholder="${cur === 'refused' ? '예: 드시기 싫다고 하심' : cur === 'held' ? '예: 결석, 병원 진료로 조퇴' : cur === 'partial' ? '예: 반 정도 드심' : '예: 물과 함께 천천히 드심'}"></label>
        ${photoField('복용 확인 사진 (선택, 보호자에게 보여요)', log?.photo)}
        <button class="btn primary big full">${log?.status === 'dispensed' ? '복용 확인 기록' : log ? '기록 수정' : '기록하기'}</button>
        ${log ? `<button type="button" class="btn danger-ghost full" data-action="undo" data-id="${log.id}">기록 지우기 (안 드린 상태로)</button>` : ''}
      </form>`;
    } else if (m.type === 'req') {
      const mine = D().links.filter((l) => l.guardian_id === st.me.id);
      inner = `<h2>센터에 알리기</h2><p class="page-sub">새 약봉투나 복약 안내문 사진을 찍어 보내주시면 센터가 확인 후 반영해요</p>
      <form data-form="req" class="fields">
        ${mine.length > 1 ? `<label class="field"><span>어르신</span><select name="elder_id">${mine.map((l) => `<option value="${l.elder_id}" ${l.elder_id === st.elderSel ? 'selected' : ''}>${esc(elderById(l.elder_id)?.name)}</option>`).join('')}</select></label>` : `<input type="hidden" name="elder_id" value="${st.elderSel}">`}
        <label class="field"><span>종류</span><select name="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        ${photoField('약봉투·복약 안내문 사진', '')}
        <label class="field"><span>내용</span><textarea name="content" id="req-content" rows="4" maxlength="500" required placeholder="예: 혈압약이 5mg에서 10mg으로 바뀌었어요. 다음 주 월요일부터 새 약봉투 보낼게요.">${esc(m.content || '')}</textarea></label>
        <button class="btn primary big full">보내기</button>
      </form>`;
    } else if (m.type === 'bulk') {
      const p = parseBulk(m.text || '');
      const ok = p.rows.filter((r) => !r.err);
      const names = new Set(ok.map((r) => r.name));
      const meds = ok.filter((r) => r.med).length;
      inner = `<h2>엑셀로 한번에 등록</h2>
      <p class="page-sub">엑셀에서 표를 드래그해 복사한 뒤 아래에 붙여넣으세요. 한 줄에 약 하나씩, 같은 이름은 한 분으로 묶여요.</p>
      <div class="bulk-cols">이름 · 출생연도 · 등급 · 약 이름 · 용량 · 시간 · 요일 · 메모</div>
      <div class="fields">
        <textarea id="bulk" data-input="bulk" rows="7" placeholder="엑셀에서 복사한 내용을 붙여넣기 (첫 줄 제목은 있어도 돼요)">${esc(m.text || '')}</textarea>
        <div class="row gap"><button type="button" class="btn sm ghost" data-action="bulk-sample">예시 넣기</button>
        <button type="button" class="btn sm ghost" data-action="bulk-template">빈 양식 복사</button></div>
        ${p.rows.length ? `<div class="bulk-preview">${p.rows.map((r) => `<div class="bulk-row ${r.err ? 'bad' : ''}">
          <span class="grow"><b>${esc(r.name || '?')}</b> ${r.birth ? r.birth + '년생 ' : ''}${esc(r.grade)}${r.med ? ` · ${FORM[r.form]} ${esc(r.med)} ${esc(r.dose)} · ${r.time || '?'} · ${r.days ? daysLabel(r.days) : '?'}` : ''}</span>
          ${r.err ? `<span class="st bad">${esc(r.err)}</span>` : `<span class="st ok">${elderByName(r.name) ? '기존 어르신에 추가' : '새로 등록'}</span>`}</div>`).join('')}</div>` : ''}
        <button class="btn primary big full" data-action="bulk-go" ${ok.length ? '' : 'disabled'}>${ok.length ? `어르신 ${names.size}명 · 약 ${meds}개 등록` : p.rows.length ? '새로 등록할 게 없어요' : '붙여넣으면 미리보기가 나와요'}</button>
        ${p.rows.some((r) => r.err) ? '<p class="hint">빨간 줄은 빼고 등록돼요</p>' : ''}
      </div>`;
    } else if (m.type === 'hub') {
      inner = `<h2>본체 등록</h2>
      <p class="page-sub">본체 뒷면 QR을 찍거나, 스티커에 적힌 일련번호와 PIN을 입력하세요.</p>
      <button type="button" class="btn outline full" data-action="scan">카메라로 QR 찍기</button>
      <form data-form="hub" class="fields">
        <label class="field"><span>일련번호</span><input name="serial" value="${esc(m.serial || '')}" placeholder="BM-HUB-0001" maxlength="20" required autocapitalize="characters"></label>
        <label class="field"><span>기기 PIN</span><input name="secret" value="${esc(m.secret || '')}" inputmode="numeric" maxlength="8" placeholder="4자리" required></label>
        <label class="field"><span>이름 (어디 둘 건지)</span><input name="name" value="${esc(m.name || `디스펜서 ${hubs().length + 1}`)}" maxlength="20"></label>
        <button class="btn primary big full">등록</button>
      </form>`;
    } else if (m.type === 'mod') {
      const x = mods().find((y) => y.uid === m.uid);
      const list = D().elders.filter((e) => e.active);
      inner = `<h2>카트리지 ${esc(m.uid)}</h2>
      <p class="page-sub">${x ? hubLabel(x) + ' · ' : ''}어느 어르신 약통인가요?</p>
      <div class="card list pick-list">${list.map((e) => { const o = modOfElder(e.id); return `<button class="list-row ${x?.elder_id === e.id ? 'sel' : ''}" data-action="mod-pick" data-uid="${esc(m.uid)}" data-id="${e.id}">${av(e.name)}
        <div class="grow"><div class="name">${esc(e.name)}</div><div class="sub">${o && o.uid !== m.uid ? `지금 카트리지 ${esc(o.uid)} 쓰는 중 → 이걸로 바뀜` : esc(e.grade || '')}</div></div>${x?.elder_id === e.id ? '<span class="st ok">연결됨</span>' : ''}</button>`; }).join('') || '<div class="empty small">먼저 어르신을 등록해주세요</div>'}</div>
      ${x?.elder_id ? `<button type="button" class="btn danger-ghost full" data-action="mod-unassign" data-uid="${esc(m.uid)}">연결 해제</button>` : ''}`;
    } else if (m.type === 'photo') {
      inner = `<h2>사진</h2><div class="photo-big"><img data-photo="${esc(m.path)}" alt="첨부 사진"></div>
      ${m.back ? '<button type="button" class="btn ghost full" data-action="photo-back">돌아가기</button>' : ''}`;
    } else if (m.type === 'handle') {
      const r = D().requests.find((x) => x.id === m.id);
      inner = `<h2>요청 처리</h2><div class="card soft"><span class="tag">${KIND[r.kind]}</span> ${esc(elderById(r.elder_id)?.name)} 어르신<p class="req-text">${esc(r.content)}</p></div>
      <form data-form="handle" class="fields">
        <label class="field"><span>보호자에게 답장 (선택)</span><input name="reply" maxlength="200" placeholder="예: 다음 주 월요일부터 새 약으로 드릴게요"></label>
        <div class="two"><button type="button" class="btn ghost big" data-action="handle-go" data-s="rejected">반려</button>
        <button type="button" class="btn primary big" data-action="handle-go" data-s="done">반영 완료</button></div>
      </form>`;
    }
    return `<div class="sheet-bg" data-action="close-modal"></div><div class="sheet" role="dialog" aria-modal="true">
      <button class="sheet-x" data-action="close-modal" aria-label="닫기">✕</button>${inner}</div>`;
  }

  // =========================================================
  //  엑셀 붙여넣기 읽기
  // =========================================================
  const BULK_HEAD = ['이름', '출생연도', '등급', '약 이름', '용량', '시간', '요일', '메모'];
  const BULK_SAMPLE = [
    BULK_HEAD,
    ['김순례', '1941', '3등급', '점심 봉지약 (혈압)', '1포', '12:30', '월화수목금', '식후 30분'],
    ['김순례', '1941', '3등급', '칼슘·비타민D', '1정', '15:00', '월수금', '간식 후'],
    ['이만석', '1937', '4등급', '점심 봉지약 (당뇨)', '1포', '12:30', '평일', '식후 30분'],
    ['박정자', '1944', '인지지원', '아스피린 100mg', '1정', '10:00', '평일', '도착 후 물과 함께'],
    ['박정자', '1944', '인지지원', '점심 봉지약', '1포', '12:30', '평일', ''],
    ['최봉순', '1939', '5등급', '점심 봉지약 (혈압)', '1포', '12:30', '월수금', ''],
    ['최봉순', '1939', '5등급', '변비약 (물약)', '15ml', '12:30', '월수금', '점심 식후'],
  ].map((r) => r.join('\t')).join('\n');
  const elderByName = (n) => D().elders.find((e) => e.active && e.name === n);
  function parseDays(s) {
    s = (s || '').replace(/\s|,|·|\//g, '');
    if (!s || s === '평일') return '12345';
    if (s === '매일' || s === '월~일' || s === '월-일') return '0123456';
    if (s === '주말') return '06';
    const rng = s.match(/^([일월화수목금토])[~-]([일월화수목금토])$/);
    if (rng) { const a = WD.indexOf(rng[1]), b = WD.indexOf(rng[2]); let o = ''; for (let i = a; i <= b; i++) o += i; return o || null; }
    if (!/^[일월화수목금토]+$/.test(s)) return null;
    return [...new Set([...s].map((c) => WD.indexOf(c)))].sort().join('');
  }
  function parseTime(s) {
    s = (s || '').trim();
    let m = s.match(/^(\d{1,2})[:시.]?\s?(\d{2})?분?$/);
    if (!m) return null;
    const h = +m[1], mi = +(m[2] || 0);
    if (h > 23 || mi > 59) return null;
    return `${pad(h)}:${pad(mi)}`;
  }
  function parseGrade(s) {
    s = (s || '').trim();
    if (/^[1-5]$/.test(s)) return s + '등급';
    if (/^[1-5]등급$/.test(s)) return s;
    if (s.startsWith('인지')) return '인지지원등급';
    return s.slice(0, 10);
  }
  const guessForm = (name, dose) => (/물약|시럽|현탁|ml|mL|㎖/.test(name + dose) ? 'liquid' : /연고|패치|파스|흡입|안약|점안/.test(name) ? 'etc' : /봉지|포$|약포/.test(name + dose) ? 'pouch' : 'bottle');
  function parseBulk(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const c = (line.includes('\t') ? line.split('\t') : line.split(',')).map((x) => x.trim());
      if (c[0] === '이름') continue;
      const r = { name: (c[0] || '').slice(0, 20), birth: /^\d{4}$/.test(c[1] || '') ? +c[1] : null, grade: parseGrade(c[2]), med: (c[3] || '').slice(0, 40), dose: (c[4] || '').slice(0, 20), time: parseTime(c[5]), days: parseDays(c[6]), note: (c[7] || '').slice(0, 100) };
      r.form = guessForm(r.med, r.dose);
      if (!r.name) r.err = '이름 없음';
      else if (c[1] && !r.birth) r.err = '출생연도는 4자리';
      else if (r.med && !r.time) r.err = '시간 형식 (예: 12:30)';
      else if (r.med && !r.days) r.err = '요일 형식 (예: 월수금, 평일)';
      else if (r.med && D().meds.some((m) => m.active && m.elder_id === elderByName(r.name)?.id && m.name === r.med && m.time === r.time)) r.err = '이미 등록된 약';
      else if (rows.some((x) => !x.err && x.name === r.name && x.med === r.med && x.time === r.time)) r.err = '위 줄과 중복';
      rows.push(r);
    }
    return { rows };
  }
  async function bulkImport(text) {
    const ok = parseBulk(text).rows.filter((r) => !r.err);
    const ids = new Map();
    let ne = 0, nm = 0;
    for (const r of ok) {
      if (!ids.has(r.name)) {
        const ex = elderByName(r.name);
        if (ex) ids.set(r.name, ex.id);
        else { const e = await API.addElder({ name: r.name, birth_year: r.birth, grade: r.grade, note: '' }); ids.set(r.name, e.id); ne++; }
      }
      if (r.med) { await API.addMed({ elder_id: ids.get(r.name), name: r.med, dose: r.dose, time: r.time, days: r.days, form: r.form, start_date: today(), end_date: null, note: r.note }); nm++; }
    }
    return `어르신 ${ne}명 새로 등록, 약 ${nm}개 추가했어요`;
  }

  // =========================================================
  //  사진 (처방 사진 · 복용 확인 사진 · 보호자 첨부)
  // =========================================================
  function photoField(label, existing) {
    const m = st.modal || {};
    const src = m.photoPreview || '';
    const keep = !m.photoPreview && !m.photoCleared && existing;
    return `<div class="field photo-field" data-existing="${esc(existing || '')}"><span>${esc(label)}</span>
      <div class="photo-row">
        <div class="photo-thumb ${src || keep ? '' : 'empty'}">${src ? `<img src="${src}" alt="">` : keep ? `<img data-photo="${esc(existing)}" alt="">` : camIcon}</div>
        <div class="col"><button type="button" class="btn sm ghost" data-action="photo-pick">${src || keep ? '다시 찍기' : '사진 찍기 · 고르기'}</button>
        ${src ? '<button type="button" class="link small" data-action="photo-clear">사진 빼기</button>' : ''}</div>
      </div>
      <input type="file" accept="image/*" data-photo-input hidden></div>`;
  }
  function paintPhotoField(el) {
    if (!el) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = photoField(el.querySelector('span').textContent, el.dataset.existing);
    el.replaceWith(tmp.firstElementChild);
    hydratePhotos();
  }
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('사진을 읽을 수 없어요')); i.src = url; });
      const sc = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.75));
      return { blob, preview: c.toDataURL('image/jpeg', 0.6) };
    } finally { URL.revokeObjectURL(url); }
  }
  const photoCache = new Map();
  function hydratePhotos() {
    document.querySelectorAll('img[data-photo]').forEach((img) => {
      const p = img.dataset.photo, hit = photoCache.get(p);
      if (hit && Date.now() - hit.at < 50 * 60e3) { if (img.src !== hit.url) img.src = hit.url; return; }
      if (img.dataset.loading) return;
      img.dataset.loading = '1';
      API.photoUrl(p).then((url) => { photoCache.set(p, { url, at: Date.now() }); document.querySelectorAll(`img[data-photo="${CSS.escape(p)}"]`).forEach((x) => { x.src = url; }); })
        .catch(() => { img.alt = '사진을 불러올 수 없어요'; });
    });
  }

  // =========================================================
  //  알림: 직원에게 복약 시간, 보호자에게 복용 결과
  //  (앱을 켜 둔 동안 휴대폰 알림. 카카오 알림톡·이메일은 정식 서비스 때 연결)
  // =========================================================
  const notifyOn = () => 'Notification' in window && Notification.permission === 'granted';
  function notify(title, body) {
    if (!notifyOn()) return;
    const opt = { body, icon: 'icons/icon-192.png', tag: title };
    if (navigator.serviceWorker?.controller) navigator.serviceWorker.ready.then((r) => r.showNotification(title, opt)).catch(() => {});
    else try { new Notification(title, opt); } catch {}
  }
  const notifyHint = () => (notifyOn() ? '휴대폰 알림이 켜져 있어요.' : 'MY에서 알림을 켜면 복용 결과를 알림으로 받아요.');
  const notifyCard = (who) => `<h3 class="section-title">알림</h3>
      <div class="card"><div class="list-row flat"><span class="dot-live ${notifyOn() ? '' : 'off'}"></span>
        <div class="grow"><div class="name">${notifyOn() ? '휴대폰 알림 켜짐' : '휴대폰 알림 꺼짐'}</div><div class="sub">${who === 'center' ? '복약 시간이 되면 챙길 어르신과 약을 알려줘요' : '복용 완료·거부 기록이 생기면 바로 알려줘요. 가족 여러 명이 각자 연결해서 함께 받을 수 있어요'}</div></div>
        ${notifyOn() ? '' : '<button class="btn sm primary" data-action="notify-on">알림 켜기</button>'}</div>
        ${who === 'guardian' ? '<p class="hint">카카오 알림톡·이메일 알림은 정식 서비스 때 연결돼요</p>' : ''}</div>`;
  const told = new Set();
  function checkDue() {
    if (!st.me || st.me.role !== 'center' || !st.me.approved || !st.data) return;
    const t = today(), now = new Date(), cur = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const back = new Date(now - 10 * 60e3), from = `${pad(back.getHours())}:${pad(back.getMinutes())}`;
    const mine = new Set(D().elders.filter((e) => e.caregiver_id === st.me.id).map((e) => e.id));
    const onlyMine = myCenter()?.kind === 'visit' && mine.size;
    const due = dueOn(t).filter((m) => m.time <= cur && m.time >= from && !logOf(m.id, t) && !told.has(m.id + t) && (!onlyMine || mine.has(m.elder_id)));
    if (!due.length) return;
    due.forEach((m) => told.add(m.id + t));
    const first = due[0], e = elderById(first.elder_id);
    const body = `${e.name} 어르신 ${first.name}${due.length > 1 ? ` 외 ${due.length - 1}건` : ''}`;
    notify(`${first.time} 복약 시간이에요`, body);
    toast(`${first.time} 복약 시간 · ${body}`);
  }
  let outSeen = null;
  function checkDispensed() {
    if (!st.me || st.me.role !== 'center' || !st.data) return;
    const t = today();
    const now = [...st.logs.values()].filter((l) => l.date === t && l.status === 'dispensed');
    const fresh = outSeen ? now.filter((l) => !outSeen.has(l.id)) : [];
    outSeen = new Set(now.map((l) => l.id));
    if (!fresh.length) return;
    const l = fresh[0], m = medById(l.med_id), e = elderById(l.elder_id);
    const body = `${e?.name} 어르신 ${m?.name}${fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ''} · 드리고 복용 완료를 눌러주세요`;
    notify('약포지가 배출됐어요', body);
    toast(`약포지 배출 · ${body}`);
  }
  function checkNewLogs() {
    if (!st.me || st.me.role !== 'guardian') return;
    const key = 'bokyak_seen_' + st.me.id;
    let seen; try { seen = JSON.parse(localStorage.getItem(key) || 'null'); } catch { seen = null; }
    const t = today();
    const logs = [...st.logs.values()].filter((l) => l.date === t && l.status !== 'dispensed');
    const fresh = seen ? logs.filter((l) => !seen.includes(l.id + l.status)) : [];
    try { localStorage.setItem(key, JSON.stringify(logs.map((l) => l.id + l.status))); } catch {}
    fresh.slice(0, 3).forEach((l) => {
      const m = medById(l.med_id), e = elderById(l.elder_id);
      if (m && e) notify(`${e.name} 어르신 · ${STATUS[l.status][0]}`, `${m.name} · ${fmtTime(l.given_at)} ${l.given_by_name} 선생님${l.note ? ' · ' + l.note : ''}`);
    });
  }

  // =========================================================
  //  QR 찍기 (화면을 다시 그려도 카메라가 안 꺼지게 #app 바깥에 띄움)
  // =========================================================
  async function onScan(text) {
    const t = (text || '').trim();
    let m = t.match(/^BOKYAK-HUB:([A-Z0-9-]+):([0-9A-Za-z]+)$/i);
    if (m) {
      try { await API.registerHub(m[1], m[2], `디스펜서 ${hubs().filter((h) => h.serial !== m[1].toUpperCase()).length + 1}`); await refresh(true); st.modal = null; go({ view: { type: 'devices' } }); toast(`본체 ${m[1].toUpperCase()}를 등록했어요`); }
      catch (e) { toast(e.message); }
      return;
    }
    m = t.match(/^BOKYAK-MOD:([A-Z0-9-]+)$/i);
    if (m) { st.modal = { type: 'mod', uid: m[1].toUpperCase() }; render(); return; }
    toast('복약메이트 기기 QR이 아니에요');
  }
  let jsqrP;
  const loadJsQR = () => (jsqrP ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    s.onload = () => ok(window.jsQR); s.onerror = () => { jsqrP = null; no(new Error('QR 읽기 도구를 못 불러왔어요')); };
    document.head.appendChild(s);
  }));
  async function openScanner(cb) {
    if (!navigator.mediaDevices?.getUserMedia) { toast('이 브라우저는 카메라를 못 써요. 번호를 직접 입력해주세요'); return; }
    const box = document.createElement('div');
    box.className = 'scan-wrap';
    box.innerHTML = '<div class="scan-box"><video playsinline muted></video><div class="scan-frame"></div></div><p>본체 뒷면이나 카트리지 옆면 QR을 네모 안에 맞춰주세요</p><button class="btn ghost">닫기</button>';
    document.body.appendChild(box);
    const video = box.querySelector('video'), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    let stream, done = false;
    const close = () => { done = true; stream?.getTracks().forEach((x) => x.stop()); box.remove(); };
    box.querySelector('button').onclick = close;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (done) return close();
      video.srcObject = stream; await video.play();
      const det = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      const jsQR = det ? null : await loadJsQR();
      const tick = async () => {
        if (done) return;
        if (video.readyState >= 2) {
          let text = null;
          if (det) { const r = await det.detect(video).catch(() => []); text = r[0]?.rawValue; }
          else {
            canvas.width = video.videoWidth; canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0);
            text = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
          }
          if (text) { close(); cb(text); return; }
        }
        setTimeout(tick, 150);
      };
      tick();
    } catch (e) { close(); toast(/Permission|NotAllowed/i.test(e.name + e.message) ? '카메라 권한을 허용해주세요' : e.message || '카메라를 켤 수 없어요'); }
  }

  // =========================================================
  //  그리기
  // =========================================================
  function render() {
    const f = document.activeElement, fid = f?.id, sel = fid && f.selectionStart;
    let html;
    if (st.booting) html = '<div class="auth"><div class="logo">' + I.pill + '</div></div>';
    else if (!st.me) html = viewAuth();
    else if (st.me.role === 'center') html = !st.me.center_id || !st.me.approved ? viewCenterSetup() : viewCenter();
    else html = !D().links.some((l) => l.guardian_id === st.me.id) ? viewGuardianSetup() : viewGuardian();
    $app.innerHTML = html + viewModal() + (st.toast ? `<div class="toast">${esc(st.toast)}</div>` : '');
    if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); try { el.setSelectionRange(sel, sel); } catch {} } }
    hydratePhotos();
  }
  const go = (patch) => { Object.assign(st, patch); render(); if (patch.tab || patch.view !== undefined) window.scrollTo(0, 0); };

  // =========================================================
  //  버튼 동작
  // =========================================================
  const actions = {
    'auth-role'(b) { st.authRole = b.dataset.role; st.authErr = ''; },
    'auth-mode'() { st.authMode = st.authMode === 'login' ? 'signup' : 'login'; st.authErr = ''; },
    async 'demo-login'(b) { await API.signIn(b.dataset.u, '123456'); resetView(); await refresh(); },
    async 'demo-reset'() { if (!confirm('체험 데이터를 처음 상태로 되돌릴까요?')) return; API.resetDemo(); st.me = null; resetView(); await refresh(); },
    async logout() { await API.signOut(); st.me = null; st.data = null; resetView(); render(); },
    async refresh() { await refresh(); toast('새로 불러왔어요'); },
    async 'cancel-join'() { await run(() => API.cancelJoin()); },
    tab(b) { go({ tab: b.dataset.tab, view: null, recDay: null }); return false; },
    back() { go({ view: null }); return false; },
    day(b) { const n = +b.dataset.n; st.date = n ? addDays(st.date, n) : today(); loadMonths([st.date.slice(0, 7)]).then(render); },
    month(b) { st.month = addMonth(st.month, +b.dataset.n); st.recDay = null; loadMonths([st.month]).then(render); },
    filter(b) { st.filter = b.dataset.f; },
    scope(b) { st.scope = b.dataset.s; },
    'open-elder'(b) { if (st.me.role !== 'center') return false; go({ view: { type: 'elder', id: b.dataset.id } }); return false; },
    'open-record'(b) { go({ view: { type: 'record', id: b.dataset.id }, recDay: null }); return false; },
    'rec-day'(b) { st.recDay = b.dataset.d; },
    'pick-elder'(b) { st.elderSel = b.dataset.id; },
    'req-tab'(b) { st.reqTab = b.dataset.t; },
    'close-modal'() { st.modal = null; },
    'photo-back'() { st.modal = st.modal.back || null; },
    'elder-form'(b) { st.modal = { type: 'elder', id: b.dataset.id }; },
    'med-form'(b) { st.modal = { type: 'med', elderId: b.dataset.elder, id: b.dataset.id }; },
    'dose-more'(b) { st.modal = { type: 'dose', medId: b.dataset.med, date: st.date }; },
    'dose-pick'(b) { const n = document.querySelector('[data-form="dose"] [name=note]'); st.modal.note = n?.value; st.modal.pick = b.dataset.s; },
    'med-form-kind'(b) {
      st.modal.form = b.dataset.k;
      b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      const h = b.closest('.field').querySelector('.hint');
      if (h) h.textContent = b.dataset.k === 'pouch' ? '약포지는 디스펜서 카트리지에 넣어 관리할 수 있어요' : '약포지가 아닌 약은 디스펜서 없이 앱 알림·기록으로 관리해요';
      return false;
    },
    'photo-clear'(b) { st.modal.photoBlob = null; st.modal.photoPreview = null; st.modal.photoCleared = true; paintPhotoField(b.closest('.photo-field')); return false; },
    'photo-pick'(b) { b.closest('.photo-field').querySelector('input[type=file]').click(); return false; },
    async 'notify-on'() {
      if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요'); return; }
      const r = await Notification.requestPermission();
      toast(r === 'granted' ? '알림을 켰어요' : '알림이 꺼져 있어요. 브라우저 설정에서 허용해주세요');
    },
    'photo-view'(b) { st.modal = { type: 'photo', path: b.dataset.path, back: st.modal }; },
    'req-form'() { st.modal = { type: 'req' }; },
    'req-handle'(b) { st.modal = { type: 'handle', id: b.dataset.id }; },
    'bulk-form'() { st.modal = { type: 'bulk', text: '' }; },
    'bulk-sample'() { st.modal.text = BULK_SAMPLE; },
    async 'bulk-template'() { try { await navigator.clipboard.writeText(BULK_HEAD.join('\t')); toast('빈 양식을 복사했어요. 엑셀 첫 칸에 붙여넣으세요'); } catch { toast('복사가 안 돼요. 제목 줄을 직접 만들어주세요'); } return false; },
    async 'bulk-go'(b) {
      b.disabled = true;
      const text = st.modal.text; st.modal = null; render();
      let msg = '';
      await run(async () => { msg = await bulkImport(text); });
      if (msg) toast(msg);
      return false;
    },
    'open-devices'() { go({ view: { type: 'devices' } }); return false; },
    'open-sim'(b) { go({ view: { type: 'sim', id: b.dataset.id } }); return false; },
    'hub-form'() { st.modal = { type: 'hub' }; },
    'mod-assign'(b) { st.modal = { type: 'mod', uid: b.dataset.uid }; },
    async 'mod-pick'(b) {
      const uid = b.dataset.uid, e = elderById(b.dataset.id); st.modal = null;
      await run(() => API.assignModule(uid, e.id), `${e.name} 어르신 카트리지로 연결했어요`);
      return false;
    },
    async 'mod-unassign'(b) { if (!confirm('이 카트리지와 어르신 연결을 해제할까요?')) return false; st.modal = null; await run(() => API.assignModule(b.dataset.uid, null), '연결을 해제했어요'); return false; },
    async 'hub-remove'(b) { if (!confirm('이 본체를 센터에서 등록 해제할까요? 카트리지와 어르신 연결은 남아 있어요.')) return false; await run(() => API.removeHub(b.dataset.id), '등록 해제했어요'); return false; },
    async 'sim-in'(b) {
      const h = hubById(b.dataset.hub), uid = b.dataset.uid;
      const on = mods().filter((x) => x.attached && x.hub_id === h.id);
      const taken = new Set(on.map((x) => x.slot));
      let slot = 1; while (taken.has(slot)) slot++;
      if (slot > MAX_SLOTS) { toast(`본체 하나에 ${MAX_SLOTS}개까지 붙일 수 있어요`); return false; }
      await run(() => API.simHubReport(h.id, [...on.map((x) => ({ uid: x.uid, slot: x.slot })), { uid, slot }]));
      const x = mods().find((y) => y.uid === uid);
      if (x && !x.elder_id) { st.modal = { type: 'mod', uid }; render(); }
      else if (x) toast(`${elderById(x.elder_id)?.name} 어르신 카트리지가 ${slot}번 자리에 다시 붙었어요`);
      return false;
    },
    async 'sim-out-pouch'(b) {
      const x = mods().find((y) => y.uid === b.dataset.uid);
      if (!x?.elder_id) { st.modal = { type: 'mod', uid: b.dataset.uid }; return; }
      let slot = '';
      await run(async () => { slot = await API.simDispense(b.dataset.hub, x.uid); });
      if (slot) { toast(`${elderById(x.elder_id)?.name} 어르신 ${slot} 약포지가 나왔어요. 드리고 복용 완료를 눌러주세요`); }
      return false;
    },
    async 'sim-out'(b) {
      const x = mods().find((y) => y.uid === b.dataset.uid);
      const on = mods().filter((y) => y.attached && y.hub_id === x.hub_id && y.uid !== x.uid);
      await run(() => API.simHubReport(x.hub_id, on.map((y) => ({ uid: y.uid, slot: y.slot }))), '카트리지를 뺐어요');
      return false;
    },
    scan() { openScanner(onScan); return false; },
    async 'new-invite'() { await run(() => API.newStaffInvite(), '초대 코드를 만들었어요'); },
    async 'del-invite'(b) { await run(() => API.deleteInvite(b.dataset.code), '삭제했어요'); },
    async 'copy-guide'(b) {
      const e = elderById(b.dataset.id), c = myCenter();
      const url = location.origin + location.pathname;
      const text = `[복약메이트] ${c?.name || ''}\n${e.name} 어르신이 센터에서 드신 약을 휴대폰으로 확인하실 수 있어요.\n\n1. 아래 주소 접속 → 보호자 → 회원가입\n2. 연결 코드 ${e.invite_code} 입력\n가족 여러 분이 같은 코드로 함께 연결할 수 있어요.\n\n${url}`;
      try { await navigator.clipboard.writeText(text); toast('안내 문구를 복사했어요. 카톡에 붙여넣으세요'); } catch { toast(text); }
      return false;
    },
    'preset-time'(b) { const i = document.querySelector('[data-form="med"] [name=time]'); if (i) i.value = b.dataset.t; return false; },
    async give(b) {
      const medId = b.dataset.med;
      b.disabled = true;
      const log = logOf(medId, st.date);
      await run(() => (log ? API.confirmDose(log.id, { status: 'given' }) : API.logDose({ med_id: medId, date: st.date, status: 'given', note: '', photo: '' })), log ? '복용 완료로 기록했어요' : '');
    },
    async undo(b) { if (!confirm('이 기록을 지울까요?')) return false; st.modal = null; await run(() => API.undoDose(b.dataset.id), '기록을 지웠어요'); },
    async 'new-code'(b) { if (!confirm('새 코드를 만들면 예전 코드로는 연결할 수 없어요. 이미 연결된 보호자는 그대로예요.')) return false; await run(() => API.newInviteCode(b.dataset.id), '새 연결 코드를 만들었어요'); },
    async unlink(b) { if (!confirm('연결을 해제할까요? 해제하면 더 이상 기록을 볼 수 없어요.')) return false; await run(() => API.unlink(b.dataset.g, b.dataset.e), '연결을 해제했어요'); },
    async copy(b) { try { await navigator.clipboard.writeText(b.dataset.text); toast('복사했어요'); } catch { toast(b.dataset.text); } return false; },
    async staff(b) { const ok = b.dataset.ok === '1'; if (!ok && !confirm('이 직원을 센터에서 내보낼까요?')) return false; await run(() => API.approveStaff(b.dataset.id, ok), ok ? '승인했어요' : '처리했어요'); },
    async 'elder-active'(b) { const e = elderById(b.dataset.id); st.modal = null; await run(() => API.updateElder(e.id, { active: !e.active })); },
    async 'elder-del'(b) { if (!confirm('어르신과 약·복약 기록이 모두 지워져요. 되돌릴 수 없어요. 삭제할까요?')) return false; st.modal = null; st.view = null; await run(() => API.deleteElder(b.dataset.id), '삭제했어요'); },
    async 'med-active'(b) { const x = medById(b.dataset.id); st.modal = null; await run(() => API.updateMed(x.id, { active: !x.active }), x.active ? '복용 중단했어요' : '다시 시작했어요'); },
    async 'med-del'(b) { if (!confirm('이 약과 지금까지의 복약 기록이 지워져요. 기록을 남기려면 "복용 중단"을 써주세요. 삭제할까요?')) return false; st.modal = null; await run(() => API.deleteMed(b.dataset.id), '삭제했어요'); },
    async 'req-del'(b) { if (!confirm('요청을 취소할까요?')) return false; await run(() => API.deleteRequest(b.dataset.id)); },
    async 'handle-go'(b) {
      const reply = document.querySelector('[data-form="handle"] [name=reply]')?.value.trim() || '';
      const id = st.modal.id; st.modal = null;
      await run(() => API.handleRequest(id, { status: b.dataset.s, reply }), '처리했어요');
    },
  };
  const forms = {
    async login(f) {
      const u = f.username.value, p = f.password.value;
      await API.signIn(u, p);
      const me = await API.me();
      if (me && me.role !== st.authRole) {
        await API.signOut();
        throw new Error(me.role === 'center' ? '센터 직원 계정이에요. 위에서 "센터 직원"을 골라주세요.' : '보호자 계정이에요. 위에서 "보호자"를 골라주세요.');
      }
      resetView(); await refresh();
    },
    async signup(f) {
      await API.signUp({ username: f.username.value, password: f.password.value, name: f.name.value, role: st.authRole });
      if (!(await API.me())) await API.signIn(f.username.value, f.password.value);
      resetView(); await refresh();
    },
    async 'create-center'(f) { await run(() => API.createCenter(f.name.value.trim(), f.org_no.value.trim(), f.key.value.trim(), f.kind.value), '기관을 등록했어요'); },
    async 'join-center'(f) { const v = f.code.value.trim(); await run(() => API.joinCenter(v), v.length === 8 ? '센터에 들어왔어요' : '참여 요청을 보냈어요'); },
    async 'link-elder'(f) { await run(() => API.linkElder(f.code.value, f.relation.value.trim()), '연결했어요'); },
    async hub(f) {
      const serial = f.serial.value.trim(), secret = f.secret.value.trim(), name = f.name.value.trim();
      st.modal = null;
      await run(() => API.registerHub(serial, secret, name), '본체를 등록했어요. 이제 카트리지를 붙여보세요');
    },
    async 'center-name'(f) { await run(() => API.updateCenterName(st.me.center_id, f.name.value.trim()), '저장했어요'); },
    async 'my-name'(f) { await run(() => API.updateMyName(st.me.id, f.name.value.trim()), '저장했어요'); },
    async elder(f) {
      const row = { name: f.name.value.trim(), birth_year: f.birth_year.value ? +f.birth_year.value : null, grade: f.grade.value, note: f.note.value.trim(), caregiver_id: f.caregiver_id.value || null };
      const id = st.modal.id; st.modal = null;
      await run(() => (id ? API.updateElder(id, row) : API.addElder(row)), '저장했어요');
    },
    async med(f) {
      const days = WD.map((_, i) => (f['d' + i].checked ? i : '')).join('');
      if (!days) { toast('요일을 하나 이상 골라주세요'); return; }
      if (f.end_date.value && f.end_date.value < f.start_date.value) { toast('종료일이 시작일보다 빨라요'); return; }
      const old = st.modal.id ? medById(st.modal.id) : null;
      const row = { name: f.name.value.trim(), dose: f.dose.value.trim(), time: f.time.value, days, start_date: f.start_date.value, end_date: f.end_date.value || null, note: f.note.value.trim(), form: st.modal.form || old?.form || 'pouch' };
      const { id, elderId, photoBlob } = st.modal; st.modal = null;
      await run(async () => {
        if (photoBlob) row.photo = await API.uploadPhoto(st.me.center_id, elderId || old.elder_id, photoBlob);
        return id ? API.updateMed(id, row) : API.addMed({ ...row, elder_id: elderId });
      }, '저장했어요');
    },
    async dose(f) {
      const { medId, date } = st.modal, log = logOf(medId, date);
      const status = st.modal.pick || log?.status || 'given', note = f.note.value.trim(), blob = st.modal.photoBlob;
      st.modal = null;
      await run(async () => {
        const photo = blob ? await API.uploadPhoto(st.me.center_id, medById(medId).elder_id, blob) : (log?.photo || '');
        if (log) await API.confirmDose(log.id, { status, note, photo });
        else await API.logDose({ med_id: medId, date, status, note, photo });
      }, '기록했어요');
    },
    async req(f) {
      const row = { elder_id: f.elder_id.value, kind: f.kind.value, content: f.content.value.trim() };
      const blob = st.modal.photoBlob;
      st.modal = null; st.reqTab = 'pending';
      await run(async () => {
        if (blob) row.photo = await API.uploadPhoto(elderById(row.elder_id).center_id, row.elder_id, blob);
        await API.addRequest(row);
      }, '센터에 보냈어요');
    },
  };
  function resetView() { Object.assign(st, { tab: 'today', view: null, modal: null, date: today(), month: today().slice(0, 7), recDay: null, search: '', authErr: '', logs: new Map(), months: new Set() }); reindex(); }

  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-action]');
    if (!b || !$app.contains(b)) return;
    const fn = actions[b.dataset.action];
    if (!fn) return;
    ev.preventDefault();
    try { const r = await fn(b); if (r !== false) render(); }
    catch (e) { toast(e.message); }
  });
  document.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('form[data-form]');
    if (!f) return;
    ev.preventDefault();
    const fn = forms[f.dataset.form];
    if (!fn) return;
    const auth = f.dataset.form === 'login' || f.dataset.form === 'signup';
    if (auth) { st.busy = true; st.authErr = ''; }
    try { await fn(f); }
    catch (e) { if (auth) st.authErr = e.message; else toast(e.message); }
    st.busy = false; render();
  });
  let bulkT;
  document.addEventListener('input', (ev) => {
    if (ev.target.dataset.input === 'search') { st.search = ev.target.value; render(); }
    if (ev.target.dataset.input === 'bulk' && st.modal?.type === 'bulk') { st.modal.text = ev.target.value; clearTimeout(bulkT); bulkT = setTimeout(render, 250); }
  });
  document.addEventListener('change', async (ev) => {
    const inp = ev.target.closest('[data-photo-input]');
    if (!inp || !inp.files[0] || !st.modal) return;
    try {
      const { blob, preview } = await shrink(inp.files[0]);
      st.modal.photoBlob = blob; st.modal.photoPreview = preview; st.modal.photoCleared = false;
      paintPhotoField(inp.closest('.photo-field'));
    } catch (e) { toast(e.message); }
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && st.modal) { st.modal = null; render(); } });

  // 다른 직원이 기록한 것도 보이게: 화면이 켜져 있으면 20초마다, 다시 볼 때마다 새로 불러옴
  setInterval(() => { if (st.me && !st.modal && document.visibilityState === 'visible') refresh(true); }, 20000);
  setInterval(checkDue, 30000);
  document.addEventListener('visibilitychange', () => { if (st.me && document.visibilityState === 'visible') refresh(true); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  (async () => { await refresh(true); st.booting = false; render(); })();
})();
