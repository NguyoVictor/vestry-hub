// Song Library (Finding 12, rebuilt 5 Dec 2026). The previous module looked complete but
// its set list actions were placeholders and songs could not be opened. This page:
//   - Songs: search, grid/list, add, open a song's details, edit, delete.
//   - Set lists: create, open, pick songs from the library, reorder, save, delete.
// Data: public.songs, public.set_lists, public.set_list_songs (position = order).
// Writes need the Media permission (database rule); read-only staff see everything
// without the editing controls.
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDown, ArrowLeft, ArrowUp, CalendarDays, LayoutGrid, List, ListMusic, Loader2, Music, Pencil, Plus, Search, Trash2, X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useChurch } from "@/contexts/ChurchContext";
import { usePermissions } from "@/hooks/usePermissions";
import { toUserFacingError } from "@/lib/userFacingError";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReadOnlyBanner } from "@/components/shared/ReadOnlyBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Song = {
  id: string; tenant_id: string; title: string; artist: string | null; key: string | null;
  bpm: number | null; tempo: number | null; time_signature: string | null; tags: string[] | null;
  lyrics: string | null; chords: string | null; video_url: string | null; created_at: string | null;
};
type SetList = { id: string; tenant_id: string; name: string; service_date: string | null; notes: string | null; created_at: string | null };
type SetListItem = { id?: string; song_id: string; position: number; key_override: string | null };

const SONG_COLUMNS = "id, tenant_id, title, artist, key, bpm, tempo, time_signature, tags, lyrics, chords, video_url, created_at";

function useSongs(tenantId: string | null) {
  return useQuery({
    queryKey: ["songs", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from("songs").select(SONG_COLUMNS).eq("tenant_id", tenantId!).order("title");
      if (error) throw error;
      return (data ?? []) as unknown as Song[];
    },
    enabled: !!tenantId,
  });
}

const blankSong = { title: "", artist: "", key: "", bpm: "", time_signature: "", tags: "", lyrics: "", chords: "", video_url: "" };

