// Member "Watch live" (Finding 16), rebuilt 7 Dec 2026. Members see their own
// church's published streams; chat, viewer count and prayer requests go through
// database rules (livestream_chat_messages, livestream_heartbeat,
// livestream_submit_prayer). Polling, not realtime: portal members use a session
// header that realtime channels do not carry.
import { useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowLeft, CalendarClock, ExternalLink, Film, HandHeart, Radio, Send, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { toUserFacingError } from "@/lib/userFacingError";
import { EmbedPreview } from "@/components/livestream/LivestreamProviders";
import { embedUrl, groupStreams, type LivestreamConfig, type LivestreamSchedule, type StreamProvider } from "@/lib/livestream";

type ChatMessage = { id: string; author_name: string; member_id: string | null; body: string; created_at: string };

function recordingProvider(url: string): StreamProvider {
  return url.includes("facebook.com") || url.includes("fb.watch") ? "facebook" : url.includes("youtu") ? "youtube" : "custom";
}

function playerSrc(s: LivestreamSchedule): string | null {
  if (s.status === "completed" && s.recording_url) return embedUrl(recordingProvider(s.recording_url), s.recording_url);
  return embedUrl(s.stream_provider, s.stream_url, s.jitsi_room);
}

function LiveChat({ stream, memberId }: { stream: LivestreamSchedule; memberId: string }) {
  const qc = useQueryClient();
  const key = ["member-live-chat", stream.id];
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const open = stream.status === "live" && stream.chat_enabled !== false;
  const { data: messages = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_chat_messages" as never).select("id, author_name, member_id, body, created_at")
        .eq("schedule_id", stream.id).order("created_at", { ascending: true }).limit(300);
      if (error) throw error;
      return (data ?? []) as unknown as ChatMessage[];
    },
    refetchInterval: open ? 4000 : false,
  });
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [messages.length]);
  const send = useMutation({
    mutationFn: async () => {
      const body = text.trim();
      if (!body) return;
      const { error } = await supabase.from("livestream_chat_messages" as never).insert({ tenant_id: stream.tenant_id, schedule_id: stream.id, body: body.slice(0, 500) } as never);
      if (error) throw error;
    },
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: key }); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Your message was not sent. Chat may have closed.")),
  });
  if (stream.chat_enabled === false) return null;
  return (
    <div className="flex h-[420px] flex-col rounded-xl border bg-white">
      <div className="border-b px-4 py-2 text-sm font-semibold">Live chat</div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3" data-testid="member-chat">
        {isLoading ? <Skeleton className="h-12 w-full" /> : messages.length === 0 ? <p className="text-sm text-slate-400">No messages yet.</p> :
          messages.map(m => (
            <div key={m.id} className="text-sm" data-testid="member-chat-message">
              <span className={`font-semibold ${m.member_id === memberId ? "text-primary" : ""}`}>{m.member_id === memberId ? "You" : m.author_name}</span>
              {!m.member_id && <Badge variant="secondary" className="ml-1 px-1 py-0 text-[10px]">Team</Badge>}
              <span className="ml-2 text-[11px] text-slate-400">{format(new Date(m.created_at), "HH:mm")}</span>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
            </div>
          ))}
        <div ref={endRef} />
      </div>
      {open ? (
        <form className="flex gap-2 border-t p-3" onSubmit={e => { e.preventDefault(); send.mutate(); }}>
          <Input aria-label="Chat message" value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder="Say something…" />
          <Button type="submit" size="icon" aria-label="Send message" disabled={!text.trim() || send.isPending}><Send className="h-4 w-4" /></Button>
        </form>
      ) : <p className="border-t p-3 text-xs text-slate-500">Chat is open while the stream is live.</p>}
    </div>
  );
}

function PrayerForm({ stream }: { stream: LivestreamSchedule }) {
  const [text, setText] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const send = useMutation({
    mutationFn: async () => {
      const t = text.trim();
      if (t.length < 3) throw new Error("Please write your prayer request.");
      const { error } = await supabase.rpc("livestream_submit_prayer" as never, { p_schedule_id: stream.id, p_text: t.slice(0, 2000), p_private: isPrivate } as never);
      if (error) throw error;
    },
    onSuccess: () => { setText(""); setIsPrivate(false); toast.success("Prayer request sent to the church"); },
    onError: (e: unknown) => toast.error(e instanceof Error && !("code" in (e as object)) ? e.message : toUserFacingError(e, "Your prayer request was not sent")),
  });
  return (
    <form className="space-y-2 rounded-xl border bg-white p-4" onSubmit={e => { e.preventDefault(); send.mutate(); }} data-testid="prayer-form">
      <div className="flex items-center gap-2 text-sm font-semibold"><HandHeart className="h-4 w-4 text-primary" />Send a prayer request</div>
      <Textarea aria-label="Prayer request" value={text} onChange={e => setText(e.target.value)} maxLength={2000} rows={3} placeholder="How can we pray for you?" />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2"><Checkbox id="prayer-private" checked={isPrivate} onCheckedChange={v => setIsPrivate(v === true)} /><Label htmlFor="prayer-private" className="text-xs">Keep private (pastoral team only)</Label></div>
        <Button type="submit" size="sm" disabled={send.isPending || text.trim().length < 3}>{send.isPending ? "Sending…" : "Send"}</Button>
      </div>
    </form>
  );
}

