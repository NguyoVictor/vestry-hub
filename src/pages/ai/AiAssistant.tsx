// AI assistant (O5, Pro), 7 Dec 2026. "Church at a glance" comes from the
// ai-assistant function's lookups (run as the signed-in person, no AI, not counted).
// Questions are answered from the same figures; Pro, metered, and only once the AI
// provider is configured on the server.
import { useEffect, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Check, Copy, FileText, Lock, Send, Sparkles, TrendingUp, CalendarDays } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useChurch } from "@/contexts/ChurchContext";
import { useSubscription } from "@/hooks/useSubscription";
import { allowances } from "@/lib/allowances";
import { aiErrorText } from "@/lib/aiErrors";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";

type Lookup =
  | { name: string; label: string; restricted: true; reason: string }
  | { name: string; label: string; restricted?: false; data: Record<string, unknown> };
type Turn = { role: "user" | "assistant"; content: string; error?: boolean };
type Task = "summary" | "report" | "trends";

// Quick reports (12 Dec): the server holds the instructions; the page only names the task.
const TASKS: { task: Task; label: string; icon: typeof FileText }[] = [
  { task: "summary", label: "Weekly summary", icon: CalendarDays },
  { task: "report", label: "Draft monthly report", icon: FileText },
  { task: "trends", label: "Spot trends", icon: TrendingUp },
];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button type="button" variant="ghost" size="sm" className="mt-1 h-7 px-2 text-xs" aria-label="Copy answer"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked */ } }}>
      {done ? <Check className="mr-1 h-3 w-3" /> : <Copy className="mr-1 h-3 w-3" />}{done ? "Copied" : "Copy"}
    </Button>
  );
}

const SUGGESTIONS = [
  "How has attendance changed over the last 8 weeks?",
  "Summarise giving for the last 6 months.",
  "Draft a short report for the board on members and visitors this month.",
  "What events are coming up and how many requests are open?",
];

const fmt = (n: unknown) => (typeof n === "number" ? n.toLocaleString() : "–");
const money = (totals: Record<string, number> | undefined) =>
  totals && Object.keys(totals).length ? Object.entries(totals).map(([c, v]) => `${c} ${v.toLocaleString()}`).join(" · ") : "–";

function GlanceCard({ l }: { l: Lookup }) {
  if (!("data" in l)) {
    return (
      <div className="rounded-xl border p-4" data-testid={`glance-${l.name}`}>
        <p className="text-sm font-medium">{l.label}</p>
        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" />{l.reason}</p>
      </div>
    );
  }
  const d = l.data as Record<string, never>;
  let body: React.ReactNode = null;
  if (l.name === "members_overview") {
    body = <ul className="space-y-0.5 text-sm"><li>{fmt(d.total_members)} members ({fmt(d.active_members)} active)</li><li>{fmt(d.new_members_last_30_days)} new in 30 days</li><li>{fmt(d.visitors_last_30_days)} visitors in 30 days</li></ul>;
  } else if (l.name === "attendance_trend") {
    const weeks = (d.weeks ?? []) as { week: string; count: number }[];
    const max = Math.max(1, ...weeks.map(w => w.count));
    body = (
      <div className="flex h-16 items-end gap-1" aria-label="Check-ins per week">
        {weeks.map(w => <div key={w.week} title={`Week of ${w.week}: ${w.count}`} className="flex-1 rounded-t bg-primary/70" style={{ height: `${Math.max(4, (w.count / max) * 100)}%` }} />)}
      </div>
    );
  } else if (l.name === "giving_summary") {
    const months = (d.by_month ?? []) as { month: string; totals: Record<string, number> }[];
    const last = months[months.length - 1];
    body = <ul className="space-y-0.5 text-sm"><li>This month: {money(last?.totals)}</li><li className="text-xs text-muted-foreground">{fmt(d.gifts)} confirmed gifts in {months.length} months</li></ul>;
  } else if (l.name === "upcoming_events") {
    const list = (d.next_30_days ?? []) as { title: string; event_date: string }[];
    body = list.length === 0 ? <p className="text-sm text-muted-foreground">None in the next 30 days</p> :
      <ul className="space-y-0.5 text-sm">{list.slice(0, 3).map(e => <li key={e.title + e.event_date} className="truncate">{e.event_date}: {e.title}</li>)}{list.length > 3 && <li className="text-xs text-muted-foreground">+{list.length - 3} more</li>}</ul>;
  } else if (l.name === "open_requests") {
    body = <p className="text-sm">{fmt(d.open_total)} open or in progress</p>;
  }
  return (
    <div className="rounded-xl border p-4" data-testid={`glance-${l.name}`}>
      <p className="mb-2 text-sm font-medium">{l.label}</p>
      {body}
    </div>
  );
}

