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
  const fmtDate = (s) => { const d = parse(s); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} (${WD[d.getDay()]})`; };
  const fmtTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtAgo = (iso) => {
    const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '1분 이내'; if (m < 60) return `${m}분 전`; if (m < 1440) return `${Math.floor(m / 60)}시간 전`;
    const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const slotName = (t) => (t < '11:00' ? '오전' : t < '14:00' ? '중식' : t < '17:00' ? '오후' : '석식');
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
  const slotOf = (h, n) => mods().find((x) => x.hub_id === h.id && x.slot === n);
  const slotLabel = (x) => (x && hubById(x.hub_id) ? `${esc(hubById(x.hub_id).name)} 슬롯 ${pad(x.slot)}` : '');
  const slotUid = (h, n) => `${h.serial}-${pad(n)}`;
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
    catch (e) { toast(e.message === 'DUP' ? '다른 직원이 먼저 기록한 항목입니다. 최신 상태로 갱신했습니다.' : e.message); }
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
    box: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M3.5 15h17M9.2 4v16M14.8 4v16"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  };
  const STATUS = {
    dispensed: ['확인 대기', 'mid'], given: ['복용 완료', 'ok'], partial: ['부분 복용', 'mid'], refused: ['복용 거부', 'bad'], held: ['투약 보류', 'none'], late: ['투약 지연', 'bad'], todo: ['투약 예정', 'none'], missed: ['미기록', 'bad'],
  };
  // 제형: 약포지만 디스펜서로 배출, 나머지는 앱 기록으로 관리
  const FORM = { pouch: '약포지', liquid: '내용액제', bottle: '정제·캡슐', etc: '외용·기타' };
  const FORM_HINT = { pouch: '조제 약포 · 디스펜서 배출', liquid: '시럽 · 현탁액', bottle: '병 포장 정제', etc: '연고 · 패치 · 흡입제' };
  const formTag = (m) => `<span class="ftag f-${m.form || 'pouch'}">${FORM[m.form || 'pouch']}</span>`;
  const camIcon = '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const photoBtn = (path, label = '사진') => (path ? `<button type="button" class="photo-chip" data-action="photo-view" data-path="${esc(path)}">${camIcon}${label}</button>` : '');
  const byWho = (log) => `확인자 ${esc(log.given_by_name || '-')} (${fmtTime(log.given_at)})`;
  const outAt = (log) => (log?.dispensed_at ? `배출 ${fmtTime(log.dispensed_at)}` : '');
  const careWord = (c) => (c?.kind === 'visit' ? '방문' : '기관');
  const KIND_C = { day: '주야간보호', visit: '방문요양' };
  const KIND = { change: '용량·용법 변경', add: '신규 처방', stop: '투약 중단', etc: '기타' };
  const REQ = { pending: ['접수', 'mid'], done: ['반영 완료', 'ok'], rejected: ['반려', 'none'] };
  const av = (name, cls = '') => `<span class="av ${cls}">${esc((name || '?').slice(0, 1))}</span>`;
  const pill = (s, map = STATUS) => `<span class="st ${map[s][1]}">${map[s][0]}</span>`;
  const staffName = (id) => D().profiles.find((p) => p.id === id)?.name || '';
  const kpi = (label, val, cls = '', unit = '') => `<div class="kpi ${cls}"><span>${label}</span><b>${val}${unit ? `<small>${unit}</small>` : ''}</b></div>`;
  const panel = (title, body, { right = '', cls = '' } = {}) => `<section class="panel ${cls}">${title ? `<div class="panel-h"><h3>${title}</h3>${right}</div>` : ''}${body}</section>`;

  // =========================================================
  //  화면: 로그인
  // =========================================================
  function viewAuth() {
    const signup = st.authMode === 'signup', center = st.authRole === 'center';
    return `<div class="auth-wrap"><aside class="auth-intro">
      <div class="intro-top"><span class="intro-mark">${I.pill}</span><b>복약메이트</b></div>
      <div><p class="intro-big">장기요양기관<br>투약 관리 시스템</p>
      <ul class="intro-list"><li>처방 등록 · 투약 일정 관리</li><li>30슬롯 디스펜서 자동 배출 연동</li><li>투약 확인자 · 확인 시각 기록</li><li>보호자 투약 이력 · 월간 복약 리포트 제공</li></ul></div>
      <p class="intro-foot">주야간보호 · 방문요양 기관용</p>
    </aside><div class="auth">
      <div class="logo">${I.pill}</div>
      <h1 class="auth-title">복약메이트</h1>
      <p class="auth-sub">${signup ? '계정 생성' : '로그인'}</p>
      <div class="seg role-seg">
        <button class="${center ? 'on' : ''}" data-action="auth-role" data-role="center">기관 직원</button>
        <button class="${!center ? 'on' : ''}" data-action="auth-role" data-role="guardian">보호자</button>
      </div>
      <form class="auth-form" data-form="${signup ? 'signup' : 'login'}">
        <label class="field"><span>아이디</span><input name="username" placeholder="영문 소문자·숫자 4~16자" autocomplete="username" autocapitalize="off" required></label>
        <label class="field"><span>비밀번호</span><input name="password" type="password" placeholder="6자 이상" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="6"></label>
        ${signup ? `<label class="field"><span>성명</span><input name="name" placeholder="${center ? '예: 김요양' : '예: 박보호'}" maxlength="20" required></label>` : ''}
        ${st.authErr ? `<p class="error">${esc(st.authErr)}</p>` : ''}
        <button class="btn primary big" ${st.busy ? 'disabled' : ''}>${signup ? '계정 생성' : '로그인'}</button>
      </form>
      <button class="link" data-action="auth-mode">${signup ? '기존 계정으로 로그인' : '신규 계정 생성'}</button>
      ${API.mode === 'demo' ? `<div class="demo-box">
        <div><b>체험 모드</b> · 데이터는 현재 브라우저에만 저장됩니다</div>
        <div class="row gap">
          <button class="btn sm outline" data-action="demo-login" data-u="demo_center">기관 직원 체험</button>
          <button class="btn sm outline" data-action="demo-login" data-u="demo_family">보호자 체험</button>
        </div>
        <button class="link small" data-action="demo-reset">체험 데이터 초기화</button>
      </div>` : ''}
    </div></div>`;
  }

  // =========================================================
  //  화면: 기관 연결 전 (기관 등록 / 참여 / 승인 대기)
  // =========================================================
  function viewCenterSetup() {
    const c = myCenter();
    if (st.me.center_id && !st.me.approved) {
      return `<div class="auth">
        <h1 class="auth-title sm">승인 대기</h1>
        <p class="auth-sub">${esc(c?.name || '기관')} 관리자 승인 후 이용할 수 있습니다</p>
        <button class="btn primary big w340" data-action="refresh">승인 상태 확인</button>
        <button class="link" data-action="cancel-join">참여 요청 취소</button>
        <button class="link" data-action="logout">로그아웃</button>
      </div>`;
    }
    return `<div class="auth setup">
      <h1 class="auth-title sm">소속 기관 연결</h1>
      <p class="auth-sub">${esc(st.me.name)} · 신규 기관은 등록, 기존 기관은 코드로 참여합니다</p>
      <div class="setup-grid">
      <form class="panel pad" data-form="create-center">
        <div class="panel-h"><h3>신규 기관 등록 (관리자)</h3></div>
        <div class="seg kind-seg"><label><input type="radio" name="kind" value="day" checked><span>주야간보호</span></label><label><input type="radio" name="kind" value="visit"><span>방문요양</span></label></div>
        <label class="field"><span>기관명</span><input name="name" placeholder="예: 햇살 주야간보호센터" maxlength="40" required></label>
        <label class="field"><span>장기요양기관 기호 (11자리)</span><input name="org_no" inputmode="numeric" maxlength="11" pattern="[0-9]{11}" title="숫자 11자리" required></label>
        <label class="field"><span>가입 승인 코드</span><input name="key" autocapitalize="characters" maxlength="20" required></label>
        <p class="hint">가입 승인 코드는 서비스 계약 기관에 발급됩니다</p>
        <button class="btn primary full">기관 등록</button>
      </form>
      <form class="panel pad" data-form="join-center">
        <div class="panel-h"><h3>기존 기관 참여 (직원)</h3></div>
        <label class="field"><span>직원 초대 코드(8자리) 또는 기관 코드(6자리)</span><input name="code" maxlength="8" autocapitalize="characters" required></label>
        <p class="hint">초대 코드: 즉시 승인 · 기관 코드: 관리자 승인 후 이용</p>
        <button class="btn outline full">참여 요청</button>
      </form>
      </div>
      <button class="link" data-action="logout">로그아웃</button>
    </div>`;
  }

  // =========================================================
  //  화면: 보호자 연결 전
  // =========================================================
  function viewGuardianSetup() {
    return `<div class="auth">
      <h1 class="auth-title sm">수급자 연결</h1>
      <p class="auth-sub">기관에서 발급한 8자리 연동 코드를 입력하면 투약 이력을 조회할 수 있습니다</p>
      ${linkForm()}
      <button class="link" data-action="logout">로그아웃</button>
    </div>`;
  }
  const linkForm = () => `<form class="panel pad w340" data-form="link-elder">
      <label class="field"><span>연동 코드</span><input name="code" placeholder="8자리" maxlength="8" autocapitalize="characters" required></label>
      <label class="field"><span>수급자와의 관계</span><input name="relation" placeholder="예: 자녀, 배우자" maxlength="10"></label>
      <button class="btn primary full">연결</button>
    </form>`;

  // =========================================================
  //  공통 틀
  // =========================================================
  function topbar(title, { back, right = '', sub = '' } = {}) {
    return `<header class="topbar">
      ${back ? `<button class="icon-btn" data-action="back" aria-label="뒤로">${I.back}</button>` : ''}
      <div class="tb-title">${sub ? `<div class="crumb">${sub}</div>` : ''}<h1>${esc(title)}</h1></div>
      <div class="tb-right">${right}</div>
    </header>`;
  }
  function tabbar(tabs) {
    const place = st.me.role === 'center' ? myCenter()?.name : '보호자';
    return `<nav class="tabbar" style="--n:${tabs.length}"><div class="brand"><span class="brand-mark">${I.pill}</span><div><div class="brand-name">복약메이트</div><div class="brand-sub">${esc(place || '')}</div></div></div>${tabs.map(([k, label, icon, badge, short]) =>
      `<button class="${st.tab === k && !st.view ? 'on' : ''}" data-action="tab" data-tab="${k}">${icon}${badge ? `<span class="badge">${badge}</span>` : ''}<span class="l-long">${label}</span><span class="l-short">${short || label}</span></button>`).join('')}<div class="side-me"><b>${esc(st.me.name)}</b><span>${st.me.role === 'center' ? (st.me.is_admin ? '기관 관리자' : '기관 직원') : '보호자'}</span><button class="link small" data-action="logout">로그아웃</button></div></nav>`;
  }
  const demoBar = () => (API.mode === 'demo' ? '<div class="demo-bar">체험 모드 · 데이터는 현재 브라우저에만 저장됩니다</div>' : '');
  const dateNav = (d, t) => `<div class="date-nav">
        <button class="icon-btn sm" data-action="day" data-n="-1" aria-label="전일">‹</button>
        <b>${fmtDate(d)}</b>
        <button class="icon-btn sm" data-action="day" data-n="1" aria-label="익일">›</button>
        ${d !== t ? '<button class="btn sm outline" data-action="day" data-n="0">오늘</button>' : ''}
      </div>`;

  // =========================================================
  //  기관 화면
  // =========================================================
  function viewCenter() {
    const pend = D().requests.filter((r) => r.status === 'pending').length;
    let body;
    if (st.view?.type === 'elder') body = centerElder(st.view.id);
    else if (st.view?.type === 'record') body = recordView(st.view.id, true);
    else if (st.view?.type === 'report') body = reportView(st.view.id, true);
    else body = ({ today: centerToday, elders: centerElders, device: devicesView, records: centerRecords, requests: requestsView, settings: centerSettings }[st.tab] || centerToday)();
    return demoBar() + body + tabbar([
      ['today', '투약 현황', I.today, waitCount() || '', '투약'], ['elders', '수급자 관리', I.people, '', '수급자'], ['device', '디스펜서', I.box, '', '디스펜서'],
      ['records', '복약 리포트', I.chart, '', '리포트'], ['requests', '처방 변경 요청', I.chat, pend, '요청'], ['settings', '기관 설정', I.gear, '', '설정'],
    ]);
  }

  const waitCount = () => { const t = today(); return [...st.logs.values()].filter((l) => l.date === t && l.status === 'dispensed').length; };
  const DOSE_HEAD = '<div class="dose dose-h"><span>수급자</span><span>처방 약품</span><span>상태</span><span>확인 기록</span><span></span></div>';
  function centerToday() {
    const d = st.date, t = today();
    const mineIds = new Set(D().elders.filter((e) => e.caregiver_id === st.me.id).map((e) => e.id));
    const scope = st.scope || (myCenter()?.kind === 'visit' && mineIds.size ? 'mine' : 'all');
    const items = dueOn(d).filter((m) => scope === 'all' || mineIds.has(m.elder_id)).map((m) => ({ m, e: elderById(m.elder_id), ...stateOf(m, d) }));
    const n = (f) => items.filter(f).length;
    const done = n((x) => x.log && x.s !== 'dispensed'), late = n((x) => x.s === 'late' || x.s === 'missed'), waiting = n((x) => x.s === 'dispensed');
    const bad = n((x) => x.s === 'refused' || x.s === 'partial');
    const shown = (st.filter === 'left' ? items.filter((x) => !x.log) : items).filter((x) => x.s !== 'dispensed');
    const groups = new Map();
    shown.forEach((x) => { if (!groups.has(x.m.time)) groups.set(x.m.time, []); groups.get(x.m.time).push(x); });
    const c = myCenter();
    const pct = items.length ? Math.round((done / items.length) * 100) : 0;
    return `${topbar(d === t ? '투약 현황' : '투약 기록 조회', { sub: `${esc(c?.name || '')} · ${KIND_C[c?.kind || 'day']}`, right: `<button class="btn sm outline" data-action="refresh">${I.refresh}새로고침</button>` })}
    <main class="page">
      <div class="toolbar">
        ${dateNav(d, t)}
        <span class="grow"></span>
        ${mineIds.size ? `<div class="seg box"><button class="${scope === 'mine' ? 'on' : ''}" data-action="scope" data-s="mine">담당 수급자</button><button class="${scope === 'all' ? 'on' : ''}" data-action="scope" data-s="all">전체</button></div>` : ''}
        <div class="seg box"><button class="${st.filter === 'all' ? 'on' : ''}" data-action="filter" data-f="all">전체 항목</button><button class="${st.filter === 'left' ? 'on' : ''}" data-action="filter" data-f="left">미투약만</button></div>
      </div>
      <div class="kpis">
        ${kpi('투약 예정', items.length, '', '건')}
        ${kpi('투약 완료', done, 'ok', '건')}
        ${kpi('미투약', items.length - done, '', '건')}
        ${kpi('확인 대기', waiting, waiting ? 'mid' : '', '건')}
        ${kpi(d < t ? '미기록' : '투약 지연', late, late ? 'bad' : '', '건')}
        ${kpi('진행률', pct, '', '%')}
      </div>
      ${late ? `<div class="alert">${d < t ? '미기록' : '투약 지연'} ${late}건 · ${d < t ? '해당 일자 투약 기록이 누락되었습니다' : '예정 시각 30분 경과 후 미투약 상태입니다'}</div>` : ''}
      ${bad ? `<div class="alert info">복용 거부·부분 복용 ${bad}건 · 사유가 보호자에게 공유됩니다</div>` : ''}
      ${waiting ? `<section class="panel confirm-box">
        <div class="panel-h"><h3>투약 확인 대기 ${waiting}건</h3><span class="ph-note">디스펜서 배출 완료 · 복용 확인 후 [투약 확인]을 누르십시오. 확인자 성명과 시각이 기록됩니다</span></div>
        ${DOSE_HEAD}${items.filter((x) => x.s === 'dispensed').map((x) => doseRow(x, d)).join('')}
      </section>` : ''}
      ${!items.length ? '<div class="panel empty">해당 일자 투약 일정이 없습니다</div>' : !shown.length && !waiting ? '<div class="panel empty">미투약 항목이 없습니다</div>' : ''}
      ${[...groups].map(([time, list]) => {
        const all = items.filter((x) => x.m.time === time);
        return `<section class="panel slot">
          <div class="panel-h"><h3><span class="tnum">${time}</span> ${slotName(time)} 투약</h3><span class="cnt">완료 ${all.filter((x) => x.log && x.s !== 'dispensed').length} / ${all.length}</span></div>
          ${DOSE_HEAD}${list.map((x) => doseRow(x, d)).join('')}
        </section>`;
      }).join('')}
    </main>`;
  }
  function doseRow({ m, e, s, log }, d) {
    const canAct = d <= today();
    const logTxt = s === 'dispensed' ? `${outAt(log)} · 디스펜서`
      : log ? `${byWho(log)}${log.dispensed_at ? ' · ' + outAt(log) : ''}${log.note ? ' · ' + esc(log.note) : ''}${log.photo ? ' · 사진 첨부' : ''}` : '';
    return `<div class="dose s-${s}">
      <button class="d-el" data-action="open-elder" data-id="${e.id}"><b>${esc(e.name)}</b><small>${esc(e.grade)}</small></button>
      <div class="d-med">${formTag(m)} <span>${esc(m.name)}</span><small>${esc(m.dose)}${m.note ? ' · ' + esc(m.note) : ''}</small></div>
      <div class="d-st">${pill(s)}</div>
      <div class="d-log">${logTxt}</div>
      <div class="d-act">${s === 'dispensed' && canAct ? `<button class="btn sm primary" data-action="give" data-med="${m.id}">투약 확인</button><button class="btn sm outline" data-action="dose-more" data-med="${m.id}">상세</button>`
        : log ? `<button class="btn sm outline" data-action="dose-more" data-med="${m.id}">수정</button>`
        : canAct ? `<button class="btn sm primary" data-action="give" data-med="${m.id}">투약 확인</button><button class="btn sm outline" data-action="dose-more" data-med="${m.id}">상세</button>`
        : '<span class="muted small">예정</span>'}</div>
    </div>`;
  }

  function centerElders() {
    const q = st.search.trim();
    const list = D().elders.filter((e) => !q || e.name.includes(q));
    const t = today();
    const row = (e) => {
      const due = dueOn(t, e.id), done = due.filter((m) => { const l = logOf(m.id, t); return l && l.status !== 'dispensed'; }).length;
      const g = D().links.filter((l) => l.elder_id === e.id).length, x = modOfElder(e.id);
      return `<tr class="click ${e.active ? '' : 'dim'}" data-action="open-elder" data-id="${e.id}">
        <td><b>${esc(e.name)}</b></td><td>${esc(e.grade) || '-'}</td><td class="hide-m">${e.birth_year || '-'}</td>
        <td class="hide-m">${esc(staffName(e.caregiver_id)) || '-'}</td>
        <td class="num">${D().meds.filter((m) => m.elder_id === e.id && m.active).length}</td>
        <td class="num">${e.active ? (due.length ? `<span class="${done === due.length ? 'ok-t' : ''}">${done} / ${due.length}</span>` : '-') : '이용 종료'}</td>
        <td class="num hide-m">${g}</td><td class="hide-m">${x ? `${x.slot}번` : '-'}</td>
      </tr>`;
    };
    const head = '<thead><tr><th>성명</th><th>장기요양등급</th><th class="hide-m">출생연도</th><th class="hide-m">담당 요양보호사</th><th class="num">처방</th><th class="num">금일 투약</th><th class="num hide-m">보호자</th><th class="hide-m">슬롯</th></tr></thead>';
    const act = list.filter((e) => e.active), off = list.filter((e) => !e.active);
    return `${topbar('수급자 관리', { sub: `이용 중 ${D().elders.filter((e) => e.active).length}명`, right: `<button class="btn sm outline" data-action="bulk-form">일괄 등록 (엑셀)</button><button class="btn sm primary" data-action="elder-form">수급자 등록</button>` })}
    <main class="page">
      <div class="toolbar"><input class="search" id="search" placeholder="성명 검색" value="${esc(st.search)}" data-input="search"></div>
      ${panel('', `<div class="tbl"><table class="dt">${head}<tbody>${act.map(row).join('') || '<tr><td colspan="8" class="empty">등록된 수급자가 없습니다</td></tr>'}</tbody></table></div>`)}
      ${off.length ? panel(`이용 종료 ${off.length}명`, `<div class="tbl"><table class="dt">${head}<tbody>${off.map(row).join('')}</tbody></table></div>`) : ''}
    </main>`;
  }

  function centerElder(id) {
    const e = elderById(id);
    if (!e) { st.view = null; return centerElders(); }
    const meds = D().meds.filter((m) => m.elder_id === id);
    const links = D().links.filter((l) => l.elder_id === id);
    const s = stats(id, addDays(today(), -29), today());
    const medRow = (m) => `<tr class="click" data-action="med-form" data-elder="${id}" data-id="${m.id}">
        <td class="tnum">${m.time}</td><td><b>${esc(m.name)}</b>${m.photo ? ' <span class="tag">처방 사진</span>' : ''}</td><td>${esc(m.dose) || '-'}</td><td>${formTag(m)}</td>
        <td>${daysLabel(m.days)}</td><td class="hide-m tnum">${m.start_date.slice(5).replace('-', '.')}~${m.end_date ? m.end_date.slice(5).replace('-', '.') : ''}</td><td class="hide-m">${esc(m.note) || '-'}</td></tr>`;
    const medHead = '<thead><tr><th>투약 시각</th><th>약품명</th><th>용량</th><th>제형</th><th>요일</th><th class="hide-m">기간</th><th class="hide-m">특이사항</th></tr></thead>';
    const x = modOfElder(id);
    return `${topbar(e.name, { back: true, sub: '수급자 상세', right: `<button class="btn sm outline" data-action="elder-form" data-id="${id}">기본정보 수정</button>` })}
    <main class="page">
      <div class="cols">
        <div class="col-main">
          ${panel('기본정보', `<dl class="kv">
            <dt>성명</dt><dd>${esc(e.name)}${e.active ? '' : ' <span class="tag">이용 종료</span>'}</dd>
            <dt>장기요양등급</dt><dd>${esc(e.grade) || '-'}</dd>
            <dt>출생연도</dt><dd>${e.birth_year || '-'}</dd>
            <dt>담당 요양보호사</dt><dd>${esc(staffName(e.caregiver_id)) || '-'}</dd>
            <dt>투약 특이사항</dt><dd>${esc(e.note) || '-'}</dd></dl>`)}
          ${panel(`처방 내역 (${careWord(myCenter())} 투약분)`, `<div class="tbl"><table class="dt">${medHead}<tbody>${meds.filter((m) => m.active).map(medRow).join('') || '<tr><td colspan="7" class="empty">등록된 처방이 없습니다</td></tr>'}</tbody></table></div>`,
            { right: `<button class="btn sm primary" data-action="med-form" data-elder="${id}">처방 등록</button>` })}
          ${meds.some((m) => !m.active) ? panel('중단 처방', `<div class="tbl"><table class="dt dim">${medHead}<tbody>${meds.filter((m) => !m.active).map(medRow).join('')}</tbody></table></div>`) : ''}
        </div>
        <div class="col-side">
          ${panel('복약 순응도 (최근 30일)', `<div class="kpis two">${kpi('순응도', s.rate ?? '-', (s.rate ?? 100) < 80 ? 'bad' : '', '%')}${kpi('미기록', s.missed, s.missed ? 'bad' : '', '건')}</div>
            <table class="dt mini"><tr><th>복용 완료</th><td class="num">${s.given}</td><th>부분 복용</th><td class="num">${s.partial}</td></tr><tr><th>복용 거부</th><td class="num">${s.refused}</td><th>투약 보류</th><td class="num">${s.held}</td></tr></table>
            <div class="btn-row"><button class="btn sm outline" data-action="open-record" data-id="${id}">투약 이력</button><button class="btn sm outline" data-action="open-report" data-id="${id}">월간 복약 리포트</button></div>`)}
          ${panel('디스펜서 슬롯', x ? `<dl class="kv"><dt>배정</dt><dd>${slotLabel(x)}</dd><dt>대상</dt><dd>약포지 처방</dd></dl><div class="btn-row"><button class="btn sm outline" data-action="tab" data-tab="device">디스펜서 화면</button></div>`
            : `<p class="sub wrap">배정된 슬롯이 없습니다. 디스펜서 화면에서 빈 슬롯을 선택하여 배정하십시오.</p><div class="btn-row"><button class="btn sm outline" data-action="tab" data-tab="device">슬롯 배정</button></div>`)}
          ${panel('보호자 연동', `<div class="code-box"><div><div class="label">연동 코드</div><div class="code">${esc(e.invite_code)}</div></div>
              <div class="col"><button class="btn sm outline" data-action="copy" data-text="${esc(e.invite_code)}">복사</button><button class="btn sm outline" data-action="new-code" data-id="${id}">재발급</button></div></div>
            <button class="btn outline full" data-action="copy-guide" data-id="${id}">보호자 안내문 복사</button>
            <div class="tbl"><table class="dt"><tbody>${links.map((l) => `<tr><td><b>${esc(l.guardian_name)}</b></td><td>${esc(l.relation || '보호자')}</td><td class="num"><button class="btn sm danger-ghost" data-action="unlink" data-g="${l.guardian_id}" data-e="${id}">연동 해제</button></td></tr>`).join('') || '<tr><td class="empty">연동된 보호자가 없습니다</td></tr>'}</tbody></table></div>`)}
        </div>
      </div>
    </main>`;
  }

  function centerRecords() {
    const ym = st.month, from = `${ym}-01`, to = monthEnd(ym);
    const elders = D().elders.filter((e) => e.active);
    const rows = elders.map((e) => ({ e, s: stats(e.id, from, to) }));
    const tot = rows.reduce((a, { s }) => ({ g: a.g + s.given, b: a.b + s.due - s.held, r: a.r + s.refused, p: a.p + s.partial, m: a.m + s.missed }), { g: 0, b: 0, r: 0, p: 0, m: 0 });
    return `${topbar('복약 리포트', { sub: '수급자별 월간 투약 실적 · 보호자 무료 제공', right: monthNav() })}
    <main class="page">
      <div class="kpis">
        ${kpi('기관 복약 순응도', tot.b ? Math.round((tot.g / tot.b) * 100) : '-', '', '%')}
        ${kpi('복용 완료', tot.g, 'ok', '건')}
        ${kpi('부분 복용', tot.p, tot.p ? 'mid' : '', '건')}
        ${kpi('복용 거부', tot.r, tot.r ? 'bad' : '', '건')}
        ${kpi('미기록', tot.m, tot.m ? 'bad' : '', '건')}
      </div>
      ${panel(`${fmtMonth(ym)} 수급자별 실적`, `<div class="tbl"><table class="dt">
        <thead><tr><th>성명</th><th>복약 순응도</th><th class="num hide-m">복용 완료</th><th class="num hide-m">부분 복용</th><th class="num hide-m">복용 거부</th><th class="num hide-m">투약 보류</th><th class="num">미기록</th><th></th></tr></thead>
        <tbody>${rows.map(({ e, s }) => `<tr class="click" data-action="open-report" data-id="${e.id}">
          <td><b>${esc(e.name)}</b></td>
          <td><div class="rate"><div class="bar"><div style="width:${s.rate ?? 0}%" class="${(s.rate ?? 100) < 80 ? 'warn' : ''}"></div></div><b class="tnum">${s.rate ?? '-'}%</b></div></td>
          <td class="num hide-m">${s.given}</td><td class="num hide-m">${s.partial}</td><td class="num hide-m">${s.refused}</td><td class="num hide-m">${s.held}</td><td class="num ${s.missed ? 'bad-t' : ''}">${s.missed}</td>
          <td class="num"><span class="link small">리포트 ›</span></td></tr>`).join('') || '<tr><td colspan="8" class="empty">수급자가 없습니다</td></tr>'}</tbody></table></div>`)}
      <p class="hint">복약 순응도 = 복용 완료 ÷ (투약 예정 − 투약 보류) × 100. 동일 기록이 보호자 앱에 공유됩니다.</p>
    </main>`;
  }
  const monthNav = () => `<div class="date-nav">
      <button class="icon-btn sm" data-action="month" data-n="-1" aria-label="이전 달">‹</button><b>${fmtMonth(st.month)}</b>
      <button class="icon-btn sm" data-action="month" data-n="1" aria-label="다음 달" ${st.month >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>`;

  // 수급자 1인 월별 투약 이력 (기관·보호자 공용)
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
    const dayRows = sel ? dueOn(sel, id).map((m) => {
      const x = stateOf(m, sel);
      return `<tr><td class="tnum">${m.time}</td><td><b>${esc(m.name)}</b> <span class="muted small">${esc(m.dose)}</span></td><td>${pill(x.s)}</td>
        <td class="small">${x.s === 'dispensed' ? `${outAt(x.log)} · 확인 전` : x.log ? `${byWho(x.log)}${x.log.dispensed_at ? ' · ' + outAt(x.log) : ''}${x.log.note ? ' · ' + esc(x.log.note) : ''}` : ''}${x.log?.photo ? ' ' + photoBtn(x.log.photo, '사진') : ''}</td></tr>`;
    }).join('') : '';
    return `${withTop ? topbar(`${e.name} 투약 이력`, { back: true, sub: '수급자 투약 이력', right: monthNav() }) : ''}
    <main class="page">
      ${withTop ? '' : `<div class="toolbar">${monthNav()}</div>`}
      <div class="kpis">
        ${kpi('복약 순응도', s.rate ?? '-', '', '%')}${kpi('복용 완료', s.given, 'ok', '건')}${kpi('부분 복용', s.partial, '', '건')}${kpi('복용 거부', s.refused, s.refused ? 'bad' : '', '건')}${kpi('투약 보류', s.held, '', '건')}${kpi('미기록', s.missed, s.missed ? 'bad' : '', '건')}
      </div>
      <div class="cols">
        <div class="col-main">${panel(`${fmtMonth(ym)} 투약 달력`, `${cells}
          <div class="legend"><span class="ok">전량 복용</span><span class="mid">일부 미복용</span><span class="bad">미복용·미기록</span><span class="held">보류</span></div>`, { right: `<button class="btn sm outline" data-action="open-report" data-id="${id}">월간 리포트</button>` })}</div>
        <div class="col-side">${sel && st.me.role === 'guardian' ? `<h3 class="g-h">${fmtDate(sel)}</h3><div class="g-list">${dueOn(sel, id).map((m) => gItem(m, stateOf(m, sel), sel)).join('') || '<div class="g-empty">투약 일정 없음</div>'}</div>` : sel ? panel(fmtDate(sel), `<div class="tbl"><table class="dt"><thead><tr><th>시각</th><th>약품</th><th>결과</th><th>확인 기록</th></tr></thead><tbody>${dayRows || '<tr><td colspan="4" class="empty">투약 일정 없음</td></tr>'}</tbody></table></div>`) : panel('일자 선택', '<p class="sub wrap">달력에서 일자를 선택하십시오</p>')}</div>
      </div>
    </main>`;
  }

  // ---------- 월간 복약 리포트 (무료, 인쇄·PDF) ----------
  function reportView(id, withTop) {
    const e = elderById(id);
    if (!e) return '';
    const c = D().centers.find((x) => x.id === e.center_id);
    const ym = st.month, from = `${ym}-01`, to = monthEnd(ym), t = today();
    const s = stats(id, from, to);
    const end = to < t ? to : t;
    const rows = [];
    for (let d = from; d <= end; d = addDays(d, 1)) {
      for (const m of dueOn(d, id)) {
        const x = stateOf(m, d);
        if (x.s === 'todo') continue;
        rows.push({ d, m, ...x });
      }
    }
    const meds = D().meds.filter((m) => m.elder_id === id && m.start_date <= to && (!m.end_date || m.end_date >= from) && (m.active || rows.some((r) => r.m.id === m.id)));
    const issues = rows.filter((r) => r.s !== 'given' && !(r.s === 'dispensed' && r.d === t) && r.s !== 'late');
    const res = (r) => (r.s === 'dispensed' ? (r.d === t ? '확인 대기' : '미확인') : r.s === 'late' ? '기록 전' : STATUS[r.s][0]);
    const cls = (r) => (r.s === 'given' ? 'ok' : r.s === 'partial' || r.s === 'held' || (r.s === 'dispensed' && r.d === t) || r.s === 'late' ? 'mid' : 'bad');
    let lastD = '';
    const day = (d) => { const x = parse(d); return `${pad(x.getMonth() + 1)}.${pad(x.getDate())} (${WD[x.getDay()]})`; };
    return `${withTop ? topbar(`${e.name} 월간 복약 리포트`, { back: true, sub: '복약 리포트', right: `${monthNav()}<button class="btn sm primary" data-action="print">인쇄 · PDF 저장</button>` }) : ''}
    <main class="page report-page">
      ${withTop ? '' : `<div class="toolbar no-print">${monthNav()}<span class="grow"></span><button class="btn sm primary" data-action="print">인쇄 · PDF 저장</button></div>`}
      <article class="report">
        <header class="rp-head">
          <div class="grow"><div class="rp-kicker">월간 복약 리포트</div>
            <h2>${esc(e.name)} · ${fmtMonth(ym)}</h2>
            <div class="sub">${esc(c?.name || '')}${e.grade ? ' · ' + esc(e.grade) : ''}${e.birth_year ? ' · ' + e.birth_year + '년생' : ''}</div></div>
          <div class="rp-issued">발행일 ${t.replaceAll('-', '.')}<br>집계 기간 ${from.slice(5).replace('-', '.')}~${end.slice(5).replace('-', '.')}</div>
        </header>
        <section class="rp-sum">
          <div class="rp-rate"><span>복약 순응도</span><b>${s.rate ?? '-'}<small>%</small></b></div>
          <div class="rp-cnt"><div><span>복용 완료</span><b>${s.given}</b></div><div><span>부분 복용</span><b>${s.partial}</b></div><div><span>복용 거부</span><b>${s.refused}</b></div><div><span>투약 보류</span><b>${s.held}</b></div><div><span>미기록</span><b>${s.missed}</b></div></div>
        </section>
        <h3 class="rp-h">1. 처방 내역 (${careWord(c)} 투약분)</h3>
        <table class="rp-table"><thead><tr><th>투약 시각</th><th>약품명 · 용량</th><th>제형</th><th>요일</th><th>특이사항</th></tr></thead><tbody>
          ${meds.map((m) => `<tr><td>${m.time}</td><td>${esc(m.name)} ${esc(m.dose)}${m.active ? '' : ' (중단)'}</td><td>${FORM[m.form || 'pouch']}</td><td>${daysLabel(m.days)}</td><td>${esc(m.note)}</td></tr>`).join('') || '<tr><td colspan="5">등록된 처방 없음</td></tr>'}
        </tbody></table>
        <h3 class="rp-h">2. 특이 기록 ${issues.length}건</h3>
        ${issues.length ? `<table class="rp-table"><thead><tr><th>일자</th><th>시각</th><th>약품</th><th>결과</th><th>사유</th><th>확인자</th></tr></thead><tbody>${issues.map((r) => `<tr><td>${day(r.d)}</td><td>${r.m.time}</td><td>${esc(r.m.name)}</td><td class="rp-${cls(r)}">${res(r)}</td><td>${esc(r.log?.note || '')}</td><td>${r.log && r.s !== 'dispensed' ? esc(r.log.given_by_name) : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="rp-none">해당 기간 복용 거부 · 부분 복용 · 미기록 없음</p>'}
        <h3 class="rp-h">3. 일자별 투약 기록</h3>
        <table class="rp-table daily"><thead><tr><th>일자</th><th>시각</th><th>약품</th><th>결과</th><th>확인자 (시각)</th><th>배출 시각</th></tr></thead><tbody>
          ${rows.map((r) => { const first = r.d !== lastD; lastD = r.d; return `<tr class="${first ? 'new-day' : ''}"><td>${first ? day(r.d) : ''}</td><td>${r.m.time}</td><td>${esc(r.m.name)}</td><td class="rp-${cls(r)}">${res(r)}</td><td>${r.log && r.s !== 'dispensed' ? `${esc(r.log.given_by_name)} (${fmtTime(r.log.given_at)})` : ''}</td><td>${r.log?.dispensed_at ? fmtTime(r.log.dispensed_at) : ''}</td></tr>`; }).join('') || '<tr><td colspan="6">해당 기간 기록 없음</td></tr>'}
        </tbody></table>
        <footer class="rp-foot">· 복용 완료는 투약 직원이 수급자의 복용을 직접 확인한 후 입력하며, 확인자 성명과 입력 시각이 함께 기록됩니다.<br>· 배출 시각은 디스펜서가 자동 기록합니다.<br>· 복약 순응도 = 복용 완료 ÷ (투약 예정 − 투약 보류) × 100<br>복약메이트 · ${esc(c?.name || '')}</footer>
      </article>
    </main>`;
  }

  function requestsView() {
    const guardian = st.me.role === 'guardian';
    const all = D().requests.filter((r) => !guardian || r.guardian_id === st.me.id);
    const list = all.filter((r) => (st.reqTab === 'pending' ? r.status === 'pending' : r.status !== 'pending'));
    return `${topbar('처방 변경 요청', { sub: guardian ? '처방 변경 사항을 기관에 전달' : '보호자 접수 건 · 확인 후 처방 내역 반영', right: guardian ? `<button class="btn sm primary" data-action="req-form">요청 작성</button>` : '' })}
    <main class="page">
      <div class="toolbar"><div class="seg box">
        <button class="${st.reqTab === 'pending' ? 'on' : ''}" data-action="req-tab" data-t="pending">접수 ${all.filter((r) => r.status === 'pending').length}</button>
        <button class="${st.reqTab === 'done' ? 'on' : ''}" data-action="req-tab" data-t="done">처리 완료</button>
      </div></div>
      <div class="req-grid">${list.map((r) => {
        const e = elderById(r.elder_id), rel = D().links.find((l) => l.guardian_id === r.guardian_id && l.elder_id === r.elder_id)?.relation;
        return `<section class="panel req">
          <div class="panel-h"><h3>${esc(e?.name || '')} · ${KIND[r.kind]}</h3>${pill(r.status, REQ)}</div>
          <dl class="kv"><dt>요청자</dt><dd>${esc(r.guardian_name)}${rel ? ` (${esc(rel)})` : ''}</dd><dt>접수</dt><dd>${fmtAgo(r.created_at)}</dd></dl>
          <p class="req-text">${esc(r.content)}</p>
          ${r.photo ? `<button class="req-photo" data-action="photo-view" data-path="${esc(r.photo)}"><img data-photo="${esc(r.photo)}" alt="첨부 사진"></button>` : ''}
          ${r.reply || r.handled_at ? `<div class="reply">처리: ${esc(r.handled_by_name)} · ${esc(r.reply || (r.status === 'done' ? '처방 내역 반영' : '확인'))}</div>` : ''}
          ${!guardian && r.status === 'pending' ? `<div class="btn-row">
            <button class="btn sm outline" data-action="open-elder" data-id="${r.elder_id}">처방 내역 열기</button>
            <button class="btn sm primary" data-action="req-handle" data-id="${r.id}">처리</button></div>` : ''}
          ${guardian && r.status === 'pending' ? `<div class="btn-row"><button class="btn sm outline" data-action="req-del" data-id="${r.id}">요청 취소</button></div>` : ''}
        </section>`;
      }).join('') || `<div class="panel empty">${st.reqTab === 'pending' ? '접수된 요청이 없습니다' : '처리 완료된 요청이 없습니다'}</div>`}</div>
    </main>`;
  }

  function centerSettings() {
    const c = myCenter(), admin = st.me.is_admin;
    const staff = D().profiles.filter((p) => p.role === 'center');
    const invites = [...(D().invites || [])].sort((a, b) => (a.used_at ? 1 : 0) - (b.used_at ? 1 : 0) || b.created_at.localeCompare(a.created_at));
    return `${topbar('기관 설정', { sub: esc(c?.name || '') })}
    <main class="page">
      <div class="cols even">
        <div class="col-main">
          ${panel('기관 정보', `${admin ? `<form class="row gap" data-form="center-name"><input name="name" value="${esc(c?.name)}" maxlength="40" required><button class="btn sm outline">저장</button></form>` : ''}
            <dl class="kv">${admin ? '' : `<dt>기관명</dt><dd>${esc(c?.name)}</dd>`}<dt>기관 유형</dt><dd>${KIND_C[c?.kind || 'day']}</dd><dt>장기요양기관 기호</dt><dd class="tnum">${esc(c?.org_no || '-')}</dd></dl>
            <div class="code-box"><div><div class="label">기관 코드 (참여 요청 → 관리자 승인)</div><div class="code">${esc(c?.code)}</div></div><button class="btn sm outline" data-action="copy" data-text="${esc(c?.code)}">복사</button></div>`)}
          ${panel(`직원 (${staff.length}명)`, `<div class="tbl"><table class="dt"><thead><tr><th>성명</th><th>아이디</th><th>권한</th><th>상태</th><th></th></tr></thead><tbody>${staff.map((p) => `<tr>
            <td><b>${esc(p.name)}</b>${p.id === st.me.id ? ' <span class="muted small">(본인)</span>' : ''}</td><td>@${esc(p.username)}</td><td>${p.is_admin ? '관리자' : '직원'}</td><td>${p.approved ? '승인' : '<span class="bad-t">승인 대기</span>'}</td>
            <td class="num">${admin && p.id !== st.me.id ? (p.approved ? `<button class="btn sm danger-ghost" data-action="staff" data-id="${p.id}" data-ok="0">권한 해제</button>`
              : `<button class="btn sm outline" data-action="staff" data-id="${p.id}" data-ok="0">거절</button> <button class="btn sm primary" data-action="staff" data-id="${p.id}" data-ok="1">승인</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>`)}
        </div>
        <div class="col-side">
          ${admin ? panel('직원 초대 코드', `<div class="tbl"><table class="dt"><tbody>${invites.map((v) => `<tr><td class="code sm">${esc(v.code)}</td><td class="small">${v.used_at ? `${esc(v.used_by_name)} 사용` : '미사용 · 1회용'}</td>
            <td class="num">${v.used_at ? '' : `<button class="btn sm outline" data-action="copy" data-text="${esc(v.code)}">복사</button> <button class="btn sm danger-ghost" data-action="del-invite" data-code="${esc(v.code)}">삭제</button>`}</td></tr>`).join('') || '<tr><td class="empty">발급된 코드가 없습니다</td></tr>'}</tbody></table></div>`,
            { right: '<button class="btn sm primary" data-action="new-invite">코드 발급</button>' }) : ''}
          ${notifyCard('center')}
          ${myInfo()}
        </div>
      </div>
    </main>`;
  }

  // ---------- 30슬롯 디스펜서 ----------
  function slotState(elderId) {
    const t = today();
    const pm = dueOn(t, elderId).filter((m) => (m.form || 'pouch') === 'pouch');
    if (!pm.length) return { k: 'none', label: '금일 없음' };
    const ls = pm.map((m) => logOf(m.id, t));
    if (ls.some((l) => l?.status === 'dispensed')) return { k: 'out', label: '확인 대기' };
    const next = pm.find((m, i) => !ls[i]);
    if (next) return { k: 'wait', label: `${next.time} 배출`, next };
    return { k: 'done', label: '금일 완료' };
  }
  function devicesView() {
    const ago = (iso) => (iso ? `최종 통신 ${fmtAgo(iso)}` : '통신 기록 없음');
    const active = D().elders.filter((e) => e.active);
    const noSlot = active.filter((e) => !modOfElder(e.id));
    return `${topbar('디스펜서', { sub: '30슬롯 약포지 자동 배출기 · 슬롯별 수급자 배정', right: '<button class="btn sm primary" data-action="hub-form">기기 등록</button>' })}
    <main class="page">
      <div class="cols">
        <div class="col-main">
        ${hubs().map((h) => {
          const n = h.slots || 30;
          const used = mods().filter((x) => x.hub_id === h.id && x.elder_id);
          const ss = used.map((x) => slotState(x.elder_id).k);
          const cnt = (k) => ss.filter((v) => v === k).length;
          const online = h.last_seen && Date.now() - Date.parse(h.last_seen) < 864e5;
          return `<section class="panel hub">
          <div class="panel-h"><h3>${esc(h.name)}</h3><span class="ph-note"><span class="dot-live ${online ? '' : 'off'}"></span>${online ? '연결됨' : '오프라인'} · ${esc(h.serial)} · ${ago(h.last_seen)}</span></div>
          <div class="kpis five">${kpi('배정 슬롯', `${used.length}/${n}`)}${kpi('배출 예정', cnt('wait'))}${kpi('확인 대기', cnt('out'), cnt('out') ? 'mid' : '')}${kpi('금일 완료', cnt('done'), 'ok')}${kpi('금일 없음', cnt('none'))}</div>
          <div class="grid30">${Array.from({ length: n }, (_, i) => {
            const x = slotOf(h, i + 1), e = x && elderById(x.elder_id);
            const s = e ? slotState(e.id) : null;
            return `<button class="cell ${e ? 'c-' + s.k : 'c-empty'}" data-action="slot-open" data-hub="${h.id}" data-n="${i + 1}"><span class="cell-n">${pad(i + 1)}</span>${e ? `<b>${esc(e.name)}</b><small>${s.label}</small>` : '<small>미배정</small>'}</button>`;
          }).join('')}</div>
          <div class="legend-row"><span class="lg c-wait"></span>배출 예정 <span class="lg c-out"></span>확인 대기 <span class="lg c-done"></span>금일 완료 <span class="lg c-none"></span>금일 없음 <span class="lg c-empty"></span>미배정</div>
          ${st.me.is_admin ? `<div class="btn-row end"><button class="btn sm danger-ghost" data-action="hub-remove" data-id="${h.id}">기기 등록 해제</button></div>` : ''}
        </section>`;
        }).join('') || `<div class="panel empty">등록된 디스펜서가 없습니다<br><button class="btn primary" data-action="hub-form">기기 등록</button></div>`}
        </div>
        <div class="col-side">
          ${panel(`슬롯 미배정 수급자 ${noSlot.length}명`, noSlot.length ? `<div class="tbl"><table class="dt"><tbody>${noSlot.map((e) => `<tr><td><b>${esc(e.name)}</b></td><td>${esc(e.grade) || '-'}</td></tr>`).join('')}</tbody></table></div><p class="hint">미배정 슬롯을 선택하여 배정하십시오. 미배정 시 약포지도 수기 기록으로 관리됩니다.</p>` : '<p class="sub wrap">전원 배정 완료</p>')}
          ${panel('운영 기준', `<ul class="plain"><li>약포지만 디스펜서로 배출합니다</li><li>내용액제 · 정제 · 외용제는 앱 기록으로 관리합니다</li><li>배출 후 투약 직원이 [투약 확인]을 입력해야 기록이 완료됩니다</li><li>기기 등록: 뒷면 QR 또는 일련번호 + PIN</li></ul>
            <a class="link small" href="qr.html" target="_blank" rel="noopener">시연용 기기 QR 인쇄</a>`)}
        </div>
      </div>
    </main>`;
  }

  const myInfo = () => panel('내 계정', `<form class="row gap" data-form="my-name"><input name="name" value="${esc(st.me.name)}" maxlength="20" required><button class="btn sm outline">저장</button></form>
        <dl class="kv"><dt>아이디</dt><dd>@${esc(st.me.username)}</dd><dt>계정 유형</dt><dd>${st.me.role === 'center' ? '기관 직원' : '보호자'}</dd></dl>
        <button class="btn outline full" data-action="logout">로그아웃</button>
        ${API.mode === 'demo' ? '<button class="link small center-block" data-action="demo-reset">체험 데이터 초기화</button>' : ''}`);

  // =========================================================
  //  보호자 화면
  // =========================================================
  function viewGuardian() {
    let body;
    if (st.view?.type === 'report') body = reportView(st.view.id, true);
    else if (st.tab === 'requests') body = requestsView();
    else if (st.tab === 'my') body = guardianMy();
    else if (st.tab === 'records') body = topbar('투약 이력', { sub: elderById(st.elderSel)?.name || '' }) + elderSwitch() + recordView(st.elderSel, false);
    else if (st.tab === 'meds') body = guardianMeds();
    else body = guardianToday();
    const done = D().requests.filter((r) => r.guardian_id === st.me.id && r.status !== 'pending' && Date.now() - Date.parse(r.handled_at || 0) < 3 * 86400e3).length;
    return demoBar() + body + tabbar([
      ['today', '금일 투약', I.today, '', '금일'], ['meds', '처방 내역', I.pill, '', '처방'], ['records', '투약 이력', I.chart, '', '이력'], ['requests', '처방 변경 요청', I.chat, done, '요청'], ['my', '내 정보', I.user, '', '내 정보'],
    ]);
  }
  // 보호자 모바일 카드 1건
  const gItem = (m, x, sel) => `<div class="g-item s-${x.s}">
      <div class="g-time">${m.time}<small>${slotName(m.time)}</small></div>
      <div class="grow"><div class="g-med">${esc(m.name)} <small>${esc(m.dose)}</small></div>
        <div class="g-log">${x.s === 'dispensed' ? `${outAt(x.log)} · 투약 확인 중` : x.log ? `${byWho(x.log)}${x.log.dispensed_at ? ' · ' + outAt(x.log) : ''}` : x.s === 'late' ? `${m.time} 투약 예정 · 기록 대기` : x.s === 'missed' ? '기록 누락' : `${m.time} 투약 예정`}</div>
        ${x.log?.note ? `<div class="g-note">${esc(x.log.note)}</div>` : ''}${x.log?.photo ? photoBtn(x.log.photo, '복용 사진') : ''}</div>
      <div class="g-st">${x.s === 'late' ? '<span class="st none">기록 전</span>' : x.s === 'todo' ? '<span class="st none">예정</span>' : pill(x.s)}</div>
    </div>`;
  function elderSwitch() {
    const mine = D().links.filter((l) => l.guardian_id === st.me.id);
    if (mine.length < 2) return '';
    return `<div class="chips">${mine.map((l) => { const e = elderById(l.elder_id); return e ? `<button class="chipbtn ${st.elderSel === e.id ? 'on' : ''}" data-action="pick-elder" data-id="${e.id}">${esc(e.name)}</button>` : ''; }).join('')}</div>`;
  }
  function guardianToday() {
    const e = elderById(st.elderSel), t = today();
    if (!e) return topbar('금일 투약') + '<main class="page"><div class="g-empty">수급자 정보를 불러올 수 없습니다</div></main>';
    const c = D().centers.find((x) => x.id === e.center_id);
    const items = dueOn(t, e.id).map((m) => ({ m, ...stateOf(m, t) }));
    const done = items.filter((x) => x.log && x.s !== 'dispensed').length;
    const outN = items.filter((x) => x.s === 'dispensed').length;
    const bad = items.filter((x) => x.s === 'refused' || x.s === 'partial').length;
    const next = items.find((x) => !x.log);
    const [msg, cls] = !items.length ? ['금일 투약 일정 없음', '']
      : bad ? [`복용 거부 · 부분 복용 ${bad}건 · 사유 확인 필요`, 'bad']
      : outN ? ['약포지 배출 완료 · 투약 확인 중', 'mid']
      : done === items.length ? ['금일 투약 전량 완료', 'ok']
      : next ? [`다음 투약 ${next.m.time} · ${esc(next.m.name)}`, ''] : ['', ''];
    const pct = items.length ? Math.round((done / items.length) * 100) : 0;
    return `${topbar('금일 투약', { sub: fmtDate(t) })}
    ${elderSwitch()}
    <main class="page">
      <section class="g-hero">
        <div class="g-who"><b>${esc(e.name)}</b><span>${esc(c?.name || '')}</span></div>
        <div class="g-prog"><div><b>${done}</b> / ${items.length} 투약 완료</div><span>${pct}%</span></div>
        <div class="bar"><div style="width:${pct}%"></div></div>
        ${msg ? `<div class="g-status ${cls}">${msg}</div>` : ''}
      </section>
      <h3 class="g-h">${careWord(c)} 투약 일정</h3>
      <div class="g-list">${items.map((x) => gItem(x.m, x, t)).join('') || '<div class="g-empty">금일 투약 일정이 없습니다</div>'}</div>
      <p class="hint">투약 직원이 [투약 확인]을 입력하면 확인자 성명과 시각이 즉시 공유됩니다. ${notifyHint()}</p>
    </main>`;
  }
  function guardianMeds() {
    const e = elderById(st.elderSel);
    const meds = e ? D().meds.filter((m) => m.elder_id === e.id && m.active) : [];
    return `${topbar('처방 내역', { sub: e ? `${esc(e.name)} · ${careWord(D().centers.find((x) => x.id === e.center_id))} 투약분` : '' })}
    ${elderSwitch()}
    <main class="page">
      <div class="g-list">${meds.map((m) => `<div class="g-item">
        <div class="g-time">${m.time}<small>${slotName(m.time)}</small></div>
        <div class="grow"><div class="g-med">${esc(m.name)} <small>${esc(m.dose)}</small></div>
          <div class="g-log">${formTag(m)} ${daysLabel(m.days)}${m.end_date ? ' · ~' + m.end_date.slice(5).replace('-', '.') : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></div>
      </div>`).join('') || '<div class="g-empty">등록된 처방이 없습니다</div>'}</div>
      <button class="btn primary big full" data-action="req-form">처방 변경 요청 (약봉투 사진 전송)</button>
    </main>`;
  }
  function guardianMy() {
    const mine = D().links.filter((l) => l.guardian_id === st.me.id);
    return `${topbar('내 정보')}
    <main class="page">
      <div class="cols even">
        <div class="col-main">
          ${panel('연동 수급자', `<div class="tbl"><table class="dt"><tbody>${mine.map((l) => { const e = elderById(l.elder_id), c = e && D().centers.find((x) => x.id === e.center_id);
            return `<tr><td><b>${esc(e?.name || '')}</b></td><td>${esc(c?.name || '')}</td><td>${esc(l.relation || '보호자')}</td><td class="num"><button class="btn sm danger-ghost" data-action="unlink" data-g="${st.me.id}" data-e="${l.elder_id}">연동 해제</button></td></tr>`; }).join('')}</tbody></table></div>`)}
          ${panel('수급자 추가 연동', linkForm().replace('panel pad w340', 'plain-form'))}
        </div>
        <div class="col-side">${notifyCard('guardian')}${myInfo()}</div>
      </div>
    </main>`;
  }

  // =========================================================
  //  팝업
  // =========================================================
  function viewModal() {
    const m = st.modal;
    if (!m) return '';
    let inner = '';
    if (m.type === 'elder') {
      const e = m.id ? elderById(m.id) : {};
      const grades = ['1등급', '2등급', '3등급', '4등급', '5등급', '인지지원등급'];
      inner = `<h2>${m.id ? '수급자 기본정보 수정' : '수급자 등록'}</h2>
      <form data-form="elder" class="fields">
        <label class="field"><span>성명</span><input name="name" value="${esc(e.name)}" maxlength="20" required></label>
        <div class="two">
          <label class="field"><span>출생연도</span><input name="birth_year" type="number" min="1900" max="2030" value="${esc(e.birth_year ?? '')}" placeholder="1942"></label>
          <label class="field"><span>장기요양등급</span><select name="grade"><option value="">미입력</option>${grades.map((g) => `<option ${e.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>담당 요양보호사${myCenter()?.kind === 'visit' ? '' : ' (선택)'}</span><select name="caregiver_id"><option value="">미지정</option>${D().profiles.filter((p) => p.role === 'center' && p.approved).map((p) => `<option value="${p.id}" ${e.caregiver_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label class="field"><span>투약 특이사항 (직원 공유)</span><input name="note" value="${esc(e.note)}" maxlength="200" placeholder="예: 연하곤란 · 소량씩 물과 함께 투약"></label>
        <button class="btn primary big full">저장</button>
        ${m.id ? `<button type="button" class="btn outline full" data-action="elder-active" data-id="${m.id}">${e.active ? '이용 종료 처리' : '이용 재개'}</button>
          ${st.me.is_admin ? `<button type="button" class="btn danger-ghost full" data-action="elder-del" data-id="${m.id}">수급자 및 전체 기록 삭제</button>` : ''}` : ''}
      </form>`;
    } else if (m.type === 'med') {
      const x = m.id ? medById(m.id) : { days: '12345', time: '12:30', start_date: today(), form: 'pouch' };
      const fm = m.form || x.form || 'pouch';
      inner = `<h2>${m.id ? '처방 수정' : '처방 등록'}</h2><p class="page-sub">${esc(elderById(m.elderId)?.name)} · ${careWord(myCenter())} 투약분</p>
      <form data-form="med" class="fields">
        <div class="field"><span>제형</span><div class="form-pick">${Object.keys(FORM).map((k) => `<button type="button" class="${fm === k ? 'on' : ''}" data-action="med-form-kind" data-k="${k}"><b>${FORM[k]}</b><small>${FORM_HINT[k]}</small></button>`).join('')}</div>
        <p class="hint">${fm === 'pouch' ? FORM_NOTE.pouch : FORM_NOTE.other}</p></div>
        <label class="field"><span>약품명</span><input name="name" value="${esc(x.name)}" maxlength="40" required placeholder="예: 중식 후 조제약 (혈압)"></label>
        <div class="two">
          <label class="field"><span>1회 용량</span><input name="dose" value="${esc(x.dose)}" maxlength="20" placeholder="1포, 1정, 10mL"></label>
          <label class="field"><span>투약 시각</span><input name="time" type="time" value="${esc(x.time)}" required></label>
        </div>
        <div class="presets">${['10:00', '12:30', '15:00', '17:30'].map((t) => `<button type="button" class="chipbtn sm" data-action="preset-time" data-t="${t}">${t} ${slotName(t)}</button>`).join('')}</div>
        <div class="field"><span>투약 요일</span><div class="days">${WD.map((w, i) => `<label class="day"><input type="checkbox" name="d${i}" ${x.days.includes(String(i)) ? 'checked' : ''}><span>${w}</span></label>`).join('')}</div></div>
        <div class="two">
          <label class="field"><span>투약 시작일</span><input name="start_date" type="date" value="${esc(x.start_date)}" required></label>
          <label class="field"><span>투약 종료일 (선택)</span><input name="end_date" type="date" value="${esc(x.end_date || '')}"></label>
        </div>
        <label class="field"><span>특이사항</span><input name="note" value="${esc(x.note)}" maxlength="100" placeholder="예: 식후 30분"></label>
        ${photoField('처방 사진 (약봉투 · 복약 안내문)', x.photo)}
        <button class="btn primary big full">저장</button>
        ${m.id ? `<button type="button" class="btn outline full" data-action="med-active" data-id="${m.id}">${x.active ? '투약 중단' : '투약 재개'}</button>
          <button type="button" class="btn danger-ghost full" data-action="med-del" data-id="${m.id}">처방 및 기록 삭제</button>` : ''}
      </form>`;
    } else if (m.type === 'dose') {
      const med = medById(m.medId), e = elderById(med.elder_id), log = logOf(med.id, m.date);
      const cur = m.pick || (log && log.status !== 'dispensed' ? log.status : 'given');
      inner = `<h2>투약 기록 · ${esc(e.name)}</h2><p class="page-sub">${esc(med.name)} ${esc(med.dose)} · ${fmtDate(m.date)} ${med.time}</p>
      ${log?.status === 'dispensed' ? `<div class="panel soft">${outAt(log)} 디스펜서 배출 완료. 투약 후 결과를 선택하십시오.</div>` : ''}
      ${log && log.status !== 'dispensed' ? `<div class="panel soft">현재 기록: ${pill(log.status)} ${byWho(log)}${log.note ? ' · ' + esc(log.note) : ''}</div>` : ''}
      <form data-form="dose" class="fields">
        <div class="field"><span>투약 결과</span><div class="seg four">${['given', 'partial', 'refused', 'held'].map((s) => `<button type="button" class="${cur === s ? 'on' : ''}" data-action="dose-pick" data-s="${s}">${STATUS[s][0]}</button>`).join('')}</div></div>
        <label class="field"><span>사유 · 특이사항 ${cur === 'given' ? '(선택)' : '(보호자 공유)'}</span>
          <input name="note" value="${esc(m.note ?? log?.note ?? '')}" maxlength="100" placeholder="${cur === 'refused' ? '예: 투약 거부 의사 표현' : cur === 'held' ? '예: 결석, 외래 진료로 조기 귀가' : cur === 'partial' ? '예: 1/2 복용' : '예: 물과 함께 복용'}"></label>
        ${photoField('복용 확인 사진 (선택 · 보호자 공유)', log?.photo)}
        <p class="hint">저장 시 "${STATUS[cur][0]} · 확인자 ${esc(st.me.name)}"으로 기록되며 보호자 앱과 월간 리포트에 반영됩니다.</p>
        <button class="btn primary big full">${log?.status === 'dispensed' ? '투약 확인 저장' : log ? '기록 수정' : '기록 저장'}</button>
        ${log ? `<button type="button" class="btn danger-ghost full" data-action="undo" data-id="${log.id}">기록 삭제 (미투약 상태로 복원)</button>` : ''}
      </form>`;
    } else if (m.type === 'req') {
      const mine = D().links.filter((l) => l.guardian_id === st.me.id);
      inner = `<h2>처방 변경 요청</h2><p class="page-sub">변경된 약봉투 또는 복약 안내문 사진을 첨부하면 기관에서 확인 후 반영합니다</p>
      <form data-form="req" class="fields">
        ${mine.length > 1 ? `<label class="field"><span>수급자</span><select name="elder_id">${mine.map((l) => `<option value="${l.elder_id}" ${l.elder_id === st.elderSel ? 'selected' : ''}>${esc(elderById(l.elder_id)?.name)}</option>`).join('')}</select></label>` : `<input type="hidden" name="elder_id" value="${st.elderSel}">`}
        <label class="field"><span>요청 구분</span><select name="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        ${photoField('약봉투 · 복약 안내문 사진', '')}
        <label class="field"><span>요청 내용</span><textarea name="content" id="req-content" rows="4" maxlength="500" required placeholder="예: 혈압약 5mg → 10mg 변경. 12/14(월)부터 신규 약봉투 지참 예정.">${esc(m.content || '')}</textarea></label>
        <button class="btn primary big full">요청 전송</button>
      </form>`;
    } else if (m.type === 'bulk') {
      const p = parseBulk(m.text || '');
      const ok = p.rows.filter((r) => !r.err);
      const names = new Set(ok.map((r) => r.name));
      const meds = ok.filter((r) => r.med).length;
      inner = `<h2>수급자 · 처방 일괄 등록</h2>
      <p class="page-sub">엑셀 표를 복사하여 붙여넣으십시오. 1행 = 처방 1건, 동일 성명은 1명으로 통합됩니다.</p>
      <div class="bulk-cols">성명 · 출생연도 · 등급 · 약품명 · 용량 · 투약 시각 · 요일 · 특이사항</div>
      <div class="fields">
        <textarea id="bulk" data-input="bulk" rows="7" placeholder="엑셀에서 복사한 내용 붙여넣기 (제목 행 포함 가능)">${esc(m.text || '')}</textarea>
        <div class="row gap"><button type="button" class="btn sm outline" data-action="bulk-sample">예시 입력</button>
        <button type="button" class="btn sm outline" data-action="bulk-template">빈 양식 복사</button></div>
        ${p.rows.length ? `<div class="bulk-preview">${p.rows.map((r) => `<div class="bulk-row ${r.err ? 'bad' : ''}">
          <span class="grow"><b>${esc(r.name || '?')}</b> ${r.birth ? r.birth + '년생 ' : ''}${esc(r.grade)}${r.med ? ` · ${FORM[r.form]} ${esc(r.med)} ${esc(r.dose)} · ${r.time || '?'} · ${r.days ? daysLabel(r.days) : '?'}` : ''}</span>
          ${r.err ? `<span class="st bad">${esc(r.err)}</span>` : `<span class="st ok">${elderByName(r.name) ? '기존 수급자' : '신규'}</span>`}</div>`).join('')}</div>` : ''}
        <button class="btn primary big full" data-action="bulk-go" ${ok.length ? '' : 'disabled'}>${ok.length ? `수급자 ${names.size}명 · 처방 ${meds}건 등록` : p.rows.length ? '등록 가능한 행이 없습니다' : '붙여넣으면 미리보기가 표시됩니다'}</button>
        ${p.rows.some((r) => r.err) ? '<p class="hint">오류 행은 제외하고 등록됩니다</p>' : ''}
      </div>`;
    } else if (m.type === 'hub') {
      inner = `<h2>디스펜서 등록</h2>
      <p class="page-sub">기기 뒷면 QR 스캔 또는 일련번호 · PIN 입력</p>
      <button type="button" class="btn outline full" data-action="scan">QR 스캔</button>
      <form data-form="hub" class="fields">
        <label class="field"><span>일련번호</span><input name="serial" value="${esc(m.serial || '')}" placeholder="BM-HUB-0001" maxlength="20" required autocapitalize="characters"></label>
        <label class="field"><span>기기 PIN</span><input name="secret" value="${esc(m.secret || '')}" inputmode="numeric" maxlength="8" placeholder="4자리" required></label>
        <label class="field"><span>설치 위치</span><input name="name" value="${esc(m.name || (hubs().length ? `디스펜서 ${hubs().length + 1}` : '1층 관리실'))}" maxlength="20"></label>
        <button class="btn primary big full">등록</button>
      </form>`;
    } else if (m.type === 'slot') {
      const h = hubById(m.hub), x = h && slotOf(h, m.n), e = x && elderById(x.elder_id);
      const ss = e && slotState(e.id), t = today();
      const pm = e ? dueOn(t, e.id).filter((md) => (md.form || 'pouch') === 'pouch') : [];
      const list = D().elders.filter((y) => y.active);
      inner = `<h2>${esc(h?.name || '')} · 슬롯 ${pad(m.n)}</h2>
      ${e ? `<dl class="kv"><dt>배정 수급자</dt><dd><b>${esc(e.name)}</b> ${esc(e.grade)}</dd><dt>금일 상태</dt><dd>${ss.label}</dd></dl>
        <div class="tbl"><table class="dt"><thead><tr><th>시각</th><th>약포지</th><th>상태</th></tr></thead><tbody>${pm.map((md) => { const l = logOf(md.id, t); return `<tr><td class="tnum">${md.time}</td><td>${esc(md.name)}</td><td class="small">${l ? (l.status === 'dispensed' ? `${outAt(l)} · 확인 대기` : `${STATUS[l.status][0]} · ${byWho(l)}`) : '미배출'}</td></tr>`; }).join('') || '<tr><td colspan="3" class="empty">금일 약포지 처방 없음</td></tr>'}</tbody></table></div>
        ${ss.k === 'wait' ? `<button type="button" class="btn primary big full" data-action="slot-out" data-hub="${h.id}" data-n="${m.n}">수동 배출 (시연)</button><p class="hint">실기기는 투약 시각에 자동 배출합니다. 시연 시 이 버튼으로 배출 신호를 대체합니다.</p>` : ''}
        ${ss.k === 'out' ? '<p class="hint">배출 완료 상태입니다. 투약 현황에서 [투약 확인]을 입력하십시오.</p><button type="button" class="btn primary full" data-action="go-today">투약 현황으로 이동</button>' : ''}
        <h3 class="section-title">배정 변경</h3>` : '<p class="page-sub">이 슬롯에 배정할 수급자를 선택하십시오</p>'}
      <div class="panel list pick-list">${list.filter((y) => y.id !== e?.id).map((y) => { const o = modOfElder(y.id); return `<button class="list-row" data-action="slot-pick" data-hub="${m.hub}" data-n="${m.n}" data-id="${y.id}">
        <div class="grow"><div class="name">${esc(y.name)} <span class="muted small">${esc(y.grade || '')}</span></div><div class="sub">${o ? `현재 ${slotLabel(o)} → 슬롯 ${pad(m.n)}로 이동` : '미배정'}</div></div><span class="chev">›</span></button>`; }).join('') || '<div class="empty small">등록된 수급자가 없습니다</div>'}</div>
      ${e ? `<button type="button" class="btn danger-ghost full" data-action="slot-clear" data-hub="${m.hub}" data-n="${m.n}">배정 해제</button>` : ''}`;
    } else if (m.type === 'photo') {
      inner = `<h2>첨부 사진</h2><div class="photo-big"><img data-photo="${esc(m.path)}" alt="첨부 사진"></div>
      ${m.back ? '<button type="button" class="btn outline full" data-action="photo-back">이전으로</button>' : ''}`;
    } else if (m.type === 'handle') {
      const r = D().requests.find((x) => x.id === m.id);
      inner = `<h2>처방 변경 요청 처리</h2><div class="panel soft"><span class="tag">${KIND[r.kind]}</span> ${esc(elderById(r.elder_id)?.name)}<p class="req-text">${esc(r.content)}</p></div>
      <form data-form="handle" class="fields">
        <label class="field"><span>보호자 회신 (선택)</span><input name="reply" maxlength="200" placeholder="예: 12/14(월)부터 변경 처방으로 투약합니다"></label>
        <div class="two"><button type="button" class="btn outline big" data-action="handle-go" data-s="rejected">반려</button>
        <button type="button" class="btn primary big" data-action="handle-go" data-s="done">반영 완료</button></div>
      </form>`;
    }
    return `<div class="sheet-bg" data-action="close-modal"></div><div class="sheet" role="dialog" aria-modal="true">
      <button class="sheet-x" data-action="close-modal" aria-label="닫기">✕</button>${inner}</div>`;
  }
  const FORM_NOTE = { pouch: '약포지는 배정된 디스펜서 슬롯에서 자동 배출됩니다', other: '약포지 외 제형은 디스펜서 없이 투약 알림 · 기록으로 관리합니다' };

  // =========================================================
  //  엑셀 붙여넣기 읽기
  // =========================================================
  const BULK_HEAD = ['성명', '출생연도', '등급', '약품명', '용량', '투약 시각', '요일', '특이사항'];
  const BULK_SAMPLE = [
    BULK_HEAD,
    ['김순례', '1941', '3등급', '중식 후 조제약 (혈압)', '1포', '12:30', '월화수목금', '식후 30분'],
    ['김순례', '1941', '3등급', '칼슘·비타민D', '1정', '15:00', '월수금', '간식 후'],
    ['이만석', '1937', '4등급', '중식 후 조제약 (당뇨)', '1포', '12:30', '평일', '식후 30분'],
    ['박정자', '1944', '인지지원등급', '아스피린 100mg', '1정', '10:00', '평일', '등원 직후 물과 함께'],
    ['박정자', '1944', '인지지원등급', '중식 후 조제약', '1포', '12:30', '평일', ''],
    ['최봉순', '1939', '5등급', '중식 후 조제약 (혈압)', '1포', '12:30', '월수금', ''],
    ['최봉순', '1939', '5등급', '락툴로오스 시럽', '15ml', '12:30', '월수금', '중식 후'],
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
      if (c[0] === '이름' || c[0] === '성명') continue;
      const r = { name: (c[0] || '').slice(0, 20), birth: /^\d{4}$/.test(c[1] || '') ? +c[1] : null, grade: parseGrade(c[2]), med: (c[3] || '').slice(0, 40), dose: (c[4] || '').slice(0, 20), time: parseTime(c[5]), days: parseDays(c[6]), note: (c[7] || '').slice(0, 100) };
      r.form = guessForm(r.med, r.dose);
      if (!r.name) r.err = '성명 누락';
      else if (c[1] && !r.birth) r.err = '출생연도 4자리';
      else if (r.med && !r.time) r.err = '시각 형식 오류 (예: 12:30)';
      else if (r.med && !r.days) r.err = '요일 형식 오류 (예: 월수금, 평일)';
      else if (r.med && D().meds.some((m) => m.active && m.elder_id === elderByName(r.name)?.id && m.name === r.med && m.time === r.time)) r.err = '기등록 처방';
      else if (rows.some((x) => !x.err && x.name === r.name && x.med === r.med && x.time === r.time)) r.err = '중복 행';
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
    return `수급자 ${ne}명 신규 등록 · 처방 ${nm}건 등록 완료`;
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
        <div class="col"><button type="button" class="btn sm outline" data-action="photo-pick">${src || keep ? '사진 변경' : '사진 첨부'}</button>
        ${src ? '<button type="button" class="link small" data-action="photo-clear">첨부 해제</button>' : ''}</div>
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
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('사진 파일을 읽을 수 없습니다')); i.src = url; });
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
        .catch(() => { img.alt = '사진을 불러올 수 없습니다'; });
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
  const notifyHint = () => (notifyOn() ? '푸시 알림 사용 중.' : '내 정보에서 푸시 알림을 활성화하면 투약 결과를 즉시 수신합니다.');
  const notifyCard = (who) => panel('푸시 알림', `<div class="list-row flat"><span class="dot-live ${notifyOn() ? '' : 'off'}"></span>
        <div class="grow"><div class="name">${notifyOn() ? '사용 중' : '미사용'}</div><div class="sub wrap">${who === 'center' ? '투약 시각 도래 · 디스펜서 배출 시 대상 수급자와 약품을 알립니다' : '복용 완료 · 거부 기록 발생 시 즉시 알립니다. 보호자별 개별 연동 가능'}</div></div>
        ${notifyOn() ? '' : '<button class="btn sm primary" data-action="notify-on">알림 활성화</button>'}</div>
        ${who === 'guardian' ? '<p class="hint">카카오 알림톡 · 이메일 발송은 정식 서비스에서 제공 예정</p>' : ''}`);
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
    const body = `${e.name} · ${first.name}${due.length > 1 ? ` 외 ${due.length - 1}건` : ''}`;
    notify(`${first.time} 투약 시각`, body);
    toast(`${first.time} 투약 시각 · ${body}`);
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
    const body = `${e?.name} · ${m?.name}${fresh.length > 1 ? ` 외 ${fresh.length - 1}건` : ''} · 투약 후 [투약 확인] 입력 필요`;
    notify('약포지 배출', body);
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
      if (m && e) notify(`${e.name} · ${STATUS[l.status][0]}`, `${m.name} · 확인자 ${l.given_by_name} (${fmtTime(l.given_at)})${l.note ? ' · ' + l.note : ''}`);
    });
  }

  // =========================================================
  //  QR 찍기 (화면을 다시 그려도 카메라가 안 꺼지게 #app 바깥에 띄움)
  // =========================================================
  async function onScan(text) {
    const t = (text || '').trim();
    let m = t.match(/^BOKYAK-HUB:([A-Z0-9-]+):([0-9A-Za-z]+)$/i);
    if (m) {
      try { await API.registerHub(m[1], m[2], `디스펜서 ${hubs().filter((h) => h.serial !== m[1].toUpperCase()).length + 1}`); await refresh(true); st.modal = null; go({ tab: 'device', view: null }); toast(`디스펜서 ${m[1].toUpperCase()} 등록 완료`); }
      catch (e) { toast(e.message); }
      return;
    }
    toast('복약메이트 기기 QR이 아닙니다');
  }
  let jsqrP;
  const loadJsQR = () => (jsqrP ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    s.onload = () => ok(window.jsQR); s.onerror = () => { jsqrP = null; no(new Error('QR 판독 모듈을 불러오지 못했습니다')); };
    document.head.appendChild(s);
  }));
  async function openScanner(cb) {
    if (!navigator.mediaDevices?.getUserMedia) { toast('카메라를 사용할 수 없는 브라우저입니다. 일련번호를 직접 입력하십시오'); return; }
    const box = document.createElement('div');
    box.className = 'scan-wrap';
    box.innerHTML = '<div class="scan-box"><video playsinline muted></video><div class="scan-frame"></div></div><p>디스펜서 뒷면 QR을 프레임 안에 맞추십시오</p><button class="btn outline">닫기</button>';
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
    } catch (e) { close(); toast(/Permission|NotAllowed/i.test(e.name + e.message) ? '카메라 권한을 허용하십시오' : e.message || '카메라를 실행할 수 없습니다'); }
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
    $app.className = st.me?.role === 'guardian' && !st.booting ? 'g-mode' : '';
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
    async 'demo-reset'() { if (!confirm('체험 데이터를 초기화하시겠습니까?')) return; API.resetDemo(); st.me = null; resetView(); await refresh(); },
    async logout() { await API.signOut(); st.me = null; st.data = null; resetView(); render(); },
    async refresh() { await refresh(); toast('최신 상태로 갱신했습니다'); },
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
      if (h) h.textContent = b.dataset.k === 'pouch' ? FORM_NOTE.pouch : FORM_NOTE.other;
      return false;
    },
    'photo-clear'(b) { st.modal.photoBlob = null; st.modal.photoPreview = null; st.modal.photoCleared = true; paintPhotoField(b.closest('.photo-field')); return false; },
    'photo-pick'(b) { b.closest('.photo-field').querySelector('input[type=file]').click(); return false; },
    async 'notify-on'() {
      if (!('Notification' in window)) { toast('알림을 지원하지 않는 브라우저입니다'); return; }
      const r = await Notification.requestPermission();
      toast(r === 'granted' ? '푸시 알림 활성화' : '알림이 차단되어 있습니다. 브라우저 설정에서 허용하십시오');
    },
    'photo-view'(b) { st.modal = { type: 'photo', path: b.dataset.path, back: st.modal }; },
    'req-form'() { st.modal = { type: 'req' }; },
    'req-handle'(b) { st.modal = { type: 'handle', id: b.dataset.id }; },
    'bulk-form'() { st.modal = { type: 'bulk', text: '' }; },
    'bulk-sample'() { st.modal.text = BULK_SAMPLE; },
    async 'bulk-template'() { try { await navigator.clipboard.writeText(BULK_HEAD.join('\t')); toast('빈 양식 복사 완료 · 엑셀 A1 셀에 붙여넣으십시오'); } catch { toast('복사 실패 · 제목 행을 직접 입력하십시오'); } return false; },
    async 'bulk-go'(b) {
      b.disabled = true;
      const text = st.modal.text; st.modal = null; render();
      let msg = '';
      await run(async () => { msg = await bulkImport(text); });
      if (msg) toast(msg);
      return false;
    },
    'open-report'(b) { go({ view: { type: 'report', id: b.dataset.id } }); return false; },
    print() { window.print(); return false; },
    'go-today'() { st.modal = null; go({ tab: 'today', view: null, date: today() }); return false; },
    'hub-form'() { st.modal = { type: 'hub' }; },
    'slot-open'(b) { st.modal = { type: 'slot', hub: b.dataset.hub, n: +b.dataset.n }; },
    async 'slot-pick'(b) {
      const e = elderById(b.dataset.id), hub = b.dataset.hub, n = +b.dataset.n; st.modal = null;
      await run(() => API.assignSlot(hub, n, e.id), `슬롯 ${pad(n)} · ${e.name} 배정 완료`);
      return false;
    },
    async 'slot-clear'(b) { if (!confirm('슬롯 배정을 해제하시겠습니까? 투약 기록은 유지됩니다.')) return false; const hub = b.dataset.hub, n = +b.dataset.n; st.modal = null; await run(() => API.assignSlot(hub, n, null), '배정 해제 완료'); return false; },
    async 'slot-out'(b) {
      const h = hubById(b.dataset.hub), n = +b.dataset.n, x = slotOf(h, n);
      st.modal = null;
      let slot = '';
      await run(async () => { slot = await API.simDispense(h.id, slotUid(h, n)); });
      if (slot) toast(`슬롯 ${pad(n)} 배출 · ${elderById(x.elder_id)?.name} ${slot}분 · 투약 후 [투약 확인] 입력`);
      return false;
    },
    async 'hub-remove'(b) { if (!confirm('디스펜서 등록을 해제하시겠습니까? 슬롯 배정이 모두 삭제되며 투약 기록은 유지됩니다.')) return false; await run(() => API.removeHub(b.dataset.id), '등록 해제 완료'); return false; },
    scan() { openScanner(onScan); return false; },
    async 'new-invite'() { await run(() => API.newStaffInvite(), '초대 코드 발급 완료'); },
    async 'del-invite'(b) { await run(() => API.deleteInvite(b.dataset.code), '삭제 완료'); },
    async 'copy-guide'(b) {
      const e = elderById(b.dataset.id), c = myCenter();
      const url = location.origin + location.pathname;
      const text = `[복약메이트] ${c?.name || ''} 투약 기록 조회 안내\n수급자: ${e.name}\n\n1. 아래 주소 접속 → [보호자] → 신규 계정 생성\n2. 연동 코드 ${e.invite_code} 입력\n동일 코드로 보호자 여러 명이 연동할 수 있습니다.\n\n${url}`;
      try { await navigator.clipboard.writeText(text); toast('보호자 안내문 복사 완료'); } catch { toast(text); }
      return false;
    },
    'preset-time'(b) { const i = document.querySelector('[data-form="med"] [name=time]'); if (i) i.value = b.dataset.t; return false; },
    async give(b) {
      const medId = b.dataset.med;
      b.disabled = true;
      const log = logOf(medId, st.date);
      await run(() => (log ? API.confirmDose(log.id, { status: 'given' }) : API.logDose({ med_id: medId, date: st.date, status: 'given', note: '', photo: '' })), `복용 완료 · 확인자 ${st.me.name}`);
    },
    async undo(b) { if (!confirm('이 투약 기록을 삭제하시겠습니까?')) return false; st.modal = null; await run(() => API.undoDose(b.dataset.id), '기록 삭제 완료'); },
    async 'new-code'(b) { if (!confirm('연동 코드를 재발급하면 기존 코드는 무효화됩니다. 기존 연동 보호자는 유지됩니다. 진행하시겠습니까?')) return false; await run(() => API.newInviteCode(b.dataset.id), '연동 코드 재발급 완료'); },
    async unlink(b) { if (!confirm('연동을 해제하시겠습니까? 해제 후 투약 기록 조회가 불가합니다.')) return false; await run(() => API.unlink(b.dataset.g, b.dataset.e), '연동 해제 완료'); },
    async copy(b) { try { await navigator.clipboard.writeText(b.dataset.text); toast('복사 완료'); } catch { toast(b.dataset.text); } return false; },
    async staff(b) { const ok = b.dataset.ok === '1'; if (!ok && !confirm('이 직원의 기관 접근 권한을 해제하시겠습니까?')) return false; await run(() => API.approveStaff(b.dataset.id, ok), ok ? '승인 완료' : '처리 완료'); },
    async 'elder-active'(b) { const e = elderById(b.dataset.id); st.modal = null; await run(() => API.updateElder(e.id, { active: !e.active })); },
    async 'elder-del'(b) { if (!confirm('수급자 정보와 처방 · 투약 기록이 모두 삭제되며 복구할 수 없습니다. 삭제하시겠습니까?')) return false; st.modal = null; st.view = null; await run(() => API.deleteElder(b.dataset.id), '삭제 완료'); },
    async 'med-active'(b) { const x = medById(b.dataset.id); st.modal = null; await run(() => API.updateMed(x.id, { active: !x.active }), x.active ? '투약 중단 처리' : '투약 재개 처리'); },
    async 'med-del'(b) { if (!confirm('처방과 해당 투약 기록이 모두 삭제됩니다. 기록 보존이 필요하면 [투약 중단]을 사용하십시오. 삭제하시겠습니까?')) return false; st.modal = null; await run(() => API.deleteMed(b.dataset.id), '삭제 완료'); },
    async 'req-del'(b) { if (!confirm('요청을 취소하시겠습니까?')) return false; await run(() => API.deleteRequest(b.dataset.id)); },
    async 'handle-go'(b) {
      const reply = document.querySelector('[data-form="handle"] [name=reply]')?.value.trim() || '';
      const id = st.modal.id; st.modal = null;
      await run(() => API.handleRequest(id, { status: b.dataset.s, reply }), '처리 완료');
    },
  };
  const forms = {
    async login(f) {
      const u = f.username.value, p = f.password.value;
      await API.signIn(u, p);
      const me = await API.me();
      if (me && me.role !== st.authRole) {
        await API.signOut();
        throw new Error(me.role === 'center' ? '기관 직원 계정입니다. 상단에서 [기관 직원]을 선택하십시오.' : '보호자 계정입니다. 상단에서 [보호자]를 선택하십시오.');
      }
      resetView(); await refresh();
    },
    async signup(f) {
      await API.signUp({ username: f.username.value, password: f.password.value, name: f.name.value, role: st.authRole });
      if (!(await API.me())) await API.signIn(f.username.value, f.password.value);
      resetView(); await refresh();
    },
    async 'create-center'(f) { await run(() => API.createCenter(f.name.value.trim(), f.org_no.value.trim(), f.key.value.trim(), f.kind.value), '기관 등록 완료'); },
    async 'join-center'(f) { const v = f.code.value.trim(); await run(() => API.joinCenter(v), v.length === 8 ? '기관 참여 완료' : '참여 요청 전송 · 관리자 승인 대기'); },
    async 'link-elder'(f) { await run(() => API.linkElder(f.code.value, f.relation.value.trim()), '수급자 연동 완료'); },
    async hub(f) {
      const serial = f.serial.value.trim(), secret = f.secret.value.trim(), name = f.name.value.trim();
      st.modal = null;
      await run(() => API.registerHub(serial, secret, name), '디스펜서 등록 완료 · 슬롯을 선택하여 수급자를 배정하십시오');
      go({ tab: 'device', view: null });
    },
    async 'center-name'(f) { await run(() => API.updateCenterName(st.me.center_id, f.name.value.trim()), '저장 완료'); },
    async 'my-name'(f) { await run(() => API.updateMyName(st.me.id, f.name.value.trim()), '저장 완료'); },
    async elder(f) {
      const row = { name: f.name.value.trim(), birth_year: f.birth_year.value ? +f.birth_year.value : null, grade: f.grade.value, note: f.note.value.trim(), caregiver_id: f.caregiver_id.value || null };
      const id = st.modal.id; st.modal = null;
      await run(() => (id ? API.updateElder(id, row) : API.addElder(row)), '저장 완료');
    },
    async med(f) {
      const days = WD.map((_, i) => (f['d' + i].checked ? i : '')).join('');
      if (!days) { toast('투약 요일을 1개 이상 선택하십시오'); return; }
      if (f.end_date.value && f.end_date.value < f.start_date.value) { toast('종료일이 시작일보다 앞설 수 없습니다'); return; }
      const old = st.modal.id ? medById(st.modal.id) : null;
      const row = { name: f.name.value.trim(), dose: f.dose.value.trim(), time: f.time.value, days, start_date: f.start_date.value, end_date: f.end_date.value || null, note: f.note.value.trim(), form: st.modal.form || old?.form || 'pouch' };
      const { id, elderId, photoBlob } = st.modal; st.modal = null;
      await run(async () => {
        if (photoBlob) row.photo = await API.uploadPhoto(st.me.center_id, elderId || old.elder_id, photoBlob);
        return id ? API.updateMed(id, row) : API.addMed({ ...row, elder_id: elderId });
      }, '저장 완료');
    },
    async dose(f) {
      const { medId, date } = st.modal, log = logOf(medId, date);
      const status = st.modal.pick || log?.status || 'given', note = f.note.value.trim(), blob = st.modal.photoBlob;
      st.modal = null;
      await run(async () => {
        const photo = blob ? await API.uploadPhoto(st.me.center_id, medById(medId).elder_id, blob) : (log?.photo || '');
        if (log) await API.confirmDose(log.id, { status, note, photo });
        else await API.logDose({ med_id: medId, date, status, note, photo });
      }, '투약 기록 저장 완료');
    },
    async req(f) {
      const row = { elder_id: f.elder_id.value, kind: f.kind.value, content: f.content.value.trim() };
      const blob = st.modal.photoBlob;
      st.modal = null; st.reqTab = 'pending';
      await run(async () => {
        if (blob) row.photo = await API.uploadPhoto(elderById(row.elder_id).center_id, row.elder_id, blob);
        await API.addRequest(row);
      }, '처방 변경 요청 전송 완료');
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
