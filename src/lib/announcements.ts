import { randomBytes } from "node:crypto";
import { sql } from "./db";
import type { Announcement } from "./community-types";
import { sanitizeText } from "./media";

function iso(value: string | Date) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function listActiveAnnouncements() {
  const rows = await sql<{ id: string; title: string; body: string; active: boolean | string; created_at: string | Date }>(
    `select id, title, body, active, created_at from announcements where active = true order by created_at desc limit 20`,
  );
  return rows.map(
    (row): Announcement => ({
      id: row.id,
      title: row.title,
      body: row.body,
      active: row.active === true || row.active === "t" || row.active === "true",
      createdAt: iso(row.created_at),
    }),
  );
}

export async function listAllAnnouncements() {
  const rows = await sql<{ id: string; title: string; body: string; active: boolean | string; created_at: string | Date }>(
    `select id, title, body, active, created_at from announcements order by created_at desc limit 50`,
  );
  return rows.map(
    (row): Announcement => ({
      id: row.id,
      title: row.title,
      body: row.body,
      active: row.active === true || row.active === "t" || row.active === "true",
      createdAt: iso(row.created_at),
    }),
  );
}

export async function publishAnnouncement(input: { title: string; body: string; createdBy: string }) {
  const title = sanitizeText(input.title, 80, "Title");
  const body = sanitizeText(input.body, 500, "Announcement");
  const id = `ann_${randomBytes(8).toString("hex")}`;
  await sql(`insert into announcements (id, title, body, created_by) values ($1,$2,$3,$4)`, [
    id,
    title,
    body,
    input.createdBy,
  ]);
  return { id, title, body, active: true, createdAt: new Date().toISOString() };
}

export async function setAnnouncementActive(id: string, active: boolean) {
  const existing = await sql<{ id: string }>(`select id from announcements where id = $1 limit 1`, [id]);
  if (!existing[0]) throw new Error("Announcement not found");
  await sql(`update announcements set active = $2 where id = $1`, [id, active]);
  return { id, active };
}
