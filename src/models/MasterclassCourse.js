// src/models/MasterclassCourse.js
// Read-only mirror of masterclass courses pushed from genesis-lab.
// Written only by PUT /api/ai/masterclass-courses/sync — never edited in MSDB.
import mongoose, { Schema } from "mongoose";

const MasterclassCourseSchema = new Schema(
  {
    masterclass_id: { type: String, required: true, unique: true, trim: true }, // genesis _id
    slug: { type: String, default: "" },
    course_code: { type: String, default: "" },
    title: { type: String, required: true },
    subtitle: { type: String, default: "" },
    url: { type: String, default: "" }, // public page URL
    cover_url: { type: String, default: "" },
    level: { type: String, default: null },
    duration_days: { type: Number, default: null },
    duration_hours: { type: Number, default: null },
    is_published: { type: Boolean, default: false },
    display_order: { type: Number, default: 0 },
    content_updated_at: { type: Date, default: null },
    synced_at: { type: Date, required: true },
  },
  { collection: "masterclass_courses", timestamps: false }
);

MasterclassCourseSchema.index({ display_order: 1, title: 1 });
MasterclassCourseSchema.index({ is_published: 1 });

export default mongoose.models.MasterclassCourse ||
  mongoose.model("MasterclassCourse", MasterclassCourseSchema);
