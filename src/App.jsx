import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LayoutDashboard, PlayCircle, StopCircle, PackageSearch, Boxes,
  History as HistoryIcon, ShieldCheck, Users, LogOut, X,
  AlertTriangle, Download, Printer, RefreshCw, Lock, Unlock, ChevronRight
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from './supabaseClient';
import * as db from './lib/db';

/* ---------------------------------------------------------------- */
/* Domain constants                                                  */
/* ---------------------------------------------------------------- */

const BRANDS = [
  { key: 'tele2', name: 'Tele2' },
  { key: 'altel', name: 'Altel' },
];
const CATEGORIES = [
  { key: 'mnp', name: 'MNP' },
  { key: 'zamena', name: 'Замена' },
  { key: 'sp500', name: 'SP500' },
];
const posKey = (b, c) => `${b}:${c}`;
const brandOf = k => BRANDS.find(b => b.key === k);
const catOf = k => CATEGORIES.find(c => c.key === k);

function fmtDate(iso) { return new Date(iso).toLocaleDateString('ru-RU'); }
function fmtTime(iso) { return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
function fmtDateTime(iso) { return fmtDate(iso) + ', ' + fmtTime(iso); }

/* ---------------------------------------------------------------- */
/* Root                                                               */
/* ---------------------------------------------------------------- */

export default function App() {
  // Публичный список профилей (нужен для экрана входа даже до авторизации)
  const [profiles, setProfiles] = useState([]);
  const [profilesLoading, setProfilesLoading] = useState(true);

  // Текущая сессия (профиль авторизованного пользователя)
  const [profile, setProfile] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // Бизнес-данные (только для авторизованных — см. RLS в schema.sql)
  const [positions, setPositions] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [moves, setMoves] = useState([]);
  const [audit, setAudit] = useState([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  const [page, setPage] = useState('dashboard');
  const [toast, setToast] = useState(null);

  const showToast = (msg, type = 'ok') => setToast({ msg, type, id: Date.now() });
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const loadProfiles = useCallback(async () => {
    try { setProfiles(await db.fetchAllProfiles()); }
    catch (e) { /* при отсутствии сети экран входа просто будет пуст */ }
    finally { setProfilesLoading(false); }
  }, []);
  useEffect(() => { loadProfiles(); }, [loadProfiles]);

  const loadAll = useCallback(async () => {
    try {
      const [pos, s, m, a] = await Promise.all([
        db.fetchPositions(), db.fetchShifts(), db.fetchMovements(), db.fetchAudit(),
      ]);
      setPositions(pos); setShifts(s); setMoves(m); setAudit(a);
    } finally {
      setDataLoaded(true);
    }
  }, []);

  // Инициализация авторизации + подписка на её изменения
  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        try {
          const prof = await db.fetchProfile(session.user.id);
          if (!mounted) return;
          if (prof.active) setProfile(prof);
          else { setProfile(null); await db.signOut(); }
        } catch (e) { if (mounted) setProfile(null); }
      }
      if (mounted) setAuthReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (session?.user) {
        try {
          const prof = await db.fetchProfile(session.user.id);
          setProfile(prof.active ? prof : null);
        } catch (e) { setProfile(null); }
      } else {
        setProfile(null);
        setDataLoaded(false);
      }
    });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, []);

  // Загрузка бизнес-данных + realtime-подписка после входа
  useEffect(() => {
    if (!profile) return;
    loadAll();
    const unsub = db.subscribeRealtime(() => { loadAll(); loadProfiles(); });
    return unsub;
  }, [profile, loadAll, loadProfiles]);

  // Автовыход по бездействию
  useEffect(() => {
    if (!profile) return;
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await db.signOut();
        showToast('Сессия завершена из-за бездействия', 'warn');
      }, 15 * 60 * 1000);
    };
    const events = ['mousemove', 'keydown', 'click', 'touchstart'];
    events.forEach(e => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(timer); events.forEach(e => window.removeEventListener(e, reset)); };
  }, [profile]);

  // core.stock/core.thresholds/core.users — та же форма, что и раньше,
  // но собранная из таблиц positions/profiles, чтобы страницы ниже
  // почти не пришлось менять.
  const core = useMemo(() => {
    const stock = {};
    const thresholds = {};
    positions.forEach(p => {
      const k = posKey(p.brand, p.category);
      stock[k] = { qty: p.qty, updatedAt: p.updated_at, updatedBy: p.updated_by };
      thresholds[k] = p.threshold;
    });
    return {
      users: profiles.map(p => ({ id: p.id, name: p.name, username: p.username, role: p.role, active: p.active })),
      stock,
      thresholds,
    };
  }, [positions, profiles]);

  const openShift = useMemo(() => shifts.find(s => s.status === 'open') || null, [shifts]);

  async function handleLogin(username, pin) {
    setLoginBusy(true);
    setLoginError('');
    try {
      await db.signIn(username, pin);
      setPage('dashboard');
    } catch (e) {
      setLoginError('Неверный PIN-код.');
    } finally {
      setLoginBusy(false);
    }
  }
  async function handleLogout() { await db.signOut(); }

  if (!authReady || profilesLoading) {
    return <div className="simreg"><style>{CSS}</style><div className="sr-loading">Загрузка данных…</div></div>;
  }

  if (!profile) {
    return (
      <div className="simreg">
        <style>{CSS}</style>
        <LoginScreen users={core.users} onLogin={handleLogin} error={loginError} busy={loginBusy} />
      </div>
    );
  }

  if (!dataLoaded) {
    return <div className="simreg"><style>{CSS}</style><div className="sr-loading">Загрузка данных…</div></div>;
  }

  const session = profile; // { id, name, username, role, active }

  return (
    <div className="simreg">
      <style>{CSS}</style>
      <Sidebar role={session.role} page={page} setPage={setPage} openShift={openShift} session={session} />
      <div className="sr-main">
        <TopBar session={session} onLogout={handleLogout} onRefresh={loadAll} />
        <div className="sr-content">
          {page === 'dashboard' && (
            <DashboardPage core={core} moves={moves} shifts={shifts} session={session} setPage={setPage}
              showToast={showToast} onChanged={loadAll} />
          )}
          {page === 'shift' && session.role === 'employee' && (
            <ShiftPage core={core} moves={moves} shifts={shifts} session={session}
              showToast={showToast} onChanged={loadAll} openShift={openShift} />
          )}
          {page === 'balances' && <BalancesPage core={core} />}
          {page === 'warehouse' && session.role === 'admin' && (
            <WarehousePage core={core} moves={moves}
              session={session} showToast={showToast} onChanged={loadAll} />
          )}
          {page === 'history' && (
            <HistoryPage moves={moves} core={core} session={session}
              showToast={showToast} onChanged={loadAll} />
          )}
          {page === 'audit' && session.role === 'admin' && (
            <AuditPage audit={audit} core={core} shifts={shifts} moves={moves} />
          )}
          {page === 'employees' && session.role === 'admin' && (
            <EmployeesPage core={core} session={session} showToast={showToast}
              onChanged={() => { loadProfiles(); loadAll(); }} />
          )}
        </div>
      </div>
      {toast && <Toast toast={toast} />}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Login                                                              */
/* ---------------------------------------------------------------- */

function LoginScreen({ users, onLogin, error, busy }) {
  const [selected, setSelected] = useState(null);
  const [pin, setPin] = useState('');
  const activeUsers = users.filter(u => u.active);

  function submit(e) {
    e.preventDefault();
    if (!selected || busy) return;
    onLogin(selected.username, pin);
    setPin('');
  }

  return (
    <div className="sr-login">
      <div className="sr-login-card">
        <div className="sr-brandmark">
          <span className="dot dot-t2" /><span className="dot dot-al" />
        </div>
        <h1>СИМ-Реестр</h1>
        <p className="sr-tagline">Учет SIM-карт Tele2, Altel</p>

        {!selected ? (
          <div className="sr-user-list">
            {activeUsers.map(u => (
              <button key={u.id} className="sr-user-pick" onClick={() => { setSelected(u); setError(''); }}>
                <span className="sr-user-name">{u.name}</span>
                <span className={'sr-role-badge role-' + u.role}>{u.role === 'admin' ? 'Администратор' : 'Сотрудник'}</span>
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={submit} className="sr-pin-form">
            <div className="sr-pin-user">
              {selected.name}
              <button type="button" className="sr-link" onClick={() => { setSelected(null); setPin(''); setError(''); }}>сменить</button>
            </div>
            <input autoFocus type="password" inputMode="numeric" maxLength={6} value={pin}
              onChange={e => setPin(e.target.value.replace(/\D/g, ''))} placeholder="PIN-код" className="sr-input sr-pin-input" />
            {error && <div className="sr-error">{error}</div>}
            <button type="submit" className="sr-btn sr-btn-primary" disabled={busy}>{busy ? 'Проверка…' : 'Войти'}</button>
          </form>
        )}
        <div className="sr-demo-hint">
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Shell: sidebar / topbar / toast                                   */
/* ---------------------------------------------------------------- */

function Sidebar({ role, page, setPage, openShift, session }) {
  const items = [
    { key: 'dashboard', label: 'Дашборд', icon: LayoutDashboard },
    { key: 'shift', label: 'Моя смена', icon: PlayCircle, employeeOnly: true },
    { key: 'balances', label: 'Остатки', icon: Boxes },
    { key: 'warehouse', label: 'Склад', icon: PackageSearch, adminOnly: true },
    { key: 'history', label: 'История', icon: HistoryIcon },
    { key: 'audit', label: 'Аудит', icon: ShieldCheck, adminOnly: true },
    { key: 'employees', label: 'Сотрудники', icon: Users, adminOnly: true },
  ];
  return (
    <div className="sr-sidebar">
      <div className="sr-brandmark sr-brandmark-side">
        <span className="dot dot-t2" /><span className="dot dot-al" />
        <span className="sr-brand-name">СИМ-Реестр</span>
      </div>
      <nav className="sr-nav">
        {items.filter(i => !(i.adminOnly && role !== 'admin') && !(i.employeeOnly && role !== 'employee')).map(i => {
          const Icon = i.icon;
          return (
            <button key={i.key} className={'sr-nav-item' + (page === i.key ? ' active' : '')} onClick={() => setPage(i.key)}>
              <Icon size={18} /> <span>{i.label}</span>
            </button>
          );
        })}
      </nav>
      <div className="sr-sidebar-foot">
        {openShift ? (
          <div className="sr-shift-pill open"><Unlock size={13} /> Смена открыта{openShift.employeeId === session.id ? '' : ': ' + openShift.employeeName}</div>
        ) : (
          <div className="sr-shift-pill closed"><Lock size={13} /> Смена закрыта</div>
        )}
      </div>
    </div>
  );
}

function TopBar({ session, onLogout, onRefresh }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  return (
    <div className="sr-topbar">
      <div className="sr-topbar-time">
        {now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })} · {now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
      </div>
      <div className="sr-topbar-user">
        <span className={'sr-role-badge role-' + session.role}>{session.role === 'admin' ? 'Администратор' : 'Сотрудник'}</span>
        <span className="sr-topbar-name">{session.name}</span>
        <button className="sr-icon-btn" onClick={onRefresh} title="Обновить данные"><RefreshCw size={16} /></button>
        <button className="sr-icon-btn" onClick={onLogout} title="Выйти"><LogOut size={16} /></button>
      </div>
    </div>
  );
}

function Toast({ toast }) {
  return <div className={'sr-toast toast-' + toast.type}>{toast.msg}</div>;
}

/* ---------------------------------------------------------------- */
/* Shared bits                                                       */
/* ---------------------------------------------------------------- */

function BrandTag({ brand }) {
  const b = brandOf(brand);
  return <span className={'sr-brand-tag brand-' + brand}>{b ? b.name : brand}</span>;
}
function TypeTag({ type }) {
  const cls = type === 'Поступление' ? 'good' : type === 'Списание' ? 'bad' : type === 'Отмена' ? 'muted' : 'warn';
  return <span className={'sr-type-tag type-' + cls}>{type}</span>;
}
function MovementMiniList({ items }) {
  if (!items.length) return <div className="sr-empty">Пока нет записей</div>;
  return (
    <div className="sr-mini-list">
      {items.slice(0, 10).map(m => (
        <div key={m.id} className={'sr-mini-row' + (m.status === 'cancelled' ? ' cancelled' : '')}>
          <BrandTag brand={m.brand} />
          <span>{catOf(m.category) ? catOf(m.category).name : m.category}</span>
          <span className="mono">{m.type === 'Списание' ? '-' : m.type === 'Поступление' ? '+' : ''}{m.qty}</span>
          <TypeTag type={m.type} />
          <span className="sr-mini-who">{m.employeeName}</span>
          <span className="mono sr-mini-time">{fmtTime(m.ts)}</span>
        </div>
      ))}
    </div>
  );
}
function Modal({ title, children, onClose }) {
  return (
    <div className="sr-modal-backdrop" onClick={onClose}>
      <div className="sr-modal" onClick={e => e.stopPropagation()}>
        <div className="sr-modal-head"><h3>{title}</h3><button className="sr-icon-btn" onClick={onClose}><X size={16} /></button></div>
        <div className="sr-modal-body">{children}</div>
      </div>
    </div>
  );
}
function StatCard({ label, value, accent }) {
  return (
    <div className={'sr-stat sr-stat-' + accent}>
      <div className="sr-stat-value">{value}</div>
      <div className="sr-stat-label">{label}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Dashboard                                                          */
/* ---------------------------------------------------------------- */

function DashboardPage({ core, moves, shifts, session, setPage, showToast, onChanged }) {
  const todayStr = new Date().toDateString();
  const todays = moves.filter(m => new Date(m.ts).toDateString() === todayStr && m.status !== 'cancelled');
  const writtenOff = todays.filter(m => m.type === 'Списание').reduce((s, m) => s + m.qty, 0);
  const received = todays.filter(m => m.type === 'Поступление').reduce((s, m) => s + m.qty, 0);
  const totalTele2 = CATEGORIES.reduce((s, c) => s + ((core.stock[posKey('tele2', c.key)] || {}).qty || 0), 0);
  const totalAltel = CATEGORIES.reduce((s, c) => s + ((core.stock[posKey('altel', c.key)] || {}).qty || 0), 0);
  const opsToday = todays.length;
  const recent = moves.slice(0, 8);
  const myOpenShift = shifts.find(s => s.status === 'open' && s.employeeId === session.id);
  const openShift = shifts.find(s => s.status === 'open');
  const [forceModal, setForceModal] = useState(false);

  async function forceClose(reason) {
    try {
      await db.forceCloseShiftRpc(openShift.id, reason);
      setForceModal(false);
      showToast('Смена закрыта принудительно');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось закрыть смену', 'bad');
    }
  }

  return (
    <div className="sr-page">
      <h2 className="sr-page-title">Дашборд</h2>

      {session.role === 'employee' && (
        myOpenShift ? (
          <div className="sr-banner banner-good">Ваша смена открыта с {fmtTime(myOpenShift.openedAt)}. Не забудьте закрыть её в конце дня.</div>
        ) : (
          <div className="sr-banner banner-warn">У вас нет открытой смены. Откройте её на странице «Моя смена», чтобы вносить отчёты.</div>
        )
      )}

      {session.role === 'admin' && openShift && (
        <div className="sr-banner banner-warn">
          <AlertTriangle size={16} /> Смена сотрудника «{openShift.employeeName}» открыта с {fmtDateTime(openShift.openedAt)} и ещё не закрыта.
          <button className="sr-link" onClick={() => setForceModal(true)}>закрыть принудительно</button>
        </div>
      )}

      <div className="sr-cards-grid">
        <StatCard label="Остаток Tele2" value={totalTele2} accent="tele2" />
        <StatCard label="Остаток Altel" value={totalAltel} accent="altel" />
        <StatCard label="Списано сегодня" value={writtenOff} accent="bad" />
        <StatCard label="Поступило сегодня" value={received} accent="good" />
        <StatCard label="Операций сегодня" value={opsToday} accent="ink" />
      </div>

      <div className="sr-card sr-recent">
        <div className="sr-card-head"><h3>Последние действия</h3>
          <button className="sr-link" onClick={() => setPage('history')}>Вся история <ChevronRight size={14} /></button>
        </div>
        <MovementMiniList items={recent} />
      </div>

      {forceModal && (
        <Modal title="Принудительное закрытие смены" onClose={() => setForceModal(false)}>
          <ForceCloseBody shift={openShift} onSubmit={forceClose} onClose={() => setForceModal(false)} />
        </Modal>
      )}
    </div>
  );
}

function ForceCloseBody({ shift, onSubmit, onClose }) {
  const [reason, setReason] = useState('');
  return (
    <>
      <p>Смена сотрудника «{shift.employeeName}» открыта с {fmtDateTime(shift.openedAt)} и не была закрыта самостоятельно.</p>
      <label>Причина принудительного закрытия
        <input autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder="Например: сотрудник закончил без закрытия смены" />
      </label>
      <div className="sr-modal-actions">
        <button className="sr-btn sr-btn-ghost" onClick={onClose}>Отмена</button>
        <button className="sr-btn sr-btn-danger" disabled={!reason} onClick={() => onSubmit(reason)}>Закрыть смену</button>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- */
/* Shift page (employee)                                             */
/* ---------------------------------------------------------------- */

function ShiftPage({ core, moves, shifts, session, showToast, onChanged, openShift }) {
  const [form, setForm] = useState({ brand: 'tele2', category: 'mnp', qty: '' });
  const [confirmClose, setConfirmClose] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const myShift = openShift && openShift.employeeId === session.id ? openShift : null;
  const blockedByOther = openShift && openShift.employeeId !== session.id ? openShift : null;
  const myReportsThisShift = myShift ? moves.filter(m => m.shiftId === myShift.id) : [];

  async function openMyShift() {
    if (openShift) { showToast('Сначала нужно закрыть текущую смену.', 'bad'); return; }
    try {
      await db.openShiftRpc();
      showToast('Смена открыта');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось открыть смену', 'bad');
    }
  }

  async function submitReport(e) {
    e.preventDefault();
    if (!myShift) { showToast('Нет открытой смены', 'bad'); return; }
    const qty = parseInt(form.qty, 10);
    if (!qty || qty <= 0) { showToast('Укажите количество больше нуля', 'bad'); return; }
    setBusy(true);
    try {
      await db.submitReportRpc(form.brand, form.category, qty);
      setForm({ ...form, qty: '' });
      showToast('Отчёт сохранён, остаток обновлён');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось сохранить отчёт', 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function closeMyShift() {
    if (!myShift) return;
    try {
      await db.closeShiftRpc(myShift.id);
      setConfirmClose(false); setChecked(false);
      showToast('Смена закрыта. Хорошего вечера!');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось закрыть смену', 'bad');
    }
  }

  return (
    <div className="sr-page">
      <h2 className="sr-page-title">Моя смена</h2>

      {blockedByOther && (
        <div className="sr-banner banner-bad">
          <AlertTriangle size={16} /> Смена сотрудника «{blockedByOther.employeeName}» ещё не закрыта (открыта {fmtDateTime(blockedByOther.openedAt)}).
          Начать новую смену нельзя, пока предыдущая не закрыта. Администратор уведомлён.
        </div>
      )}

      {!openShift && (
        <div className="sr-card sr-shift-open-card">
          <p>Смена сейчас закрыта. Откройте смену, чтобы вносить отчёты по SIM-картам.</p>
          <button className="sr-btn sr-btn-primary" onClick={openMyShift}><PlayCircle size={16} /> Открыть смену</button>
        </div>
      )}

      {myShift && (
        <>
          <div className="sr-card sr-ledger-card">
            <div className="sr-card-head">
              <h3>Отчёт за смену</h3>
              <span className="sr-shift-since">открыта {fmtTime(myShift.openedAt)}</span>
            </div>
            <p className="sr-hint">Перенесите данные из бумажной тетради. После отправки запись нельзя изменить — только администратор может её отменить.</p>
            <form onSubmit={submitReport} className="sr-form-row">
              <label>Бренд
                <select value={form.brand} onChange={e => setForm({ ...form, brand: e.target.value })}>
                  {BRANDS.map(b => <option key={b.key} value={b.key}>{b.name}</option>)}
                </select>
              </label>
              <label>Категория
                <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}
                </select>
              </label>
              <label>Количество
                <input type="number" min="1" value={form.qty} onChange={e => setForm({ ...form, qty: e.target.value })} placeholder="0" />
              </label>
              <button type="submit" className="sr-btn sr-btn-primary" disabled={busy}>{busy ? 'Отправка…' : 'Отправить отчёт'}</button>
            </form>
          </div>

          <div className="sr-card">
            <h3>Отчёты за текущую смену ({myReportsThisShift.length})</h3>
            <MovementMiniList items={myReportsThisShift} />
          </div>

          <div className="sr-card sr-close-card">
            <button className="sr-btn sr-btn-outline" onClick={() => setConfirmClose(true)}><StopCircle size={16} /> Закрыть смену</button>
          </div>
        </>
      )}

      {confirmClose && (
        <Modal title="Закрытие смены" onClose={() => setConfirmClose(false)}>
          <div className="sr-receipt">
            <p>Вы внесли <b>{myReportsThisShift.length}</b> отчёт(ов) за эту смену.</p>
            <label className="sr-checkline">
              <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
              Я сверил(а) данные с бумажной тетрадью — все списания внесены верно.
            </label>
          </div>
          <div className="sr-modal-actions">
            <button className="sr-btn sr-btn-ghost" onClick={() => setConfirmClose(false)}>Отмена</button>
            <button className="sr-btn sr-btn-primary" disabled={!checked} onClick={closeMyShift}>Подтвердить и закрыть</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Balances                                                           */
/* ---------------------------------------------------------------- */

function BalancesPage({ core }) {
  return (
    <div className="sr-page">
      <h2 className="sr-page-title">Остатки</h2>
      <div className="sr-balances-grid">
        {BRANDS.map(b => (
          <div key={b.key} className={'sr-card sr-balance-block brand-' + b.key}>
            <h3>{b.name}</h3>
            {CATEGORIES.map(c => {
              const k = posKey(b.key, c.key);
              const qty = (core.stock[k] || {}).qty || 0;
              const th = core.thresholds[k] != null ? core.thresholds[k] : 20;
              const low = qty <= th;
              return (
                <div key={k} className={'sr-balance-row' + (low ? ' low' : '')}>
                  <span className="sr-balance-cat">{c.name}</span>
                  <span className="sr-balance-qty mono">{qty}</span>
                  {low && <span className="sr-low-flag">мало</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Warehouse (admin)                                                  */
/* ---------------------------------------------------------------- */

function WarehousePage({ core, moves, session, showToast, onChanged }) {
  const [modal, setModal] = useState(null);

  async function submitReceipt(posK, qty) {
    const [brand, category] = posK.split(':');
    try {
      await db.addReceiptRpc(brand, category, qty);
      showToast('Поступление добавлено');
      setModal(null);
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось сохранить поступление', 'bad');
    }
  }

  async function submitCorrection(posK, delta, reason) {
    const [brand, category] = posK.split(':');
    try {
      await db.addCorrectionRpc(brand, category, delta, reason);
      showToast('Остаток скорректирован');
      setModal(null);
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось скорректировать остаток', 'bad');
    }
  }

  async function updateThreshold(posK, value) {
    const [brand, category] = posK.split(':');
    try {
      await db.updateThresholdRpc(brand, category, value);
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось обновить порог', 'bad');
    }
  }

  return (
    <div className="sr-page">
      <h2 className="sr-page-title">Склад</h2>
      <div className="sr-card">
        <table className="sr-table">
          <thead><tr><th>Бренд</th><th>Категория</th><th>Остаток</th><th>Порог</th><th>Изменено</th><th>Кем</th><th></th></tr></thead>
          <tbody>
            {BRANDS.map(b => CATEGORIES.map(c => {
              const k = posKey(b.key, c.key);
              const row = core.stock[k] || { qty: 0, updatedAt: null, updatedBy: '—' };
              return (
                <tr key={k}>
                  <td><BrandTag brand={b.key} /></td>
                  <td>{c.name}</td>
                  <td className="mono">{row.qty}</td>
                  <td><input className="sr-th-input" type="number" defaultValue={core.thresholds[k] != null ? core.thresholds[k] : 20}
                    onBlur={e => updateThreshold(k, parseInt(e.target.value || '0', 10))} /></td>
                  <td className="mono">{row.updatedAt ? fmtDateTime(row.updatedAt) : '—'}</td>
                  <td>{row.updatedBy || '—'}</td>
                  <td className="sr-row-actions">
                    <button className="sr-btn sr-btn-xs" onClick={() => setModal({ type: 'receipt', posK: k })}>+ Поступление</button>
                    <button className="sr-btn sr-btn-xs sr-btn-outline" onClick={() => setModal({ type: 'correction', posK: k })}>Корректировка</button>
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </div>
      {modal && modal.type === 'receipt' && <ReceiptModal posK={modal.posK} onClose={() => setModal(null)} onSubmit={submitReceipt} />}
      {modal && modal.type === 'correction' && <CorrectionModal posK={modal.posK} current={(core.stock[modal.posK] || {}).qty || 0} onClose={() => setModal(null)} onSubmit={submitCorrection} />}
    </div>
  );
}

function ReceiptModal({ posK, onClose, onSubmit }) {
  const [qty, setQty] = useState('');
  const [brand, category] = posK.split(':');
  return (
    <Modal title={`Поступление: ${brandOf(brand).name} / ${catOf(category).name}`} onClose={onClose}>
      <label>Количество <input autoFocus type="number" min="1" value={qty} onChange={e => setQty(e.target.value)} /></label>
      <div className="sr-modal-actions">
        <button className="sr-btn sr-btn-ghost" onClick={onClose}>Отмена</button>
        <button className="sr-btn sr-btn-primary" onClick={() => { const n = parseInt(qty, 10); if (n > 0) onSubmit(posK, n); }}>Добавить</button>
      </div>
    </Modal>
  );
}
function CorrectionModal({ posK, current, onClose, onSubmit }) {
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [brand, category] = posK.split(':');
  return (
    <Modal title={`Корректировка: ${brandOf(brand).name} / ${catOf(category).name}`} onClose={onClose}>
      <p className="sr-hint">Текущий остаток: <b>{current}</b> шт.</p>
      <label>Изменение (например -3 или 5) <input autoFocus type="number" value={delta} onChange={e => setDelta(e.target.value)} /></label>
      <label>Причина <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Обязательно к заполнению" /></label>
      <div className="sr-modal-actions">
        <button className="sr-btn sr-btn-ghost" onClick={onClose}>Отмена</button>
        <button className="sr-btn sr-btn-primary" disabled={!reason || !delta} onClick={() => onSubmit(posK, parseInt(delta, 10), reason)}>Сохранить</button>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- */
/* History                                                             */
/* ---------------------------------------------------------------- */

function HistoryPage({ moves, core, session, showToast, onChanged }) {
  const isAdmin = session.role === 'admin';
  const [filters, setFilters] = useState({ employee: '', brand: '', category: '', type: '', dateFrom: '', dateTo: '' });
  const [cancelTarget, setCancelTarget] = useState(null);

  const visible = moves.filter(m => {
    if (!isAdmin && m.employeeId !== session.id) return false;
    if (filters.employee && m.employeeName !== filters.employee) return false;
    if (filters.brand && m.brand !== filters.brand) return false;
    if (filters.category && m.category !== filters.category) return false;
    if (filters.type && m.type !== filters.type) return false;
    if (filters.dateFrom && new Date(m.ts) < new Date(filters.dateFrom)) return false;
    if (filters.dateTo && new Date(m.ts) > new Date(filters.dateTo + 'T23:59:59')) return false;
    return true;
  });
  const employees = [...new Set(moves.map(m => m.employeeName))];

  function exportExcel() {
    const rows = visible.map(m => ({
      '№': String(moves.length - moves.indexOf(m)).padStart(6, '0'),
      Дата: fmtDate(m.ts), Время: fmtTime(m.ts), Сотрудник: m.employeeName,
      Бренд: brandOf(m.brand) ? brandOf(m.brand).name : m.brand,
      Категория: catOf(m.category) ? catOf(m.category).name : m.category,
      Количество: m.qty, Тип: m.type, Статус: m.status === 'cancelled' ? 'Отменено' : 'Активно', Комментарий: m.comment || ''
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'История');
    XLSX.writeFile(wb, `istoriya-dvizheniya-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  async function cancelMove(move, reason) {
    try {
      await db.cancelMovementRpc(move.id, reason);
      setCancelTarget(null);
      showToast('Операция отменена, остаток восстановлен');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось отменить операцию', 'bad');
    }
  }

  return (
    <div className="sr-page">
      <div className="sr-page-head-row">
        <h2 className="sr-page-title">История движения</h2>
        <div className="sr-page-actions">
          <button className="sr-btn sr-btn-outline" onClick={() => window.print()}><Printer size={15} /> Печать</button>
          <button className="sr-btn sr-btn-outline" onClick={exportExcel}><Download size={15} /> Excel</button>
        </div>
      </div>
      <div className="sr-filters">
        {isAdmin && (
          <select value={filters.employee} onChange={e => setFilters({ ...filters, employee: e.target.value })}>
            <option value="">Все сотрудники</option>
            {employees.map(e => <option key={e} value={e}>{e}</option>)}
          </select>
        )}
        <select value={filters.brand} onChange={e => setFilters({ ...filters, brand: e.target.value })}>
          <option value="">Все бренды</option>
          {BRANDS.map(b => <option key={b.key} value={b.key}>{b.name}</option>)}
        </select>
        <select value={filters.category} onChange={e => setFilters({ ...filters, category: e.target.value })}>
          <option value="">Все категории</option>
          {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}
        </select>
        <select value={filters.type} onChange={e => setFilters({ ...filters, type: e.target.value })}>
          <option value="">Все типы</option>
          {['Поступление', 'Списание', 'Корректировка', 'Отмена'].map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <input type="date" value={filters.dateFrom} onChange={e => setFilters({ ...filters, dateFrom: e.target.value })} />
        <input type="date" value={filters.dateTo} onChange={e => setFilters({ ...filters, dateTo: e.target.value })} />
      </div>
      <div className="sr-card">
        <table className="sr-table sr-ledger-table">
          <thead><tr><th>№</th><th>Дата</th><th>Время</th><th>Сотрудник</th><th>Бренд</th><th>Категория</th><th>Кол-во</th><th>Тип</th><th>Комментарий</th>{isAdmin && <th></th>}</tr></thead>
          <tbody>
            {visible.map(m => {
              const idxFromEnd = moves.length - moves.indexOf(m);
              return (
                <tr key={m.id} className={m.status === 'cancelled' ? 'cancelled' : ''}>
                  <td className="mono">№{String(idxFromEnd).padStart(6, '0')}</td>
                  <td>{fmtDate(m.ts)}</td>
                  <td className="mono">{fmtTime(m.ts)}</td>
                  <td>{m.employeeName}</td>
                  <td><BrandTag brand={m.brand} /></td>
                  <td>{catOf(m.category) ? catOf(m.category).name : m.category}</td>
                  <td className="mono">{m.type === 'Списание' ? '-' : m.type === 'Поступление' ? '+' : ''}{m.qty}</td>
                  <td><TypeTag type={m.type} /></td>
                  <td className="sr-comment">{m.comment}{m.status === 'cancelled' && <span className="sr-cancelled-flag"> · отменено ({m.cancelReason})</span>}</td>
                  {isAdmin && <td>{m.status !== 'cancelled' && m.type !== 'Отмена' && <button className="sr-link sr-link-bad" onClick={() => setCancelTarget(m)}>отменить</button>}</td>}
                </tr>
              );
            })}
            {visible.length === 0 && <tr><td colSpan={isAdmin ? 10 : 9} className="sr-empty">Нет операций по заданным фильтрам</td></tr>}
          </tbody>
        </table>
      </div>
      {cancelTarget && (
        <Modal title="Отмена операции" onClose={() => setCancelTarget(null)}>
          <CancelBody move={cancelTarget} onSubmit={cancelMove} onClose={() => setCancelTarget(null)} />
        </Modal>
      )}
    </div>
  );
}

function CancelBody({ move, onSubmit, onClose }) {
  const [reason, setReason] = useState('');
  return (
    <>
      <p>Операция «{move.type}» — {move.qty} шт, {brandOf(move.brand).name}/{catOf(move.category).name}, сотрудник {move.employeeName}.</p>
      <label>Причина отмены <input autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder="Обязательно к заполнению" /></label>
      <div className="sr-modal-actions">
        <button className="sr-btn sr-btn-ghost" onClick={onClose}>Закрыть</button>
        <button className="sr-btn sr-btn-danger" disabled={!reason} onClick={() => onSubmit(move, reason)}>Отменить операцию</button>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- */
/* Audit log (admin)                                                  */
/* ---------------------------------------------------------------- */

function AuditPage({ audit, core, shifts, moves }) {
  function downloadBackup() {
    const data = { exportedAt: new Date().toISOString(), core, shifts, moves, audit };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `sim-reestr-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="sr-page">
      <div className="sr-page-head-row">
        <h2 className="sr-page-title">Журнал аудита</h2>
        <div className="sr-page-actions">
          <button className="sr-btn sr-btn-outline" onClick={downloadBackup}><Download size={15} /> Резервная копия (JSON)</button>
        </div>
      </div>
      <div className="sr-card">
        <table className="sr-table">
          <thead><tr><th>Дата и время</th><th>Кто</th><th>Действие</th><th>Детали</th><th>Было</th><th>Стало</th><th>Причина</th></tr></thead>
          <tbody>
            {audit.map(a => (
              <tr key={a.id}>
                <td className="mono">{fmtDateTime(a.ts)}</td>
                <td>{a.actor}</td>
                <td>{a.action}</td>
                <td>{a.details}</td>
                <td className="mono">{a.oldValue || '—'}</td>
                <td className="mono">{a.newValue || '—'}</td>
                <td>{a.reason || '—'}</td>
              </tr>
            ))}
            {audit.length === 0 && <tr><td colSpan={7} className="sr-empty">Журнал пуст</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Employees (admin)                                                  */
/* ---------------------------------------------------------------- */

function EmployeesPage({ core, session, showToast, onChanged }) {
  const [form, setForm] = useState({ name: '', username: '', pin: '', role: 'employee' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function addEmployee(e) {
    e.preventDefault();
    if (!form.name || !form.username || !/^\d{4,6}$/.test(form.pin)) { setError('Заполните имя, логин и PIN (4-6 цифр).'); return; }
    if (core.users.some(u => u.username === form.username)) { setError('Такой логин уже занят.'); return; }
    setBusy(true);
    try {
      await db.createEmployee(form);
      setForm({ name: '', username: '', pin: '', role: 'employee' });
      setError('');
      showToast('Сотрудник добавлен');
      await onChanged();
    } catch (e) {
      setError(e.message || 'Не удалось создать сотрудника');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u) {
    try {
      await db.toggleEmployeeActiveRpc(u.id);
      showToast(u.active ? 'Сотрудник заблокирован' : 'Сотрудник разблокирован');
      await onChanged();
    } catch (e) {
      showToast(e.message || 'Не удалось изменить статус', 'bad');
    }
  }

  return (
    <div className="sr-page">
      <h2 className="sr-page-title">Сотрудники</h2>
      <div className="sr-card">
        <table className="sr-table">
          <thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            {core.users.map(u => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td className="mono">{u.username}</td>
                <td><span className={'sr-role-badge role-' + u.role}>{u.role === 'admin' ? 'Администратор' : 'Сотрудник'}</span></td>
                <td>{u.active ? <span className="sr-status-ok">активен</span> : <span className="sr-status-bad">заблокирован</span>}</td>
                <td>{u.id !== session.id && <button className="sr-link" onClick={() => toggleActive(u)}>{u.active ? 'заблокировать' : 'разблокировать'}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sr-card">
        <h3>Новый сотрудник</h3>
        <form onSubmit={addEmployee} className="sr-form-row">
          <label>Имя <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label>Логин <input value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} /></label>
          <label>PIN <input value={form.pin} onChange={e => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} maxLength={6} /></label>
          <label>Роль
            <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
              <option value="employee">Сотрудник</option>
              <option value="admin">Администратор</option>
            </select>
          </label>
          <button className="sr-btn sr-btn-primary" type="submit" disabled={busy}>{busy ? 'Добавление…' : 'Добавить'}</button>
        </form>
        {error && <div className="sr-error">{error}</div>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Styles                                                             */
/* ---------------------------------------------------------------- */

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');

.simreg{
  --bg:#FAF9F6; --surface:#FFFFFF; --surface-2:#F2F1EC; --border:#E3E1D9;
  --ink:#14151A; --ink-soft:#6B6D72; --ink-faint:#9A9C9F;
  --tele2:#14151A; --tele2-soft:#ECECEC;
  --altel:#E5007E; --altel-soft:#FBE3F0;
  --good:#1E8E5A; --good-soft:#E4F5EC;
  --bad:#D6402C; --bad-soft:#FBE7E3;
  --warn:#C67C00; --warn-soft:#FBF0DC;
  --radius:10px;
  font-family:'Inter',sans-serif; color:var(--ink); background:var(--bg);
  min-height:100vh; width:100%; display:flex; box-sizing:border-box;
}
.simreg *{ box-sizing:border-box; }
.simreg h1,.simreg h2,.simreg h3{ font-family:'Space Grotesk',sans-serif; margin:0; letter-spacing:-0.01em; }
.simreg .mono{ font-family:'JetBrains Mono',monospace; }
.simreg input,.simreg select,.simreg button{ font-family:'Inter',sans-serif; font-size:13.5px; }

.sr-loading{ padding:60px; font-family:'Space Grotesk',sans-serif; color:var(--ink-soft); }

/* ---- login ---- */
.sr-login{ width:100%; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }
.sr-login-card{ width:100%; max-width:380px; background:var(--surface); border:1px solid var(--border); border-radius:16px; padding:32px 28px; text-align:center; box-shadow:0 12px 40px -20px rgba(20,21,26,0.25); }
.sr-brandmark{ display:flex; align-items:center; justify-content:center; gap:6px; margin-bottom:14px; }
.sr-brandmark-side{ justify-content:flex-start; padding:20px 18px 16px; }
.dot{ width:9px; height:9px; border-radius:50%; display:inline-block; }
.dot-t2{ background:var(--tele2); }
.dot-al{ background:var(--altel); }
.sr-login-card h1{ font-size:22px; margin-bottom:4px; }
.sr-tagline{ color:var(--ink-soft); font-size:13px; margin:0 0 24px; }
.sr-user-list{ display:flex; flex-direction:column; gap:8px; }
.sr-user-pick{ display:flex; align-items:center; justify-content:space-between; padding:12px 14px; border:1px solid var(--border); border-radius:10px; background:var(--surface); cursor:pointer; transition:border-color .15s, background .15s; }
.sr-user-pick:hover{ border-color:var(--ink); background:var(--surface-2); }
.sr-user-name{ font-weight:600; font-size:14px; }
.sr-pin-form{ display:flex; flex-direction:column; gap:12px; }
.sr-pin-user{ display:flex; align-items:center; justify-content:space-between; font-weight:600; font-size:14px; }
.sr-pin-input{ text-align:center; letter-spacing:6px; font-family:'JetBrains Mono',monospace; font-size:20px; padding:12px; }
.sr-demo-hint{ margin-top:22px; font-size:11.5px; color:var(--ink-faint); border-top:1px dashed var(--border); padding-top:14px; }

/* ---- badges ---- */
.sr-role-badge{ font-size:10.5px; font-weight:600; padding:3px 8px; border-radius:20px; text-transform:uppercase; letter-spacing:.03em; }
.sr-role-badge.role-admin{ background:var(--ink); color:#fff; }
.sr-role-badge.role-employee{ background:var(--surface-2); color:var(--ink-soft); border:1px solid var(--border); }

/* ---- layout ---- */
.sr-sidebar{ width:220px; flex-shrink:0; background:var(--ink); color:#fff; display:flex; flex-direction:column; min-height:100vh; }
.sr-sidebar .sr-brand-name{ font-family:'Space Grotesk',sans-serif; font-weight:700; font-size:15px; color:#fff; }
.sr-nav{ display:flex; flex-direction:column; gap:2px; padding:8px 12px; flex:1; }
.sr-nav-item{ display:flex; align-items:center; gap:10px; padding:10px 12px; border-radius:8px; background:none; border:none; color:rgba(255,255,255,0.65); cursor:pointer; text-align:left; font-size:13.5px; font-weight:500; transition:background .15s,color .15s; }
.sr-nav-item:hover{ background:rgba(255,255,255,0.06); color:#fff; }
.sr-nav-item.active{ background:#fff; color:var(--ink); }
.sr-sidebar-foot{ padding:14px 18px 20px; border-top:1px solid rgba(255,255,255,0.1); }
.sr-shift-pill{ display:flex; align-items:center; gap:6px; font-size:12px; font-weight:600; padding:8px 10px; border-radius:8px; }
.sr-shift-pill.open{ background:var(--good-soft); color:var(--good); }
.sr-shift-pill.closed{ background:rgba(255,255,255,0.08); color:rgba(255,255,255,0.6); }

.sr-main{ flex:1; min-width:0; display:flex; flex-direction:column; }
.sr-topbar{ display:flex; align-items:center; justify-content:space-between; padding:14px 28px; border-bottom:1px solid var(--border); background:var(--surface); }
.sr-topbar-time{ font-size:12.5px; color:var(--ink-soft); text-transform:capitalize; }
.sr-topbar-user{ display:flex; align-items:center; gap:10px; }
.sr-topbar-name{ font-weight:600; font-size:13.5px; }
.sr-icon-btn{ display:flex; align-items:center; justify-content:center; width:30px; height:30px; border-radius:8px; border:1px solid var(--border); background:var(--surface); color:var(--ink-soft); cursor:pointer; }
.sr-icon-btn:hover{ background:var(--surface-2); color:var(--ink); }
.sr-content{ padding:24px 28px 60px; flex:1; }

.sr-page-title{ font-size:20px; margin-bottom:16px; }
.sr-page-head-row{ display:flex; align-items:center; justify-content:space-between; margin-bottom:16px; }
.sr-page-actions{ display:flex; gap:8px; }

/* ---- banners ---- */
.sr-banner{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:11px 16px; border-radius:10px; font-size:13px; margin-bottom:16px; }
.banner-good{ background:var(--good-soft); color:#0f5c39; }
.banner-warn{ background:var(--warn-soft); color:#7a4d00; }
.banner-bad{ background:var(--bad-soft); color:#8f2a1b; }
.sr-banner .sr-link{ margin-left:auto; }

/* ---- cards / stats ---- */
.sr-cards-grid{ display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:20px; }
.sr-stat{ background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:16px 18px; border-top:3px solid var(--ink); }
.sr-stat-tele2{ border-top-color:var(--tele2); }
.sr-stat-altel{ border-top-color:var(--altel); }
.sr-stat-good{ border-top-color:var(--good); }
.sr-stat-bad{ border-top-color:var(--bad); }
.sr-stat-ink{ border-top-color:var(--ink-soft); }
.sr-stat-value{ font-family:'JetBrains Mono',monospace; font-size:26px; font-weight:600; }
.sr-stat-label{ font-size:12px; color:var(--ink-soft); margin-top:4px; }

.sr-card{ background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:18px 20px; margin-bottom:16px; }
.sr-card-head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
.sr-card h3{ font-size:14.5px; margin-bottom:10px; }
.sr-card-head h3{ margin-bottom:0; }

.sr-mini-list{ display:flex; flex-direction:column; }
.sr-mini-row{ display:grid; grid-template-columns:70px 70px 50px 100px 1fr 60px; align-items:center; gap:10px; padding:8px 0; border-top:1px dashed var(--border); font-size:12.5px; }
.sr-mini-row:first-child{ border-top:none; }
.sr-mini-row.cancelled{ opacity:0.45; text-decoration:line-through; }
.sr-mini-who{ color:var(--ink-soft); }
.sr-mini-time{ color:var(--ink-faint); text-align:right; }

/* ---- brand / type tags ---- */
.sr-brand-tag{ font-size:11px; font-weight:600; padding:3px 8px; border-radius:6px; }
.sr-brand-tag.brand-tele2{ background:var(--tele2-soft); color:var(--tele2); }
.sr-brand-tag.brand-altel{ background:var(--altel-soft); color:var(--altel); }
.sr-type-tag{ font-size:11px; font-weight:600; padding:3px 8px; border-radius:6px; }
.sr-type-tag.type-good{ background:var(--good-soft); color:var(--good); }
.sr-type-tag.type-bad{ background:var(--bad-soft); color:var(--bad); }
.sr-type-tag.type-warn{ background:var(--warn-soft); color:var(--warn); }
.sr-type-tag.type-muted{ background:var(--surface-2); color:var(--ink-faint); }

/* ---- balances ---- */
.sr-balances-grid{ display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:16px; }
.sr-balance-block{ border-top:3px solid var(--ink); }
.sr-balance-block.brand-tele2{ border-top-color:var(--tele2); }
.sr-balance-block.brand-altel{ border-top-color:var(--altel); }
.sr-balance-row{ display:flex; align-items:center; justify-content:space-between; padding:10px 0; border-top:1px dashed var(--border); }
.sr-balance-row:first-of-type{ border-top:none; }
.sr-balance-cat{ font-size:13.5px; }
.sr-balance-qty{ font-size:16px; font-weight:600; }
.sr-balance-row.low{ background:var(--bad-soft); margin:0 -20px; padding:10px 20px; border-top-color:transparent; }
.sr-balance-row.low .sr-balance-qty{ color:var(--bad); }
.sr-low-flag{ font-size:10px; font-weight:700; text-transform:uppercase; color:var(--bad); margin-left:8px; }

/* ---- tables ---- */
.sr-table{ width:100%; border-collapse:collapse; font-size:12.8px; }
.sr-table th{ text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.03em; color:var(--ink-faint); font-weight:600; padding:8px 10px; border-bottom:1px solid var(--border); }
.sr-table td{ padding:9px 10px; border-bottom:1px dashed var(--border); vertical-align:middle; }
.sr-table tr:last-child td{ border-bottom:none; }
.sr-table tr.cancelled td{ opacity:0.45; }
.sr-table tr.cancelled .sr-comment{ text-decoration:none; }
.sr-cancelled-flag{ color:var(--bad); font-style:italic; }
.sr-th-input{ width:60px; padding:4px 6px; border:1px solid var(--border); border-radius:6px; }
.sr-row-actions{ display:flex; gap:6px; white-space:nowrap; }
.sr-empty{ text-align:center; color:var(--ink-faint); padding:24px !important; }

.sr-filters{ display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px; }
.sr-filters select,.sr-filters input{ padding:7px 10px; border:1px solid var(--border); border-radius:8px; background:var(--surface); }

/* ---- forms ---- */
.sr-form-row{ display:flex; flex-wrap:wrap; align-items:flex-end; gap:14px; }
.sr-form-row label,.sr-modal-body label{ display:flex; flex-direction:column; gap:5px; font-size:11.5px; color:var(--ink-soft); font-weight:600; text-transform:uppercase; letter-spacing:.02em; }
.sr-form-row input,.sr-form-row select,.sr-modal-body input,.sr-modal-body select{ padding:9px 11px; border:1px solid var(--border); border-radius:8px; background:var(--surface); font-weight:400; text-transform:none; letter-spacing:normal; color:var(--ink); min-width:130px; }
.sr-hint{ font-size:12px; color:var(--ink-soft); margin:0 0 12px; }
.sr-shift-since{ font-size:12px; color:var(--ink-faint); }
.sr-shift-open-card{ text-align:center; padding:32px 20px; }
.sr-shift-open-card p{ color:var(--ink-soft); margin-bottom:14px; }
.sr-close-card{ text-align:right; }

/* ---- receipt / perforation motif ---- */
.sr-receipt{ position:relative; padding-top:18px; margin-bottom:6px; }
.sr-receipt:before{ content:''; position:absolute; top:0; left:-24px; right:-24px; height:1px; background-image:radial-gradient(circle,var(--border) 1.5px, transparent 1.6px); background-size:10px 1px; background-repeat:repeat-x; }
.sr-checkline{ display:flex !important; flex-direction:row !important; align-items:flex-start; gap:8px; font-size:13px !important; font-weight:400 !important; text-transform:none !important; color:var(--ink) !important; margin-top:14px; }
.sr-checkline input{ margin-top:2px; min-width:auto; }

/* ---- buttons ---- */
.sr-btn{ display:inline-flex; align-items:center; gap:6px; padding:9px 16px; border-radius:8px; border:1px solid transparent; cursor:pointer; font-weight:600; font-size:13px; transition:opacity .15s, background .15s; }
.sr-btn:disabled{ opacity:0.45; cursor:not-allowed; }
.sr-btn-primary{ background:var(--ink); color:#fff; }
.sr-btn-primary:hover:not(:disabled){ opacity:0.85; }
.sr-btn-outline{ background:var(--surface); border-color:var(--border); color:var(--ink); }
.sr-btn-outline:hover{ background:var(--surface-2); }
.sr-btn-ghost{ background:none; border:none; color:var(--ink-soft); }
.sr-btn-danger{ background:var(--bad); color:#fff; }
.sr-btn-xs{ padding:5px 10px; font-size:11.5px; }
.sr-link{ background:none; border:none; color:var(--ink); font-weight:600; font-size:12.5px; cursor:pointer; text-decoration:underline; padding:0; display:inline-flex; align-items:center; gap:2px; }
.sr-link-bad{ color:var(--bad); }
.sr-status-ok{ color:var(--good); font-size:12px; font-weight:600; }
.sr-status-bad{ color:var(--bad); font-size:12px; font-weight:600; }
.sr-error{ color:var(--bad); font-size:12.5px; margin-top:2px; }

/* ---- modal ---- */
.sr-modal-backdrop{ position:fixed; inset:0; background:rgba(20,21,26,0.4); display:flex; align-items:center; justify-content:center; z-index:50; padding:20px; }
.sr-modal{ background:var(--surface); border-radius:14px; width:100%; max-width:420px; padding:22px 24px; box-shadow:0 20px 60px -20px rgba(0,0,0,0.4); }
.sr-modal-head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:14px; }
.sr-modal-body{ display:flex; flex-direction:column; gap:14px; }
.sr-modal-actions{ display:flex; justify-content:flex-end; gap:10px; margin-top:16px; }

/* ---- toast ---- */
.sr-toast{ position:fixed; bottom:24px; left:50%; transform:translateX(-50%); background:var(--ink); color:#fff; padding:12px 20px; border-radius:10px; font-size:13px; font-weight:500; z-index:60; box-shadow:0 10px 30px -10px rgba(0,0,0,0.4); }
.sr-toast.toast-bad{ background:var(--bad); }
.sr-toast.toast-warn{ background:var(--warn); }

/* ---- responsive ---- */
@media (max-width:900px){
  .simreg{ flex-direction:column; }
  .sr-sidebar{ width:100%; min-height:auto; flex-direction:row; align-items:center; padding:6px 10px; }
  .sr-brandmark-side{ padding:6px 10px; }
  .sr-nav{ flex-direction:row; overflow-x:auto; padding:4px; }
  .sr-nav-item span{ display:none; }
  .sr-sidebar-foot{ border-top:none; padding:6px 10px; }
  .sr-content{ padding:16px; }
  .sr-cards-grid{ grid-template-columns:repeat(2,1fr); }
  .sr-mini-row{ grid-template-columns:60px 60px 40px 1fr; }
  .sr-mini-who,.sr-mini-time{ display:none; }
}

/* ---- print ---- */
@media print{
  .sr-sidebar,.sr-topbar,.sr-page-actions,.sr-filters,.sr-row-actions,.sr-toast{ display:none !important; }
  .sr-content{ padding:0; }
  .sr-card{ border:none; box-shadow:none; }
}
  @media (max-width: 640px) {
 
  /* ---- базовая плотность и safe-area (iPhone notch / home indicator) ---- */
  .simreg {
    flex-direction: column !important;
  }
 
  /* ---- нижний таб-бар вместо сайдбара ---- */
  .sr-sidebar {
    position: fixed !important;
    left: 0; right: 0; bottom: 0; top: auto !important;
    width: 100% !important;
    min-height: auto !important;
    flex-direction: row !important;
    align-items: stretch !important;
    padding: 0 !important;
    z-index: 40;
    box-shadow: 0 -8px 24px -12px rgba(0,0,0,0.35);
    padding-bottom: env(safe-area-inset-bottom, 0px) !important;
  }
  .sr-brandmark-side { display: none !important; }
  .sr-sidebar-foot { display: none !important; }
 
  .sr-nav {
    flex-direction: row !important;
    width: 100%;
    padding: 4px 2px !important;
    gap: 0 !important;
    justify-content: space-around;
  }
  .sr-nav-item {
    flex-direction: column !important;
    flex: 1;
    align-items: center !important;
    justify-content: center !important;
    gap: 3px !important;
    padding: 7px 2px !important;
    border-radius: 10px !important;
    font-size: 10.5px !important;
    text-align: center;
    min-height: 52px;
  }
  .sr-nav-item span {
    display: block !important; /* на 900px их прятали — на телефоне снова показываем под иконкой */
    font-size: 10px;
    line-height: 1.15;
  }
  .sr-nav-item.active { background: #fff !important; color: var(--ink) !important; }
 
  /* контент не должен прятаться под таб-бар */
  .sr-content {
    padding: 14px 14px calc(84px + env(safe-area-inset-bottom, 0px)) !important;
  }
  .sr-main { min-height: 100vh; }
 
  /* ---- топбар ---- */
  .sr-topbar {
    padding: 10px 14px !important;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sr-topbar-time { font-size: 11px !important; }
  .sr-topbar-name { font-size: 12.5px !important; }
  .sr-icon-btn { width: 34px !important; height: 34px !important; } /* touch target */
 
  /* ---- заголовки страниц ---- */
  .sr-page-title { font-size: 17px !important; }
  .sr-page-head-row {
    flex-direction: column !important;
    align-items: flex-start !important;
    gap: 10px;
  }
  .sr-page-actions { width: 100%; }
  .sr-page-actions .sr-btn { flex: 1; justify-content: center; }
 
  /* ---- карточки статистики: 2 в ряд остаётся, но плотнее ---- */
  .sr-cards-grid {
    grid-template-columns: repeat(2, 1fr) !important;
    gap: 8px !important;
    margin-bottom: 14px !important;
  }
  .sr-stat { padding: 12px 14px !important; }
  .sr-stat-value { font-size: 21px !important; }
 
  .sr-card { padding: 14px 15px !important; margin-bottom: 12px !important; }
 
  /* ---- остатки: гарантированно в один столбец ---- */
  .sr-balances-grid { grid-template-columns: 1fr !important; gap: 10px !important; }
 
  /* ---- формы: всё в один столбец, крупные поля (мин. 16px — iOS не будет зумить при фокусе) ---- */
  .sr-form-row {
    flex-direction: column !important;
    align-items: stretch !important;
    gap: 12px !important;
  }
  .sr-form-row label,
  .sr-modal-body label { width: 100%; }
  .sr-form-row input,
  .sr-form-row select,
  .sr-modal-body input,
  .sr-modal-body select {
    min-width: 0 !important;
    width: 100% !important;
    font-size: 16px !important;
    padding: 11px 12px !important;
    min-height: 44px;
  }
  .sr-form-row > button,
  .sr-form-row .sr-btn { width: 100%; justify-content: center; min-height: 46px; }
 
  .sr-filters {
    flex-direction: column !important;
    align-items: stretch !important;
  }
  .sr-filters select,
  .sr-filters input { width: 100%; min-height: 42px; font-size: 16px !important; }
 
  /* ---- кнопки: увеличенная тач-зона везде ---- */
  .sr-btn { min-height: 42px; padding: 9px 14px !important; }
  .sr-btn-xs { min-height: 34px; }
  .sr-row-actions { flex-wrap: wrap; gap: 8px !important; }
  .sr-close-card { text-align: center !important; }
  .sr-close-card .sr-btn { width: 100%; justify-content: center; }
 
  /* ---- таблицы: горизонтальный скролл + прилипшая первая колонка ---- */
  .sr-table {
    display: block !important;
    width: 100%;
    overflow-x: auto !important;
    -webkit-overflow-scrolling: touch;
    white-space: nowrap;
    font-size: 12px !important;
  }
  .sr-table thead,
  .sr-table tbody,
  .sr-table tr { display: table; width: 100%; table-layout: auto; }
  .sr-table th,
  .sr-table td { padding: 8px !important; }
  .sr-table th:first-child,
  .sr-table td:first-child {
    position: sticky;
    left: 0;
    background: var(--surface);
    box-shadow: 2px 0 4px -2px rgba(0,0,0,0.12);
  }
  .sr-table tr.cancelled td:first-child { background: var(--surface); }
 
  /* мини-список последних действий на дашборде — компактнее, без времени/автора */
  .sr-mini-row {
    grid-template-columns: 56px 56px 40px 1fr !important;
    font-size: 11.5px !important;
  }
  .sr-mini-who,
  .sr-mini-time { display: none !important; }
 
  /* ---- модалки как нижние шторки на весь экран ---- */
  .sr-modal-backdrop {
    align-items: flex-end !important;
    padding: 0 !important;
  }
  .sr-modal {
    width: 100% !important;
    max-width: 100% !important;
    border-radius: 18px 18px 0 0 !important;
    max-height: 88vh;
    overflow-y: auto;
    padding: 20px 18px calc(20px + env(safe-area-inset-bottom, 0px)) !important;
    animation: sr-sheet-up 0.22s ease-out;
  }
  @keyframes sr-sheet-up {
    from { transform: translateY(16px); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }
  .sr-modal-actions {
    flex-direction: column-reverse !important;
    gap: 8px !important;
  }
  .sr-modal-actions .sr-btn { width: 100%; justify-content: center; min-height: 46px; }
 
  /* ---- логин-экран ---- */
  .sr-login { padding: 16px !important; }
  .sr-login-card { padding: 26px 20px !important; }
  .sr-login-card h1 { font-size: 19px !important; }
  .sr-user-pick { min-height: 48px; padding: 12px !important; }
  .sr-pin-input { font-size: 22px !important; padding: 13px !important; }
 
  /* ---- тост: поднимаем над таб-баром ---- */
  .sr-toast {
    bottom: calc(76px + env(safe-area-inset-bottom, 0px)) !important;
    left: 14px !important;
    right: 14px !important;
    transform: none !important;
    text-align: center;
    max-width: none !important;
  }
 
  /* ---- уважение к reduced motion ---- */
  @media (prefers-reduced-motion: reduce) {
    .sr-modal { animation: none !important; }
  }
}
 
/* Совсем маленькие экраны (iPhone SE и т.п.) */
@media (max-width: 380px) {
  .sr-cards-grid { grid-template-columns: 1fr 1fr !important; gap: 6px !important; }
  .sr-stat { padding: 10px 12px !important; }
  .sr-stat-value { font-size: 19px !important; }
  .sr-nav-item { font-size: 9.5px !important; min-height: 48px; }
  .sr-nav-item span { font-size: 9px !important; }
  .sr-page-title { font-size: 16px !important; }
}
`;
