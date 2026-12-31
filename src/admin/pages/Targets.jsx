// "2027": targets for the year, each with a deadline and a countdown. Tick one when it's achieved.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { cx } from '../../shared/utils.js';
import { EmptyState, ErrorBox, PageHeader, Spinner, useConfirm, useToast } from '../ui.jsx';

const YEAR = 2027;
const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const daysUntil = (k) => Math.round((fromKey(k) - fromKey(toKey(new Date()))) / 86_400_000);
const fmt = (k) => fromKey(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Countdown text + tone for a target. */
function countdown(t) {
  if (t.done) return { tone: 'done', big: '✓', small: 'Achieved' };
  const n = daysUntil(t.deadline);
  if (n < 0) return { tone: 'late', big: String(-n), small: -n === 1 ? 'day overdue' : 'days overdue' };
  if (n === 0) return { tone: 'soon', big: '0', small: 'Due today' };
  return { tone: n <= 14 ? 'soon' : 'ok', big: String(n), small: n === 1 ? 'day left' : 'days left' };
}

const FILTERS = [['open', 'To do'], ['done', 'Achieved'], ['all', 'All']];

export default function Targets() {
  const toast = useToast();
  const confirm = useConfirm();
  const [targets, setTargets] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [filter, setFilter] = useState('open');

  const load = () => { setError(null); api.targets(YEAR).then((r) => setTargets(r.targets), setError); };
  useEffect(load, []);

  const sorted = useMemo(() => (targets ?? []).slice().sort((a, b) => a.done - b.done || a.deadline.localeCompare(b.deadline)), [targets]);
  const shown = sorted.filter((t) => filter === 'all' || (filter === 'done' ? t.done : !t.done));
  const done = (targets ?? []).filter((t) => t.done).length;
  const total = targets?.length ?? 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const yearLeft = daysUntil(`${YEAR}-12-31`);

  const replace = (t) => setTargets((l) => l.map((x) => (x.id === t.id ? t : x)));
  async function toggle(t) {
    replace({ ...t, done: !t.done });
    try { replace((await api.updateTarget(t.id, { done: !t.done })).target); }
    catch (e) { replace(t); toast(e.message, 'error'); }
  }
  async function remove(t) {
    if (!(await confirm({ title: 'Delete this target?', message: `“${t.title}” will be removed.`, confirmLabel: 'Delete' }))) return;
    try { await api.deleteTarget(t.id); setTargets((l) => l.filter((x) => x.id !== t.id)); toast('Target deleted'); }
    catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="page tg-page">
      <PageHeader title={String(YEAR)} subtitle="Your targets for the year — each with a deadline. Tick them off as you hit them." icon="target" accent="orange"
        actions={!adding && <button type="button" className="abtn abtn-primary" onClick={() => { setAdding(true); setEditing(null); }}><Icon name="plus" size={18} /> New target</button>} />

      {error && <ErrorBox error={error} onRetry={load} />}
      {!targets && !error && <Spinner />}

      {targets && (
        <>
          <div className="tg-stats">
            <div className="card tg-stat tg-progress">
              <div className="tg-stat-top"><span>Achieved</span><b>{done} / {total}</b></div>
              <div className="tg-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
              <small>{pct}% of your {YEAR} targets</small>
            </div>
            <div className="card tg-stat">
              <span>{yearLeft > 365 ? `Until ${YEAR} starts` : `Left in ${YEAR}`}</span>
              <b>{yearLeft > 365 ? daysUntil(`${YEAR}-01-01`) : Math.max(0, yearLeft)}</b>
              <small>days</small>
            </div>
            <div className="card tg-stat">
              <span>Overdue</span>
              <b className={cx((targets.filter((t) => !t.done && daysUntil(t.deadline) < 0).length > 0) && 'tg-bad')}>{targets.filter((t) => !t.done && daysUntil(t.deadline) < 0).length}</b>
              <small>targets</small>
            </div>
          </div>

          {(adding || editing) && (
            <TargetForm key={editing?.id ?? 'new'} target={editing}
              onCancel={() => { setAdding(false); setEditing(null); }}
              onSaved={(t, isNew) => {
                setTargets((l) => (isNew ? [...l, t] : l.map((x) => (x.id === t.id ? t : x))));
                setAdding(false); setEditing(null);
                toast(isNew ? 'Target added' : 'Target saved');
              }} />
          )}

          {total > 0 && (
            <div className="tg-filters" role="tablist">
              {FILTERS.map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={filter === k} className={cx('tg-chip', filter === k && 'on')} onClick={() => setFilter(k)}>
                  {label} <span>{k === 'all' ? total : k === 'done' ? done : total - done}</span>
                </button>
              ))}
            </div>
          )}

          {!total && !adding && (
            <EmptyState icon="target" title={`No ${YEAR} targets yet`}
              action={<button type="button" className="abtn abtn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add your first target</button>}>
              Add what you want to achieve, and by when.
            </EmptyState>
          )}
          {total > 0 && !shown.length && <p className="tg-none">{filter === 'done' ? 'Nothing achieved yet — you’ve got this.' : 'Everything’s achieved. 🎉'}</p>}

          <ul className="tg-grid">
            {shown.map((t) => {
              const c = countdown(t);
              return (
                <li key={t.id} className={cx('card tg-card', `tg-${c.tone}`)}>
                  <div className="tg-card-head">
                    <button type="button" className={cx('tg-tick', t.done && 'on')} onClick={() => toggle(t)} aria-pressed={t.done} aria-label={t.done ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`}>
                      {t.done && <Icon name="check" size={16} />}
                    </button>
                    <h3>{t.title}</h3>
                    <div className="tg-tools">
                      <button type="button" className="icon-btn" onClick={() => { setEditing(t); setAdding(false); }} aria-label="Edit target" title="Edit"><Icon name="edit" size={16} /></button>
                      <button type="button" className="icon-btn danger" onClick={() => remove(t)} aria-label="Delete target" title="Delete"><Icon name="trash" size={16} /></button>
                    </div>
                  </div>
                  {t.note && <p className="tg-note">{t.note}</p>}
                  <div className="tg-foot">
                    <span className="tg-due"><Icon name="calendar" size={15} /> {fmt(t.deadline)}</span>
                    <span className="tg-count"><b>{c.big}</b> {c.small}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function TargetForm({ target, onCancel, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ title: target?.title ?? '', note: target?.note ?? '', deadline: target?.deadline ?? `${YEAR}-12-31` });
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr({});
    try {
      const r = target ? await api.updateTarget(target.id, form) : await api.addTarget({ ...form, year: YEAR });
      onSaved(r.target, !target);
    } catch (e2) {
      setErr(e2.fields ?? {}); toast(e2.message, 'error'); setBusy(false);
    }
  }

  return (
    <form className="card form-card tg-form" onSubmit={submit} noValidate>
      <h2 className="form-section-title"><Icon name={target ? 'edit' : 'plus'} size={18} /> {target ? 'Edit target' : 'New target'}</h2>
      <div className="form-grid">
        <div className={cx('afield full', err.title && 'has-error')}>
          <label htmlFor="tg-title">Target</label>
          <input id="tg-title" className="ainput" maxLength={120} value={form.title} onChange={set('title')} placeholder="e.g. Run a half marathon" autoFocus />
          {err.title && <span className="err">{err.title}</span>}
        </div>
        <div className={cx('afield', err.deadline && 'has-error')}>
          <label htmlFor="tg-deadline">Deadline</label>
          <input id="tg-deadline" className="ainput" type="date" value={form.deadline} onChange={set('deadline')} />
          {err.deadline && <span className="err">{err.deadline}</span>}
        </div>
        <div className={cx('afield', err.note && 'has-error')}>
          <label htmlFor="tg-note">Note <span className="sde-opt">(optional)</span></label>
          <input id="tg-note" className="ainput" maxLength={400} value={form.note} onChange={set('note')} placeholder="Why it matters, how you’ll measure it" />
        </div>
      </div>
      <div className="form-foot">
        <button type="button" className="abtn" onClick={onCancel}>Cancel</button>
        <button className="abtn abtn-primary" disabled={busy || !form.title.trim() || !form.deadline}>{busy ? 'Saving…' : target ? 'Save' : 'Add target'}</button>
      </div>
    </form>
  );
}
