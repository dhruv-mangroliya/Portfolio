// "Today" planner: tasks in hourly slots of a day that runs 6 AM → 4 AM the next morning.
// hour 6–23 = that hour on `date`; 24–27 = 12 AM–3 AM after midnight (still the same planner day).
import { Schema, model, str, toJSON } from './_shared.js';
import { ownedPlugin } from './owned.js';

const schema = new Schema(
  {
    title: str({ maxlength: 200, required: true }),
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    hour: { type: Number, required: true, min: 6, max: 27 },
    order: { type: Number, default: 0 },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true, toJSON }
);
schema.index({ owner: 1, date: 1, hour: 1, order: 1 });
schema.plugin(ownedPlugin);
export const DayTask = model('DayTask', schema);
