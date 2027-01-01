// Weekly to-do board: Monday–Sunday columns, each split into 6 AM–3 PM / 3 PM–10 PM / 10 PM–4 AM,
// drag cards between days and parts of the day, categories with weekly progress. A card can be sent
// straight to next week; unfinished cards from earlier weeks move to this week's Monday automatically.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { readableOn } from '../../shared/theme.js';
import { cx } from '../../shared/utils.js';
import { ErrorBox, PageHeader, Spinner, useConfirm, useToast } from '../ui.jsx';
import { fromKey, toKey } from './Weight.jsx';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// Category colours: a fixed set of named colours (any hex is also allowed via "Custom").
// Older categories may still hold a theme slot name ('lime', 'violet', …) — those keep working.
const PALETTE = [
  ['#ef4444', 'Red'], ['#f43f5e', 'Rose'], ['#ec4899', 'Pink'], ['#d946ef', 'Fuchsia'],
  ['#a855f7', 'Purple'], ['#8b5cf6', 'Violet'], ['#6366f1', 'Indigo'], ['#0f2c6b', 'Navy'],
  ['#3b82f6', 'Blue'], ['#0ea5e9', 'Sky'], ['#06b6d4', 'Cyan'], ['#14b8a6', 'Teal'],
  ['#10b981', 'Emerald'], ['#22c55e', 'Green'], ['#84cc16', 'Lime'], ['#eab308', 'Yellow'],
  ['#f59e0b', 'Amber'], ['#f97316', 'Orange'], ['#a16207', 'Brown'], ['#64748b', 'Slate'],
];
const COLORS = PALETTE.map(([hex]) => hex);
const colorName = (c) => PALETTE.find(([hex]) => hex === c)?.[1] ?? (c?.startsWith('#') ? `Custom ${c}` : 'Theme colour');
// Parts of a day. The night runs past midnight: 1 AM on Tuesday still belongs to Monday's night.
const SLOTS = [
  { key: 'morning', label: '6 AM – 3 PM', icon: 'sun' },
  { key: 'evening', label: '3 PM – 10 PM', icon: 'sunset' },
  { key: 'night', label: '10 PM – 4 AM', icon: 'moon' },
];
const slotOf = (t) => t.slot || 'morning';
/** The day (YYYY-MM-DD) and part of the day it is right now, or null between 4 and 6 AM. */
function nowSlot() {
  const d = new Date();
  const h = d.getHours();
  if (h < 4) return { date: toKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)), slot: 'night' };
  if (h < 6) return null;
  return { date: toKey(d), slot: h < 15 ? 'morning' : h < 22 ? 'evening' : 'night' };
}
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
/** className + style that set --a / --a-soft / --a-ink / --a-on for a category colour. */
const catColor = (color) =>
  isHex(color)
    ? {
        className: 'a-custom',
        style: {
          '--a': color,
          '--a-soft': `color-mix(in srgb, ${color} 16%, var(--surface))`,
          '--a-ink': `color-mix(in srgb, ${color} 72%, var(--ink))`,
          '--a-on': readableOn(color),
        },
      }
    : { className: `a-${color}`, style: undefined };

