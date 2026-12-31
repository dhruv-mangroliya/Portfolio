// "Today" planner — hourly slots, day runs 6 AM → 4 AM.
//   GET    /admin/today?date=YYYY-MM-DD   { tasks }
//   POST   /admin/today                   { date, hour, title }
//   PATCH  /admin/today/:id               { title?, hour?, date?, done? }
//   DELETE /admin/today/:id
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { DayTask } from '../../models/index.js';
import { NotFound } from '../../utils/errors.js';
import { zObjectId, zRequired } from '../../utils/validators.js';

const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')
  .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date.');
const zHour = z.coerce.number().int().min(6, 'Pick a time slot.').max(27, 'Pick a time slot.');
const idParam = z.object({ id: zObjectId });
const nextOrder = async (date, hour) => ((await DayTask.findOne({ date, hour }).sort({ order: -1 }).lean())?.order ?? -1) + 1;

export const todayRoutes = Router()
  .get('/', validate({ query: z.object({ date: zDate }) }), async (req, res) => {
    res.json({ tasks: await DayTask.find({ date: req.valid.query.date }).sort({ hour: 1, order: 1, createdAt: 1 }) });
  })
  .post('/', validate({ body: z.object({ date: zDate, hour: zHour, title: zRequired(200, 'Task') }) }), async (req, res) => {
    const { date, hour } = req.valid.body;
    res.status(201).json({ task: await DayTask.create({ ...req.valid.body, order: await nextOrder(date, hour) }) });
  })
  .patch('/:id', validate({ params: idParam, body: z.object({ title: zRequired(200, 'Task'), hour: zHour, date: zDate, done: z.boolean() }).partial() }), async (req, res) => {
    const t = await DayTask.findById(req.valid.params.id);
    if (!t) throw NotFound('Task not found.');
    const { done, ...rest } = req.valid.body;
    const moved = (rest.hour !== undefined && rest.hour !== t.hour) || (rest.date !== undefined && rest.date !== t.date);
    Object.assign(t, rest);
    if (moved) t.order = await nextOrder(t.date, t.hour);
    if (done !== undefined && done !== t.done) Object.assign(t, { done, doneAt: done ? new Date() : null });
    res.json({ task: await t.save() });
  })
  .delete('/:id', validate({ params: idParam }), async (req, res) => {
    const r = await DayTask.deleteOne({ _id: req.valid.params.id });
    if (!r.deletedCount) throw NotFound('Task not found.');
    res.status(204).end();
  });
