// GET /api/ai/masterclass-courses — read the genesis masterclass-course mirror.
// Consumers must key on masterclass_id (MSDB's own _id is not stable and is not returned).
import { NextResponse } from "next/server";
import dbConnect from "@/lib/mongoose";
import MasterclassCourse from "@/models/MasterclassCourse";
import { checkAiApiKey } from "@/lib/ai-auth";
import { corsHeaders, handleOptions } from "@/lib/cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const OPTIONS = handleOptions;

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
    const q = sp.get("q")?.trim();
    const ids = sp.get("ids");

    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ title: rx }, { course_code: rx }];
    }
    if (sp.get("published") === "1") filter.is_published = true;
    if (ids) {
      const list = ids.split(",").map((s) => s.trim()).filter(Boolean);
      filter.masterclass_id = { $in: list };
    }

    const limit = clampInt(sp.get("limit"), 50, 1, 200);
    const page = clampInt(sp.get("page"), 1, 1, Number.MAX_SAFE_INTEGER);

    const [items, total] = await Promise.all([
      MasterclassCourse.find(filter)
        .select("-_id -__v")
        .sort({ display_order: 1, title: 1, masterclass_id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      MasterclassCourse.countDocuments(filter),
    ]);

    const res = NextResponse.json(
      { ok: true, total, page, limit, items },
      { status: 200 }
    );
    return applyCors(req, res);
  } catch (err) {
    console.error("GET /api/ai/masterclass-courses error:", err);
    const res = NextResponse.json(
      { ok: false, error: err?.message || "Server error" },
      { status: 500 }
    );
    return applyCors(req, res);
  }
}
