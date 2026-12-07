// One body-weight reading per calendar day (private — only visible in the dashboard).
import { Schema, model, str, toJSON } from './_shared.js';
import { ownedPlugin } from './owned.js';

const schema = new Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // local calendar day, YYYY-MM-DD
    weight: { type: Number, required: true, min: 20, max: 400 }, // kg
    note: str({ maxlength: 200 }),
  },
  { timestamps: true, toJSON }
);

schema.plugin(ownedPlugin);
schema.index({ owner: 1, date: 1 }, { unique: true }); // one reading per person per day

export const WeightEntry = model('WeightEntry', schema);
