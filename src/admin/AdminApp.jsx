import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, setUnauthorizedHandler } from '../api.js';
import Icon from '../shared/Icon.jsx';
import { applyTheme } from '../shared/theme.js';
import { cx, initials } from '../shared/utils.js';
import CollectionList from './pages/CollectionList.jsx';
import ItemEditor from './pages/ItemEditor.jsx';
import Messages from './pages/Messages.jsx';
import Overview from './pages/Overview.jsx';
import ProfileEditor from './pages/ProfileEditor.jsx';
import Appearance from './pages/Appearance.jsx';
import Settings from './pages/Settings.jsx';
import Weight from './pages/Weight.jsx';
import Diet from './pages/Diet.jsx';
import DietPlan from './pages/DietPlan.jsx';
import Todo from './pages/Todo.jsx';
import Money from './pages/Money.jsx';
import Sde from './pages/Sde.jsx';
import Today from './pages/Today.jsx';
import Targets from './pages/Targets.jsx';
import Secret from './pages/Secret.jsx';
import Interviews from './pages/Interviews.jsx';
import Accounts from './pages/Accounts.jsx';
import { COLLECTIONS } from './schema.js';
import { ConfirmProvider, ErrorBox, ToastProvider } from './ui.jsx';
import { useNoIndex } from './hooks.js';
import { useAppMode } from './appMode.js';
import { rememberTracker } from './lastTracker.js';
import './admin.css';

const AdminCtx = createContext(null);
/** { user, base ('/admin' or '/others'), isOwner, unread, refreshUnread } */
export const useAdmin = () => useContext(AdminCtx);

// The tracker pages. Friends' accounts (/others) get all except the ownerOnly ones.
const TRACKERS = [
  { path: 'today', icon: 'clock', accent: 'orange', label: 'Today', element: <Today />, group: 1 },
  { path: 'todo', icon: 'check', accent: 'cyan', label: 'To-do', element: <Todo />, group: 1 },
  { path: 'weight', icon: 'scale', accent: 'pink', label: 'Weight', element: <Weight />, group: 2 },
  { path: 'diet', icon: 'apple', accent: 'lime', label: 'Diet & meals', element: <Diet />, group: 2 },
  { path: 'targets', icon: 'target', accent: 'orange', label: '2027', element: <Targets />, group: 3 },
  { path: 'money', icon: 'wallet', accent: 'lime', label: 'Money', element: <Money />, group: 3 },
  { path: 'sde', icon: 'graduation', accent: 'blue', label: 'SDE-2', element: <Sde />, ownerOnly: true, group: 3 },
  { path: 'secret', icon: 'lock', accent: 'violet', label: 'The Secret', element: <Secret />, group: 4 },
  { path: 'interviews', icon: 'briefcase', accent: 'pink', label: 'Interviews', element: <Interviews />, ownerOnly: true, inFoot: true, group: 5 },
];

/** area: 'admin' (site owner: trackers + website controls) or 'others' (friends: trackers only). */
export default function AdminApp({ area = 'admin' }) {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <Shell area={area} />
      </ConfirmProvider>
    </ToastProvider>
  );
}

