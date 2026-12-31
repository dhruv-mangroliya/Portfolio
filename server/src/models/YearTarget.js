// Year targets (the "2027" tab): a goal with a deadline, ticked when achieved.
import { Schema, model, str, toJSON } from './_shared.js';
import { ownedPlugin } from './owned.js';

const schema = new Schema(
  {
    title: str({ maxlength: 120, required: true }),
    note: str({ maxlength: 400 }),
    deadline: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    year: { type: Number, required: true, min: 2000, max: 2100 },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true, toJSON }
);
schema.index({ owner: 1, year: 1, deadline: 1 });
schema.plugin(ownedPlugin);
export const YearTarget = model('YearTarget', schema);
