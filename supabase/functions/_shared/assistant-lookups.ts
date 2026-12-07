// AI assistant (O5) read-only lookups, 7 Dec 2026.
//
// Every lookup runs with a database client signed in AS THE ASKING PERSON (their
// own token), so the church's database rules decide what they can see. On top of
// that, a lookup whose area the person has "No access" to is not run at all and is
// reported as restricted (otherwise, for example, finance rules would return only
// the person's own gifts and the totals would look wrong).
//
// Lookups return small aggregates (counts and totals), never member contact
// details or request text. No provider code here: this file has no imports, so it
// is unit-tested directly and works with any AI provider.

// deno-lint-ignore no-explicit-any
type Query = any;
export type Db = { from(table: string): Query; rpc(fn: string, args: Record<string, unknown>): Query };

export type PermissionKey = "member_management" | "financial_records" | "event_management";
export type Levels = { is_admin: boolean; levels: Record<string, string> };

export type LookupResult =
  | { name: string; label: string; restricted: true; reason: string }
  | { name: string; label: string; restricted?: false; data: Record<string, unknown> };

const DAY = 24 * 3600 * 1000;
const ROW_CAP = 20000;

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Monday (UTC) of the week containing d, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  return isoDate(new Date(t - dow * DAY));
}

/** Count timestamps per week for the last `weeks` weeks (oldest first, empty weeks included). */
export function countByWeek(timestamps: string[], weeks: number, now = new Date()): { week: string; count: number }[] {
  const out: { week: string; count: number }[] = [];
  const thisWeek = new Date(weekStart(now) + "T00:00:00Z").getTime();
  for (let i = weeks - 1; i >= 0; i--) out.push({ week: isoDate(new Date(thisWeek - i * 7 * DAY)), count: 0 });
  const index = new Map(out.map((w, i) => [w.week, i]));
  for (const ts of timestamps) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) continue;
    const i = index.get(weekStart(d));
    if (i !== undefined) out[i].count++;
  }
  return out;
}

export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

/** Totals per month (oldest first, empty months included) and per giving type, per currency. */
export function givingTotals(
  rows: { amount: number | string | null; currency: string | null; given_at: string | null; giving_type: string | null }[],
  months: number,
  now = new Date(),
) {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) keys.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  const byMonth: Record<string, Record<string, number>> = Object.fromEntries(keys.map(k => [k, {}]));
  const byType: Record<string, Record<string, number>> = {};
  const round = (n: number) => Math.round(n * 100) / 100;
  for (const r of rows) {
    const amount = Number(r.amount);
    if (!r.given_at || !isFinite(amount)) continue;
    const m = monthKey(new Date(r.given_at));
    if (!(m in byMonth)) continue;
    const cur = (r.currency || "KES").toUpperCase();
    byMonth[m][cur] = round((byMonth[m][cur] ?? 0) + amount);
    const type = r.giving_type || "other";
    byType[type] ??= {};
    byType[type][cur] = round((byType[type][cur] ?? 0) + amount);
  }
  return { by_month: keys.map(k => ({ month: k, totals: byMonth[k] })), by_type: byType, gifts: rows.length };
}

export function tally<T extends Record<string, unknown>>(rows: T[], key: keyof T): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = String(r[key] ?? "unknown");
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(v));
  return isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

async function count(q: Query): Promise<number> {
  const { count: c, error } = await q;
  if (error) throw new Error("lookup_failed");
  return c ?? 0;
}

async function rows<T>(q: Query): Promise<{ data: T[]; truncated: boolean }> {
  const { data, error } = await q.limit(ROW_CAP);
  if (error) throw new Error("lookup_failed");
  const list = (data ?? []) as T[];
  return { data: list, truncated: list.length >= ROW_CAP };
}

type Lookup = {
  name: string;
  label: string;
  permission: PermissionKey;
  run(db: Db, tenantId: string, now: Date, args: Record<string, unknown>): Promise<Record<string, unknown>>;
};