const addDays = (k, n) => {
  const d = fromKey(k);
  return toKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
const mondayOf = (date = new Date()) => {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toKey(d);
};
const short = (k, o = { day: 'numeric', month: 'short' }) => fromKey(k).toLocaleDateString(undefined, o);

export default function Todo() {
  const toast = useToast();
  const confirm = useConfirm();
  const thisWeek = mondayOf();
  const [week, setWeek] = useState(thisWeek);
  const [data, setData] = useState(null); // { categories, tasks }
  const [error, setError] = useState(null);
  const [managing, setManaging] = useState(false);
  const [filter, setFilter] = useState(null); // categoryId | null
  const [view, setViewState] = useState(() => {
    try {
      return localStorage.getItem('todo-view') || 'board';
    } catch {
      return 'board';
    }
  });
  const setView = (v) => {
    setViewState(v);
    try {
      localStorage.setItem('todo-view', v);
    } catch {
      /* ignore */
    }
  };
  const [goalsKey, setGoalsKey] = useState(0);
  const rolled = useRef(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      if (week === thisWeek && !rolled.current) {
        rolled.current = true;
        const r = await api.todoRollover(thisWeek);
        if (r.moved) toast(`${r.moved} unfinished ${r.moved === 1 ? 'task' : 'tasks'} carried over to Monday`);
      }
      setData(await api.todoWeek(week));
    } catch (e) {
      setError(e);
    }
  }, [week, thisWeek, toast]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const cats = useMemo(() => new Map((data?.categories ?? []).map((c) => [c.id, c])), [data]);

  /** Optimistic task update + PATCH; rolls back on failure. */
  async function patchTask(id, patch) {
    const before = data;
    setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)).filter((t) => t.weekStart === week) }));
    try {
      const { task } = await api.updateTask(id, patch);
      setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? task : t)).filter((t) => t.weekStart === week) }));
      return true;
    } catch (err) {
      setData(before);
      toast(err.message, 'error');
      return false;
    }
  }

  /** Sends a card to the same day and part of the day next week, clearing it off this board. */
  async function sendToNextWeek(t) {
    const next = addDays(week, 7);
    if (await patchTask(t.id, { weekStart: next })) toast(`“${t.title}” moved to ${DAYS[t.day]}, week of ${short(next)}`);
  }

  async function addTask(day, slot, title, categoryId) {
    try {
      const { task } = await api.addTask({ title, categoryId, priority: null, weekStart: week, day, slot });
      setData((d) => ({ ...d, tasks: [...d.tasks, task] }));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function removeTask(t) {
    const ok = await confirm({ title: 'Delete this task?', message: `“${t.title}” will be removed.`, confirmLabel: 'Delete' });
    if (!ok) return;
    try {
      await api.deleteTask(t.id);
      setData((d) => ({ ...d, tasks: d.tasks.filter((x) => x.id !== t.id) }));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // Drop a card into a part of a day at a position (index among that part's visible open cards,
  // excluding the dragged card). slot 'done' = the day's Finished list: dropping there completes it.
  function moveTo(id, day, slot, index, visibleIds) {
    const t = data.tasks.find((x) => x.id === id);
    if (!t) return;
    if (slot === 'done') {
      const patch = {};
      if (t.day !== day) patch.day = day;
      if (!t.done) patch.done = true;
      if (Object.keys(patch).length) patchTask(id, patch);
      return;
    }
    const inPart = data.tasks
      .filter((x) => x.day === day && slotOf(x) === slot && x.id !== id && !x.done && (!visibleIds || visibleIds.has(x.id)))
      .sort((a, b) => a.order - b.order);
    if (index > inPart.length) index = inPart.length; // e.g. Infinity = end of the part
    const prev = inPart[index - 1]?.order;
    const next = inPart[index]?.order;
    const order = prev == null && next == null ? (t.day === day ? t.order : 1) : prev == null ? next - 1 : next == null ? prev + 1 : (prev + next) / 2;
    const patch = {};
    if (t.day !== day) patch.day = day;
    if (slotOf(t) !== slot) patch.slot = slot;
    if (t.order !== order) patch.order = order;
    if (t.done) patch.done = false; // dragged out of Finished → open again
    if (Object.keys(patch).length) patchTask(id, patch);
  }

  const stats = useMemo(() => {
    if (!data) return null;
    const by = (cid) => data.tasks.filter((t) => (t.categoryId ?? null) === cid);
    return {
      total: data.tasks.length,
      done: data.tasks.filter((t) => t.done).length,
      // Weekly goal of a category = how many cards it has on this week's board; categories with none are hidden.
      cats: data.categories.map((c) => ({ ...c, done: by(c.id).filter((t) => t.done).length, planned: by(c.id).length })).filter((c) => c.planned > 0),
    };
  }, [data]);

  const weekEnd = addDays(week, 6);

  return (
    <div className="page todo-page">
      <PageHeader
        title="To-do"
        subtitle="Plan your week by day and time, drag tasks around, and push what can wait to next week."
        icon="check"
        accent="cyan"
        actions={<button type="button" className="abtn" onClick={() => load().then(() => setManaging(true))}><Icon name="settings" size={16} /> Categories</button>}
      />

      <div className="tabs" role="tablist" aria-label="To-do views">
        <button type="button" role="tab" aria-selected={view === 'board'} className={cx('tab', view === 'board' && 'on')} onClick={() => { setView('board'); load(); }}>Weekly board</button>
        <button type="button" role="tab" aria-selected={view === 'goals'} className={cx('tab', view === 'goals' && 'on')} onClick={() => setView('goals')}>Yearly goals</button>
      </div>

      {view === 'goals' ? (
        <YearlyGoals refreshKey={goalsKey} onManage={() => load().then(() => setManaging(true))} />
      ) : (
      <>
      <div className="card todo-weekbar">
        <button type="button" className="icon-btn" onClick={() => setWeek((w) => addDays(w, -7))} aria-label="Previous week"><Icon name="chevron-left" size={20} /></button>
        <div className="todo-weektitle">
          <strong>{week === thisWeek ? 'This week' : week === addDays(thisWeek, 7) ? 'Next week' : week === addDays(thisWeek, -7) ? 'Last week' : `Week of ${short(week)}`}</strong>
          <span>{short(week)} – {short(weekEnd, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        </div>
        <button type="button" className="icon-btn" onClick={() => setWeek((w) => addDays(w, 7))} aria-label="Next week"><Icon name="chevron-right" size={20} /></button>
        {week !== thisWeek && <button type="button" className="abtn abtn-sm" onClick={() => setWeek(thisWeek)}>This week</button>}
        {stats && (
          <span className="todo-weekdone">
            <b>{stats.done}</b> / {stats.total} done
          </span>
        )}
      </div>

      {error && <ErrorBox error={error} onRetry={load} />}
      {!data && !error && <Spinner />}

      {data && (
        <>
          {stats.cats.length > 0 ? (
            <div className="todo-progress">
              {stats.cats.map((c) => (
                <CategoryProgress key={c.id} c={c} active={filter === c.id} onClick={() => setFilter((f) => (f === c.id ? null : c.id))} />
              ))}
            </div>
          ) : data.categories.length > 0 ? null : (
            <div className="card todo-hint">
              <Icon name="sparkles" size={18} />
              <span>Create categories like <b>Gym</b> or <b>Design</b> and give cards a category to track your progress.</span>
              <button type="button" className="abtn abtn-sm abtn-primary" onClick={() => setManaging(true)}><Icon name="plus" size={15} /> Add categories</button>
            </div>
          )}
          {filter && (
            <p className="todo-filtering">
              Showing only <b>{cats.get(filter)?.name}</b> · <button type="button" onClick={() => setFilter(null)}>Show all</button>
            </p>
          )}

          <Board
            week={week}
            thisWeek={thisWeek}
            tasks={data.tasks}
            cats={cats}
            categories={data.categories}
            filter={filter}
            onMove={moveTo}
            onToggle={(t) => patchTask(t.id, { done: !t.done })}
            onEdit={(t, patch) => patchTask(t.id, patch)}
            onDelete={removeTask}
            onNextWeek={sendToNextWeek}
            onAdd={addTask}
          />
        </>
      )}
      </>
      )}

      {managing && data && (
        <CategoryManager
          categories={data.categories}
          onClose={() => {
            setManaging(false);
            setGoalsKey((k) => k + 1);
          }}
          onChange={(categories) => setData((d) => ({ ...d, categories, tasks: d.tasks.map((t) => (t.categoryId && !categories.some((c) => c.id === t.categoryId) ? { ...t, categoryId: null } : t)) }))}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ yearly goals */

function YearlyGoals({ refreshKey, onManage }) {
  const toast = useToast();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState({ name: '', color: COLORS[3], target: '' });

  const load = useCallback(() => {
    setError(null);
    api.todoGoals(year).then(setData).catch(setError);
  }, [year]);
  useEffect(() => {
    setData(null);
    load();
  }, [load, refreshKey]);

  async function saveTarget(categoryId, target) {
    try {
      const { goal } = await api.setTodoGoal(year, categoryId, target);
      setData((d) => ({ ...d, goals: [...d.goals.filter((g) => g.categoryId !== categoryId), ...(goal ? [goal] : [])] }));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function addCategory(e) {
    e.preventDefault();
    if (!draft.name.trim()) return;
    try {
      const { category } = await api.addTodoCategory({ name: draft.name.trim(), color: draft.color, weeklyTarget: 0 });
      const target = Math.max(0, Math.round(Number(draft.target) || 0));
      let goals = data.goals;
      if (target > 0) {
        const { goal } = await api.setTodoGoal(year, category.id, target);
        goals = [...goals, goal];
      }
      setData((d) => ({ ...d, categories: [...d.categories, category], goals }));
      setDraft({ name: '', color: COLORS[(data.categories.length * 7 + 3) % COLORS.length], target: '' });
      toast(`Added ${category.name}`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // How far through the year we are (for "on pace" hints) — only meaningful for the current year.
  const now = new Date();
  const start = new Date(year, 0, 1);
  const end = new Date(year + 1, 0, 1);
  const elapsed = year < thisYear ? 1 : year > thisYear ? 0 : (now - start) / (end - start);
  const weeksLeft = year === thisYear ? Math.max(1, (end - now) / (7 * 86400000)) : year > thisYear ? 52 : 0;

  const goalOf = (id) => data?.goals.find((g) => g.categoryId === id);
  const rows = (data?.categories ?? []).map((c) => ({ c, target: goalOf(c.id)?.target ?? 0, since: goalOf(c.id)?.since, done: data.done[c.id] ?? 0 }));
  const withGoal = rows.filter((r) => r.target > 0);
  const totalTarget = withGoal.reduce((a, r) => a + r.target, 0);
  const totalDone = withGoal.reduce((a, r) => a + Math.min(r.done, r.target), 0);

  return (
    <>
      <div className="card todo-weekbar">
        <button type="button" className="icon-btn" onClick={() => setYear((y) => y - 1)} aria-label="Previous year"><Icon name="chevron-left" size={20} /></button>
        <div className="todo-weektitle">
          <strong>{year === thisYear ? `This year · ${year}` : year}</strong>
          <span>{year === thisYear ? `${Math.round(elapsed * 100)}% of the year gone` : year < thisYear ? 'Finished year' : 'Upcoming year'}</span>
        </div>
        <button type="button" className="icon-btn" onClick={() => setYear((y) => y + 1)} aria-label="Next year"><Icon name="chevron-right" size={20} /></button>
        {year !== thisYear && <button type="button" className="abtn abtn-sm" onClick={() => setYear(thisYear)}>This year</button>}
        {totalTarget > 0 && (
          <span className="todo-weekdone"><b>{totalDone}</b> / {totalTarget} goal cards done</span>
        )}
      </div>

      {error && <ErrorBox error={error} onRetry={load} />}
      {!data && !error && <Spinner />}

      {data && (
        <>
          <p className="goal-help">Every finished card counts +1 towards its category’s goal for the year of the day it’s planned for (a 31 Dec card counts for that year, even if you tick it later). Unticking or deleting a finished card takes the point back.</p>
          {rows.length > 0 && (
            <div className="goal-grid">
              {rows.map(({ c, target, since, done }) => {
                // Pace runs from when the goal was set (or 1 Jan if set before the year began) to 31 Dec.
                const from = Math.max(start.getTime(), since ? new Date(since).getTime() : start.getTime());
                const goalElapsed = year < thisYear ? 1 : year > thisYear ? 0 : Math.min(1, Math.max(0, (now - from) / (end - from)));
                return (
                  <GoalCard
                    key={c.id}
                    c={c}
                    target={target}
                    done={done}
                    elapsed={goalElapsed}
                    since={since && new Date(since) > start ? new Date(since) : null}
                    weeksLeft={weeksLeft}
                    isPast={year < thisYear}
                    onTarget={(t) => saveTarget(c.id, t)}
                  />
                );
              })}
            </div>
          )}

          <form className="card goal-add" onSubmit={addCategory}>
            <h2><Icon name="plus" size={18} /> New category & goal</h2>
            <div className="goal-add-row">
              <ColorPick value={draft.color} onChange={(color) => setDraft((d) => ({ ...d, color }))} />
              <input className="ainput" maxLength={40} placeholder="Category, e.g. Gym" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} aria-label="Category name" />
              <label className="goal-target-in">
                <input className="ainput" type="number" min="0" inputMode="numeric" placeholder="250" value={draft.target} onChange={(e) => setDraft((d) => ({ ...d, target: e.target.value }))} aria-label={`Goal for ${year} (cards)`} />
                <span>cards in {year}</span>
              </label>
              <button className="abtn abtn-primary" disabled={!draft.name.trim()}><Icon name="plus" size={16} /> Add</button>
            </div>
            <button type="button" className="goal-manage" onClick={onManage}>Rename, recolour or delete categories…</button>
          </form>
        </>
      )}
    </>
  );
}

function GoalCard({ c, target, done, elapsed, since, weeksLeft, isPast, onTarget }) {
  const [value, setValue] = useState(target ? String(target) : '');
  useEffect(() => setValue(target ? String(target) : ''), [target]);
  const cc = catColor(c.color);
  // A goal of 0 (or none) is always met.
  const pct = target > 0 ? Math.min(100, (done / target) * 100) : 100;
  const expected = Math.round(target * elapsed);
  const left = Math.max(0, target - done);
  const commit = () => {
    const n = Math.max(0, Math.round(Number(value) || 0));
    if (n !== target) onTarget(n);
  };

  let pace = target > 0 ? null : { cls: 'good', text: 'Achieved · no target set' };
  if (target > 0) {
    if (done >= target) pace = { cls: 'good', text: 'Goal reached 🎉' };
    else if (isPast) pace = { cls: 'bad', text: `Finished ${left} short` };
    else if (elapsed > 0) {
      const diff = done - expected;
      pace = diff >= 0 ? { cls: 'good', text: `On track${diff > 0 ? ` · ${diff} ahead` : ''}` } : { cls: 'bad', text: `${-diff} behind schedule` };
    }
  }

  return (
    <section className={cx('card goal-card', cc.className)} style={cc.style}>
      <header>
        <span className="goal-dot" />
        <h3>{c.name}</h3>
        {done >= target && <Icon name="check" size={16} strokeWidth={3} className="goal-hit" />}
      </header>
      <div className="goal-num">
        <strong>{done}</strong>
        <span>{target > 0 ? `/ ${target}` : '/ 0'}</span>
        <em>{Math.round(pct)}%</em>
      </div>
      <span className="goal-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`${c.name} yearly progress`}>
        <i style={{ width: `${pct}%` }} />
        {target > 0 && elapsed > 0 && elapsed < 1 && <b style={{ left: `${elapsed * 100}%` }} title={`Expected by today: ${expected} of ${target}${since ? ` (counting from ${since.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, when the goal was set)` : ''}`} />}
      </span>
      <div className="goal-meta">
        {pace && <span className={cx('goal-pace', pace.cls)}>{pace.text}</span>}
        {target > 0 && left > 0 && !isPast && weeksLeft > 0 && <span>{left} to go · ~{Math.ceil(left / weeksLeft)}/week</span>}
        {target > 0 && since && !isPast && <span className="goal-since">Pace from {since.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>}
      </div>
      <div className="goal-edit">
        <label>
          <span>Year</span>
          <input
            className="ainput"
            type="number"
            min="0"
            inputMode="numeric"
            placeholder="0"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
            aria-label={`${c.name} yearly goal (cards)`}
          />
        </label>
        <span className="goal-edit-unit">cards</span>
      </div>
    </section>
  );
}

function CategoryProgress({ c, active, onClick }) {
  const target = c.planned; // this week's goal = cards planned in the category
  const pct = Math.min(100, (c.done / target) * 100);
  const hit = c.done >= target;
  return (
    <button type="button" className={cx('card todo-cat', catColor(c.color).className, active && 'on')} style={catColor(c.color).style} onClick={onClick} aria-pressed={active} title="Click to show only this category">
      <span className="todo-cat-head">
        <span className="todo-cat-dot" />
        <span className="todo-cat-name">{c.name}</span>
        {hit && <Icon name="check" size={14} strokeWidth={3} className="todo-cat-hit" />}
      </span>
      <strong>
        {c.done}
        <small> / {target} done</small>
      </strong>
      <span className="todo-cat-bar" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={c.done} aria-label={`${c.name} progress`}>
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="todo-cat-sub">{hit ? 'All done this week' : `${Math.round(pct)}% · ${target - c.done} to go`}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ board + drag and drop */

function Board({ week, thisWeek, tasks, cats, categories, filter, onMove, onToggle, onEdit, onDelete, onNextWeek, onAdd }) {
  const [drag, setDrag] = useState(null); // { id }
  const [over, setOver] = useState(null); // { day, slot ('morning' | 'evening' | 'night' | 'done'), index }
  const [adding, setAdding] = useState(null); // { day, slot } whose add form is open
  const today = toKey(new Date());
  const now = nowSlot();
  const colRefs = useRef([]);

  // Phones (board scrolls sideways): start at today's column. Wider screens show the whole week.
  const boardRef = useRef(null);
  useEffect(() => {
    const board = boardRef.current;
    if (!board || board.scrollWidth <= board.clientWidth) return;
    const i = week === thisWeek ? (new Date().getDay() + 6) % 7 : 0;
    board.scrollLeft = (colRefs.current[i]?.offsetLeft ?? 0) - board.offsetLeft;
  }, [week, thisWeek]);

  const dragged = drag && tasks.find((t) => t.id === drag.id);

  function indexAt(el, y) {
    const cards = [...el.querySelectorAll('.todo-card:not(.dragging)')];
    const i = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return i === -1 ? cards.length : i;
  }
  const setOverIfChanged = (o) => (over?.day !== o.day || over?.slot !== o.slot || over?.index !== o.index) && setOver(o);
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };
  const cardProps = (t) => ({
    t,
    cat: cats.get(t.categoryId),
    categories,
    dragging: drag?.id === t.id,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.id);
      setDrag({ id: t.id });
    },
    onDragEnd: endDrag,
    onToggle: () => onToggle(t),
    onEdit: (patch) => onEdit(t, patch),
    onDelete: () => onDelete(t),
    onNextWeek: () => onNextWeek(t),
    onMoveTo: (d, slot) => onMove(t.id, d, slot, Infinity),
  });

  /** A list of cards with the drop marker. A render helper (not a component), so cards keep their state across re-renders. */
  function cardList(day, slot, cards) {
    const isOver = over?.day === day && over.slot === slot;
    return (
      <ul className="todo-cards">
        {cards.map((t, i) => (
          <li key={t.id} className="todo-slot">
            {isOver && over.index === i && <span className="todo-drop" aria-hidden="true" />}
            <Card {...cardProps(t)} />
          </li>
        ))}
        {isOver && over.index >= cards.filter((c) => c.id !== drag?.id).length && <li className="todo-slot"><span className="todo-drop" aria-hidden="true" /></li>}
      </ul>
    );
  }

  return (
    <div ref={boardRef} className={cx('todo-board', drag && 'dragging')} role="list" aria-label="Week board">
      {DAYS.map((name, day) => {
        const date = addDays(week, day);
        const list = tasks.filter((t) => t.day === day);
        const shown = (filter ? list.filter((t) => t.categoryId === filter) : list).sort((a, b) => a.order - b.order);
        const visibleIds = new Set(shown.map((t) => t.id));
        const done = list.filter((t) => t.done).length;
        const finished = shown.filter((t) => t.done).sort((a, b) => new Date(b.doneAt || 0) - new Date(a.doneAt || 0)); // latest first
        const colOver = over?.day === day;
        const finishedOver = colOver && over.slot === 'done';
        return (
          <section
            key={day}
            ref={(el) => (colRefs.current[day] = el)}
            role="listitem"
            className={cx('todo-col', date === today && 'today', colOver && 'over')}
            // Dropping on the column itself (outside the parts): keep the card's part, add at the end.
            onDragOver={(e) => {
              if (!dragged) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (!e.target.closest('.todo-part, .todo-sec')) setOverIfChanged({ day, slot: dragged.done ? 'done' : slotOf(dragged), index: Infinity });
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged && over) onMove(dragged.id, day, over.slot, over.index, filter ? visibleIds : null);
              endDrag();
            }}
          >
            <header className="todo-col-head">
              <span>
                <strong>{name}</strong>
                <small>{short(date)}{date === today && ' · Today'}</small>
              </span>
              {list.length > 0 && <em className={cx(done === list.length && 'all')}>{done}/{list.length}</em>}
            </header>

            {SLOTS.map((sl) => {
              const open = shown.filter((t) => !t.done && slotOf(t) === sl.key);
              const slotOver = colOver && over.slot === sl.key;
              const isNow = now && now.date === date && now.slot === sl.key;
              const isAdding = adding?.day === day && adding.slot === sl.key;
              return (
                <div
                  key={sl.key}
                  className={cx('todo-part', `part-${sl.key}`, isNow && 'now', slotOver && 'over')}
                  onDragOver={(e) => {
                    if (!dragged) return;
                    e.preventDefault();
                    setOverIfChanged({ day, slot: sl.key, index: indexAt(e.currentTarget, e.clientY) });
                  }}
                >
                  <div className="todo-part-head">
                    <Icon name={sl.icon} size={14} />
                    <span className="todo-part-label">{sl.label}</span>
                    {isNow && <em className="todo-part-now">Now</em>}
                    <button type="button" className="icon-btn todo-part-add" onClick={() => setAdding(isAdding ? null : { day, slot: sl.key })} aria-expanded={isAdding} aria-label={`Add a task to ${name}, ${sl.label}`} title="Add task">
                      <Icon name="plus" size={14} />
                    </button>
                  </div>
                  {(open.length > 0 || slotOver) && cardList(day, sl.key, open)}
                  {!open.length && drag && !slotOver && <p className="todo-part-drop">Drop here</p>}
                  {isAdding && (
                    <AddTask
                      categories={categories}
                      defaultCategory={filter}
                      onClose={() => setAdding(null)}
                      onAdd={(title, cid) => onAdd(day, sl.key, title, cid)}
                    />
                  )}
                </div>
              );
            })}

            {(finished.length > 0 || drag) && (
              <div
                className={cx('todo-sec', 'sec-done', finishedOver && 'over', !finished.length && 'empty')}
                onDragOver={(e) => {
                  if (!dragged) return;
                  e.preventDefault();
                  setOverIfChanged({ day, slot: 'done', index: Infinity });
                }}
              >
                <p className="todo-sec-head">
                  <Icon name="check" size={11} strokeWidth={3} /> Finished
                  {finished.length > 0 && <span>{finished.length}</span>}
                </p>
                {cardList(day, 'done', finished)}
                {!finished.length && !finishedOver && <p className="todo-sec-empty">Drop here to finish</p>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Card({ t, cat, categories, dragging, onDragStart, onDragEnd, onToggle, onEdit, onDelete, onNextWeek, onMoveTo }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(t.title);
  const [cid, setCid] = useState(t.categoryId ?? '');
  function save() {
    const patch = {};
    if (title.trim() && title.trim() !== t.title) patch.title = title.trim();
    if ((cid || null) !== (t.categoryId ?? null)) patch.categoryId = cid || null;
    if (Object.keys(patch).length) onEdit(patch);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="todo-card editing">
        <textarea className="ainput" rows={2} maxLength={200} value={title} autoFocus onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') setEditing(false); }} aria-label="Task" />
        <select className="ainput" value={cid} onChange={(e) => setCid(e.target.value)} aria-label="Category">
          <option value="">No category</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="todo-card-editbar">
          <button type="button" className="abtn abtn-sm" onClick={() => setEditing(false)}>Cancel</button>
          <button type="button" className="abtn abtn-sm abtn-primary" onClick={save}>Save</button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cx('todo-card', t.done && 'done', dragging && 'dragging', cat && catColor(cat.color).className)}
      style={cat ? catColor(cat.color).style : undefined}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <button type="button" className="todo-check" onClick={onToggle} aria-pressed={t.done} aria-label={t.done ? `Mark “${t.title}” as not done` : `Mark “${t.title}” as done`}>
        {t.done && <Icon name="check" size={13} strokeWidth={3} />}
      </button>
      <div className="todo-card-body" onDoubleClick={() => setEditing(true)}>
        <p>{t.title}</p>
        {t.done && (
          <span className="todo-done-row" title={t.doneAt ? `Finished ${new Date(t.doneAt).toLocaleString()}` : 'Finished'}>
            Done{t.doneAt && <> · {new Date(t.doneAt).toLocaleDateString(undefined, { weekday: 'short' })} {new Date(t.doneAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</>}
          </span>
        )}
        <div className="todo-meta">
          {cat && <span className="todo-pill">{cat.name}</span>}
          {t.carriedFrom && <span className="todo-carried" title={`First planned for the week of ${short(t.carriedFrom)}`}><Icon name="clock" size={11} /> Carried over</span>}
        </div>
      </div>
      <CardMenu t={t} onNextWeek={onNextWeek} onMoveTo={onMoveTo} onEdit={() => setEditing(true)} onDelete={onDelete} />
    </div>
  );
}

/** The card's actions behind one ⋯ button, so nothing covers the tick box on narrow cards. The menu is
 *  positioned on the page (fixed), so the board's sideways scrolling can't clip it. */
function CardMenu({ t, onNextWeek, onMoveTo, onEdit, onDelete }) {
  const [pos, setPos] = useState(null); // { top, left } while open
  const btn = useRef(null);
  const menu = useRef(null);
  const close = () => setPos(null);

  function toggle() {
    if (pos) return close();
    const r = btn.current.getBoundingClientRect();
    const w = 220;
    const h = t.done ? 140 : 190;
    const below = r.bottom + 6 + h < window.innerHeight;
    setPos({ top: below ? r.bottom + 6 : Math.max(8, r.top - 6 - h), left: Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8) });
  }
  useEffect(() => {
    if (!pos) return undefined;
    menu.current?.querySelector('button, select')?.focus();
    const away = (e) => !menu.current?.contains(e.target) && !btn.current?.contains(e.target) && close();
    const key = (e) => { if (e.key === 'Escape') { close(); btn.current?.focus(); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [pos]);
  const pick = (fn) => () => { close(); fn(); };

  return (
    <>
      <button ref={btn} type="button" className={cx('icon-btn todo-more', pos && 'on')} onClick={toggle} aria-haspopup="menu" aria-expanded={!!pos} aria-label={`Actions for “${t.title}”`} title="More">
        <Icon name="more" size={16} strokeWidth={3} />
      </button>
      {pos && (
        <div ref={menu} className="todo-menu" role="menu" style={{ top: pos.top, left: pos.left }} draggable onDragStart={(e) => e.preventDefault()}>
          {!t.done && <button type="button" role="menuitem" onClick={pick(onNextWeek)}><Icon name="arrow-right" size={15} /> Send to next week</button>}
          <label className="todo-menu-move" role="menuitem">
            <Icon name="calendar" size={15} /> Move to…
            <select
              value={`${t.day}:${slotOf(t)}`}
              onChange={(e) => { const [d, slot] = e.target.value.split(':'); close(); onMoveTo(Number(d), slot); }}
              aria-label={`Move “${t.title}” to another day or time`}
            >
              {DAYS.map((d, i) => (
                <optgroup key={d} label={d}>
                  {SLOTS.map((sl) => <option key={sl.key} value={`${i}:${sl.key}`}>{d.slice(0, 3)} · {sl.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <button type="button" role="menuitem" onClick={pick(onEdit)}><Icon name="edit" size={15} /> Edit</button>
          <button type="button" role="menuitem" className="danger" onClick={pick(onDelete)}><Icon name="trash" size={15} /> Delete</button>
        </div>
      )}
    </>
  );
}

function AddTask({ categories, defaultCategory, onAdd, onClose }) {
  const [title, setTitle] = useState('');
  const [cid, setCid] = useState(defaultCategory ?? '');
  useEffect(() => setCid(defaultCategory ?? ''), [defaultCategory]);

  function submit(e) {
    e?.preventDefault();
    if (!title.trim()) return;
    onAdd(title.trim(), cid || null);
    setTitle('');
  }

  return (
    <form className="todo-add" onSubmit={submit}>
      <textarea
        className="ainput"
        rows={2}
        maxLength={200}
        placeholder="What needs doing?"
        value={title}
        autoFocus
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) submit(e);
          if (e.key === 'Escape') onClose();
        }}
        aria-label="New task"
      />
      <select className="ainput" value={cid} onChange={(e) => setCid(e.target.value)} aria-label="Category">
        <option value="">No category</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <div className="todo-card-editbar">
        <button type="button" className="abtn abtn-sm" onClick={onClose}>Done</button>
        <button className="abtn abtn-sm abtn-primary" disabled={!title.trim()}><Icon name="plus" size={14} /> Add</button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ categories */

function CategoryManager({ categories, onClose, onChange }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState(categories);
  const [draft, setDraft] = useState({ name: '', color: COLORS[(categories.length * 7) % COLORS.length], weeklyTarget: '' });

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const commit = (next) => {
    setList(next);
    onChange(next);
  };

  async function add(e) {
    e.preventDefault();
    if (!draft.name.trim()) return;
    try {
      const { category } = await api.addTodoCategory({ name: draft.name.trim(), color: draft.color, weeklyTarget: 0 });
      const next = [...list, category];
      commit(next);
      setDraft({ name: '', color: COLORS[(next.length * 7) % COLORS.length], weeklyTarget: '' });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function update(c, patch) {
    const next = list.map((x) => (x.id === c.id ? { ...x, ...patch } : x));
    commit(next);
    try {
      await api.updateTodoCategory(c.id, patch);
    } catch (err) {
      commit(list);
      toast(err.message, 'error');
    }
  }

  async function remove(c) {
    const ok = await confirm({ title: `Delete “${c.name}”?`, message: 'Its tasks stay on your board, just without a category.', confirmLabel: 'Delete' });
    if (!ok) return;
    try {
      await api.deleteTodoCategory(c.id);
      commit(list.filter((x) => x.id !== c.id));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal todo-cat-modal" role="dialog" aria-modal="true" aria-labelledby="cat-title">
        <h2 id="cat-title">Categories</h2>
        <p>Give cards a category to see its weekly progress on the board — the goal is however many cards it has that week.</p>
        <div className="todo-cat-list">
          {list.length > 0 && (
            <div className="todo-cat-row head" aria-hidden="true"><span>Name</span><span>Colour</span><span /></div>
          )}
          {list.map((c) => (
            <CategoryRow key={c.id} c={c} onSave={(patch) => update(c, patch)} onDelete={() => remove(c)} />
          ))}
        </div>
        <form className="todo-cat-row add" onSubmit={add}>
          <input className="ainput" placeholder="New category, e.g. Gym" maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Category name" />
          <ColorPick value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
          <button className="abtn abtn-primary" disabled={!draft.name.trim()}><Icon name="plus" size={15} /> Add</button>
        </form>
        <div className="modal-actions">
          <button type="button" className="abtn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function CategoryRow({ c, onSave, onDelete }) {
  const [name, setName] = useState(c.name);
  return (
    <div className="todo-cat-row">
      <input className="ainput" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== c.name && onSave({ name: name.trim() })} aria-label="Category name" />
      <ColorPick value={c.color} onChange={(color) => onSave({ color })} />
      <button type="button" className="icon-btn danger" onClick={onDelete} aria-label={`Delete ${c.name}`}><Icon name="trash" size={16} /></button>
    </div>
  );
}

function ColorPick({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const cur = catColor(value);

  useEffect(() => {
    if (!open) return;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    document.addEventListener('pointerdown', away);
    ref.current?.addEventListener('keydown', esc);
    const el = ref.current;
    return () => {
      document.removeEventListener('pointerdown', away);
      el?.removeEventListener('keydown', esc);
    };
  }, [open]);

  const pick = (c) => {
    onChange(c);
    setOpen(false);
  };

  return (
    <div className="todo-colorpick" ref={ref}>
      <button type="button" className="todo-colorbtn" onClick={() => setOpen((o) => !o)} aria-haspopup="true" aria-expanded={open} aria-label={`Colour: ${colorName(value)}. Change colour`}>
        <span className={cx('todo-color', cur.className)} style={cur.style} />
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="todo-colorpop" role="radiogroup" aria-label="Colour">
          <div className="todo-swatches">
            {PALETTE.map(([hex, name]) => (
              <button key={hex} type="button" role="radio" aria-checked={value === hex} className={cx('todo-color', 'a-custom', value === hex && 'on')} style={{ '--a': hex }} onClick={() => pick(hex)} aria-label={name} title={name} />
            ))}
          </div>
          <label className="todo-custom">
            <span className={cx('todo-color', 'a-custom', isHex(value) && !COLORS.includes(value) && 'on')} style={{ '--a': isHex(value) ? value : '#888888' }} />
            Custom colour…
            <input type="color" value={isHex(value) ? value : '#3b82f6'} onChange={(e) => onChange(e.target.value)} aria-label="Pick any colour" />
          </label>
        </div>
      )}
    </div>
  );
}