export default function AiAssistant() {
  const church = useChurch();
  const tenantId = church.tenantId;
  const { subscription } = useSubscription();
  const ai = allowances(subscription).find(a => a.key === "ai");
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [turns.length]);

  const { data: lookups, isLoading, isError } = useQuery({
    queryKey: ["ai-assistant-lookups", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("ai-assistant", { body: { tenant_id: tenantId, mode: "lookups" } });
      if (error) throw error;
      return (data?.lookups ?? []) as Lookup[];
    },
    enabled: !!tenantId,
    staleTime: 60_000,
    retry: false,
  });

  const ask = useMutation({
    mutationFn: async (input: { q: string; task?: Task }) => {
      const history = turns.filter(t => !t.error).slice(-8).map(({ role, content }) => ({ role, content }));
      const body = input.task ? { tenant_id: tenantId, task: input.task } : { tenant_id: tenantId, question: input.q, history };
      const { data, error } = await supabase.functions.invoke("ai-assistant", { body });
      if (error) throw error;
      if (typeof data?.answer !== "string") throw new Error("ai_empty");
      return data.answer as string;
    },
    onMutate: (input) => { setTurns(t => [...t, { role: "user", content: input.q }]); if (!input.task) setQuestion(""); },
    onSuccess: (answer) => setTurns(t => [...t, { role: "assistant", content: answer }]),
    onError: (e) => setTurns(t => [...t, { role: "assistant", content: aiErrorText(e), error: true }]),
  });

  const submit = (q: string) => { const v = q.trim(); if (v.length >= 2 && !ask.isPending) ask.mutate({ q: v.slice(0, 1000) }); };
  const runTask = (task: Task, label: string) => { if (!ask.isPending) ask.mutate({ q: label, task }); };

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <Helmet><title>AI Assistant</title></Helmet>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Bot className="h-6 w-6" />AI Assistant</h1>
          <p className="text-sm text-muted-foreground">Ask about your church's figures. It only uses information your role can already see.</p>
        </div>
        {ai ? <Badge variant="secondary" data-testid="ai-allowance">{ai.used} of {ai.limit} AI requests used this month</Badge>
          : <Badge variant="outline">AI answers are part of the Pro plan</Badge>}
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Church at a glance</h2>
        {isLoading ? <Skeleton className="h-28 w-full" /> : isError ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">The figures could not be loaded. Please refresh the page.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="glance">
            {(lookups ?? []).map(l => <GlanceCard key={l.name} l={l} />)}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Quick reports</h2>
        <div className="flex flex-wrap gap-2" data-testid="quick-reports">
          {TASKS.map(({ task, label, icon: Icon }) => (
            <Button key={task} variant="secondary" size="sm" data-testid={`task-${task}`} disabled={ask.isPending || !tenantId} onClick={() => runTask(task, label)}>
              <Icon className="mr-1.5 h-4 w-4" />{label}
            </Button>
          ))}
        </div>
      </section>

      <section className="flex min-h-[360px] flex-col rounded-xl border">
        <div className="flex-1 space-y-3 overflow-y-auto p-4" data-testid="assistant-thread">
          {turns.length === 0 ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><Sparkles className="h-4 w-4" />Try one of these:</p>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map(s => <Button key={s} variant="outline" size="sm" className="h-auto whitespace-normal text-left" onClick={() => submit(s)}>{s}</Button>)}
              </div>
            </div>
          ) : turns.map((t, i) => (
            <div key={i} data-testid={`turn-${t.role}`} className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${t.role === "user" ? "ml-auto bg-primary text-primary-foreground" : t.error ? "bg-destructive/10 text-destructive" : "bg-muted"}`}>
              {t.content}
              {t.role === "assistant" && !t.error && <div><CopyButton text={t.content} /></div>}
            </div>
          ))}
          {ask.isPending && <Skeleton className="h-10 w-1/2" />}
          <div ref={endRef} />
        </div>
        <form className="flex gap-2 border-t p-3" onSubmit={e => { e.preventDefault(); submit(question); }}>
          <Textarea aria-label="Ask the assistant" value={question} onChange={e => setQuestion(e.target.value)} maxLength={1000} rows={2} placeholder="Ask a question about your church…"
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(question); } }} />
          <Button type="submit" aria-label="Ask" disabled={question.trim().length < 2 || ask.isPending}><Send className="h-4 w-4" /></Button>
        </form>
      </section>
      <p className="text-xs text-muted-foreground">Answers can be wrong; check important figures in the related page. Each question or quick report uses one AI request from your church's monthly allowance.</p>
    </div>
  );
}
