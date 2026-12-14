// PUT /api/ai/masterclass-courses/sync — full snapshot receiver from genesis-lab.
// Auth: x-sync-key === MSDB_MASTERCLASS_SYNC_KEY (fail closed). x-api-key is NOT accepted.
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import dbConnect from "@/lib/mongoose";
import MasterclassCourse from "@/models/MasterclassCourse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Masterclass counts are small, so the shrink guard kicks in early.
const MIN_GUARD_COUNT = 3;
const MIN_RATIO = 0.5;

function checkSyncKey(req) {
  const expected = process.env.MSDB_MASTERCLASS_SYNC_KEY || "";
  const got = req.headers.get("x-sync-key") || "";
  if (!expected || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const isoDate = z.union([
  z.iso.datetime({ offset: true, local: true }),
  z.iso.date(),
]);

const ItemSchema = z.object({
  masterclass_id: z.string().trim().min(1),
  slug: z.string().default(""),
  course_code: z.string().default(""),
  title: z.string().min(1),
  subtitle: z.string().nullable().default(""),
  url: z.union([z.url(), z.literal("")]).default(""),
  cover_url: z.string().nullable().default(""),
  level: z.union([z.string(), z.number()]).nullable().default(null),
  duration_days: z.number().nonnegative().nullable().default(null),
  duration_hours: z.number().nonnegative().nullable().default(null),
  is_published: z.boolean().default(false),
  display_order: z.number().default(0),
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
        masterclass_id:
          raw && typeof raw === "object" ? raw.masterclass_id ?? null : null,
        issues: r.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
      return;
    }
    if (seen.has(r.data.masterclass_id)) {
      invalid.push({
        index,
        masterclass_id: r.data.masterclass_id,
        issues: [
          { path: "masterclass_id", message: "Duplicate masterclass_id in snapshot" },
        ],
      });
      return;
    }
    seen.add(r.data.masterclass_id);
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
    const current = await MasterclassCourse.estimatedDocumentCount();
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
        filter: { masterclass_id: it.masterclass_id },
        update: {
          $set: {
            ...it,
            subtitle: it.subtitle ?? "",
            cover_url: it.cover_url ?? "",
            level: it.level == null ? null : String(it.level),
            content_updated_at: it.content_updated_at
              ? new Date(it.content_updated_at)
              : null,
            synced_at: syncedAt,
          },
        },
        upsert: true,
      },
    }));

    const bw = await MasterclassCourse.bulkWrite(ops, { ordered: false });
    const incomingIds = items.map((i) => i.masterclass_id);
    const del = await MasterclassCourse.deleteMany({
      masterclass_id: { $nin: incomingIds },
    });
    const total = await MasterclassCourse.countDocuments();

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
    console.error("PUT /api/ai/masterclass-courses/sync error:", err);
    return json({ ok: false, error: err?.message || "Server error" }, 500);
  }
}
