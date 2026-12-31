// "Today": an hourly planner for one day, running 6 AM → 4 AM the next morning (same day as the to-do board).
// Hours are grouped into the to-do parts — 6 AM–3 PM, 3 PM–10 PM, 10 PM–4 AM — and coloured the same way.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { cx } from '../../shared/utils.js';
import { ErrorBox, PageHeader, Spinner, useConfirm, useToast } from '../ui.jsx';

const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = fromKey(k); d.setDate(d.getDate() + n); return toKey(d); };

/** The planner day and hour right now. Before 4 AM still counts as yesterday (hour 24–27); 4–6 AM is between days. */
function now() {
  const d = new Date();
  const h = d.getHours();
  if (h < 4) return { date: addDays(toKey(d), -1), hour: h + 24 };
  if (h < 6) return { date: toKey(d), hour: null };
  return { date: toKey(d), hour: h };
}

const HOURS = Array.from({ length: 22 }, (_, i) => i + 6); // 6 … 27
const clock = (h) => { const x = h % 24; return `${x % 12 || 12} ${x < 12 ? 'AM' : 'PM'}`; };
const hourLabel = (h) => `${clock(h)} – ${clock(h + 1)}`;
const PARTS = [
  { key: 'morning', label: 'Morning', range: '6 AM – 3 PM', icon: 'sun', from: 6, to: 15 },
  { key: 'evening', label: 'Evening', range: '3 PM – 10 PM', icon: 'sunset', from: 15, to: 22 },
  { key: 'night', label: 'Night', range: '10 PM – 4 AM', icon: 'moon', from: 22, to: 28 },
];

