// GET /api/ai/articles — read the genesis articles mirror.
import { NextResponse } from "next/server";
import dbConnect from "@/lib/mongoose";
import Article from "@/models/Article";
import Program from "@/models/Program";
import Skill from "@/models/Skill";
import { checkAiApiKey } from "@/lib/ai-auth";
import { corsHeaders, handleOptions } from "@/lib/cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const OPTIONS = handleOptions;

const SORTS = {
  views: { view_count: -1, content_updated_at: -1 },
  updated: { content_updated_at: -1 },
  published: { published_at: -1 },
};

function applyCors(req, res) {
  const h = corsHeaders(req.headers.get("origin"));
  for (const [k, v] of Object.entries(h)) res.headers.set(k, v);
  return res;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampInt(v, def, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

export async function GET(req) {
  const authError = checkAiApiKey(req);
  if (authError) return applyCors(req, authError);

  try {
    await dbConnect();
    const sp = new URL(req.url).searchParams;

    const filter = {};
    const program = sp.get("program")?.trim();
    const skill = sp.get("skill")?.trim();
    const type = sp.get("type")?.trim();
    const q = sp.get("q")?.trim();
    const ids = sp.get("ids");

    if (program) filter.programs = program;
    if (skill) filter.skills = skill;
    if (type) filter.type = type;
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ title: rx }, { excerpt: rx }];
    }
    if (ids) {
      const list = ids.split(",").map((s) => s.trim()).filter(Boolean);
      filter.article_id = { $in: list };
    }

    const sortKey = SORTS[sp.get("sort")] ? sp.get("sort") : "updated";
    const limit = clampInt(sp.get("limit"), 20, 1, 100);
    const page = clampInt(sp.get("page"), 1, 1, Number.MAX_SAFE_INTEGER);

    const [docs, total, latest] = await Promise.all([
      Article.find(filter)
        .select("-_id -__v")
        .sort({ ...SORTS[sortKey], article_id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Article.countDocuments(filter),
      Article.findOne({}).sort({ synced_at: -1 }).select("views_since").lean(),
    ]);

    const progCodes = [...new Set(docs.flatMap((d) => d.programs || []))];
    const skillCodes = [...new Set(docs.flatMap((d) => d.skills || []))];

    const [progs, skills] = await Promise.all([
      progCodes.length
        ? Program.find({ program_id: { $in: progCodes } })
            .select("program_id program_name")
            .lean()
        : [],
      skillCodes.length
        ? Skill.find({ skill_id: { $in: skillCodes } })
            .select("skill_id skill_name")
            .lean()
        : [],
    ]);

    const progMap = new Map(progs.map((p) => [p.program_id, p.program_name]));
    const skillMap = new Map(skills.map((s) => [s.skill_id, s.skill_name]));

    const items = docs.map((d) => ({
      ...d,
      programs: (d.programs || []).map((id) => ({
        id,
        name: progMap.get(id) ?? null,
      })),
      skills: (d.skills || []).map((id) => ({
        id,
        name: skillMap.get(id) ?? null,
      })),
    }));

    const res = NextResponse.json(
      {
        items,
        total,
        page,
        limit,
        views_since: latest?.views_since ?? null,
      },
      { status: 200 }
    );
    return applyCors(req, res);
  } catch (err) {
    console.error("GET /api/ai/articles error:", err);
    const res = NextResponse.json(
      { ok: false, error: err?.message || "Server error" },
      { status: 500 }
    );
    return applyCors(req, res);
  }
}
