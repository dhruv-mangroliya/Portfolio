// Interview tracker: what is scheduled next across all companies, and per company its rounds and
// the mails that belong to it (pasted as text and/or linked to the original).
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import Icon from '../../shared/Icon.jsx';
import { cx } from '../../shared/utils.js';
import { ErrorBox, PageHeader, Spinner, useConfirm, useToast } from '../ui.jsx';

const STATUSES = { active: 'In progress', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn' };
const RESULTS = { upcoming: 'Scheduled', waiting: 'Waiting for result', passed: 'Cleared', failed: 'Not cleared', cancelled: 'Cancelled' };


/* ------------------------------------------------------------------ dates */

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Date → value of an <input type="datetime-local"> in the viewer's own time zone. */
const toLocalInput = (iso) => { const d = new Date(iso); return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocalInput = (v) => (v && !Number.isNaN(new Date(v).getTime()) ? new Date(v).toISOString() : '');
const endOf = (r) => new Date(r.at).getTime() + r.minutes * 60_000;
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Happening now", "in 40 minutes", "in 3 hours", "tomorrow", "in 5 days". */
function untilText(r, now) {
  const start = new Date(r.at);
  const ms = start.getTime() - now;
  if (ms <= 0) return 'Happening now';
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `in ${plural(mins, 'minute')}`;
  const n = new Date(now);
  const days = Math.round((new Date(start.getFullYear(), start.getMonth(), start.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86_400_000);
  if (days === 0) return `today, in ${plural(Math.floor(mins / 60), 'hour')}`;
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/* ------------------------------------------------------------------ links + mail text */

const title = (c) => (c.role ? `${c.company} · ${c.role}` : c.company);
function calendarUrl(c, r) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: 'TEMPLATE',
    text: `Interview: ${title(c)} (${r.name})`,
    dates: `${stamp(new Date(r.at).getTime())}/${stamp(endOf(r))}`,
    details: [r.link, r.notes].filter(Boolean).join('\n\n').slice(0, 1500),
    location: r.place || r.link || '',
  })}`;
}
const gmailSearchUrl = (c) => `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(c.company)}`;

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
const MEETING_RE = /^https?:\/\/([\w-]+\.)*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|chime\.aws|hackerrank\.com|codility\.com|coderpad\.io)\//i;
const meetingLinkIn = (text) => (text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')).find((u) => MEETING_RE.test(u)) ?? '';

/** Plain text with its links made clickable (never rendered as HTML). */
function LinkedText({ text }) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    out.push(text.slice(last, m.index), <a key={m.index} href={url} target="_blank" rel="noreferrer">{url}</a>);
    last = m.index + url.length;
  }
  out.push(text.slice(last));
  return out;
}

/** Reads From / Subject / Date lines off the top of a pasted (forwarded or printed) mail. */
export function parseMail(text) {
  const lines = text.split('\n');
  const found = {};
  let lastHeader = -1;
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const m = lines[i].match(/^\s*\*?(from|subject|date|sent|to|cc|reply-to)\*?:\*?\s*(.*)$/i);
    if (!m) continue;
    found[m[1].toLowerCase()] ??= m[2].trim();
    lastHeader = i;
  }
  const when = new Date((found.date || found.sent || '').replace(/\s+at\s+/i, ' ').replace(/ /g, ' '));
  return {
    subject: (found.subject || '').slice(0, 300),
    from: (found.from || '').slice(0, 200),
    date: Number.isNaN(when.getTime()) ? '' : dayKey(when),
    body: (lastHeader >= 0 ? lines.slice(lastHeader + 1).join('\n') : text).trim(),
  };
}

/* ------------------------------------------------------------------ small pieces */

function Field({ id, label, optional, error, className, children }) {
  return (
    <div className={cx('afield', className, error && 'has-error')}>
      <label htmlFor={id}>{label} {optional && <span className="sde-opt">(optional)</span>}</label>
      {children}
      {error && <span className="err">{error}</span>}
    </div>
  );
}

/** Form state + submit that shows field errors and a toast. */
function useForm(initial, send) {
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr({});
    try {
      await send(form);
    } catch (e2) {
      setErr(e2.fields ?? {});
      toast(e2.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  return { form, setForm, set, err, busy, submit };
}

const roundPayload = (f) => ({ name: f.name, at: fromLocalInput(f.at), minutes: f.minutes || 60, link: f.link, place: f.place, notes: f.notes });
const emptyRound = (n = 1) => ({ name: `Round ${n}`, at: '', minutes: '60', link: '', place: '', notes: '' });

function RoundFields({ idp, form, set, err }) {
  return (
    <div className="iv-grid">
      <Field id={`${idp}-name`} label="Round" error={err.name}><input id={`${idp}-name`} className="ainput" maxLength={80} value={form.name} onChange={set('name')} placeholder="e.g. Round 2 · System design" /></Field>
      <Field id={`${idp}-at`} label="Date and time" error={err.at}><input id={`${idp}-at`} className="ainput" type="datetime-local" value={form.at} onChange={set('at')} /></Field>
      <Field id={`${idp}-min`} label="Minutes" error={err.minutes}><input id={`${idp}-min`} className="ainput" type="number" min="5" max="600" step="5" inputMode="numeric" value={form.minutes} onChange={set('minutes')} /></Field>
      <Field id={`${idp}-link`} label="Meeting link" optional error={err.link}><input id={`${idp}-link`} className="ainput" value={form.link} onChange={set('link')} placeholder="https://meet.google.com/…" /></Field>
      <Field id={`${idp}-place`} label="Place or phone" optional error={err.place}><input id={`${idp}-place`} className="ainput" maxLength={200} value={form.place} onChange={set('place')} /></Field>
      <Field id={`${idp}-notes`} label="Notes" optional error={err.notes} className="full"><textarea id={`${idp}-notes`} className="ainput" rows={2} value={form.notes} onChange={set('notes')} placeholder="Interviewer, topics to prepare, questions asked…" /></Field>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function Interviews() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null); // company whose details are open
  const [adding, setAdding] = useState(false);
  const [now, setNow] = useState(Date.now);

  const load = () => {
    setError(null);
    api.interviews().then((r) => setList(r.interviews), setError);
  };
  useEffect(load, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000); // keeps "in 20 minutes" current
    return () => clearInterval(t);
  }, []);

  const replace = (c) => setList((l) => l.map((x) => (x.id === c.id ? c : x)));

  const { upcoming, toUpdate, sorted, next } = useMemo(() => {
    const scheduled = (list ?? []).filter((c) => c.status === 'active').flatMap((c) => c.rounds.filter((r) => r.result === 'upcoming').map((r) => ({ c, r })));
    scheduled.sort((a, b) => new Date(a.r.at) - new Date(b.r.at));
    const next = new Map();
    const ahead = scheduled.filter((x) => endOf(x.r) > now);
    for (const x of ahead) if (!next.has(x.c.id)) next.set(x.c.id, x.r);
    // In progress first (soonest interview on top), then closed ones, newest first.
    const rank = (c) => (c.status === 'active' ? 0 : 1);
    return {
      upcoming: ahead,
      toUpdate: scheduled.filter((x) => endOf(x.r) <= now),
      sorted: [...(list ?? [])].sort((a, b) => rank(a) - rank(b) || (next.has(a.id) ? new Date(next.get(a.id).at) : Infinity) - (next.has(b.id) ? new Date(next.get(b.id).at) : Infinity) || new Date(b.createdAt) - new Date(a.createdAt)),
      next, // each company's next scheduled round
    };
  }, [list, now]);
  const current = list?.find((c) => c.id === openId);

  async function setResult(c, r, result) {
    try {
      replace((await api.updateInterviewItem(c.id, 'rounds', r.id, { result })).interview);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div className="page iv-page a-blue">
      <PageHeader
        title="Interviews"
        subtitle="What’s scheduled, and the mails that go with it."
        icon="briefcase"
        accent="blue"
        actions={list?.length > 0 && !adding && (
          <button type="button" className="abtn abtn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add interview</button>
        )}
      />
      {error && <ErrorBox error={error} onRetry={load} />}
      {!list && !error && <Spinner />}
      {list && (
        <>
          {(adding || !list.length) && (
            <AddCompany
              first={!list.length}
              onClose={list.length ? () => setAdding(false) : null}
              onAdded={(c) => {
                setList((l) => [c, ...l]);
                setOpenId(c.id);
                setAdding(false);
                toast(`Added ${title(c)}`);
              }}
            />
          )}

          {toUpdate.length > 0 && (
            <section className="card iv-update">
              <h2><Icon name="clock" size={17} /> How did it go?</h2>
              {toUpdate.map(({ c, r }) => (
                <div key={r.id} className="iv-update-row">
                  <span><b>{c.company}</b> · {r.name} <small>{fmtDate(r.at)}</small></span>
                  <span className="iv-update-btns">
                    {['waiting', 'passed', 'failed'].map((k) => <button key={k} type="button" className="abtn abtn-sm" onClick={() => setResult(c, r, k)}>{RESULTS[k]}</button>)}
                  </span>
                </div>
              ))}
            </section>
          )}

          {list.length > 0 && (
            <section className="card iv-upcoming">
              <h2><Icon name="calendar" size={17} /> Upcoming {upcoming.length > 0 && <span className="iv-count">{upcoming.length}</span>}</h2>
              {upcoming.length === 0 && <p className="iv-none">No interviews scheduled.</p>}
              {upcoming.map(({ c, r }, i) => (
                <article key={r.id} className={cx('iv-next', i === 0 && 'first')}>
                  <span className="iv-date" aria-hidden="true">
                    <small>{new Date(r.at).toLocaleDateString(undefined, { month: 'short' })}</small>
                    <b>{new Date(r.at).getDate()}</b>
                    <small>{new Date(r.at).toLocaleDateString(undefined, { weekday: 'short' })}</small>
                  </span>
                  <button type="button" className="iv-next-body" onClick={() => setOpenId(c.id)}>
                    <strong>{title(c)}</strong>
                    <span>{r.name} · {fmtTime(r.at)} – {fmtTime(endOf(r))}</span>
                    <span className="iv-next-meta">
                      <em>{untilText(r, now)}</em>
                      {c.mails.length > 0 && <><Icon name="mail" size={13} /> {plural(c.mails.length, 'mail')}</>}
                      {r.place && <><Icon name="pin" size={13} /> {r.place}</>}
                    </span>
                  </button>
                  <span className="iv-next-actions">
                    <a className="icon-btn" href={calendarUrl(c, r)} target="_blank" rel="noreferrer" aria-label="Add to Google Calendar" title="Add to Google Calendar"><Icon name="calendar" size={17} /></a>
                    {r.link && <a className="abtn abtn-sm abtn-primary" href={r.link} target="_blank" rel="noreferrer"><Icon name="video" size={15} /> Join</a>}
                  </span>
                </article>
              ))}
            </section>
          )}

          {sorted.length > 0 && (
            <section className="iv-companies-wrap" aria-labelledby="iv-companies-title">
              <h2 id="iv-companies-title"><Icon name="briefcase" size={17} /> Companies <span className="iv-count">{sorted.length}</span></h2>
              <div className="iv-companies">
                {sorted.map((c) => {
                  const r = next.get(c.id);
                  return (
                    <button key={c.id} type="button" className={cx('card iv-company', c.status)} onClick={() => setOpenId(c.id)} aria-haspopup="dialog">
                      <span className="iv-company-top">
                        <strong>{c.company}</strong>
                        <span className={cx('iv-pill', c.status)}>{STATUSES[c.status]}</span>
                      </span>
                      <span className="iv-company-role">{c.role || 'No role set'}</span>
                      <span className={cx('iv-company-next', r && 'on')}>
                        <Icon name="calendar" size={13} />
                        {r ? `${r.name} · ${new Date(r.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmtTime(r.at)}` : 'Nothing scheduled'}
                      </span>
                      <span className="iv-company-counts">{plural(c.rounds.length, 'round')} · {plural(c.mails.length, 'mail')}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {current && (
            <CompanyDialog onClose={() => setOpenId(null)} label={current.company}>
              <Company
                key={current.id}
                company={current}
                now={now}
                onChange={replace}
                onResult={setResult}
                onClose={() => setOpenId(null)}
                onDeleted={() => { setList((l) => l.filter((x) => x.id !== current.id)); setOpenId(null); }}
              />
            </CompanyDialog>
          )}
        </>
      )}
    </div>
  );
}

function AddCompany({ first, onClose, onAdded }) {
  // If the round is refused (say, a bad link) the form stays open; saving again reuses the company already created.
  const created = useRef(null);
  const { form, set, err, busy, submit } = useForm({ company: '', role: '', jobUrl: '', ...emptyRound() }, async (f) => {
    const details = { company: f.company, role: f.role, jobUrl: f.jobUrl };
    created.current = (await (created.current ? api.updateInterview(created.current.id, details) : api.addInterview(details))).interview;
    onAdded(f.at ? (await api.addInterviewItem(created.current.id, 'rounds', roundPayload(f))).interview : created.current);
  });
  const close = onClose && (() => (created.current ? onAdded(created.current) : onClose()));
  return (
    <form className="card iv-form" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && close?.()} noValidate>
      <div className="iv-form-head">
        <h2><Icon name="plus" size={18} /> {first ? 'Add your first interview' : 'Add interview'}</h2>
        {close && <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" size={18} /></button>}
      </div>
      <div className="iv-grid">
        <Field id="iv-company" label="Company" error={err.company}><input id="iv-company" className="ainput" maxLength={100} value={form.company} onChange={set('company')} autoFocus={!!onClose} /></Field>
        <Field id="iv-role" label="Role" optional error={err.role}><input id="iv-role" className="ainput" maxLength={120} value={form.role} onChange={set('role')} placeholder="e.g. SDE-2, Backend" /></Field>
        <Field id="iv-job" label="Job link" optional error={err.jobUrl}><input id="iv-job" className="ainput" value={form.jobUrl} onChange={set('jobUrl')} placeholder="https://…" /></Field>
      </div>
      <RoundFields idp="iv-new" form={form} set={set} err={err} />
      <div className="iv-form-foot">
        <p className="goal-help">No date yet? Leave it empty and add the round later. You can attach mails after saving.</p>
        <button className="abtn abtn-primary" disabled={busy || !form.company.trim()}>{busy ? 'Saving…' : 'Add interview'}</button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ one company */

/** A company's details over the page. Closes on ✕, Esc or a click outside; the confirm dialog stays above it. */
function CompanyDialog({ label, onClose, children }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Runs once per opening (not on every re-render, which would pull focus out of the fields being typed in).
  useEffect(() => {
    const back = document.activeElement;
    ref.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      // Esc in the delete confirmation closes only that.
      if (e.key === 'Escape' && !document.querySelector('[role="alertdialog"]')) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      back?.focus?.();
    };
  }, []);
  return (
    <div className="iv-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="iv-dialog" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>
  );
}

function Company({ company: c, now, onChange, onResult, onClose, onDeleted }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [roundForm, setRoundForm] = useState(null); // 'new' | round id
  const [mailForm, setMailForm] = useState(null); // 'new' | mail id
  const [openMail, setOpenMail] = useState(null);

  const rounds = [...c.rounds].sort((a, b) => new Date(a.at) - new Date(b.at));
  const mails = [...c.mails].sort((a, b) => (b.date || b.createdAt || '').localeCompare(a.date || a.createdAt || ''));
  // A scheduled round that still has no meeting link: a link found in a mail can fill it.
  const needsLink = rounds.find((r) => r.result === 'upcoming' && !r.link && endOf(r) > now);

  async function run(fn, message) {
    try {
      onChange((await fn()).interview);
      if (message) toast(message);
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  async function removeItem(kind, item, label) {
    if (await confirm({ title: `Delete this ${kind === 'rounds' ? 'round' : 'mail'}?`, message: `“${label}” will be removed.` })) run(() => api.deleteInterviewItem(c.id, kind, item.id), 'Deleted');
  }
  async function removeCompany() {
    if (!(await confirm({ title: `Delete ${c.company}?`, message: `Its ${plural(c.rounds.length, 'round')} and ${plural(c.mails.length, 'mail')} will be removed too.` }))) return;
    try {
      await api.deleteInterview(c.id);
      onDeleted();
      toast('Deleted');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <section className="iv-detail">
      <header className="iv-detail-head">
        <div>
          <h2>{c.company}</h2>
          <p>{c.role || 'No role set'}</p>
        </div>
        <div className="iv-detail-actions">
          <select className={cx('ainput iv-select', c.status)} value={c.status} onChange={(e) => run(() => api.updateInterview(c.id, { status: e.target.value }))} aria-label="Status">
            {Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {c.jobUrl && <a className="icon-btn" href={c.jobUrl} target="_blank" rel="noreferrer" aria-label="Open job link" title="Open job link"><Icon name="external" size={18} /></a>}
          <button type="button" className={cx('icon-btn', editing && 'on')} onClick={() => setEditing((v) => !v)} aria-expanded={editing} aria-label="Edit company" title="Edit"><Icon name="edit" size={18} /></button>
          <button type="button" className="icon-btn danger" onClick={removeCompany} aria-label="Delete company" title="Delete"><Icon name="trash" size={18} /></button>
          <button type="button" className="icon-btn iv-close" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon name="x" size={20} /></button>
        </div>
      </header>

      {editing ? (
        <CompanyForm company={c} onCancel={() => setEditing(false)} onSaved={(x) => { onChange(x); setEditing(false); }} />
      ) : (
        c.notes && <p className="iv-notes"><LinkedText text={c.notes} /></p>
      )}

      <div className="iv-cols">
        <div className="iv-col">
          <div className="iv-col-head">
            <h3><Icon name="calendar" size={16} /> Rounds</h3>
            {roundForm !== 'new' && <button type="button" className="abtn abtn-sm" onClick={() => setRoundForm('new')}><Icon name="plus" size={15} /> Add round</button>}
          </div>
          {roundForm === 'new' && <RoundForm company={c} onCancel={() => setRoundForm(null)} onSaved={(x) => { onChange(x); setRoundForm(null); }} />}
          {!rounds.length && roundForm !== 'new' && <p className="iv-none">No rounds yet.</p>}
          <ul className="iv-list">
            {rounds.map((r) => roundForm === r.id ? (
              <li key={r.id}><RoundForm company={c} round={r} onCancel={() => setRoundForm(null)} onSaved={(x) => { onChange(x); setRoundForm(null); }} /></li>
            ) : (
              <li key={r.id} className={cx('iv-round', r.result)}>
                <div className="iv-round-top">
                  <strong>{r.name}</strong>
                  <span className="iv-item-actions">
                    <a className="icon-btn" href={calendarUrl(c, r)} target="_blank" rel="noreferrer" aria-label={`Add ${r.name} to Google Calendar`} title="Add to Google Calendar"><Icon name="calendar" size={15} /></a>
                    <button type="button" className="icon-btn" onClick={() => setRoundForm(r.id)} aria-label={`Edit ${r.name}`} title="Edit"><Icon name="edit" size={15} /></button>
                    <button type="button" className="icon-btn danger" onClick={() => removeItem('rounds', r, r.name)} aria-label={`Delete ${r.name}`} title="Delete"><Icon name="trash" size={15} /></button>
                  </span>
                </div>
                <span className="iv-when">{fmtDate(r.at)} · {fmtTime(r.at)} – {fmtTime(endOf(r))}</span>
                {r.place && <span className="iv-when"><Icon name="pin" size={13} /> {r.place}</span>}
                {r.notes && <p className="iv-notes"><LinkedText text={r.notes} /></p>}
                <div className="iv-round-foot">
                  <select className={cx('ainput iv-select', r.result)} value={r.result} onChange={(e) => onResult(c, r, e.target.value)} aria-label={`Result of ${r.name}`}>
                    {Object.entries(RESULTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  {r.link && <a className="abtn abtn-sm" href={r.link} target="_blank" rel="noreferrer"><Icon name="video" size={15} /> Join</a>}
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="iv-col">
          <div className="iv-col-head">
            <h3><Icon name="mail" size={16} /> Mails</h3>
            <span className="iv-col-btns">
              <a className="abtn abtn-sm" href={gmailSearchUrl(c)} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Find in Gmail</a>
              {mailForm !== 'new' && <button type="button" className="abtn abtn-sm" onClick={() => setMailForm('new')}><Icon name="plus" size={15} /> Add mail</button>}
            </span>
          </div>
          {mailForm === 'new' && <MailForm company={c} onCancel={() => setMailForm(null)} onSaved={(x) => { onChange(x); setMailForm(null); setOpenMail(x.mails.at(-1)?.id); }} />}
          {!mails.length && mailForm !== 'new' && <p className="iv-none">No mails yet. Find it in Gmail, copy it, and paste it here.</p>}
          <ul className="iv-list">
            {mails.map((m) => {
              if (mailForm === m.id) return <li key={m.id}><MailForm company={c} mail={m} onCancel={() => setMailForm(null)} onSaved={(x) => { onChange(x); setMailForm(null); }} /></li>;
              const open = openMail === m.id;
              const label = m.subject || m.from || 'Mail';
              const meeting = needsLink && meetingLinkIn(m.body);
              return (
                <li key={m.id} className={cx('iv-mail', open && 'open')}>
                  <div className="iv-round-top">
                    <button type="button" className="iv-mail-head" onClick={() => setOpenMail(open ? null : m.id)} aria-expanded={open}>
                      <strong>{label}</strong>
                      <span className="iv-when">{[m.subject && m.from, m.date && fmtDay(m.date)].filter(Boolean).join(' · ') || 'No sender or date'}</span>
                    </button>
                    <span className="iv-item-actions">
                      {m.link && <a className="icon-btn" href={m.link} target="_blank" rel="noreferrer" aria-label={`Open “${label}” in your mailbox`} title="Open in your mailbox"><Icon name="external" size={15} /></a>}
                      <button type="button" className="icon-btn" onClick={() => setMailForm(m.id)} aria-label={`Edit “${label}”`} title="Edit"><Icon name="edit" size={15} /></button>
                      <button type="button" className="icon-btn danger" onClick={() => removeItem('mails', m, label)} aria-label={`Delete “${label}”`} title="Delete"><Icon name="trash" size={15} /></button>
                    </span>
                  </div>
                  {open && (m.body ? <div className="iv-mail-body"><LinkedText text={m.body} /></div> : <p className="iv-none">No text saved for this mail.</p>)}
                  {open && meeting && (
                    <button type="button" className="abtn abtn-sm" onClick={() => run(() => api.updateInterviewItem(c.id, 'rounds', needsLink.id, { link: meeting }), `Meeting link added to ${needsLink.name}`)}>
                      <Icon name="video" size={15} /> Use its meeting link for {needsLink.name}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}

function FormButtons({ busy, disabled, onCancel, label = 'Save' }) {
  return (
    <div className="iv-buttons">
      <button type="button" className="abtn abtn-sm" onClick={onCancel}>Cancel</button>
      <button className="abtn abtn-sm abtn-primary" disabled={busy || disabled}>{busy ? 'Saving…' : label}</button>
    </div>
  );
}

function CompanyForm({ company: c, onCancel, onSaved }) {
  const { form, set, err, busy, submit } = useForm({ company: c.company, role: c.role, jobUrl: c.jobUrl, notes: c.notes }, async (f) => onSaved((await api.updateInterview(c.id, f)).interview));
  return (
    <form className="iv-inline" onSubmit={submit} noValidate>
      <div className="iv-grid">
        <Field id="iv-e-company" label="Company" error={err.company}><input id="iv-e-company" className="ainput" maxLength={100} value={form.company} onChange={set('company')} /></Field>
        <Field id="iv-e-role" label="Role" optional error={err.role}><input id="iv-e-role" className="ainput" maxLength={120} value={form.role} onChange={set('role')} /></Field>
        <Field id="iv-e-job" label="Job link" optional error={err.jobUrl}><input id="iv-e-job" className="ainput" value={form.jobUrl} onChange={set('jobUrl')} /></Field>
        <Field id="iv-e-notes" label="Notes" optional error={err.notes} className="full"><textarea id="iv-e-notes" className="ainput" rows={3} value={form.notes} onChange={set('notes')} placeholder="Recruiter, salary discussed, referral…" /></Field>
      </div>
      <FormButtons busy={busy} disabled={!form.company.trim()} onCancel={onCancel} />
    </form>
  );
}

function RoundForm({ company: c, round: r, onCancel, onSaved }) {
  const initial = r ? { name: r.name, at: toLocalInput(r.at), minutes: String(r.minutes), link: r.link, place: r.place, notes: r.notes } : emptyRound(c.rounds.length + 1);
  const { form, set, err, busy, submit } = useForm(initial, async (f) =>
    onSaved((await (r ? api.updateInterviewItem(c.id, 'rounds', r.id, roundPayload(f)) : api.addInterviewItem(c.id, 'rounds', roundPayload(f)))).interview)
  );
  return (
    <form className="iv-inline" onSubmit={submit} noValidate>
      <RoundFields idp={`iv-r-${r?.id ?? 'new'}`} form={form} set={set} err={err} />
      <FormButtons busy={busy} disabled={!form.name.trim() || !form.at} onCancel={onCancel} label={r ? 'Save' : 'Add round'} />
    </form>
  );
}

function MailForm({ company: c, mail: m, onCancel, onSaved }) {
  const initial = { subject: m?.subject ?? '', from: m?.from ?? '', date: m?.date ?? '', body: m?.body ?? '', link: m?.link ?? '' };
  const { form, setForm, set, err, busy, submit } = useForm(initial, async (f) =>
    onSaved((await (m ? api.updateInterviewItem(c.id, 'mails', m.id, f) : api.addInterviewItem(c.id, 'mails', f))).interview)
  );
  const idp = `iv-m-${m?.id ?? 'new'}`;
  // Pasting a whole mail into the empty box fills in whatever From / Subject / Date lines it carries.
  function paste(e) {
    if (form.body.trim()) return;
    const p = parseMail(e.clipboardData.getData('text/plain'));
    if (!p.body && !p.subject) return;
    e.preventDefault();
    setForm((f) => ({ ...f, body: p.body, subject: f.subject || p.subject, from: f.from || p.from, date: f.date || p.date }));
  }
  return (
    <form className="iv-inline" onSubmit={submit} noValidate>
      <Field id={`${idp}-body`} label="Mail text" optional error={err.body}>
        <textarea id={`${idp}-body`} className="ainput" rows={6} value={form.body} onChange={set('body')} onPaste={paste} placeholder="Paste the mail here" autoFocus={!m} />
      </Field>
      <div className="iv-grid">
        <Field id={`${idp}-subject`} label="Subject" error={err.subject} className="full"><input id={`${idp}-subject`} className="ainput" maxLength={300} value={form.subject} onChange={set('subject')} /></Field>
        <Field id={`${idp}-from`} label="From" optional error={err.from}><input id={`${idp}-from`} className="ainput" maxLength={200} value={form.from} onChange={set('from')} /></Field>
        <Field id={`${idp}-date`} label="Received" optional error={err.date}><input id={`${idp}-date`} className="ainput" type="date" value={form.date} onChange={set('date')} /></Field>
        <Field id={`${idp}-link`} label="Link to the mail" optional error={err.link} className="full"><input id={`${idp}-link`} className="ainput" value={form.link} onChange={set('link')} placeholder="Open the mail in Gmail and copy the address bar" /></Field>
      </div>
      <FormButtons busy={busy} disabled={!form.subject.trim() && !form.body.trim() && !form.link.trim()} onCancel={onCancel} label={m ? 'Save' : 'Add mail'} />
    </form>
  );
}