export default function Today() {
  const toast = useToast();
  const confirm = useConfirm();
  const [date, setDate] = useState(() => now().date);
  const [tasks, setTasks] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(null); // hour whose add box is open
  const [editing, setEditing] = useState(null); // task id
  const [hideEmpty, setHideEmpty] = useState(false);
  const [tick, setTick] = useState(0); // re-render every minute so "Now" moves
  const nowRow = useRef(null);
  const scrolled = useRef(false);

  useEffect(() => { const i = setInterval(() => setTick((n) => n + 1), 60_000); return () => clearInterval(i); }, []);
  const current = useMemo(now, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const isToday = date === current.date;

  const load = () => {
    setError(null);
    setTasks(null);
    api.today(date).then((r) => setTasks(r.tasks), setError);
  };
  useEffect(load, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bring the current hour into view once, the first time today's tasks appear.
  useEffect(() => {
    if (tasks && isToday && !scrolled.current && nowRow.current) {
      scrolled.current = true;
      nowRow.current.scrollIntoView({ block: 'center' });
    }
  }, [tasks, isToday]);

  const byHour = useMemo(() => {
    const m = new Map();
    for (const t of tasks ?? []) m.set(t.hour, [...(m.get(t.hour) ?? []), t]);
    return m;
  }, [tasks]);
  const total = tasks?.length ?? 0;
  const done = (tasks ?? []).filter((t) => t.done).length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const replace = (t) => setTasks((l) => l.map((x) => (x.id === t.id ? t : x)));
  async function add(hour, title) {
    const { task } = await api.addDayTask({ date, hour, title });
    setTasks((l) => [...l, task]);
  }
  async function toggle(t) {
    replace({ ...t, done: !t.done });
    try { replace((await api.updateDayTask(t.id, { done: !t.done })).task); }
    catch (e) { replace(t); toast(e.message, 'error'); }
  }
  async function save(t, data) {
    const { task } = await api.updateDayTask(t.id, data);
    if (task.date !== date) setTasks((l) => l.filter((x) => x.id !== t.id));
    else replace(task);
    setEditing(null);
  }
  async function remove(t) {
    if (!(await confirm({ title: 'Delete this task?', message: `“${t.title}” will be removed.`, confirmLabel: 'Delete' }))) return;
    try { await api.deleteDayTask(t.id); setTasks((l) => l.filter((x) => x.id !== t.id)); }
    catch (e) { toast(e.message, 'error'); }
  }

  const dayName = fromKey(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const relative = date === current.date ? 'Today' : date === addDays(current.date, 1) ? 'Tomorrow' : date === addDays(current.date, -1) ? 'Yesterday' : null;

  return (
    <div className="page today-page">
      <PageHeader title="Today" subtitle="Plan your day hour by hour, 6 AM to 4 AM. Tap an hour to add a task." icon="clock" accent="orange" />

      <div className="card today-bar">
        <div className="today-nav">
          <button type="button" className="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day"><Icon name="chevron-left" size={18} /></button>
          <div className="today-date">
            <strong>{relative ?? fromKey(date).toLocaleDateString(undefined, { weekday: 'long' })}</strong>
            <span>{dayName} · 6 AM → 4 AM</span>
          </div>
          <button type="button" className="icon-btn" onClick={() => setDate(addDays(date, 1))} aria-label="Next day"><Icon name="chevron-right" size={18} /></button>
          {!isToday && <button type="button" className="abtn abtn-sm" onClick={() => setDate(current.date)}>Jump to today</button>}
        </div>
        <div className="today-progress">
          <div className="today-progress-top"><span>Done</span><b>{done} / {total}</b></div>
          <div className="tg-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Tasks done"><span style={{ width: `${pct}%` }} /></div>
        </div>
        <label className="today-toggle">
          <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} /> Hide empty hours
        </label>
      </div>

      {isToday && current.hour === null && <p className="today-gap"><Icon name="moon" size={16} /> It’s between 4 and 6 AM — your day starts at 6.</p>}
      {error && <ErrorBox error={error} onRetry={load} />}
      {!tasks && !error && <Spinner />}

      {tasks && (
        <div className="today-parts">
          {PARTS.map((p) => {
            const hours = HOURS.filter((h) => h >= p.from && h < p.to);
            const partTasks = hours.flatMap((h) => byHour.get(h) ?? []);
            const shownHours = hideEmpty ? hours.filter((h) => byHour.get(h)?.length || adding === h || (isToday && current.hour === h)) : hours;
            return (
              <section key={p.key} className={cx('card today-part', `part-${p.key}`)}>
                <h2 className="today-part-head">
                  <Icon name={p.icon} size={18} /> {p.label} <span className="today-part-range">{p.range}</span>
                  <span className="today-part-count">{partTasks.filter((t) => t.done).length}/{partTasks.length}</span>
                </h2>
                {!shownHours.length && <p className="today-empty">No tasks.</p>}
                <ol className="today-hours">
                  {shownHours.map((h) => {
                    const list = byHour.get(h) ?? [];
                    const isNow = isToday && current.hour === h;
                    const past = isToday && current.hour !== null && h < current.hour;
                    return (
                      <li key={h} ref={isNow ? nowRow : undefined} className={cx('today-hour', isNow && 'now', past && 'past', adding === h && 'adding')}
                        onClick={(e) => { if (adding !== h && !e.target.closest('button, input, select, form, a')) { setAdding(h); setEditing(null); } }}>
                        <div className="today-time">
                          <span>{clock(h)}</span>
                          {isNow && <em>Now</em>}
                        </div>
                        <div className="today-slot">
                          {list.map((t) =>
                            editing === t.id ? (
                              <EditTask key={t.id} task={t} date={date} onCancel={() => setEditing(null)} onSave={(d) => save(t, d)} />
                            ) : (
                              <div key={t.id} className={cx('today-task', t.done && 'done')}>
                                <button type="button" className={cx('tg-tick', t.done && 'on')} onClick={() => toggle(t)} aria-pressed={t.done} aria-label={t.done ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`}>
                                  {t.done && <Icon name="check" size={14} />}
                                </button>
                                <span className="today-title">{t.title}</span>
                                <span className="today-tools">
                                  <button type="button" className="icon-btn" onClick={() => setEditing(t.id)} aria-label="Edit task" title="Edit or move"><Icon name="edit" size={15} /></button>
                                  <button type="button" className="icon-btn danger" onClick={() => remove(t)} aria-label="Delete task" title="Delete"><Icon name="trash" size={15} /></button>
                                </span>
                              </div>
                            )
                          )}
                          {adding === h ? (
                            <AddTask hour={h} onAdd={(title) => add(h, title)} onClose={() => setAdding(null)} />
                          ) : (
                            <button type="button" className="today-add" onClick={() => { setAdding(h); setEditing(null); }} aria-label={`Add a task at ${hourLabel(h)}`}>
                              <Icon name="plus" size={14} /> {list.length ? 'Add' : 'Add task'}
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Quick add: Enter saves and keeps the box open for the next task; Esc closes. */
function AddTask({ hour, onAdd, onClose }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try { await onAdd(title.trim()); setTitle(''); }
    catch (err) { toast(err.message, 'error'); }
    finally { setBusy(false); }
  }
  return (
    <form className="today-form" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <input className="ainput" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={`Task for ${hourLabel(hour)}`} aria-label={`New task for ${hourLabel(hour)}`} autoFocus />
      <button className="abtn abtn-sm abtn-primary" disabled={busy || !title.trim()}>Add</button>
      <button type="button" className="abtn abtn-sm" onClick={onClose}>Done</button>
    </form>
  );
}

function EditTask({ task, date, onSave, onCancel }) {
  const toast = useToast();
  const [title, setTitle] = useState(task.title);
  const [hour, setHour] = useState(task.hour);
  const [day, setDay] = useState(date);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try { await onSave({ title: title.trim(), hour: Number(hour), date: day }); }
    catch (err) { toast(err.message, 'error'); setBusy(false); }
  }
  return (
    <form className="today-edit" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <input className="ainput" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-label="Task" autoFocus />
      <div className="today-edit-row">
        <label className="today-edit-field">
          <span>Time</span>
          <span className="today-select">
            <select value={hour} onChange={(e) => setHour(e.target.value)}>
              {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
            <Icon name="chevron-down" size={16} />
          </span>
        </label>
        <div className="today-edit-field">
          <span id={`day-${task.id}`}>Day</span>
          <div className="today-seg" role="radiogroup" aria-labelledby={`day-${task.id}`}>
            {[[date, 'This day'], [addDays(date, 1), 'Next day']].map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={day === k} className={cx(day === k && 'on')} onClick={() => setDay(k)}>{label}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="today-edit-foot">
        <button type="button" className="abtn abtn-sm" onClick={onCancel}>Cancel</button>
        <button className="abtn abtn-sm abtn-primary" disabled={busy || !title.trim()}>Save</button>
      </div>
    </form>
  );
}