function SongForm({ song, tenantId, onClose }: { song: Song | null; tenantId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState(() => song ? {
    title: song.title, artist: song.artist ?? "", key: song.key ?? "", bpm: song.bpm?.toString() ?? song.tempo?.toString() ?? "",
    time_signature: song.time_signature ?? "", tags: (song.tags ?? []).join(", "), lyrics: song.lyrics ?? "",
    chords: song.chords ?? "", video_url: song.video_url ?? "",
  } : blankSong);
  const set = (k: keyof typeof blankSong) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: async () => {
      const bpm = f.bpm.trim() ? Number.parseInt(f.bpm, 10) : null;
      if (bpm !== null && (!Number.isFinite(bpm) || bpm <= 0 || bpm > 400)) throw new Error("Tempo must be a number of beats per minute (1–400).");
      const row = {
        title: f.title.trim(), artist: f.artist.trim() || null, key: f.key.trim() || null, bpm, tempo: bpm,
        time_signature: f.time_signature.trim() || null,
        tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean),
        lyrics: f.lyrics.trim() || null, chords: f.chords.trim() || null, video_url: f.video_url.trim() || null,
        updated_at: new Date().toISOString(),
      };
      const { error } = song
        ? await supabase.from("songs").update(row).eq("id", song.id)
        : await supabase.from("songs").insert({ ...row, tenant_id: tenantId });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["songs", tenantId] }); toast.success(song ? "Song updated" : "Song added"); onClose(); },
    onError: (err) => toast.error(toUserFacingError(err, "Could not save the song")),
  });
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{song ? `Edit ${song.title}` : "Add song"}</DialogTitle>
          <DialogDescription>Songs are shared by everyone who plans services in your church.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Label htmlFor="song-title">Title</Label><Input id="song-title" className="mt-1.5" value={f.title} onChange={set("title")} maxLength={200} /></div>
          <div><Label htmlFor="song-artist">Artist / writer</Label><Input id="song-artist" className="mt-1.5" value={f.artist} onChange={set("artist")} /></div>
          <div><Label htmlFor="song-key">Key</Label><Input id="song-key" className="mt-1.5" value={f.key} onChange={set("key")} placeholder="e.g. G" maxLength={12} /></div>
          <div><Label htmlFor="song-bpm">Tempo (BPM)</Label><Input id="song-bpm" className="mt-1.5" inputMode="numeric" value={f.bpm} onChange={set("bpm")} /></div>
          <div><Label htmlFor="song-ts">Time signature</Label><Input id="song-ts" className="mt-1.5" value={f.time_signature} onChange={set("time_signature")} placeholder="e.g. 4/4" maxLength={8} /></div>
          <div className="sm:col-span-2"><Label htmlFor="song-tags">Categories / tags (comma separated)</Label><Input id="song-tags" className="mt-1.5" value={f.tags} onChange={set("tags")} placeholder="worship, opening" /></div>
          <div className="sm:col-span-2"><Label htmlFor="song-video">Video link (optional)</Label><Input id="song-video" className="mt-1.5" value={f.video_url} onChange={set("video_url")} placeholder="https://" /></div>
          <div className="sm:col-span-2"><Label htmlFor="song-lyrics">Lyrics</Label><Textarea id="song-lyrics" className="mt-1.5 font-mono text-sm" rows={8} value={f.lyrics} onChange={set("lyrics")} /></div>
          <div className="sm:col-span-2"><Label htmlFor="song-chords">Chords</Label><Textarea id="song-chords" className="mt-1.5 font-mono text-sm" rows={4} value={f.chords} onChange={set("chords")} /></div>
        </div>
        <div className="flex gap-3 pt-2">
          <Button variant="outline" className="flex-1" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button className="flex-1" onClick={() => save.mutate()} disabled={!f.title.trim() || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{song ? "Save changes" : "Add song"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SongDetail({ song, readOnly, onEdit, onDelete, onClose }: { song: Song; readOnly: boolean; onEdit: () => void; onDelete: () => void; onClose: () => void }) {
  const facts: Array<[string, string | null]> = [
    ["Artist", song.artist], ["Key", song.key], ["Tempo", song.bpm ?? song.tempo ? `${song.bpm ?? song.tempo} BPM` : null],
    ["Time signature", song.time_signature],
  ];
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="song-detail">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Music className="h-5 w-5 text-orange-500" />{song.title}</DialogTitle>
          <DialogDescription>{song.artist || "Song details"}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          {facts.filter(([, v]) => v).map(([k, v]) => (<div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>))}
        </dl>
        {!!song.tags?.length && <div className="flex flex-wrap gap-1.5">{song.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div>}
        {song.video_url && /^https?:\/\//i.test(song.video_url) && (
          <a href={song.video_url} target="_blank" rel="noopener noreferrer" className="text-sm text-orange-600 underline">Open video</a>
        )}
        <div>
          <h3 className="text-sm font-semibold mb-1.5">Lyrics</h3>
          {song.lyrics ? <pre className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm font-sans">{song.lyrics}</pre> : <p className="text-sm text-muted-foreground">No lyrics added.</p>}
        </div>
        {song.chords && (<div><h3 className="text-sm font-semibold mb-1.5">Chords</h3><pre className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">{song.chords}</pre></div>)}
        {!readOnly && (
          <div className="flex gap-3 pt-2">
            <Button variant="outline" className="flex-1 text-destructive" onClick={onDelete}><Trash2 className="mr-2 h-4 w-4" />Delete</Button>
            <Button className="flex-1" onClick={onEdit}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SongsTab({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const { data: songs = [], isLoading } = useSongs(tenantId);
  const [q, setQ] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<Song | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Song | null>(null);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? songs.filter((x) => [x.title, x.artist, x.key, ...(x.tags ?? [])].some((v) => (v ?? "").toLowerCase().includes(s))) : songs;
  }, [songs, q]);
  const open = songs.find((s) => s.id === openId) ?? null;
  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("songs").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["songs", tenantId] }); qc.invalidateQueries({ queryKey: ["set-list-items"] }); setDeleting(null); setOpenId(null); toast.success("Song deleted"); },
    onError: (err) => toast.error(toUserFacingError(err, "Could not delete the song (it may be in a set list)")),
  });
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search songs" className="pl-9" placeholder="Search by title, artist, key or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex rounded-lg border overflow-hidden">
          <Button variant={view === "grid" ? "default" : "ghost"} size="icon" className="rounded-none" aria-label="Grid view" onClick={() => setView("grid")}><LayoutGrid className="h-4 w-4" /></Button>
          <Button variant={view === "list" ? "default" : "ghost"} size="icon" className="rounded-none" aria-label="List view" onClick={() => setView("list")}><List className="h-4 w-4" /></Button>
        </div>
        {!readOnly && <Button onClick={() => setForm(null)}><Plus className="mr-2 h-4 w-4" />Add Song</Button>}
      </div>
      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center py-16 gap-2 text-center"><Music className="h-12 w-12 text-muted-foreground/30" /><p className="text-sm text-muted-foreground">{songs.length ? "No songs match your search." : "No songs yet."}</p></div>
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((s) => (
            <button key={s.id} type="button" data-testid="song-card" onClick={() => setOpenId(s.id)}
              className="text-left rounded-xl border bg-card p-4 hover:shadow-md hover:border-orange-300 transition">
              <p className="font-semibold truncate">{s.title}</p>
              <p className="text-sm text-muted-foreground truncate">{s.artist || "Unknown artist"}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {s.key && <Badge variant="outline">Key {s.key}</Badge>}
                {(s.bpm ?? s.tempo) && <Badge variant="outline">{s.bpm ?? s.tempo} BPM</Badge>}
                {(s.tags ?? []).slice(0, 2).map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border divide-y">
          {shown.map((s) => (
            <button key={s.id} type="button" data-testid="song-row" onClick={() => setOpenId(s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
              <Music className="h-4 w-4 text-orange-500 shrink-0" />
              <span className="flex-1 min-w-0"><span className="font-medium">{s.title}</span><span className="text-sm text-muted-foreground"> · {s.artist || "Unknown artist"}</span></span>
              {s.key && <Badge variant="outline">{s.key}</Badge>}
            </button>
          ))}
        </div>
      )}
      {open && form === undefined && (
        <SongDetail song={open} readOnly={readOnly} onClose={() => setOpenId(null)} onEdit={() => setForm(open)} onDelete={() => setDeleting(open)} />
      )}
      {form !== undefined && <SongForm song={form} tenantId={tenantId} onClose={() => setForm(undefined)} />}
      <AlertDialog open={!!deleting} onOpenChange={(v) => { if (!v) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>The song is removed from the library and from any set list that uses it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={() => deleting && del.mutate(deleting.id)}>Delete song</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SetListForm({ setList, tenantId, userId, onClose, onCreated }: {
  setList: SetList | null; tenantId: string; userId: string | null; onClose: () => void; onCreated: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(setList?.name ?? "");
  const [date, setDate] = useState(setList?.service_date ?? "");
  const [notes, setNotes] = useState(setList?.notes ?? "");
  const save = useMutation({
    mutationFn: async () => {
      const row = { name: name.trim(), service_date: date || null, notes: notes.trim() || null };
      if (setList) {
        const { error } = await supabase.from("set_lists").update(row).eq("id", setList.id);
        if (error) throw error;
        return setList.id;
      }
      const { data, error } = await supabase.from("set_lists").insert({ ...row, tenant_id: tenantId, created_by: userId }).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: (id) => {
      qc.invalidateQueries({ queryKey: ["set-lists", tenantId] });
      toast.success(setList ? "Set list updated" : "Set list created");
      onClose();
      if (!setList) onCreated(id);
    },
    onError: (err) => toast.error(toUserFacingError(err, "Could not save the set list")),
  });
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{setList ? "Edit set list" : "New set list"}</DialogTitle>
          <DialogDescription>After saving, add songs from the library and put them in order.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div><Label htmlFor="setlist-name">Name</Label><Input id="setlist-name" className="mt-1.5" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sunday 1st service" maxLength={120} /></div>
          <div><Label htmlFor="setlist-date">Service date</Label><Input id="setlist-date" type="date" className="mt-1.5" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><Label htmlFor="setlist-notes">Notes</Label><Textarea id="setlist-notes" className="mt-1.5 resize-none" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <div className="flex gap-3 pt-2">
          <Button variant="outline" className="flex-1" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button className="flex-1" onClick={() => save.mutate()} disabled={!name.trim() || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{setList ? "Save" : "Create set list"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SetListEditor({ setList, tenantId, readOnly, onBack, onEdit, onDelete }: {
  setList: SetList; tenantId: string; readOnly: boolean; onBack: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const qc = useQueryClient();
  const { data: songs = [] } = useSongs(tenantId);
  const byId = useMemo(() => new Map(songs.map((s) => [s.id, s])), [songs]);
  const { data: saved = [], isLoading } = useQuery({
    queryKey: ["set-list-items", setList.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("set_list_songs").select("id, song_id, position, key_override").eq("set_list_id", setList.id).order("position");
      if (error) throw error;
      return (data ?? []) as SetListItem[];
    },
  });
  const [draft, setDraft] = useState<SetListItem[] | null>(null);
  const items = draft ?? saved;
  const [picking, setPicking] = useState(false);
  const [pickQ, setPickQ] = useState("");
  const dirty = draft !== null;

  const move = (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= items.length) return;
    const next = [...items]; [next[i], next[j]] = [next[j], next[i]]; setDraft(next);
  };
  const save = useMutation({
    mutationFn: async () => {
      // One transaction on the server (save_set_list_order): a failed save changes nothing.
      const { error } = await supabase.rpc("save_set_list_order" as never, {
        p_set_list_id: setList.id, p_song_ids: items.map((it) => it.song_id), p_keys: items.map((it) => it.key_override ?? ""),
      } as never);
      if (error) throw error;
    },
    onSuccess: () => { setDraft(null); qc.invalidateQueries({ queryKey: ["set-list-items", setList.id] }); qc.invalidateQueries({ queryKey: ["set-lists", tenantId] }); toast.success("Set list saved"); },
    onError: (err) => toast.error(toUserFacingError(err, "Could not save the set list")),
  });
  const pickable = songs.filter((s) => !items.some((it) => it.song_id === s.id) && (!pickQ.trim() || `${s.title} ${s.artist ?? ""}`.toLowerCase().includes(pickQ.trim().toLowerCase())));

  return (
    <div data-testid="setlist-editor">
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <Button variant="outline" size="icon" aria-label="Back to set lists" onClick={onBack}><ArrowLeft className="h-4 w-4" /></Button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-semibold truncate">{setList.name}</h2>
          <p className="text-xs text-muted-foreground">{setList.service_date ? new Date(`${setList.service_date}T00:00:00`).toLocaleDateString() : "No date"} · {items.length} song{items.length === 1 ? "" : "s"}{dirty ? " · unsaved changes" : ""}</p>
        </div>
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onEdit}><Pencil className="mr-2 h-4 w-4" />Details</Button>
            <Button variant="outline" className="text-destructive" onClick={onDelete}><Trash2 className="mr-2 h-4 w-4" />Delete</Button>
            <Button variant="outline" onClick={() => setPicking(true)}><Plus className="mr-2 h-4 w-4" />Add songs</Button>
            <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save order</Button>
          </div>
        )}
      </div>
      {setList.notes && <p className="text-sm text-muted-foreground mb-4">{setList.notes}</p>}
      {isLoading ? <Skeleton className="h-40 rounded-xl" /> : items.length === 0 ? (
        <div className="flex flex-col items-center py-16 gap-2 text-center"><ListMusic className="h-12 w-12 text-muted-foreground/30" /><p className="text-sm text-muted-foreground">No songs yet. Use "Add songs" to pick from the library.</p></div>
      ) : (
        <ol className="rounded-xl border divide-y">
          {items.map((it, i) => {
            const s = byId.get(it.song_id);
            return (
              <li key={`${it.song_id}-${i}`} className="flex items-center gap-3 px-4 py-3" data-testid="setlist-item">
                <span className="w-6 text-sm text-muted-foreground">{i + 1}</span>
                <span className="flex-1 min-w-0"><span className="font-medium">{s?.title ?? "Removed song"}</span>{s?.artist && <span className="text-sm text-muted-foreground"> · {s.artist}</span>}</span>
                {(it.key_override || s?.key) && <Badge variant="outline">{it.key_override || s?.key}</Badge>}
                {!readOnly && (
                  <span className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Move ${s?.title ?? "song"} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Move ${s?.title ?? "song"} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove ${s?.title ?? "song"}`} onClick={() => setDraft(items.filter((_, k) => k !== i))}><X className="h-4 w-4" /></Button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {picking && (
        <Dialog open onOpenChange={(v) => { if (!v) setPicking(false); }}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Add songs to {setList.name}</DialogTitle>
              <DialogDescription>Pick songs from your library. They are added at the end; save to keep them.</DialogDescription>
            </DialogHeader>
            <Input aria-label="Search the library" placeholder="Search the library" value={pickQ} onChange={(e) => setPickQ(e.target.value)} />
            <div className="max-h-[50vh] overflow-y-auto rounded-lg border divide-y">
              {pickable.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No more songs to add.</p> : pickable.map((s) => (
                <button key={s.id} type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50"
                  onClick={() => setDraft([...items, { song_id: s.id, position: items.length + 1, key_override: null }])}>
                  <Plus className="h-4 w-4 text-orange-500" /><span className="flex-1 min-w-0 truncate">{s.title}{s.artist ? ` · ${s.artist}` : ""}</span>
                </button>
              ))}
            </div>
            <Button onClick={() => setPicking(false)}>Done</Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function SetListsTab({ tenantId, userId, readOnly }: { tenantId: string; userId: string | null; readOnly: boolean }) {
  const qc = useQueryClient();
  const { data: lists = [], isLoading } = useQuery({
    queryKey: ["set-lists", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from("set_lists").select("id, tenant_id, name, service_date, notes, created_at, set_list_songs(count)")
        .eq("tenant_id", tenantId).order("service_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Array<SetList & { set_list_songs: Array<{ count: number }> }>;
    },
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<SetList | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<SetList | null>(null);
  const del = useMutation({
    mutationFn: async (id: string) => {
      // Its songs go with it (set_list_songs: ON DELETE CASCADE); the library is untouched.
      const { error } = await supabase.from("set_lists").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["set-lists", tenantId] }); setDeleting(null); setOpenId(null); toast.success("Set list deleted"); },
    onError: (err) => toast.error(toUserFacingError(err, "Could not delete the set list")),
  });
  const open = lists.find((l) => l.id === openId);
  const dialogs = (
    <>
      {form !== undefined && <SetListForm setList={form} tenantId={tenantId} userId={userId} onClose={() => setForm(undefined)} onCreated={setOpenId} />}
      <AlertDialog open={!!deleting} onOpenChange={(v) => { if (!v) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the set list "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>The songs stay in the library.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={() => deleting && del.mutate(deleting.id)}>Delete set list</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  if (open) {
    return (<>
      <SetListEditor setList={open} tenantId={tenantId} readOnly={readOnly} onBack={() => setOpenId(null)} onEdit={() => setForm(open)} onDelete={() => setDeleting(open)} />
      {dialogs}
    </>);
  }
  return (
    <div>
      {!readOnly && <div className="flex justify-end mb-4"><Button onClick={() => setForm(null)}><Plus className="mr-2 h-4 w-4" />New Setlist</Button></div>}
      {isLoading ? <Skeleton className="h-40 rounded-xl" /> : lists.length === 0 ? (
        <div className="flex flex-col items-center py-16 gap-2 text-center"><ListMusic className="h-12 w-12 text-muted-foreground/30" /><p className="text-sm text-muted-foreground">No set lists yet.</p></div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {lists.map((l) => (
            <button key={l.id} type="button" data-testid="setlist-card" onClick={() => setOpenId(l.id)} className="text-left rounded-xl border bg-card p-4 hover:shadow-md hover:border-orange-300 transition">
              <p className="font-semibold truncate">{l.name}</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />{l.service_date ? new Date(`${l.service_date}T00:00:00`).toLocaleDateString() : "No date"}</p>
              <p className="mt-1 text-xs text-muted-foreground">{l.set_list_songs?.[0]?.count ?? 0} songs</p>
            </button>
          ))}
        </div>
      )}
      {dialogs}
    </div>
  );
}

export default function SongLibraryPage() {
  const church = useChurch();
  const { isReadOnly } = usePermissions();
  const readOnly = isReadOnly("media_management");
  if (!church.tenantId) return null;
  return (
    <>
      <Helmet><title>Song Library — Vestry</title></Helmet>
      <PageHeader title="Song Library" subtitle="Your church's songs and the set lists for each service" />
      {readOnly && <div className="mb-4"><ReadOnlyBanner permission="media_management" /></div>}
      <Tabs defaultValue="songs">
        <TabsList className="mb-5">
          <TabsTrigger value="songs"><Music className="mr-2 h-4 w-4" />Songs</TabsTrigger>
          <TabsTrigger value="setlists"><ListMusic className="mr-2 h-4 w-4" />Setlists</TabsTrigger>
        </TabsList>
        <TabsContent value="songs"><SongsTab tenantId={church.tenantId} readOnly={readOnly} /></TabsContent>
        <TabsContent value="setlists"><SetListsTab tenantId={church.tenantId} userId={church.userId} readOnly={readOnly} /></TabsContent>
      </Tabs>
    </>
  );
}
