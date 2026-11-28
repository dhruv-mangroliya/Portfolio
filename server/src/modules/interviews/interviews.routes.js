// Interview tracker API (admin only). Every write returns the whole updated company.
//   GET    /admin/interviews                       { interviews }
//   POST   /admin/interviews                       { company, role?, status?, jobUrl?, notes? }
//   PATCH  /admin/interviews/:id                   DELETE /admin/interviews/:id
//   POST   /admin/interviews/:id/rounds            PATCH/DELETE /admin/interviews/:id/rounds/:sub
//   POST   /admin/interviews/:id/mails             PATCH/DELETE /admin/interviews/:id/mails/:sub
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { INTERVIEW_STATUSES, Interview, ROUND_RESULTS } from '../../models/index.js';
import { NotFound, ValidationFailed } from '../../utils/errors.js';
import { zObjectId, zRequired, zText } from '../../utils/validators.js';

const MAX_PER_COMPANY = { rounds: 50, mails: 100 };
const zLink = zText(1000).refine((v) => !v || (/^https?:\/\//i.test(v) && URL.canParse(v)), 'Use a full link starting with https://');
const zDay = z
  .string()
  .trim()
  .refine((d) => !d || (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d)), 'Pick a real date.')
  .default('');

const companyBody = z.object({
  company: zRequired(100, 'Company'),
  role: zText(120),
  status: z.enum(INTERVIEW_STATUSES).default('active'),
  jobUrl: zLink,
  notes: zText(5000),
});
const roundBody = z.object({
  name: zRequired(80, 'Round'),
  at: z.string({ required_error: 'Pick a date and time.' }).datetime({ offset: true, message: 'Pick a date and time.' }).transform((s) => new Date(s)),
  minutes: z.coerce.number({ invalid_type_error: 'Enter minutes.' }).int('Whole minutes.').min(5, 'At least 5 minutes.').max(600, 'At most 600 minutes.').default(60),
  link: zLink,
  place: zText(200),
  result: z.enum(ROUND_RESULTS).default('upcoming'),
  notes: zText(5000),
});
const mailBody = z.object({ subject: zText(300), from: zText(200), date: zDay, body: zText(40000), link: zLink });

const idParam = z.object({ id: zObjectId });
const subParam = z.object({ id: zObjectId, sub: zObjectId });

async function load(id) {
  const doc = await Interview.findById(id);
  if (!doc) throw NotFound('Company not found.');
  return doc;
}
const requireMailContent = (m) => {
  if (!m.subject && !m.body && !m.link) throw ValidationFailed('Add a subject, the mail text, or a link to it.', { subject: 'Add a subject, the mail text, or a link.' });
};

export const interviewRoutes = Router()
  .get('/', async (_req, res) => {
    res.json({ interviews: await Interview.find().sort({ createdAt: -1 }) });
  })
  .post('/', validate({ body: companyBody }), async (req, res) => {
    res.status(201).json({ interview: await Interview.create(req.valid.body) });
  })
  .patch('/:id', validate({ params: idParam, body: companyBody.partial() }), async (req, res) => {
    const doc = await load(req.valid.params.id);
    doc.set(req.valid.body);
    res.json({ interview: await doc.save() });
  })
  .delete('/:id', validate({ params: idParam }), async (req, res) => {
    const r = await Interview.deleteOne({ _id: req.valid.params.id });
    if (!r.deletedCount) throw NotFound('Company not found.');
    res.status(204).end();
  });

/** Add / edit / delete for the two lists inside a company. */
function list(key, body, label, check = () => {}) {
  interviewRoutes
    .post(`/:id/${key}`, validate({ params: idParam, body }), async (req, res) => {
      check(req.valid.body);
      const doc = await load(req.valid.params.id);
      if (doc[key].length >= MAX_PER_COMPANY[key]) throw ValidationFailed(`A company can have at most ${MAX_PER_COMPANY[key]} ${key}.`);
      doc[key].push(req.valid.body);
      res.status(201).json({ interview: await doc.save() });
    })
    .patch(`/:id/${key}/:sub`, validate({ params: subParam, body: body.partial() }), async (req, res) => {
      const doc = await load(req.valid.params.id);
      const item = doc[key].id(req.valid.params.sub);
      if (!item) throw NotFound(`${label} not found.`);
      item.set(req.valid.body);
      check(item);
      res.json({ interview: await doc.save() });
    })
    .delete(`/:id/${key}/:sub`, validate({ params: subParam }), async (req, res) => {
      const doc = await load(req.valid.params.id);
      const item = doc[key].id(req.valid.params.sub);
      if (!item) throw NotFound(`${label} not found.`);
      item.deleteOne();
      res.json({ interview: await doc.save() });
    });
}
list('rounds', roundBody, 'Round');
list('mails', mailBody, 'Mail', requireMailContent);
