// Year targets ("2027" tab).
//   GET    /admin/targets?year=2027   { targets }
//   POST   /admin/targets             { title, deadline, note?, year? }
//   PATCH  /admin/targets/:id         { title?, deadline?, note?, done? }
//   DELETE /admin/targets/:id
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { YearTarget } from '../../models/index.js';
import { NotFound } from '../../utils/errors.js';
import { zObjectId, zRequired, zText } from '../../utils/validators.js';

const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a deadline.')
  .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date.');
const zYear = z.coerce.number().int().min(2000).max(2100);
const idParam = z.object({ id: zObjectId });
const fields = { title: zRequired(120, 'Target'), note: zText(400), deadline: zDate };

export const targetRoutes = Router()
  .get('/', validate({ query: z.object({ year: zYear.optional() }) }), async (req, res) => {
    const filter = req.valid.query.year ? { year: req.valid.query.year } : {};
    res.json({ targets: await YearTarget.find(filter).sort({ deadline: 1, createdAt: 1 }) });
  })
  .post('/', validate({ body: z.object({ ...fields, year: zYear.optional() }) }), async (req, res) => {
    const { year, ...body } = req.valid.body;
    res.status(201).json({ target: await YearTarget.create({ ...body, year: year ?? Number(body.deadline.slice(0, 4)) }) });
  })
  .patch('/:id', validate({ params: idParam, body: z.object({ ...fields, done: z.boolean() }).partial() }), async (req, res) => {
    const t = await YearTarget.findById(req.valid.params.id);
    if (!t) throw NotFound('Target not found.');
    const { done, ...rest } = req.valid.body;
    Object.assign(t, rest);
    if (done !== undefined && done !== t.done) Object.assign(t, { done, doneAt: done ? new Date() : null });
    res.json({ target: await t.save() });
  })
  .delete('/:id', validate({ params: idParam }), async (req, res) => {
    const r = await YearTarget.deleteOne({ _id: req.valid.params.id });
    if (!r.deletedCount) throw NotFound('Target not found.');
    res.status(204).end();
  });
