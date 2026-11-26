// src/models/Article.js
// Read-only mirror of published articles pushed from genesis-lab.
// Written only by PUT /api/ai/articles/sync — never edited in MSDB.
import mongoose, { Schema } from "mongoose";

const ArticleSchema = new Schema(
  {
    article_id: { type: String, required: true, unique: true, trim: true }, // genesis _id
    title: { type: String, required: true },
    slug: { type: String, default: "" },
    url: { type: String, required: true },
    type: { type: String, enum: ["article", "video"], required: true },
    excerpt: { type: String, default: "" },
    cover_url: { type: String, default: "" },
    programs: { type: [String], default: [] }, // Program.program_id
    skills: { type: [String], default: [] }, // Skill.skill_id
    view_count: { type: Number, default: 0 },
    views_since: { type: String, default: null },
    published_at: { type: Date, default: null },
    content_updated_at: { type: Date, default: null },
    synced_at: { type: Date, required: true },
  },
  { collection: "articles", timestamps: false }
);

ArticleSchema.index({ programs: 1 });
ArticleSchema.index({ skills: 1 });
ArticleSchema.index({ type: 1 });
ArticleSchema.index({ view_count: -1 });
ArticleSchema.index({ content_updated_at: -1 });

export default mongoose.models.Article ||
  mongoose.model("Article", ArticleSchema);