function WatchView({ stream, follow, memberId, onBack }: { stream: LivestreamSchedule; follow: LivestreamConfig | undefined; memberId: string; onBack: () => void }) {
  const live = stream.status === "live";
  const { data: watching } = useQuery({
    queryKey: ["member-live-heartbeat", stream.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("livestream_heartbeat" as never, { p_schedule_id: stream.id } as never);
      if (error) throw error;
      return Number(data ?? 0);
    },
    enabled: live,
    refetchInterval: live ? 60_000 : false,
    retry: false,
  });
  const src = playerSrc(stream);
  const directLink = stream.status === "completed" && stream.recording_url ? stream.recording_url : stream.stream_url;
  return (
    <div className="space-y-4" data-testid="watch-view">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />All streams</Button>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {stream.status === "scheduled" ? (
            <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-xl bg-slate-900 text-white">
              <CalendarClock className="h-10 w-10" /><p className="font-semibold">Starts {format(new Date(stream.start_time), "EEEE d MMM, HH:mm")}</p>
              <p className="text-sm text-slate-300">Come back at the start time. This page updates when the stream goes live.</p>
            </div>
          ) : <EmbedPreview src={src} title={stream.title} />}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold">{stream.title}</h2>
              <p className="text-sm text-slate-500">{format(new Date(stream.start_time), "EEEE d MMM yyyy, HH:mm")}{stream.pastor_name ? ` · ${stream.pastor_name}` : ""}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {live && <Badge variant="destructive"><Radio className="mr-1 h-3 w-3" />Live</Badge>}
              {live && watching !== undefined && <span className="flex items-center gap-1 text-sm text-slate-500" data-testid="watching-count"><Users className="h-4 w-4" />{watching} {watching === 1 ? "member" : "members"} watching here</span>}
              {directLink && stream.stream_provider !== "jitsi" && <Button asChild size="sm" variant="outline"><a href={directLink} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />Open in app</a></Button>}
              {follow?.subscribe_url && <Button asChild size="sm" variant="outline"><a href={follow.subscribe_url} target="_blank" rel="noopener noreferrer">{follow.subscribe_label ?? "Follow"}</a></Button>}
            </div>
          </div>
          {stream.description && <p className="whitespace-pre-wrap text-sm text-slate-600">{stream.description}</p>}
        </div>
        <div className="space-y-4">
          <LiveChat stream={stream} memberId={memberId} />
          {stream.status !== "cancelled" && <PrayerForm stream={stream} />}
        </div>
      </div>
    </div>
  );
}

export default function MemberLive() {
  const member = useMemberPortal();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("stream");
  const { data: streams = [], isLoading, isError } = useQuery({
    queryKey: ["member-livestreams", member.churchId],
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_schedules").select("*").eq("tenant_id", member.churchId).order("start_time", { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as LivestreamSchedule[];
    },
    enabled: !!member.churchId,
    refetchInterval: 30_000,
  });
  const { data: configs = [] } = useQuery({
    queryKey: ["member-livestream-configs", member.churchId],
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_configs").select("*").eq("tenant_id", member.churchId);
      if (error) throw error;
      return (data ?? []) as unknown as LivestreamConfig[];
    },
    enabled: !!member.churchId,
    staleTime: 300_000,
  });
  const groups = useMemo(() => groupStreams(streams), [streams]);
  const recordings = groups.past.filter(s => s.status === "completed" && s.recording_url);
  const selected = streams.find(s => s.id === selectedId);
  const followFor = (s: LivestreamSchedule) => configs.find(c => c.id === s.config_id) ?? configs.find(c => c.is_default);
  const openStream = (id: string | null) => setParams(id ? { stream: id } : {});

  const Card = ({ s }: { s: LivestreamSchedule }) => (
    <button type="button" data-testid="member-stream" onClick={() => openStream(s.id)} className="flex w-full items-center gap-3 rounded-xl border bg-white p-4 text-left transition hover:shadow-sm">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${s.status === "live" ? "bg-red-600 text-white" : "bg-slate-100 text-slate-600"}`}>
        {s.status === "live" ? <Radio className="h-5 w-5" /> : s.status === "completed" ? <Film className="h-5 w-5" /> : <CalendarClock className="h-5 w-5" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{s.title}</p>
        <p className="text-xs text-slate-500">{format(new Date(s.start_time), "EEE d MMM, HH:mm")}</p>
      </div>
      {s.status === "live" && <Badge variant="destructive">Live</Badge>}
    </button>
  );
  const List = ({ title, items, empty }: { title: string; items: LivestreamSchedule[]; empty: string }) => (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {items.length === 0 ? <p className="rounded-xl border border-dashed p-4 text-sm text-slate-400">{empty}</p> : items.map(s => <Card key={s.id} s={s} />)}
    </section>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 font-jakarta">
      <Helmet><title>Watch live — {member.churchName}</title></Helmet>
      {selected ? (
        <WatchView stream={selected} follow={followFor(selected)} memberId={member.memberId} onBack={() => openStream(null)} />
      ) : (
        <>
          <div><h1 className="text-2xl font-bold">Watch live</h1><p className="text-sm text-slate-500">Join {member.churchName}'s services online.</p></div>
          {isLoading ? <Skeleton className="h-40 w-full" /> : isError ? <p className="rounded-xl border p-4 text-sm text-red-600">Streams could not be loaded. Please refresh the page.</p> : (
            <>
              {selectedId && <p className="rounded-xl border p-3 text-sm text-slate-500">That stream is no longer available.</p>}
              <List title="Live now" items={groups.live} empty="Nothing is live right now." />
              <List title="Upcoming" items={groups.upcoming} empty="No upcoming streams have been announced." />
              <List title="Recordings" items={recordings} empty="No recordings yet." />
            </>
          )}
        </>
      )}
    </div>
  );
}
