// Interview tracker (private, dashboard only). One document per company + role, holding its
// scheduled rounds and the mails that belong to it.
import { Schema, model, str, toJSON } from './_shared.js';
import { ownedPlugin } from './owned.js';

export const INTERVIEW_STATUSES = ['active', 'offer', 'rejected', 'withdrawn'];
export const ROUND_RESULTS = ['upcoming', 'waiting', 'passed', 'failed', 'cancelled'];

const round = new Schema(
  {
    name: str({ maxlength: 80, required: true }), // e.g. "Round 2 · System design"
    at: { type: Date, required: true },
    minutes: { type: Number, default: 60, min: 5, max: 600 },
    link: str({ maxlength: 1000 }), // meeting link
    place: str({ maxlength: 200 }), // or an address / phone number
    result: { type: String, enum: ROUND_RESULTS, default: 'upcoming' },
    notes: str({ maxlength: 5000 }),
  },
  { toJSON }
);

const mail = new Schema(
  {
    subject: str({ maxlength: 300 }),
    from: str({ maxlength: 200 }),
    date: { type: String, default: '', match: /^(\d{4}-\d{2}-\d{2})?$/ }, // day it was received
    body: str({ maxlength: 40000 }), // plain text only
    link: str({ maxlength: 1000 }), // link to the mail in Gmail / Outlook
  },
  { toJSON, timestamps: { createdAt: true, updatedAt: false } }
);

const schema = new Schema(
  {
    company: str({ maxlength: 100, required: true }),
    role: str({ maxlength: 120 }),
    status: { type: String, enum: INTERVIEW_STATUSES, default: 'active' },
    jobUrl: str({ maxlength: 1000 }),
    notes: str({ maxlength: 5000 }),
    rounds: { type: [round], default: [] },
    mails: { type: [mail], default: [] },
  },
  { timestamps: true, toJSON }
);

schema.plugin(ownedPlugin);
export const Interview = model('Interview', schema);
