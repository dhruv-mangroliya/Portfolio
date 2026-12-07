import { useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { useAdmin } from '../AdminApp.jsx';
import { PageHeader, useToast } from '../ui.jsx';

const EMPTY = { currentPassword: '', newPassword: '', confirm: '' };

export default function Settings() {
  const { user } = useAdmin();
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (form.newPassword !== form.confirm) return setErrors({ confirm: 'Passwords don’t match.' });
    setBusy(true);
    setErrors({});
    try {
      await api.changePassword(form.currentPassword, form.newPassword);
      setForm(EMPTY);
      toast('Password changed — other devices have been signed out');
    } catch (err) {
      setErrors(err.fields ?? {});
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const field = (k, label, autoComplete) => (
    <div className={`afield full ${errors[k] ? 'has-error' : ''}`}>
      <label htmlFor={k}>{label}</label>
      <input id={k} className="ainput" type="password" value={form[k]} onChange={set(k)} autoComplete={autoComplete} required />
      {errors[k] && <small className="err">{errors[k]}</small>}
    </div>
  );

  return (
    <div className="page page-narrow">
      <PageHeader title="Settings" subtitle={`Signed in as ${user.username}`} icon="settings" accent="blue" />
      <form className="card form-card" onSubmit={submit} noValidate>
        <h2 className="form-section-title"><Icon name="shield" size={18} /> Change password</h2>
        <div className="form-grid">
          {field('currentPassword', 'Current password', 'current-password')}
          {field('newPassword', 'New password (min. 10 characters)', 'new-password')}
          {field('confirm', 'Repeat new password', 'new-password')}
        </div>
        <div className="form-foot">
          <button className="abtn abtn-primary" disabled={busy || !form.currentPassword || !form.newPassword}>
            {busy ? 'Saving…' : 'Update password'}
          </button>
        </div>
      </form>

      <PasscodeCard hasPasscode={user.hasPasscode} />
    </div>
  );
}

/** Change (or choose) the passcode that locks Money and The Secret. */
function PasscodeCard({ hasPasscode }) {
  const toast = useToast();
  const empty = { current: '', passcode: '', repeat: '' };
  const [isSet, setIsSet] = useState(!!hasPasscode);
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value.replace(/\D/g, '') });

  async function submit(e) {
    e.preventDefault();
    if (!/^\d{4,12}$/.test(form.passcode)) return setErrors({ passcode: 'Use 4 to 12 digits.' });
    if (form.passcode !== form.repeat) return setErrors({ repeat: 'The passcodes don’t match.' });
    setBusy(true);
    setErrors({});
    try {
      if (isSet) await api.changeLock(form.current, form.passcode);
      else await api.setLock(form.passcode);
      setIsSet(true);
      setForm(empty);
      toast(isSet ? 'Passcode changed — use the new one for Money and The Secret' : 'Passcode set');
    } catch (err) {
      setErrors(err.fields ?? {});
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const field = (k, label, autoComplete) => (
    <div className={`afield full ${errors[k] ? 'has-error' : ''}`}>
      <label htmlFor={`lock-${k}`}>{label}</label>
      <input id={`lock-${k}`} className="ainput" type="password" inputMode="numeric" maxLength={12} value={form[k]} onChange={set(k)} autoComplete={autoComplete} />
      {errors[k] && <small className="err">{errors[k]}</small>}
    </div>
  );

  return (
    <form className="card form-card" onSubmit={submit} noValidate>
      <h2 className="form-section-title"><Icon name="lock" size={18} /> {isSet ? 'Change passcode' : 'Choose a passcode'}</h2>
      <p className="settings-note">The number that unlocks <b>Money</b> and <b>The Secret</b>. It’s stored scrambled, so nobody can read it — not even from the database.</p>
      <div className="form-grid">
        {isSet && field('current', 'Current passcode', 'off')}
        {field('passcode', 'New passcode (4–12 digits)', 'new-password')}
        {field('repeat', 'Repeat new passcode', 'new-password')}
      </div>
      <div className="form-foot">
        <button className="abtn abtn-primary" disabled={busy || !form.passcode || !form.repeat || (isSet && !form.current)}>
          {busy ? 'Saving…' : isSet ? 'Change passcode' : 'Set passcode'}
        </button>
      </div>
    </form>
  );
}

