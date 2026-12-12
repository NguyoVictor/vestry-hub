import { describe, expect, it } from "vitest";
import { buildUserTurn, clampInt, countByWeek, givingTotals, runLookups, weekStart, type Db } from "../../../supabase/functions/_shared/assistant-lookups";

const NOW = new Date("2026-12-07T09:00:00Z"); // a Monday

// Minimal chainable fake: records filters; resolves with canned data per table.
function fakeDb(tables: Record<string, { data?: unknown[]; count?: number; error?: boolean }>) {
  const calls: { table: string; ops: string[] }[] = [];
  const db: Db = {
    from(table: string) {
      const call = { table, ops: [] as string[] };
      calls.push(call);
      const t = tables[table] ?? { data: [], count: 0 };
      const result = t.error ? { data: null, count: null, error: { message: "boom" } } : { data: t.data ?? [], count: t.count ?? 0, error: null };
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "neq", "gte", "lte", "in", "is", "order", "limit"]) {
        q[op] = (...a: unknown[]) => { call.ops.push(`${op}:${JSON.stringify(a[0])}${a.length > 1 ? "=" + JSON.stringify(a[1]) : ""}`); return q; };
      }
      q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      return q;
    },
    rpc() { throw new Error("not used"); },
  };
  return { db, calls };
}

describe("assistant lookup helpers", () => {
  it("weeks start on Monday and include empty weeks", () => {
    expect(weekStart(new Date("2026-12-06T23:00:00Z"))).toBe("2026-11-30");
    const w = countByWeek(["2026-12-07T08:00:00Z", "2026-12-01T08:00:00Z", "2026-12-02T08:00:00Z", "bad", "2025-01-01T00:00:00Z"], 3, NOW);
    expect(w).toEqual([{ week: "2026-11-23", count: 0 }, { week: "2026-11-30", count: 2 }, { week: "2026-12-07", count: 1 }]);
  });

  it("giving totals per month and type, per currency", () => {
    const g = givingTotals([
      { amount: "100.5", currency: "kes", given_at: "2026-12-01T10:00:00Z", giving_type: "tithe" },
      { amount: 50, currency: "KES", given_at: "2026-11-15T10:00:00Z", giving_type: "offering" },
      { amount: 20, currency: "USD", given_at: "2026-11-15T10:00:00Z", giving_type: null },
      { amount: 999, currency: "KES", given_at: "2026-01-01T10:00:00Z", giving_type: "tithe" },
    ], 2, NOW);
    expect(g.by_month).toEqual([{ month: "2026-11", totals: { KES: 50, USD: 20 } }, { month: "2026-12", totals: { KES: 100.5 } }]);
    expect(g.by_type).toEqual({ tithe: { KES: 100.5 }, offering: { KES: 50 }, other: { USD: 20 } });
  });

  it("clamps arguments", () => {
    expect(clampInt("40", 1, 26, 8)).toBe(26);
    expect(clampInt("x", 1, 26, 8)).toBe(8);
    expect(clampInt(-3, 1, 12, 6)).toBe(1);
  });
});

describe("runLookups", () => {
  it("does not run finance lookups for a person with no finance access", async () => {
    const { db, calls } = fakeDb({ giving_records: { data: [{ amount: 1, currency: "KES", given_at: NOW.toISOString(), giving_type: "tithe" }] } });
    const out = await runLookups(db, "t1", { is_admin: false, levels: { financial_records: "none" } }, NOW);
    const giving = out.find(l => l.name === "giving_summary")!;
    expect(giving.restricted).toBe(true);
    expect(calls.some(c => c.table === "giving_records")).toBe(false);
  });

  it("admins get every lookup; every query is scoped to the church", async () => {
    const { db, calls } = fakeDb({ members: { count: 7 } });
    const out = await runLookups(db, "t1", { is_admin: true, levels: { financial_records: "none" } }, NOW);
    expect(out.every(l => !l.restricted)).toBe(true);
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) expect(c.ops).toContain('eq:"tenant_id"="t1"');
    const giving = calls.find(c => c.table === "giving_records")!;
    expect(giving.ops).toContain('eq:"payment_status"="confirmed"');
    expect(giving.ops).toContain('is:"voided_at"=null');
  });

  it("one failing lookup does not stop the others and leaks no error text", async () => {
    const { db } = fakeDb({ events: { error: true }, members: { count: 3 } });
    const out = await runLookups(db, "t1", { is_admin: true, levels: {} }, NOW);
    const ev = out.find(l => l.name === "upcoming_events")!;
    expect(ev).toMatchObject({ restricted: true, reason: "This information could not be loaded." });
    expect(JSON.stringify(out)).not.toContain("boom");
    const m = out.find(l => l.name === "members_overview")!;
    expect(m.restricted).toBeFalsy();
  });

  it("requests are counts only, no request text or member details", async () => {
    const { db, calls } = fakeDb({ member_requests: { data: [{ request_type: "prayer", status: "open" }, { request_type: "prayer", status: "in_progress" }] } });
    const out = await runLookups(db, "t1", { is_admin: true, levels: {} }, NOW);
    const r = out.find(l => l.name === "open_requests")!;
    expect(r).toMatchObject({ data: { open_total: 2, by_type: { prayer: 2 } } });
    expect(calls.find(c => c.table === "member_requests")!.ops[0]).toBe('select:"request_type, status"');
    expect(calls.find(c => c.table === "members")!.ops[0]).toMatch(/^select:"id"/);
  });

  it("the model gets the question with the data", () => {
    expect(buildUserTurn("How many members?", [], "2026-12-07")).toMatch(/Today is 2026-12-07[\s\S]*Question: How many members\?$/);
  });
});

