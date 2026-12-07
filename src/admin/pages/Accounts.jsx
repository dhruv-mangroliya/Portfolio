// Friends' accounts (site owner only). Each friend signs in at /others/login and gets their own,
// private copy of the trackers — none of the website controls.
import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { cx } from '../../shared/utils.js';
import { ErrorBox, PageHeader, Spinner, useConfirm, useToast } from '../ui.jsx';

const loginUrl = () => `${window.location.origin}/others/login`;
const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');

export default function Accounts() {
  const toast = useToast();
  const confirm = useConfirm();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [resetting, setResetting] = useState(null); // user id whose new-password form is open

  const load = () => {
    setError(null);
    api.users().then((r) => setUsers(r.users), setError);
  };
  useEffect(load, []);
  const replace = (u) => setUsers((list) => list.map((x) => (x.id === u.id ? u : x)));

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(loginUrl());
      toast('Sign-in link copied');
    } catch {
      toast(`Copy this link: ${loginUrl()}`);
    }
  }
  async function resetPasscode(u) {
    if (!(await confirm({ title: `Reset ${u.name || u.username}’s passcode?`, message: 'They’ll choose a new one the next time they open Money or The Secret. Their data stays.', confirmLabel: 'Reset passcode', danger: false }))) return;
    try {
      replace((await api.resetUserPasscode(u.id)).user);
      toast('Passcode reset');
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  async function remove(u) {
    if (!(await confirm({ title: `Delete ${u.name || u.username}’s account?`, message: 'Their sign-in and all their tracker data (weight, diet, to-do, money, The Secret) will be permanently deleted.', confirmLabel: 'Delete account' }))) return;
    try {
      await api.deleteUser(u.id);
      setUsers((list) => list.filter((x) => x.id !== u.id));
      toast('Account deleted');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="page page-narrow usr-page">
      <PageHeader title="Accounts" subtitle="Give friends their own private trackers — without access to your website." icon="user" accent="pink" />

      <div className="card usr-link">
        <Icon name="external" size={18} />
        <div className="usr-link-text">
          <p>Friends sign in with the small <b>Sign in</b> button at the bottom of your website.</p>
          <small>Or with this link: <span className="usr-url">{loginUrl()}</span>. They see only their own trackers — your data, inbox and website settings stay hidden from them.</small>
        </div>
        <button type="button" className="abtn abtn-sm" onClick={copyLink}>Copy link</button>
      </div>

      <NewAccount onAdded={(u) => { setUsers((l) => [u, ...(l ?? [])]); toast(`Account created for ${u.name || u.username}`); }} />

      {error && <ErrorBox error={error} onRetry={load} />}
      {!users && !error && <Spinner />}
      {users && (
        <section className="card usr-list-card">
          <h2 className="form-section-title"><Icon name="user" size={18} /> Friends’ accounts <span className="iv-count">{users.length}</span></h2>
          {!users.length && <p className="usr-none">No accounts yet.</p>}
          <ul className="usr-list">
            {users.map((u) => (
              <li key={u.id} className="usr-row">
                <span className="usr-avatar" aria-hidden="true">{(u.name || u.username).slice(0, 1).toUpperCase()}</span>
                <div className="usr-main">
                  <strong>{u.name || u.username}</strong>
                  <span>
                    Username <b>{u.username}</b> · Last signed in {when(u.lastLoginAt)} · {u.hasPasscode ? 'Passcode set' : 'No passcode yet'}
                  </span>
                  {resetting === u.id && <NewPassword user={u} onDone={(x) => { if (x) replace(x); setResetting(null); }} />}
                </div>
                <div className="usr-actions">
                  <button type="button" className={cx('abtn abtn-sm', resetting === u.id && 'on')} onClick={() => setResetting(resetting === u.id ? null : u.id)}>New password</button>
                  <button type="button" className="abtn abtn-sm" onClick={() => resetPasscode(u)} disabled={!u.hasPasscode} title={u.hasPasscode ? '' : 'They haven’t chosen one yet'}>Reset passcode</button>
                  <button type="button" className="icon-btn danger" onClick={() => remove(u)} aria-label={`Delete ${u.username}`} title="Delete account"><Icon name="trash" size={17} /></button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function NewAccount({ onAdded }) {
  const toast = useToast();
  const empty = { name: '', username: '', password: '' };
  const [form, setForm] = useState(empty);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr({});
    try {
      onAdded((await api.addUser(form)).user);
      setForm(empty);
    } catch (e2) {
      setErr(e2.fields ?? {});
      toast(e2.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form-card usr-new" onSubmit={submit} noValidate>
      <h2 className="form-section-title"><Icon name="plus" size={18} /> Create an account</h2>
      <div className="form-grid">
        <div className={cx('afield', err.name && 'has-error')}>
          <label htmlFor="usr-name">Name <span className="sde-opt">(optional)</span></label>
          <input id="usr-name" className="ainput" maxLength={60} value={form.name} onChange={set('name')} placeholder="e.g. Riya" />
        </div>
        <div className={cx('afield', err.username && 'has-error')}>
          <label htmlFor="usr-username">Username</label>
          <input id="usr-username" className="ainput" maxLength={40} value={form.username} onChange={set('username')} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="e.g. riya" />
          {err.username && <span className="err">{err.username}</span>}
        </div>
        <div className={cx('afield full', err.password && 'has-error')}>
          <label htmlFor="usr-password">Password (min. 10 characters)</label>
          <span className="pw-wrap">
            <input id="usr-password" className="ainput" type={show ? 'text' : 'password'} value={form.password} onChange={set('password')} autoComplete="new-password" />
            <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}><Icon name={show ? 'eyeOff' : 'eye'} size={18} /></button>
          </span>
          {err.password ? <span className="err">{err.password}</span> : <span className="usr-hint">Share it with them privately. They can change it later in Settings.</span>}
        </div>
      </div>
      <div className="form-foot">
        <button className="abtn abtn-primary" disabled={busy || !form.username.trim() || !form.password}>{busy ? 'Creating…' : 'Create account'}</button>
      </div>
    </form>
  );
}

function NewPassword({ user, onDone }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { user: u } = await api.updateUser(user.id, { password });
      toast(`New password set — ${user.name || user.username} has been signed out everywhere`);
      onDone(u);
    } catch (e2) {
      setErr(e2.fields?.password ?? e2.message);
      setBusy(false);
    }
  }
  return (
    <form className="usr-pw" onSubmit={submit} noValidate>
      <input className={cx('ainput', err && 'is-bad')} type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password (min. 10)" aria-label={`New password for ${user.username}`} autoComplete="off" autoFocus />
      <button className="abtn abtn-sm abtn-primary" disabled={busy || !password}>Save</button>
      <button type="button" className="abtn abtn-sm" onClick={() => onDone(null)}>Cancel</button>
      {err && <span className="err">{err}</span>}
    </form>
  );
}
