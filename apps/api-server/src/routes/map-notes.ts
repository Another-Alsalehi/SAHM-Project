import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { MapNoteBody, type MapNote } from "@sahm/api-zod";
import { auditEventsTable, db } from "@sahm/db";
import { writeAudit } from "../lib/audit";
import { requireResponder } from "../lib/auth";

const router: IRouter = Router();

function asPolygon(value: unknown): [number, number][] | undefined {
  if (!Array.isArray(value) || value.length < 3 || value.length > 64) return undefined;
  const ring: [number, number][] = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length < 2) return undefined;
    const lat = point[0];
    const lng = point[1];
    if (typeof lat !== "number" || typeof lng !== "number") return undefined;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
    ring.push([lat, lng]);
  }
  return ring;
}

function asNote(row: { id: string; detail: string; actor: string; createdAt: Date; metadata: Record<string, unknown> }): MapNote | null {
  const latitude = row.metadata.latitude;
  const longitude = row.metadata.longitude;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const polygon = asPolygon(row.metadata.polygon);
  const areaSqM = row.metadata.areaSqM;
  const area = typeof areaSqM === "number" && Number.isFinite(areaSqM) && areaSqM > 0 ? areaSqM : undefined;
  return {
    id: row.id,
    note: row.detail,
    latitude,
    longitude,
    actor: row.actor,
    createdAt: row.createdAt.toISOString(),
    ...(polygon && area != null ? { polygon, areaSqM: area } : {}),
  };
}

router.get("/map-notes", requireResponder, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(auditEventsTable)
      .where(eq(auditEventsTable.action, "map_note"))
      .orderBy(desc(auditEventsTable.createdAt))
      .limit(200);
    const body: MapNote[] = rows.flatMap((row) => {
      const note = asNote(row);
      return note ? [note] : [];
    });
    res.json(body);
  } catch (error) {
    console.error("map notes failed", error);
    res.status(500).json({ error: "Unable to load map notes" });
  }
});

router.post("/map-notes", requireResponder, async (req, res) => {
  const parsed = MapNoteBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Write a note and choose a point on the map." });
    return;
  }
  const actor = req.user?.email;
  if (!actor) {
    res.status(401).json({ error: "Session expired. Sign in again." });
    return;
  }
  try {
    const { note, latitude, longitude, polygon, areaSqM } = parsed.data;
    const metadata: Record<string, unknown> = { latitude, longitude };
    if (polygon && areaSqM != null) {
      metadata.polygon = polygon;
      metadata.areaSqM = areaSqM;
    }
    const row = await writeAudit(db, {
      action: "map_note",
      actor,
      detail: note,
      metadata,
    });
    const body: MapNote = {
      id: row.id,
      note: row.detail,
      latitude,
      longitude,
      actor: row.actor,
      createdAt: row.createdAt.toISOString(),
      ...(polygon && areaSqM != null ? { polygon, areaSqM } : {}),
    };
    res.status(201).json(body);
  } catch (error) {
    console.error("map note failed", error);
    res.status(500).json({ error: "Unable to save the note" });
  }
});

export default router;
