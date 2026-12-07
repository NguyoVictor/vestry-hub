// Livestreaming (Finding 16), rebuilt 7 Dec 2026. Staff with Media access manage
// streams; figures come from the database (no placeholder numbers).
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarClock, EyeOff, Eye, Film, HandHeart, MessageSquare, Pencil, Play, Plus, Radio, Send, Square, Trash2, Users, XCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useChurch } from "@/contexts/ChurchContext";
import { usePermissions } from "@/hooks/usePermissions";
import { ReadOnlyBanner } from "@/components/shared/ReadOnlyBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toUserFacingError } from "@/lib/userFacingError";
import { EmbedPreview, LivestreamProviders, useLivestreamProviders } from "@/components/livestream/LivestreamProviders";
import { embedUrl, groupStreams, PROVIDERS, STATUS_LABELS, streamLinkProblem, type LivestreamSchedule, type StreamProvider, type StreamStatus } from "@/lib/livestream";

const streamsKey = (t: string) => ["livestream-schedules", t];
const statsKey = (t: string) => ["livestream-stats", t];

function useStreams(tenantId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!tenantId) return;
    const ch = supabase.channel(`livestream-admin:${tenantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "livestream_schedules", filter: `tenant_id=eq.${tenantId}` }, () => {
        qc.invalidateQueries({ queryKey: streamsKey(tenantId) });
        qc.invalidateQueries({ queryKey: statsKey(tenantId) });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [tenantId, qc]);
  return useQuery({
    queryKey: streamsKey(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_schedules").select("*").eq("tenant_id", tenantId).order("start_time", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as LivestreamSchedule[];
    },
    enabled: !!tenantId,
  });
}

function useStats(tenantId: string) {
  return useQuery({
    queryKey: statsKey(tenantId),
    queryFn: async () => {
      const [viewers, history] = await Promise.all([
        supabase.from("livestream_viewers" as never).select("schedule_id, member_id, last_seen").eq("tenant_id", tenantId),
        supabase.from("livestream_history").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId),
      ]);
      if (viewers.error) throw viewers.error;
      if (history.error) throw history.error;
      const rows = (viewers.data ?? []) as unknown as { schedule_id: string; member_id: string; last_seen: string }[];
      const cutoff = Date.now() - 2 * 60 * 1000;
      const watchingNow: Record<string, number> = {};
      for (const r of rows) if (new Date(r.last_seen).getTime() > cutoff) watchingNow[r.schedule_id] = (watchingNow[r.schedule_id] ?? 0) + 1;
      return { portalViews: rows.length, watchingNow, olderRecordings: history.count ?? 0 };
    },
    enabled: !!tenantId,
    refetchInterval: 30_000,
  });
}

function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function StreamDialog({ tenantId, editing, onClose }: { tenantId: string; editing: LivestreamSchedule | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: providers = [] } = useLivestreamProviders(tenantId);
  const def = providers.find(p => p.is_default) ?? providers[0];
  const [title, setTitle] = useState(editing?.title ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [configId, setConfigId] = useState<string>(editing?.config_id ?? def?.id ?? "manual");
  const [provider, setProvider] = useState<StreamProvider>(editing?.stream_provider ?? def?.platform_type ?? "youtube");
  const [url, setUrl] = useState(editing?.stream_url ?? editing?.jitsi_room ?? def?.platform_url ?? "");
  const [start, setStart] = useState(toLocalInput(editing?.start_time) || toLocalInput(new Date(Date.now() + 3600_000).toISOString()));
  const [chat, setChat] = useState(editing?.chat_enabled ?? true);
  const [published, setPublished] = useState(editing?.is_published ?? true);

  const pickConfig = (id: string) => {
    setConfigId(id);
    const c = providers.find(p => p.id === id);
    if (c) { setProvider(c.platform_type); setUrl(c.platform_url); }
  };
  const problem = streamLinkProblem(provider, url);

  const save = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error("Please enter a stream title.");
      if (problem) throw new Error(problem);
      if (!start) throw new Error("Please choose the date and start time.");
      const row = {
        title: title.trim().slice(0, 200), description: description.trim() || null,
        stream_provider: provider, stream_url: provider === "jitsi" ? null : url.trim(), jitsi_room: provider === "jitsi" ? url.trim() : null,
        config_id: configId === "manual" ? null : configId, start_time: new Date(start).toISOString(),
        chat_enabled: chat, is_published: published,
      };
      const { error } = editing
        ? await supabase.from("livestream_schedules").update(row as never).eq("id", editing.id)
        : await supabase.from("livestream_schedules").insert({ ...row, tenant_id: tenantId, status: "scheduled" } as never);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: streamsKey(tenantId) }); toast.success(editing ? "Stream updated" : "Stream scheduled"); onClose(); },
    onError: (e: unknown) => toast.error(e instanceof Error && !("code" in (e as object)) ? e.message : toUserFacingError(e, "Could not save the stream")),
  });

  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit stream" : "Schedule a stream"}</DialogTitle>
          <DialogDescription>Members see published streams in the Member Portal.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="st-title">Stream title</Label><Input id="st-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Sunday Morning Worship" maxLength={200} /></div>
          <div><Label htmlFor="st-desc">Description</Label><Textarea id="st-desc" value={description} onChange={e => setDescription(e.target.value)} rows={2} maxLength={2000} /></div>
          <div><Label htmlFor="st-provider">Provider</Label>
            <Select value={configId} onValueChange={pickConfig}>
              <SelectTrigger id="st-provider" aria-label="Saved provider"><SelectValue /></SelectTrigger>
              <SelectContent>
                {providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                <SelectItem value="manual">Enter a link for this stream only</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {configId === "manual" && (
            <div><Label htmlFor="st-type">Provider type</Label>
              <Select value={provider} onValueChange={v => setProvider(v as StreamProvider)}>
                <SelectTrigger id="st-type" aria-label="Provider type"><SelectValue /></SelectTrigger>
                <SelectContent>{PROVIDERS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="st-url">{provider === "jitsi" ? "Meeting link or room name" : "Stream link"}</Label>
            <Input id="st-url" value={url} onChange={e => setUrl(e.target.value)} placeholder={PROVIDERS.find(p => p.value === provider)?.hint} />
            {url && problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
            {configId !== "manual" && <p className="mt-1 text-xs text-muted-foreground">From the saved provider. For a single YouTube or Facebook broadcast, paste that broadcast's own link here.</p>}
          </div>
          <div><Label htmlFor="st-start">Date and start time</Label><Input id="st-start" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></div>
          <div className="flex items-center justify-between rounded-lg border p-3"><Label htmlFor="st-chat">Live chat</Label><Switch id="st-chat" checked={chat} onCheckedChange={setChat} /></div>
          <div className="flex items-center justify-between rounded-lg border p-3"><div><Label htmlFor="st-pub">Published</Label><p className="text-xs text-muted-foreground">Visible to members in the Member Portal</p></div><Switch id="st-pub" checked={published} onCheckedChange={setPublished} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : editing ? "Save stream" : "Schedule stream"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ChatMessage = { id: string; author_name: string; member_id: string | null; body: string; is_hidden: boolean; created_at: string };

function ChatPanel({ stream, readOnly, onClose }: { stream: LivestreamSchedule; readOnly: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const key = ["livestream-chat-admin", stream.id];
  const [text, setText] = useState("");
  useEffect(() => {
    const ch = supabase.channel(`livestream-chat-admin:${stream.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "livestream_chat_messages", filter: `schedule_id=eq.${stream.id}` }, () => qc.invalidateQueries({ queryKey: key }))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.id]);
  const { data: messages = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_chat_messages" as never).select("id, author_name, member_id, body, is_hidden, created_at")
        .eq("schedule_id", stream.id).order("created_at", { ascending: true }).limit(500);
      if (error) throw error;
      return (data ?? []) as unknown as ChatMessage[];
    },
    refetchInterval: 15_000,
  });
  const setHidden = useMutation({
    mutationFn: async ({ id, hidden }: { id: string; hidden: boolean }) => {
      const { error } = await supabase.from("livestream_chat_messages" as never).update({ is_hidden: hidden } as never).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: key }); toast.success(v.hidden ? "Message hidden from members" : "Message shown again"); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Could not update the message")),
  });
  const send = useMutation({
    mutationFn: async () => {
      const body = text.trim();
      if (!body) return;
      const { error } = await supabase.from("livestream_chat_messages" as never).insert({ tenant_id: stream.tenant_id, schedule_id: stream.id, body: body.slice(0, 500) } as never);
      if (error) throw error;
    },
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: key }); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Chat is open only while the stream is live with chat switched on")),
  });
  const open = stream.status === "live" && stream.chat_enabled !== false && stream.is_published;
  return (
    <Sheet open onOpenChange={v => !v && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-md">
        <SheetHeader><SheetTitle>Chat: {stream.title}</SheetTitle></SheetHeader>
        <div className="flex-1 space-y-2 overflow-y-auto py-3" data-testid="admin-chat">
          {isLoading ? <Skeleton className="h-16 w-full" /> : messages.length === 0 ? <p className="text-sm text-muted-foreground">No messages yet.</p> :
            messages.map(m => (
              <div key={m.id} data-testid="admin-chat-message" className={`rounded-lg border p-2 text-sm ${m.is_hidden ? "opacity-50" : ""}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{m.author_name}{!m.member_id && <Badge variant="secondary" className="ml-2">Team</Badge>}</span>
                  <span className="text-xs text-muted-foreground">{format(new Date(m.created_at), "HH:mm")}</span>
                </div>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                {!readOnly && (
                  <Button size="sm" variant="ghost" className="mt-1 h-7 px-2" onClick={() => setHidden.mutate({ id: m.id, hidden: !m.is_hidden })}>
                    {m.is_hidden ? <><Eye className="mr-1 h-3 w-3" />Show</> : <><EyeOff className="mr-1 h-3 w-3" />Hide</>}
                  </Button>
                )}
              </div>
            ))}
        </div>
        {!readOnly && (open ? (
          <form className="flex gap-2 border-t pt-3" onSubmit={e => { e.preventDefault(); send.mutate(); }}>
            <Input aria-label="Message as the church team" value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder="Message as the church team" />
            <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim() || send.isPending}><Send className="h-4 w-4" /></Button>
          </form>
        ) : <p className="border-t pt-3 text-xs text-muted-foreground">Chat opens while the stream is live, published and has chat switched on.</p>)}
      </SheetContent>
    </Sheet>
  );
}

function RecordingDialog({ stream, onClose }: { stream: LivestreamSchedule; onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(stream.recording_url ?? stream.stream_url ?? "");
  const provider: StreamProvider = url.includes("facebook.com") ? "facebook" : url.includes("youtu") ? "youtube" : "custom";
  const problem = url ? streamLinkProblem(provider, url) : null;
  const save = useMutation({
    mutationFn: async () => {
      if (url && problem) throw new Error(problem);
      const { error } = await supabase.from("livestream_schedules").update({ recording_url: url.trim() || null } as never).eq("id", stream.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: streamsKey(stream.tenant_id) }); toast.success(url ? "Recording saved" : "Recording removed"); onClose(); },
    onError: (e: unknown) => toast.error(e instanceof Error && !("code" in (e as object)) ? e.message : toUserFacingError(e, "Could not save the recording")),
  });
  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Recording</DialogTitle><DialogDescription>Link to the recording (for example the YouTube video of this service). Members can watch it under Recordings.</DialogDescription></DialogHeader>
        <Label htmlFor="rec-url">Recording link</Label>
        <Input id="rec-url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
        {url && problem && <p className="text-xs text-destructive">{problem}</p>}
        {url && !problem && <EmbedPreview src={embedUrl(provider, url)} title="Recording preview" />}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} disabled={save.isPending}>Save recording</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatusBadge({ status }: { status: StreamStatus }) {
  const variant = status === "live" ? "destructive" : status === "scheduled" ? "default" : "secondary";
  return <Badge variant={variant as "default"}>{status === "live" && <Radio className="mr-1 h-3 w-3" />}{STATUS_LABELS[status]}</Badge>;
}

export default function LivestreamAdmin() {
  const church = useChurch();
  const tenantId = church.tenantId;
  const qc = useQueryClient();
  const { isReadOnly } = usePermissions();
  const readOnly = isReadOnly("media_management");
  const { data: streams = [], isLoading } = useStreams(tenantId);
  const { data: stats } = useStats(tenantId);
  const [editing, setEditing] = useState<LivestreamSchedule | null | "new">(null);
  const [chatFor, setChatFor] = useState<LivestreamSchedule | null>(null);
  const [recordingFor, setRecordingFor] = useState<LivestreamSchedule | null>(null);
  const [confirm, setConfirm] = useState<{ stream: LivestreamSchedule; action: "delete" | "cancel" | "end" } | null>(null);
  const groups = useMemo(() => groupStreams(streams), [streams]);
  const recordings = streams.filter(s => s.recording_url).length + (stats?.olderRecordings ?? 0);

  const { data: prayers = [], isLoading: prayersLoading } = useQuery({
    queryKey: ["livestream-prayers", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from("member_requests").select("id, title, description, status, created_at, is_confidential, livestream_id" as "*")
        .eq("tenant_id", tenantId).not("livestream_id" as never, "is", null).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as { id: string; title: string; description: string; status: string; created_at: string; is_confidential: boolean; livestream_id: string }[];
    },
    enabled: !!tenantId,
    refetchInterval: 30_000,
  });

  const update = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: Record<string, unknown> }) => {
      const { error } = await supabase.from("livestream_schedules").update(changes as never).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: streamsKey(tenantId) });
      const c = v.changes;
      toast.success(c.status === "live" ? "You are live" : c.status === "completed" ? "Stream ended" : c.status === "cancelled" ? "Stream cancelled" : "is_published" in c ? (c.is_published ? "Stream published" : "Stream hidden from members") : "Stream updated");
    },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Could not update the stream")),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from("livestream_schedules").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: streamsKey(tenantId) }); toast.success("Stream deleted"); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Could not delete the stream")),
  });

  const streamTitle = (id: string) => streams.find(s => s.id === id)?.title ?? "Stream";

  const StreamRow = ({ s }: { s: LivestreamSchedule }) => (
    <div data-testid="stream-row" className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{s.title}</span>
          <StatusBadge status={s.status} />
          {!s.is_published && <Badge variant="outline">Not published</Badge>}
          {s.chat_enabled === false && <Badge variant="outline">Chat off</Badge>}
        </div>
        <p className="text-xs text-muted-foreground">
          {format(new Date(s.start_time), "EEE d MMM yyyy, HH:mm")} · {PROVIDERS.find(p => p.value === s.stream_provider)?.label ?? "No provider"}
          {s.status === "live" && ` · ${stats?.watchingNow[s.id] ?? 0} watching in the portal`}
        </p>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap gap-1">
          {s.status === "scheduled" && <Button size="sm" onClick={() => update.mutate({ id: s.id, changes: { status: "live" } })}><Play className="mr-1 h-4 w-4" />Go live</Button>}
          {s.status === "live" && <Button size="sm" variant="destructive" onClick={() => setConfirm({ stream: s, action: "end" })}><Square className="mr-1 h-4 w-4" />End stream</Button>}
          {(s.status === "scheduled" || s.status === "live") && <Button size="sm" variant="outline" onClick={() => setChatFor(s)}><MessageSquare className="mr-1 h-4 w-4" />Chat</Button>}
          {s.status === "completed" && <Button size="sm" variant="outline" onClick={() => setRecordingFor(s)}><Film className="mr-1 h-4 w-4" />{s.recording_url ? "Recording" : "Add recording"}</Button>}
          {s.status !== "cancelled" && <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: s.id, changes: { is_published: !s.is_published } })}>{s.is_published ? "Unpublish" : "Publish"}</Button>}
          {s.status !== "completed" && s.status !== "cancelled" && <Button size="icon" variant="ghost" aria-label={`Edit ${s.title}`} onClick={() => setEditing(s)}><Pencil className="h-4 w-4" /></Button>}
          {s.status === "scheduled" && <Button size="icon" variant="ghost" aria-label={`Cancel ${s.title}`} onClick={() => setConfirm({ stream: s, action: "cancel" })}><XCircle className="h-4 w-4" /></Button>}
          {s.status !== "live" && <Button size="icon" variant="ghost" aria-label={`Delete ${s.title}`} onClick={() => setConfirm({ stream: s, action: "delete" })}><Trash2 className="h-4 w-4" /></Button>}
        </div>
      )}
      {readOnly && (s.status === "live" || s.status === "scheduled") && <Button size="sm" variant="outline" onClick={() => setChatFor(s)}><MessageSquare className="mr-1 h-4 w-4" />Chat</Button>}
    </div>
  );

  const Section = ({ title, items, empty }: { title: string; items: LivestreamSchedule[]; empty: string }) => (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {items.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{empty}</p> : items.map(s => <StreamRow key={s.id} s={s} />)}
    </section>
  );

  const statCards = [
    { label: "Total streams", value: streams.length, icon: CalendarClock, testid: "stat-total" },
    { label: "Live now", value: groups.live.length, icon: Radio, testid: "stat-live" },
    { label: "Recordings", value: recordings, icon: Film, testid: "stat-recordings" },
    { label: "Portal viewers", value: stats ? stats.portalViews : null, icon: Users, testid: "stat-viewers", note: "Members who watched in the Member Portal. YouTube/Facebook viewer counts are not available with embedding." },
  ];

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Livestreaming</h1><p className="text-sm text-muted-foreground">Schedule, go live, chat with members and receive prayer requests.</p></div>
        {!readOnly && <Button onClick={() => setEditing("new")}><Plus className="mr-1 h-4 w-4" />Schedule stream</Button>}
      </div>
      {readOnly && <ReadOnlyBanner permission="media_management" />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {statCards.map(c => (
          <div key={c.label} className="rounded-xl border p-4" title={c.note}>
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><c.icon className="h-4 w-4" />{c.label}</div>
            <div className="mt-1 text-2xl font-bold" data-testid={c.testid}>{isLoading || c.value === null ? "…" : c.value}</div>
            {c.note && <p className="mt-1 text-[11px] leading-tight text-muted-foreground">In the Member Portal only</p>}
          </div>
        ))}
      </div>

      <Tabs defaultValue="streams">
        <TabsList>
          <TabsTrigger value="streams">Streams</TabsTrigger>
          <TabsTrigger value="prayers">Prayer requests{prayers.filter(p => p.status === "open").length > 0 && <Badge className="ml-2">{prayers.filter(p => p.status === "open").length}</Badge>}</TabsTrigger>
          <TabsTrigger value="providers">Providers</TabsTrigger>
        </TabsList>
        <TabsContent value="streams" className="space-y-6 pt-4">
          {isLoading ? <Skeleton className="h-32 w-full" /> : (
            <>
              <Section title="Live now" items={groups.live} empty="Nothing is live." />
              <Section title="Upcoming" items={groups.upcoming} empty="No upcoming streams. Schedule one to let members know." />
              <Section title="Past" items={groups.past} empty="No past streams yet." />
            </>
          )}
        </TabsContent>
        <TabsContent value="prayers" className="space-y-2 pt-4">
          <p className="text-sm text-muted-foreground">Prayer requests sent during streams. They are part of the church's Requests, so the prayer team manages them there and they stay after the stream ends. <Link to="/member-requests" className="underline">Open Requests</Link></p>
          {prayersLoading ? <Skeleton className="h-20 w-full" /> : prayers.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No prayer requests from streams yet.</p> :
            prayers.map(p => (
              <div key={p.id} data-testid="stream-prayer" className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><HandHeart className="h-4 w-4 text-primary" /><span className="font-medium">{streamTitle(p.livestream_id)}</span>
                  <Badge variant="secondary">{p.status}</Badge>{p.is_confidential && <Badge variant="outline">Private</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground">{format(new Date(p.created_at), "d MMM, HH:mm")}</span></div>
                <p className="mt-1 whitespace-pre-wrap text-sm">{p.description}</p>
              </div>
            ))}
        </TabsContent>
        <TabsContent value="providers" className="pt-4">
          <LivestreamProviders tenantId={tenantId} readOnly={readOnly} />
        </TabsContent>
      </Tabs>

      {editing && <StreamDialog tenantId={tenantId} editing={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {chatFor && <ChatPanel stream={streams.find(s => s.id === chatFor.id) ?? chatFor} readOnly={readOnly} onClose={() => setChatFor(null)} />}
      {recordingFor && <RecordingDialog stream={recordingFor} onClose={() => setRecordingFor(null)} />}
      <AlertDialog open={!!confirm} onOpenChange={v => !v && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.action === "delete" ? "Delete this stream?" : confirm?.action === "cancel" ? "Cancel this stream?" : "End this stream?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.action === "delete" ? "The stream and its chat are removed. Prayer requests stay in Requests." :
                confirm?.action === "cancel" ? "Members will no longer see it." : "Chat closes and the stream moves to Past. You can add the recording link afterwards."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (!confirm) return;
              if (confirm.action === "delete") remove.mutate(confirm.stream.id);
              else update.mutate({ id: confirm.stream.id, changes: { status: confirm.action === "cancel" ? "cancelled" : "completed" } });
              setConfirm(null);
            }}>{confirm?.action === "delete" ? "Delete stream" : confirm?.action === "cancel" ? "Cancel stream" : "End stream"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