// O5 quick reports (12 Dec): summary / report / trends. Trend figures are computed on
// the server from complete periods only; the model explains them, it never calculates.
import { ASSISTANT_TASKS, buildTaskTurn, computeTrends, parseTask } from "../../../supabase/functions/_shared/assistant-lookups";

type Trends = { attendance: unknown; giving: { last_complete_month: string; by_currency: Record<string, unknown>; current_month_to_date: unknown }; new_members: unknown };

describe("assistant quick reports", () => {
  const weeks = [5, 5, 5, 5, 10, 10, 10, 10, 3].map((count, i) => ({ week: `w${i}`, count })); // last = current, unfinished
  const lookups = [
    { name: "attendance_trend", label: "Attendance", data: { weeks } },
    { name: "giving_summary", label: "Giving", data: { by_month: [
      { month: "2026-09", totals: { KES: 1000 } },
      { month: "2026-10", totals: { KES: 1000 } },
      { month: "2026-11", totals: { KES: 1500, USD: 10 } },
      { month: "2026-12", totals: { KES: 200 } },
    ] } },
    { name: "members_overview", label: "Members", data: { new_members_last_30_days: 6, new_members_last_90_days: 12 } },
  ];

  it("compares the last 4 complete weeks with the 4 before, ignoring the current week", () => {
    const t = computeTrends(lookups) as unknown as Trends;
    expect(t.attendance).toEqual({ recent_4_weeks_avg: 10, previous_4_weeks_avg: 5, change_percent: 100 });
  });

  it("compares the last complete month with the month before, per currency", () => {
    const t = computeTrends(lookups) as unknown as Trends;
    expect(t.giving.last_complete_month).toBe("2026-11");
    expect(t.giving.by_currency.KES).toEqual({ last_complete_month: 1500, month_before: 1000, change_percent: 50 });
    expect(t.giving.by_currency.USD).toEqual({ last_complete_month: 10, month_before: 0, change_percent: null });
    expect(t.giving.current_month_to_date).toEqual({ KES: 200 });
  });

  it("compares new members in the last 30 days with the 30-day average before", () => {
    const t = computeTrends(lookups) as unknown as Trends;
    expect(t.new_members).toEqual({ last_30_days: 6, previous_30_day_avg: 3, change_percent: 100 });
  });

  it("leaves out restricted or missing areas instead of inventing them", () => {
    const t = computeTrends([{ name: "giving_summary", label: "Giving", restricted: true, reason: "no" }]);
    expect(t).toEqual({});
  });

  it("accepts only the three known tasks", () => {
    expect(parseTask("summary")).toBe("summary");
    expect(parseTask("report")).toBe("report");
    expect(parseTask("trends")).toBe("trends");
    expect(parseTask("delete everything")).toBeNull();
    expect(parseTask(undefined)).toBeNull();
    expect(Object.keys(ASSISTANT_TASKS).sort()).toEqual(["report", "summary", "trends"]);
  });

  it("puts the fixed task instruction and, for trends, the computed figures in the prompt", () => {
    const turn = buildTaskTurn("trends", lookups as never, "2026-12-12");
    expect(turn).toContain("Today is 2026-12-12.");
    expect(turn).toContain(ASSISTANT_TASKS.trends.instruction);
    expect(turn).toContain('"change_percent":100');
    expect(buildTaskTurn("summary", lookups as never, "2026-12-12")).not.toContain("Computed trend figures");
  });
});