function Shell({ area }) {
  useAppMode();
  const base = `/${area}`;
  useNoIndex();
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState(null);
  const [error, setError] = useState(null);
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const toLogin = useCallback(
    (expired) => navigate(`${base}/login`, { replace: true, state: { from: location.pathname, expired } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    setUnauthorizedHandler(() => toLogin(true));
    return () => setUnauthorizedHandler(null);
  }, [toLogin]);

  const checkSession = useCallback(() => {
    setError(null);
    api
      .me()
      .then(setUser)
      .catch((e) => (e.status === 401 ? toLogin(false) : setError(e)));
  }, [toLogin]);
  useEffect(checkSession, [checkSession]);

  const refreshUnread = useCallback(() => {
    api.messages({ status: 'unread' }).then((r) => setUnread(r.unread)).catch(() => {});
  }, []);
  const isOwner = user?.role !== 'member';
  useEffect(() => {
    if (user && isOwner) refreshUnread();
  }, [user, isOwner, refreshUnread]);

  // Each kind of account has its own area.
  const wrongArea = user && (isOwner ? area !== 'admin' : area !== 'others');
  useEffect(() => {
    if (wrongArea) navigate(isOwner ? '/admin' : '/others', { replace: true });
  }, [wrongArea, isOwner, navigate]);

  // The dashboard uses the site's theme too.
  useEffect(() => {
    if (user) api.theme().then((r) => applyTheme(r.theme)).catch(() => {});
  }, [user]);

  useEffect(() => {
    setMenuOpen(false);
    rememberTracker(location.pathname);
  }, [location.pathname]);

  async function logout() {
    await api.logout().catch(() => {});
    navigate(`${base}/login`, { replace: true });
  }

  if (error) {
    return (
      <div className="admin-center">
        <ErrorBox error={error} onRetry={checkSession} />
      </div>
    );
  }
  if (!user || wrongArea) return <div className="page-loader" aria-label="Loading" />;

  return (
    <AdminCtx.Provider value={{ user, base, isOwner, unread, refreshUnread }}>
      <div className={cx('admin', menuOpen && 'menu-open')}>
        <aside className="sidebar">
          <div className="side-brand">
            <span className="side-logo">{initials(user.username) || 'A'}</span>
            <div>
              <strong>{isOwner ? 'Control room' : 'My trackers'}</strong>
              <span>Signed in as {user.name || user.username}</span>
            </div>
          </div>

          <nav className="side-nav" aria-label="Dashboard">
            <p className="side-label">Life tracker</p>
            {TRACKERS.filter((t) => (isOwner || !t.ownerOnly) && !t.inFoot).map((t, i, list) => (
              <div key={t.path} className={cx('side-item', i > 0 && list[i - 1].group !== t.group && 'side-gap')}>
                <SideLink to={`${base}/${t.path}`} icon={t.icon} accent={t.accent}>{t.label}</SideLink>
              </div>
            ))}
          </nav>

          <div className="side-foot">
            <MoreGroup pathname={location.pathname} badge={isOwner ? unread : 0}>
              {isOwner && <SideLink to="/admin/messages" icon="inbox" accent="orange" badge={unread || null}>Inbox</SideLink>}
              {isOwner && TRACKERS.filter((t) => t.inFoot).map((t) => <SideLink key={t.path} to={`${base}/${t.path}`} icon={t.icon} accent={t.accent}>{t.label}</SideLink>)}
              {/* Website editing tabs, folded into one group (rarely needed day to day). Site owner only. */}
              {isOwner && <PortfolioGroup pathname={location.pathname}>
                <SideLink to="/admin" end icon="home" accent="violet">Overview</SideLink>
                <SideLink to="/admin/profile" icon="user" accent="pink">Profile</SideLink>
                {Object.entries(COLLECTIONS).map(([key, c]) => (
                  <SideLink key={key} to={`/admin/c/${key}`} icon={c.icon} accent={c.accent}>{c.label}</SideLink>
                ))}
                <SideLink to="/admin/appearance" icon="palette" accent="cyan">Appearance</SideLink>
              </PortfolioGroup>}
              {isOwner && (
                <a href="/" target="_blank" rel="noopener noreferrer" className="side-link">
                  <span className="side-icon a-cyan"><Icon name="external" size={16} /></span> View website
                </a>
              )}
              {isOwner && <SideLink to="/admin/accounts" icon="user" accent="pink">Accounts</SideLink>}
              <SideLink to={`${base}/settings`} icon="settings" accent="blue">Settings</SideLink>
            </MoreGroup>
            <button className="side-link" onClick={logout}>
              <span className="side-icon a-orange"><Icon name="logout" size={16} /></span> Sign out
            </button>
          </div>
        </aside>

        <div className="admin-main">
          <header className="topbar">
            <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Icon name="menu" size={22} />
            </button>
            <strong>{isOwner ? 'Control room' : 'My trackers'}</strong>
          </header>
          <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <main className="admin-content">
            {isOwner ? (
              <Routes>
                <Route index element={<Overview />} />
                <Route path="profile" element={<ProfileEditor />} />
                <Route path="c/:collection" element={<CollectionList />} />
                <Route path="c/:collection/new" element={<ItemEditor />} />
                <Route path="c/:collection/:id" element={<ItemEditor />} />
                <Route path="messages" element={<Messages />} />
                <Route path="appearance" element={<Appearance />} />
                <Route path="accounts" element={<Accounts />} />
                <Route path="settings" element={<Settings />} />
                {TRACKERS.map((t) => <Route key={t.path} path={t.path} element={t.element} />)}
                <Route path="diet/plan" element={<DietPlan />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Routes>
            ) : (
              <Routes>
                <Route index element={<Navigate to="todo" replace />} />
                <Route path="settings" element={<Settings />} />
                {TRACKERS.filter((t) => !t.ownerOnly).map((t) => <Route key={t.path} path={t.path} element={t.element} />)}
                <Route path="diet/plan" element={<DietPlan />} />
                <Route path="*" element={<Navigate to="/others" replace />} />
              </Routes>
            )}
          </main>
        </div>
      </div>
    </AdminCtx.Provider>
  );
}

const PORTFOLIO_PATHS = /^\/admin\/?($|profile|c\/|appearance)/;
const GROUP_KEY = 'admin-portfolio-open';

function PortfolioGroup({ pathname, children }) {
  const inside = PORTFOLIO_PATHS.test(pathname);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(GROUP_KEY) === '1';
    } catch {
      return false;
    }
  });
  const shown = open; // stays as you left it (collapsed by default); the button lights up when you're on one of its pages
  const toggle = () => {
    const next = !shown;
    setOpen(next);
    try {
      localStorage.setItem(GROUP_KEY, next ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  return (
    <div className={cx('side-group', shown && 'open')}>
      <button type="button" className={cx('side-link side-group-btn', inside && 'has-active')} onClick={toggle} aria-expanded={shown} aria-controls="side-portfolio">
        <span className="side-icon a-violet"><Icon name="globe" size={16} /></span>
        Portfolio
        <Icon name="chevron-down" size={16} className="side-group-chev" />
      </button>
      {shown && (
        <div id="side-portfolio" className="side-group-items">
          {children}
        </div>
      )}
    </div>
  );
}

const MORE_PATHS = /^\/(admin|others)\/?($|profile|c\/|appearance|messages|interviews|accounts|settings)/;
const MORE_KEY = 'admin-more-open';

/** Bottom of the sidebar: everything except Sign out folds behind "More options" (closed by default). */
function MoreGroup({ pathname, badge, children }) {
  const inside = MORE_PATHS.test(pathname);
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(MORE_KEY) === '1'; } catch { return false; }
  });
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem(MORE_KEY, open ? '0' : '1'); } catch { /* storage unavailable */ }
  };
  return (
    <div className={cx('side-group side-more', open && 'open')}>
      <button type="button" className={cx('side-link side-group-btn', inside && 'has-active')} onClick={toggle} aria-expanded={open} aria-controls="side-more">
        <span className="side-icon a-blue"><Icon name="more" size={16} /></span>
        {open ? 'Fewer options' : 'More options'}
        {!open && badge > 0 && <em className="badge">{badge}</em>}
        <Icon name="chevron-down" size={16} className="side-group-chev" />
      </button>
      {open && <div id="side-more" className="side-more-items">{children}</div>}
    </div>
  );
}

function SideLink({ to, end, icon, accent, badge, children }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cx('side-link', isActive && 'active', `a-${accent}`)}>
      <span className={cx('side-icon', `a-${accent}`)}><Icon name={icon} size={16} /></span>
      {children}
      {badge != null && <em className="badge">{badge}</em>}
    </NavLink>
  );
}