export const LOOKUPS: Lookup[] = [
  {
    name: "members_overview",
    label: "Members and visitors",
    permission: "member_management",
    async run(db, tenantId, now) {
      const since30 = new Date(now.getTime() - 30 * DAY).toISOString();
      const since90 = new Date(now.getTime() - 90 * DAY).toISOString();
      const m = () => db.from("members").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
      const [total, active, new30, new90, visitors30] = await Promise.all([
        count(m()),
        count(m().eq("status", "active")),
        count(m().gte("created_at", since30)),
        count(m().gte("created_at", since90)),
        count(db.from("visitors").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).gte("visit_date", isoDate(new Date(since30)))),
      ]);
      return { total_members: total, active_members: active, new_members_last_30_days: new30, new_members_last_90_days: new90, visitors_last_30_days: visitors30 };
    },
  },
  {
    name: "attendance_trend",
    label: "Service attendance by week",
    permission: "event_management",
    async run(db, tenantId, now, args) {
      const weeks = clampInt(args.weeks, 1, 26, 8);
      const from = new Date(new Date(weekStart(now) + "T00:00:00Z").getTime() - (weeks - 1) * 7 * DAY).toISOString();
      const { data, truncated } = await rows<{ checked_in_at: string }>(
        db.from("service_attendance").select("checked_in_at").eq("tenant_id", tenantId).neq("status", "absent").gte("checked_in_at", from),
      );
      return { weeks: countByWeek(data.map(r => r.checked_in_at), weeks, now), note: "Check-ins (present or late) per week, Monday to Sunday", truncated };
    },
  },
  {
    name: "giving_summary",
    label: "Giving totals",
    permission: "financial_records",
    async run(db, tenantId, now, args) {
      const months = clampInt(args.months, 1, 12, 6);
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1)).toISOString();
      const { data, truncated } = await rows<{ amount: number; currency: string; given_at: string; giving_type: string }>(
        db.from("giving_records").select("amount, currency, given_at, giving_type").eq("tenant_id", tenantId)
          .eq("payment_status", "confirmed").is("voided_at", null).gte("given_at", from),
      );
      return { ...givingTotals(data, months, now), note: "Confirmed gifts only, voided gifts excluded", truncated };
    },
  },
  {
    name: "upcoming_events",
    label: "Upcoming events",
    permission: "event_management",
    async run(db, tenantId, now) {
      const { data } = await rows<{ title: string; event_date: string; start_time: string | null; location: string | null; status: string | null }>(
        db.from("events").select("title, event_date, start_time, location, status").eq("tenant_id", tenantId)
          .gte("event_date", isoDate(now)).lte("event_date", isoDate(new Date(now.getTime() + 30 * DAY))).order("event_date", { ascending: true }),
      );
      const list = data.filter(e => e.status !== "cancelled").slice(0, 20).map(({ status: _s, ...e }) => e);
      return { next_30_days: list, count: list.length };
    },
  },
  {
    name: "open_requests",
    label: "Open member requests",
    permission: "event_management",
    async run(db, tenantId) {
      const { data, truncated } = await rows<{ request_type: string; status: string }>(
        db.from("member_requests").select("request_type, status").eq("tenant_id", tenantId).in("status", ["open", "in_progress"]),
      );
      return { open_total: data.length, by_type: tally(data, "request_type"), by_status: tally(data, "status"), truncated };
    },
  },
];

export function restrictedReason(levels: Levels, permission: PermissionKey): string | null {
  if (levels.is_admin) return null;
  return levels.levels?.[permission] === "none" ? "Your role has no access to this area." : null;
}

/** Runs every lookup the person may see. One failing lookup does not stop the others. */
export async function runLookups(db: Db, tenantId: string, levels: Levels, now = new Date(), args: Record<string, unknown> = {}): Promise<LookupResult[]> {
  return await Promise.all(LOOKUPS.map(async (l): Promise<LookupResult> => {
    const reason = restrictedReason(levels, l.permission);
    if (reason) return { name: l.name, label: l.label, restricted: true, reason };
    try {
      return { name: l.name, label: l.label, data: await l.run(db, tenantId, now, args) };
    } catch {
      return { name: l.name, label: l.label, restricted: true, reason: "This information could not be loaded." };
    }
  }));
}

export const ASSISTANT_SYSTEM = [
  "You are the church data assistant inside Vestry Hub, a church management app.",
  "Answer the staff member's question using ONLY the JSON data provided in this conversation.",
  "If the data does not contain the answer, or an area is marked restricted, say so plainly; never guess or invent numbers, names or dates.",
  "Keep answers short and in plain language. Give amounts with their currency. Mention the period the figures cover.",
  "You can summarise, compare periods, point out trends and draft short report text from the data.",
].join(" ");

/** The user turn sent to the model: the question plus the person's own data. */
export function buildUserTurn(question: string, lookups: LookupResult[], today: string): string {
  return `Today is ${today}.\n\nChurch data you may use (JSON):\n${JSON.stringify(lookups)}\n\nQuestion: ${question}`;
}
