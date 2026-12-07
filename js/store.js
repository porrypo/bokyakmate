// =============================================================
//  store.js — 데이터 주고받는 부분
//  화면(app.js)은 여기 있는 API 함수만 불러 써요.
//  - 실제 모드: Supabase (config.js에 주소·키가 있을 때)
//  - 체험 모드: 이 브라우저(localStorage)에 저장. 서버 규칙을 흉내 내서 보호자/센터가 보는 범위가 같아요.
// =============================================================
(function () {
  const cfg = window.BOKYAK_CONFIG || {};
  const LIVE = !!(cfg.url && cfg.anonKey && window.supabase);
  const toEmail = (u) => `${u.trim().toLowerCase()}@bokyakmate.local`;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const genCode = (n) => Array.from({ length: n }, () => CODE_CHARS[Math.floor(Math.random() * 32)]).join('');

  // 에러 문구를 알아듣기 쉽게
  function niceError(e) {
    const m = (e && (e.message || e.error_description || e.msg)) || String(e);
    if (/Invalid login credentials/i.test(m)) return '아이디 또는 비밀번호가 일치하지 않습니다';
    if (/already registered|already exists|profiles_username_key|duplicate key.*username/i.test(m)) return '이미 사용 중인 아이디입니다';
    if (/Database error saving new user/i.test(m)) return '이미 사용 중인 아이디이거나 입력값이 올바르지 않습니다';
    if (/dose_logs_med_id_date_key|duplicate key.*med_id/i.test(m) || e?.code === '23505') return 'DUP';
    if (/Password should be at least/i.test(m)) return '비밀번호는 6자 이상이어야 합니다';
    if (/Failed to fetch|NetworkError/i.test(m)) return '네트워크 연결을 확인하십시오';
    return SERVER_MSG[m] || m;
  }
  // 서버(SQL) 안내 문구 → 화면 표기
  const SERVER_MSG = {
    '가입 승인 코드를 다시 확인해주세요 (계약한 기관에만 발급돼요)': '가입 승인 코드가 유효하지 않습니다 (계약 기관 발급 코드)',
    '가입 승인 코드를 다시 확인해주세요 (계약한 센터에만 발급돼요)': '가입 승인 코드가 유효하지 않습니다 (계약 기관 발급 코드)',
    '관리자만 할 수 있어요': '관리자 권한이 필요합니다',
    '권한이 없어요': '접근 권한이 없습니다',
    '기관 종류를 골라주세요': '기관 유형을 선택하십시오',
    '기기 정보가 맞지 않아요': '기기 인증 정보가 일치하지 않습니다',
    '다른 센터에 등록된 기기예요': '타 기관에 등록된 기기입니다',
    '보호자 계정만 연결할 수 있어요': '보호자 계정만 연동할 수 있습니다',
    '본인은 바꿀 수 없어요': '본인 계정은 변경할 수 없습니다',
    '센터 직원 계정만 센터를 만들 수 있어요': '기관 직원 계정만 기관을 등록할 수 있습니다',
    '센터 직원 계정만 참여할 수 있어요': '기관 직원 계정만 참여할 수 있습니다',
    '센터 직원만 등록할 수 있어요': '기관 직원만 등록할 수 있습니다',
    '센터 직원만 할 수 있어요': '기관 직원 권한이 필요합니다',
    '센터 코드를 다시 확인해주세요': '기관 코드가 유효하지 않습니다',
    '어르신이 지정되지 않은 칸이에요': '수급자가 배정되지 않은 슬롯입니다',
    '연결 코드를 다시 확인해주세요': '연동 코드가 유효하지 않습니다',
    '일련번호나 기기 PIN을 다시 확인해주세요': '일련번호 또는 기기 PIN이 일치하지 않습니다',
    '장기요양기관 기호는 숫자 11자리예요': '장기요양기관 기호는 숫자 11자리입니다',
    '지금 배출할 약포지가 없어요': '배출 대상 약포지가 없습니다',
    '칸 번호가 맞지 않아요': '슬롯 번호가 유효하지 않습니다',
    '코드를 다시 확인해주세요': '코드가 유효하지 않습니다',
  };

  // ---------------------------------------------------------
  //  실제 모드: Supabase
  // ---------------------------------------------------------
  function liveAdapter() {
    const sb = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
    });
    const must = ({ data, error }) => { if (error) throw error; return data; };
    return {
      async signUp({ username, password, name, role }) {
        must(await sb.auth.signUp({ email: toEmail(username), password, options: { data: { username: username.trim().toLowerCase(), name: name.trim(), role } } }));
      },
      async signIn(username, password) { must(await sb.auth.signInWithPassword({ email: toEmail(username), password })); },
      async signOut() { await sb.auth.signOut(); },
      async uid() { const { data } = await sb.auth.getSession(); return data.session?.user?.id || null; },
      async select(table, q = {}) {
        let r = sb.from(table).select('*');
        for (const [k, v] of Object.entries(q.eq || {})) r = r.eq(k, v);
        for (const [k, v] of Object.entries(q.gte || {})) r = r.gte(k, v);
        for (const [k, v] of Object.entries(q.lte || {})) r = r.lte(k, v);
        if (q.order) r = r.order(q.order, { ascending: !q.desc });
        return must(await r.limit(5000));
      },
      async insert(table, row) { return must(await sb.from(table).insert(row).select().single()); },
      async update(table, match, patch) {
        let r = sb.from(table).update(patch);
        for (const [k, v] of Object.entries(match)) r = r.eq(k, v);
        return must(await r.select());
      },
      async remove(table, match) {
        let r = sb.from(table).delete();
        for (const [k, v] of Object.entries(match)) r = r.eq(k, v);
        must(await r);
      },
      async rpc(name, args) { return must(await sb.rpc(name, args)); },
      async upload(path, blob) { must(await sb.storage.from('photos').upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false })); },
      async photoUrl(path) { return must(await sb.storage.from('photos').createSignedUrl(path, 3600)).signedUrl; },
    };
  }

  // ---------------------------------------------------------
  //  체험 모드: 브라우저 저장소
  // ---------------------------------------------------------
  function demoAdapter() {
    const KEY = 'bokyak_demo_v1', SKEY = 'bokyak_demo_session';
    let db = null;
    const load = () => {
      if (db) return db;
      try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
      if (!db || !db.profiles) { db = seed(); save(); }
      db.staff_invites ||= []; db.activation_codes ||= seed().activation_codes;
      db.photos ||= {};
      if (db.hubs) for (const h of db.hubs) h.slots = 30;
      if (db.modules) db.modules = db.modules.filter((x) => !/^BM-M-/.test(x.uid) && x.slot);
      if (!db.hubs) { const s0 = seed(); db.hubs = s0.hubs; db.hub_secrets = s0.hub_secrets; db.modules = s0.modules; }
      return db;
    };
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };
    const session = () => { try { return localStorage.getItem(SKEY); } catch { return null; } };
    const setSession = (v) => { try { v ? localStorage.setItem(SKEY, v) : localStorage.removeItem(SKEY); } catch {} };
    const me = () => load().profiles.find((p) => p.id === session()) || null;
    const myCenter = () => { const m = me(); return m && m.role === 'center' && m.approved ? m.center_id : null; };
    const myElder = (e) => load().guardian_links.some((l) => l.guardian_id === session() && l.elder_id === e);
    const elderCenter = (e) => load().elders.find((x) => x.id === e)?.center_id;
    const err = (m) => { throw new Error(m); };

    // 서버 규칙(RLS) 흉내: 누가 어떤 줄을 볼 수 있나
    const canSee = {
      centers: (r) => r.id === me()?.center_id || load().guardian_links.some((l) => l.guardian_id === session() && elderCenter(l.elder_id) === r.id),
      profiles: (r) => r.id === session() || (r.center_id && r.center_id === myCenter()),
      elders: (r) => r.center_id === myCenter() || myElder(r.id),
      guardian_links: (r) => r.guardian_id === session() || elderCenter(r.elder_id) === myCenter(),
      meds: (r) => r.center_id === myCenter() || myElder(r.elder_id),
      dose_logs: (r) => r.center_id === myCenter() || myElder(r.elder_id),
      requests: (r) => r.center_id === myCenter() || r.guardian_id === session(),
      staff_invites: (r) => r.center_id === myCenter() && me()?.is_admin,
      hubs: (r) => !!r.center_id && r.center_id === myCenter(),
      modules: (r) => !!r.center_id && r.center_id === myCenter(),
    };
    const canWrite = {
      elders: (r) => r.center_id === myCenter(),
      meds: (r) => r.center_id === myCenter(),
      dose_logs: (r) => r.center_id === myCenter(),
      requests: (r) => r.center_id === myCenter(),
      profiles: (r) => r.id === session(),
      centers: (r) => r.id === myCenter() && me()?.is_admin,
      guardian_links: (r) => r.guardian_id === session() || elderCenter(r.elder_id) === myCenter(),
      staff_invites: (r) => r.center_id === myCenter() && me()?.is_admin && !r.used_at,
    };
    const nowIso = () => new Date().toISOString();
    const pub = (p) => { const { password, ...rest } = p; return rest; };

    function fill(table, row, isInsert) {
      const m = me();
      if (table === 'elders' && isInsert) { row.center_id = myCenter(); row.invite_code = genCode(8); row.active = row.active ?? true; row.created_at = nowIso(); }
      if (table === 'meds') { row.center_id = elderCenter(row.elder_id); if (isInsert) { row.active = row.active ?? true; row.created_at = nowIso(); } }
      if (table === 'dose_logs') {
        const med = load().meds.find((x) => x.id === row.med_id);
        if (med) { row.elder_id = med.elder_id; row.center_id = med.center_id; }
        if (row.status === 'dispensed') { row.given_by = null; row.given_by_name = '디스펜서'; }
        else { row.given_by = m?.id || null; row.given_by_name = m?.name || ''; }
        row.given_at = nowIso();
        if (isInsert) row.dispensed_at = row.status === 'dispensed' ? nowIso() : null;
      }
      if (table === 'requests') {
        if (isInsert) {
          Object.assign(row, { guardian_id: m.id, guardian_name: m.name, center_id: elderCenter(row.elder_id), status: 'pending', reply: '', handled_at: null, handled_by_name: '', created_at: nowIso() });
          if (!myElder(row.elder_id)) err('접근 권한이 없습니다');
        } else { row.handled_by_name = m.name; row.handled_at = nowIso(); }
      }
      return row;
    }
    const matches = (r, q) => Object.entries(q || {}).every(([k, v]) => r[k] === v);

    return {
      async signUp({ username, password, name, role }) {
        const u = username.trim().toLowerCase();
        if (!/^[a-z0-9_]{4,16}$/.test(u)) err('아이디는 영문 소문자·숫자 4~16자입니다');
        if (password.length < 6) err('비밀번호는 6자 이상이어야 합니다');
        if (load().profiles.some((p) => p.username === u)) err('이미 사용 중인 아이디입니다');
        const p = { id: uid(), username: u, password, name: name.trim(), role, center_id: null, approved: false, is_admin: false, created_at: nowIso() };
        db.profiles.push(p); save(); setSession(p.id);
      },
      async signIn(username, password) {
        const p = load().profiles.find((x) => x.username === username.trim().toLowerCase() && x.password === password);
        if (!p) err('아이디 또는 비밀번호가 일치하지 않습니다');
        setSession(p.id);
      },
      async signOut() { setSession(null); },
      async uid() { return me() ? session() : null; },
      async select(table, q = {}) {
        let rows = load()[table].filter(canSee[table]).filter((r) => matches(r, q.eq));
        for (const [k, v] of Object.entries(q.gte || {})) rows = rows.filter((r) => r[k] >= v);
        for (const [k, v] of Object.entries(q.lte || {})) rows = rows.filter((r) => r[k] <= v);
        if (q.order) rows.sort((a, b) => (a[q.order] < b[q.order] ? -1 : a[q.order] > b[q.order] ? 1 : 0) * (q.desc ? -1 : 1));
        return JSON.parse(JSON.stringify(table === 'profiles' ? rows.map(pub) : rows));
      },
      async insert(table, row) {
        load();
        const r = fill(table, { id: uid(), ...row }, true);
        if (table === 'requests' ? false : !canWrite[table](r)) err('접근 권한이 없습니다');
        if (table === 'dose_logs' && db.dose_logs.some((x) => x.med_id === r.med_id && x.date === r.date)) throw Object.assign(new Error('duplicate key dose_logs_med_id_date_key'), { code: '23505' });
        db[table].push(r); save();
        return JSON.parse(JSON.stringify(r));
      },
      async update(table, match, patch) {
        const out = [];
        for (const r of load()[table]) {
          if (!matches(r, match) || !canSee[table](r) || !canWrite[table](r)) continue;
          Object.assign(r, patch); fill(table, r, false); out.push(r);
        }
        save();
        return JSON.parse(JSON.stringify(out.map((r) => (table === 'profiles' ? pub(r) : r))));
      },
      async remove(table, match) {
        load();
        db[table] = db[table].filter((r) => !(matches(r, match) && canSee[table](r) && canWrite[table](r)));
        if (table === 'meds') db.dose_logs = db.dose_logs.filter((l) => db.meds.some((m) => m.id === l.med_id));
        if (table === 'elders') for (const x of db.modules) if (!db.elders.some((e) => e.id === x.elder_id)) x.elder_id = null;
        if (table === 'elders') for (const t of ['meds', 'dose_logs', 'guardian_links', 'requests']) db[t] = db[t].filter((r) => db.elders.some((e) => e.id === r.elder_id));
        save();
      },
      async rpc(name, a) {
        const m = me(); load();
        if (name === 'create_center') {
          if (m.role !== 'center' || m.center_id) err('기관 직원 계정만 기관을 등록할 수 있습니다');
          if (!/^\d{11}$/.test(a.p_org_no || '')) err('장기요양기관 기호는 숫자 11자리입니다');
          const k = db.activation_codes.find((x) => x.code === (a.p_key || '').trim().toUpperCase() && !x.used_by);
          if (!k) err('가입 승인 코드가 유효하지 않습니다 (계약 기관 발급 코드)');
          if (!['day', 'visit'].includes(a.p_kind)) err('기관 유형을 선택하십시오');
          const c = { id: uid(), name: a.p_name.trim(), org_no: a.p_org_no, kind: a.p_kind, code: genCode(6), created_at: nowIso() };
          db.centers.push(c); Object.assign(m, { center_id: c.id, approved: true, is_admin: true });
          k.used_by = c.id; k.used_at = nowIso();
        } else if (name === 'join_center') {
          if (m.role !== 'center' || m.center_id) err('기관 직원 계정만 참여할 수 있습니다');
          const code = a.p_code.trim().toUpperCase();
          const inv = db.staff_invites.find((x) => x.code === code && !x.used_at);
          if (inv) {
            Object.assign(m, { center_id: inv.center_id, approved: true, is_admin: false });
            Object.assign(inv, { used_by: m.id, used_by_name: m.name, used_at: nowIso() });
          } else {
            const c = db.centers.find((x) => x.code === code);
            if (!c) err('코드가 유효하지 않습니다');
            Object.assign(m, { center_id: c.id, approved: false, is_admin: false });
          }
        } else if (name === 'cancel_join') {
          if (!m.approved) m.center_id = null;
        } else if (name === 'approve_staff') {
          if (!(m.is_admin && m.approved)) err('관리자 권한이 필요합니다');
          const p = db.profiles.find((x) => x.id === a.p_id && x.center_id === m.center_id);
          if (p && p.id !== m.id) { if (a.p_ok) p.approved = true; else Object.assign(p, { center_id: null, approved: false, is_admin: false }); }
        } else if (name === 'link_elder') {
          if (m.role !== 'guardian') err('보호자 계정만 연동할 수 있습니다');
          const e = db.elders.find((x) => x.invite_code === a.p_code.trim().toUpperCase() && x.active);
          if (!e) err('연동 코드가 유효하지 않습니다');
          const ex = db.guardian_links.find((l) => l.guardian_id === m.id && l.elder_id === e.id);
          if (ex) ex.relation = a.p_relation || '';
          else db.guardian_links.push({ guardian_id: m.id, elder_id: e.id, guardian_name: m.name, relation: (a.p_relation || '').slice(0, 10), created_at: nowIso() });
        } else if (name === 'new_staff_invite') {
          if (!(m.is_admin && m.approved)) err('관리자 권한이 필요합니다');
          db.staff_invites.push({ code: genCode(8), center_id: m.center_id, created_by_name: m.name, used_by: null, used_by_name: '', used_at: null, created_at: nowIso() });
        } else if (name === 'register_hub') {
          if (!myCenter()) err('기관 직원만 등록할 수 있습니다');
          const sec = db.hub_secrets.find((x) => x.serial === (a.p_serial || '').trim().toUpperCase() && x.secret === (a.p_secret || '').trim());
          const h = sec && db.hubs.find((x) => x.serial === sec.serial);
          if (!h) err('일련번호 또는 기기 PIN이 일치하지 않습니다');
          if (h.center_id && h.center_id !== myCenter()) err('타 기관에 등록된 기기입니다');
          h.center_id = myCenter(); h.name = (a.p_name || '').trim() || h.name || '디스펜서';
        } else if (name === 'remove_hub') {
          const h = db.hubs.find((x) => x.id === a.p_hub && x.center_id === myCenter());
          if (!h || !m.is_admin) err('관리자 권한이 필요합니다');
          db.modules = db.modules.filter((x) => x.hub_id !== h.id);
          Object.assign(h, { center_id: null, name: '' });
        } else if (name === 'sim_hub_report') {
          const h = db.hubs.find((x) => x.id === a.p_hub && x.center_id === myCenter());
          if (!h) err('접근 권한이 없습니다');
          h.last_seen = nowIso();
          const list = (a.p_modules || []).map((x) => ({ uid: String(x.uid).trim().toUpperCase(), slot: x.slot }));
          for (const x of db.modules) if (x.hub_id === h.id && !list.some((y) => y.uid === x.uid)) Object.assign(x, { attached: false, slot: null, hub_id: null });
          for (const y of list) {
            let x = db.modules.find((z) => z.uid === y.uid);
            if (!x) { x = { uid: y.uid, center_id: h.center_id, elder_id: null, created_at: nowIso() }; db.modules.push(x); }
            if (x.center_id !== h.center_id) x.elder_id = null;
            Object.assign(x, { center_id: h.center_id, hub_id: h.id, slot: y.slot, attached: true, last_seen: nowIso() });
          }
        } else if (name === 'assign_slot') {
          const h = db.hubs.find((x) => x.id === a.p_hub && x.center_id === myCenter());
          if (!h) err('접근 권한이 없습니다');
          if (!(a.p_slot >= 1 && a.p_slot <= (h.slots || 30))) err('슬롯 번호가 유효하지 않습니다');
          const v = `${h.serial}-${String(a.p_slot).padStart(2, '0')}`;
          db.modules = db.modules.filter((x) => x.uid !== v && (!a.p_elder || x.elder_id !== a.p_elder));
          if (a.p_elder) {
            if (elderCenter(a.p_elder) !== myCenter()) err('접근 권한이 없습니다');
            db.modules.push({ uid: v, center_id: h.center_id, hub_id: h.id, slot: a.p_slot, elder_id: a.p_elder, attached: true, last_seen: nowIso(), created_at: nowIso() });
          }
        } else if (name === 'sim_dispense') {
          const h = db.hubs.find((x) => x.id === a.p_hub && x.center_id === myCenter());
          if (!h) err('접근 권한이 없습니다');
          const x = db.modules.find((z) => z.uid === a.p_uid && z.hub_id === h.id && z.attached);
          if (!x?.elder_id) err('수급자가 배정되지 않은 슬롯입니다');
          const now = new Date(), d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          const ok = db.meds.filter((md) => md.elder_id === x.elder_id && md.active && (md.form || 'pouch') === 'pouch' && md.start_date <= d && (!md.end_date || md.end_date >= d)
            && md.days.includes(String(now.getDay())) && !db.dose_logs.some((l) => l.med_id === md.id && l.date === d));
          if (!ok.length) err('배출 대상 약포지가 없습니다');
          const slot = ok.map((md) => md.time).sort()[0];
          for (const md of ok.filter((y) => y.time === slot)) db.dose_logs.push(fill('dose_logs', { id: uid(), med_id: md.id, date: d, status: 'dispensed', note: '', photo: '' }, true));
          save();
          return slot;
        } else if (name === 'assign_module') {
          if (!myCenter()) err('기관 직원 권한이 필요합니다');
          const v = (a.p_uid || '').trim().toUpperCase();
          if (!/^[A-Z0-9-]{4,24}$/.test(v)) err('모듈 번호 형식 오류');
          let x = db.modules.find((z) => z.uid === v);
          if (x && x.center_id && x.center_id !== myCenter()) err('타 기관의 모듈입니다');
          if (a.p_elder && elderCenter(a.p_elder) !== myCenter()) err('접근 권한이 없습니다');
          if (a.p_elder) for (const z of db.modules) if (z.elder_id === a.p_elder && z.uid !== v) z.elder_id = null;
          if (!x) { x = { uid: v, hub_id: null, slot: null, attached: false, last_seen: null, created_at: nowIso() }; db.modules.push(x); }
          Object.assign(x, { center_id: myCenter(), elder_id: a.p_elder || null });
        } else if (name === 'new_invite_code') {
          const e = db.elders.find((x) => x.id === a.p_elder && x.center_id === myCenter());
          if (!e) err('접근 권한이 없습니다');
          e.invite_code = genCode(8);
        }
        save();
        return null;
      },
      async upload(path, blob) {
        const [c, e] = path.split('/');
        const ok = elderCenter(e) === c && (c === myCenter() || myElder(e));
        if (!ok) err('접근 권한이 없습니다');
        const url = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
        load().photos[path] = url;
        try { save(); } catch { err('사진 저장 공간이 부족합니다'); }
      },
      async photoUrl(path) {
        const [c, e] = path.split('/');
        if (!(c === myCenter() || myElder(e))) err('접근 권한이 없습니다');
        return load().photos[path] || '';
      },
      reset() { db = seed(); save(); setSession(null); },
    };
  }

  // 체험 모드 처음 데이터
  const HUBS = [['BM-HUB-0001', '2841'], ['BM-HUB-0002', '5937'], ['BM-HUB-0003', '1406'], ['BM-HUB-0004', '7720'], ['BM-HUB-0005', '3358']];
  function seed() {
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(today); start.setDate(start.getDate() - 45);
    const C = uid();
    const staff = { id: uid(), username: 'demo_center', password: '123456', name: '김요양', role: 'center', center_id: C, approved: true, is_admin: true, created_at: start.toISOString() };
    const staff2 = { id: uid(), username: 'demo_staff', password: '123456', name: '이복지', role: 'center', center_id: C, approved: true, is_admin: false, created_at: start.toISOString() };
    const fam = { id: uid(), username: 'demo_family', password: '123456', name: '박보호', role: 'guardian', center_id: null, approved: false, is_admin: false, created_at: start.toISOString() };
    const E = [
      ['이순자', 1942, '3등급', '연하곤란 · 소량씩 물과 함께 투약'],
      ['김영수', 1938, '4등급', ''],
      ['박말순', 1945, '인지지원등급', '투약 시 직원 입회 필요'],
      ['최덕배', 1940, '5등급', ''],
      ['정옥희', 1944, '4등급', '화·목 오후 외래 진료'],
    ].map(([name, birth_year, grade, note], i) => ({ id: uid(), center_id: C, name, birth_year, grade, note, caregiver_id: i % 2 ? staff2.id : staff.id, invite_code: genCode(8), active: true, created_at: start.toISOString() }));
    const M = [];
    // 체험용: 오늘이 주말이어도 화면이 비지 않게 오늘 요일을 넣어 둠
    const wdToday = String(today.getDay());
    const withToday = (days) => (days.includes(wdToday) ? days : [...days, wdToday].sort().join(''));
    const med = (e, name, dose, time, note = '', days = '12345', form = 'pouch') => M.push({ id: uid(), center_id: C, elder_id: E[e].id, name, dose, time, form, photo: '', days: withToday(days), start_date: ymd(start), end_date: null, note, active: true, created_at: start.toISOString() });
    med(0, '중식 후 조제약 (혈압·당뇨)', '1포', '12:30', '식후 30분');
    med(0, '칼슘·비타민D', '1정', '15:00', '간식 후', '12345', 'bottle');
    med(1, '중식 후 조제약 (혈압)', '1포', '12:30', '식후 30분');
    med(2, '중식 후 조제약', '1포', '12:30', '식후');
    med(2, '관절염 치료제', '1정', '17:30', '석식 후', '135', 'bottle');
    med(1, '락툴로오스 시럽', '15ml', '12:30', '중식 후', '12345', 'liquid');
    med(3, '아스피린 100mg', '1정', '10:00', '등원 직후 물과 함께', '12345', 'bottle');
    med(3, '중식 후 조제약 (당뇨)', '1포', '12:30', '식후 30분');
    med(4, '중식 후 조제약 (혈압)', '1포', '12:30', '식후 30분', '135');
    const L = [];
    const rnd = (() => { let s = 7; return () => (s = (s * 9301 + 49297) % 233280) / 233280; })();
    for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
      const day = ymd(d), isToday = day === ymd(today);
      for (const m of M) {
        if (!m.days.includes(String(d.getDay()))) continue;
        if (isToday && m.time >= '12:00') continue; // 오늘은 오전 약까지만 드린 상태로 시작
        const r = rnd();
        if (r < 0.04) continue; // 가끔 기록 빠짐 (누락)
        const status = r < 0.07 ? 'refused' : r < 0.09 ? 'partial' : r < 0.12 ? 'held' : 'given';
        const by = rnd() < 0.6 ? staff : staff2;
        const at = new Date(d); const [h, mi] = m.time.split(':').map(Number); at.setHours(h, mi + Math.floor(rnd() * 20));
        L.push({ id: uid(), center_id: C, elder_id: m.elder_id, med_id: m.id, date: day, status, note: status === 'refused' ? '투약 거부 의사 표현' : status === 'partial' ? '1/2 복용' : status === 'held' ? '외래 진료로 조기 귀가' : '', photo: '', given_by: by.id, given_by_name: by.name, given_at: at.toISOString() });
      }
    }
    const R = [{ photo: '', id: uid(), center_id: C, elder_id: E[0].id, guardian_id: fam.id, guardian_name: fam.name, kind: 'change', content: '외래 진료 결과 혈압약 용량이 변경되었습니다. 변경된 약봉투는 다음 주 월요일부터 지참하겠습니다.', status: 'pending', reply: '', handled_by_name: '', handled_at: null, created_at: new Date(Date.now() - 3 * 3600e3).toISOString() }];
    const H = HUBS.map(([serial], i) => ({ id: uid(), serial, center_id: i ? null : C, name: i ? '' : '1층 관리실', slots: 30, last_seen: i ? null : new Date().toISOString(), created_at: start.toISOString() }));
    return {
      centers: [{ id: C, name: '햇살 주야간보호센터', org_no: '11111000001', kind: 'day', code: 'HAES24', created_at: start.toISOString() }],
      activation_codes: ['BOKYAK-DEMO-01', 'BOKYAK-DEMO-02', 'BOKYAK-DEMO-03', 'BOKYAK-DEMO-04', 'BOKYAK-DEMO-05'].map((code) => ({ code, used_by: null, used_at: null })),
      staff_invites: [],
      profiles: [staff, staff2, fam],
      elders: E,
      guardian_links: [{ guardian_id: fam.id, elder_id: E[0].id, guardian_name: fam.name, relation: '딸', created_at: start.toISOString() }],
      meds: M, dose_logs: L, requests: R, photos: {},
      hubs: H,
      hub_secrets: HUBS.map(([serial, secret]) => ({ serial, secret })),
      modules: E.slice(0, 4).map((e, i) => ({ uid: `${H[0].serial}-${String(i + 1).padStart(2, '0')}`, center_id: C, hub_id: H[0].id, slot: i + 1, elder_id: e.id, attached: true, last_seen: start.toISOString(), created_at: start.toISOString() })),
    };
  }

  // ---------------------------------------------------------
  //  화면에서 쓰는 함수
  // ---------------------------------------------------------
  const db = LIVE ? liveAdapter() : demoAdapter();
  const wrap = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { throw new Error(niceError(e)); } };

  const API = {
    mode: LIVE ? 'live' : 'demo',
    signUp: wrap((f) => db.signUp(f)),
    signIn: wrap((u, p) => db.signIn(u, p)),
    signOut: wrap(() => db.signOut()),
    async me() {
      const id = await db.uid();
      if (!id) return null;
      const rows = await db.select('profiles', { eq: { id } });
      return rows[0] || null;
    },
    // 로그인한 사람이 볼 수 있는 것 전부 (기록은 따로)
    loadAll: wrap(async () => {
      const [centers, profiles, elders, links, meds, requests, invites, hubs, modules] = await Promise.all([
        db.select('centers'), db.select('profiles'), db.select('elders', { order: 'name' }),
        db.select('guardian_links'), db.select('meds', { order: 'time' }), db.select('requests', { order: 'created_at', desc: true }),
        db.select('staff_invites'), db.select('hubs', { order: 'created_at' }), db.select('modules', { order: 'uid' }),
      ]);
      return { centers, profiles, elders, links, meds, requests, invites, hubs, modules };
    }),
    loadLogs: wrap((from, to) => db.select('dose_logs', { gte: { date: from }, lte: { date: to } })),

    createCenter: wrap((name, orgNo, key, kind) => db.rpc('create_center', { p_name: name, p_org_no: orgNo, p_key: key, p_kind: kind })),
    // 사진: 센터ID/어르신ID/파일명 경로로 올리고, 볼 때는 잠깐 쓰는 주소를 받아요
    uploadPhoto: wrap(async (centerId, elderId, blob) => {
      const path = `${centerId}/${elderId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      await db.upload(path, blob);
      return path;
    }),
    photoUrl: wrap((path) => db.photoUrl(path)),
    newStaffInvite: wrap(() => db.rpc('new_staff_invite', {})),
    deleteInvite: wrap((code) => db.remove('staff_invites', { code })),
    joinCenter: wrap((code) => db.rpc('join_center', { p_code: code })),
    cancelJoin: wrap(() => db.rpc('cancel_join', {})),
    approveStaff: wrap((id, ok) => db.rpc('approve_staff', { p_id: id, p_ok: ok })),
    linkElder: wrap((code, relation) => db.rpc('link_elder', { p_code: code, p_relation: relation })),
    newInviteCode: wrap((elderId) => db.rpc('new_invite_code', { p_elder: elderId })),
    registerHub: wrap((serial, secret, name) => db.rpc('register_hub', { p_serial: serial, p_secret: secret, p_name: name })),
    removeHub: wrap((id) => db.rpc('remove_hub', { p_hub: id })),
    simHubReport: wrap((id, list) => db.rpc('sim_hub_report', { p_hub: id, p_modules: list })),
    assignModule: wrap((moduleUid, elderId) => db.rpc('assign_module', { p_uid: moduleUid, p_elder: elderId || null })),
    unlink: wrap((guardianId, elderId) => db.remove('guardian_links', { guardian_id: guardianId, elder_id: elderId })),

    addElder: wrap((row) => db.insert('elders', row)),
    updateElder: wrap((id, patch) => db.update('elders', { id }, patch)),
    deleteElder: wrap((id) => db.remove('elders', { id })),
    addMed: wrap((row) => db.insert('meds', row)),
    updateMed: wrap((id, patch) => db.update('meds', { id }, patch)),
    deleteMed: wrap((id) => db.remove('meds', { id })),
    logDose: wrap((row) => db.insert('dose_logs', row)),
    // 배출됨 → 복용 완료/일부/거부로 바꾸기 (배출 시각은 그대로)
    confirmDose: wrap((id, patch) => db.update('dose_logs', { id }, patch)),
    assignSlot: wrap((hubId, slot, elderId) => db.rpc('assign_slot', { p_hub: hubId, p_slot: slot, p_elder: elderId || null })),
    simDispense: wrap((hubId, moduleUid) => db.rpc('sim_dispense', { p_hub: hubId, p_uid: moduleUid })),
    undoDose: wrap((id) => db.remove('dose_logs', { id })),
    addRequest: wrap((row) => db.insert('requests', row)),
    handleRequest: wrap((id, patch) => db.update('requests', { id }, patch)),
    deleteRequest: wrap((id) => db.remove('requests', { id })),
    updateMyName: wrap((id, name) => db.update('profiles', { id }, { name })),
    updateCenterName: wrap((id, name) => db.update('centers', { id }, { name })),
    resetDemo() { if (!LIVE) db.reset(); },
  };
  window.API = API;
})();
