// PUT /api/ai/articles/sync — full snapshot receiver from genesis-lab.
// Auth: x-sync-key === MSDB_ARTICLES_SYNC_KEY (fail closed). x-api-key is NOT accepted.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import dbConnect from "@/lib/mongoose";
import Article from "@/models/Article";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_GUARD_COUNT = 20;
const MIN_RATIO = 0.5;

function checkSyncKey(req) {
  const expected = process.env.MSDB_ARTICLES_SYNC_KEY || "";
  const got = req.headers.get("x-sync-key") || "";
  if (!expected || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const isoDate = z.union([z.iso.datetime({ offset: true, local: true }), z.iso.date()]);

const ItemSchema = z.object({
  article_id: z.string().trim().min(1),
  title: z.string().min(1),
  slug: z.string().default(""),
  url: z.url(),
  type: z.enum(["article", "video"]),
  excerpt: z.string().max(2000).default(""),
  cover_url: z.string().default(""),
  programs: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  view_count: z.number().int().nonnegative().default(0),
  views_since: z.string().nullable().default(null),
  published_at: isoDate.nullable().default(null),
  content_updated_at: isoDate.nullable().default(null),
});

const EnvelopeSchema = z.object({
  synced_at: isoDate,
  items: z.array(z.unknown()),
});

function json(body, status) {
  return NextResponse.json(body, { status });
}

export async function PUT(req) {
  if (!checkSyncKey(req)) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const env = EnvelopeSchema.safeParse(body);
  if (!env.success) {
    return json(
      { ok: false, error: "Invalid envelope", issues: env.error.issues },
      400
    );
  }

  // Validate every item; reject the whole snapshot if any is invalid.
  const items = [];
  const invalid = [];
  const seen = new Set();
  env.data.items.forEach((raw, index) => {
    const r = ItemSchema.safeParse(raw);
    if (!r.success) {
      invalid.push({
        index,
        article_id: raw && typeof raw === "object" ? raw.article_id ?? null : null,
        issues: r.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
      return;
    }
    if (seen.has(r.data.article_id)) {
      invalid.push({
        index,
        article_id: r.data.article_id,
        issues: [{ path: "article_id", message: "Duplicate article_id in snapshot" }],
      });
      return;
    }
    seen.add(r.data.article_id);
    items.push(r.data);
  });

  if (invalid.length) {
    return json(
      { ok: false, error: `Snapshot rejected: ${invalid.length} invalid item(s)`, invalid },
      400
    );
  }

  const force = new URL(req.url).searchParams.get("force") === "1";

  try {
    await dbConnect();

    // Safety guard: refuse empty or suspiciously shrunken snapshots.
    if (items.length === 0) {
      return json({ ok: false, error: "Snapshot rejected: items is empty" }, 409);
    }
    const current = await Article.estimatedDocumentCount();
    if (
      !force &&
      current >= MIN_GUARD_COUNT &&
      items.length < current * MIN_RATIO
    ) {
      return json(
        {
          ok: false,
          error: `Snapshot rejected: ${items.length} items is < ${MIN_RATIO * 100}% of current mirror (${current}). Use ?force=1 to override.`,
        },
        409
      );
    }

    const syncedAt = new Date(env.data.synced_at);
    const ops = items.map((it) => ({
      updateOne: {
        filter: { article_id: it.article_id },
        update: {
          $set: {
            ...it,
            published_at: it.published_at ? new Date(it.published_at) : null,
            content_updated_at: it.content_updated_at
              ? new Date(it.content_updated_at)
              : null,
            synced_at: syncedAt,
          },
        },
        upsert: true,
      },
    }));

    const bw = await Article.bulkWrite(ops, { ordered: false });
    const incomingIds = items.map((i) => i.article_id);
    const del = await Article.deleteMany({ article_id: { $nin: incomingIds } });
    const total = await Article.countDocuments();

    return json(
      {
        upserted: bw.upsertedCount ?? 0,
        modified: bw.modifiedCount ?? 0,
        deleted: del.deletedCount ?? 0,
        total,
      },
      200
    );
  } catch (err) {
    console.error("PUT /api/ai/articles/sync error:", err);
    return json({ ok: false, error: err?.message || "Server error" }, 500);
  }
}
