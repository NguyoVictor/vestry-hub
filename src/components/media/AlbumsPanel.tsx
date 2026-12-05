// Church Media → Albums (Finding 13): create, edit and delete albums, and choose which
// images belong to each. Images stay in the library when an album is deleted.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Check, FolderOpen, ImageIcon, Loader2, Pencil, Plus, Star, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toUserFacingError } from "@/lib/userFacingError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type Album = {
  id: string; tenant_id: string; name: string; description: string | null;
  visibility: "members" | "admin"; cover_photo_url: string | null; sort_order: number; created_at: string;
};
type MediaImage = { id: string; title: string | null; file_name: string | null; file_url: string; album_id: string | null };

export const albumsQueryKey = (tenantId: string | null | undefined) => ["media-albums", tenantId];

export function useAlbums(tenantId: string | null | undefined) {
  return useQuery({
    queryKey: albumsQueryKey(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase.from("media_albums").select("*")
        .eq("tenant_id", tenantId!).order("sort_order", { ascending: true }).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Album[];
    },
    enabled: !!tenantId,
    staleTime: 60_000,
  });
}

function AlbumDialog({ album, tenantId, userId, onClose }: { album: Album | null; tenantId: string; userId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(album?.name ?? "");
  const [description, setDescription] = useState(album?.description ?? "");
  const [visibility, setVisibility] = useState<Album["visibility"]>(album?.visibility ?? "members");
  const save = useMutation({
    mutationFn: async () => {
      const row = { name: name.trim(), description: description.trim() || null, visibility, updated_at: new Date().toISOString() };
      const { error } = album
        ? await supabase.from("media_albums").update(row as never).eq("id", album.id)
        : await supabase.from("media_albums").insert({ ...row, tenant_id: tenantId, created_by: userId } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: albumsQueryKey(tenantId) });
      toast.success(album ? "Album updated" : "Album created");
      onClose();
    },
    onError: (err) => toast.error(toUserFacingError(err, "Could not save the album")),
  });
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{album ? "Edit album" : "Create album"}</DialogTitle>
          <DialogDescription>Albums group your church's images. Images stay in the library if the album is deleted.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div><Label htmlFor="album-name">Album name</Label><Input id="album-name" className="mt-1.5" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Easter Sunday 2026" /></div>
          <div><Label htmlFor="album-description">Description (optional)</Label><Textarea id="album-description" className="mt-1.5 resize-none" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          <div>
            <Label>Who can see it</Label>
            <div className="flex gap-2 mt-1.5">
              {(["members", "admin"] as const).map((v) => (
                <button key={v} type="button" onClick={() => setVisibility(v)} aria-pressed={visibility === v}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-colors ${visibility === v ? "bg-orange-500 border-orange-500 text-white" : "border-slate-200 dark:border-slate-700 text-muted-foreground hover:border-orange-400"}`}>
                  {v === "members" ? "Members" : "Staff only"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-3 pt-1">
            <Button variant="outline" className="flex-1" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button className="flex-1" onClick={() => save.mutate()} disabled={!name.trim() || save.isPending}>
              {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{album ? "Save changes" : "Create album"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddImagesDialog({ album, images, onClose }: { album: Album; images: MediaImage[]; onClose: () => void }) {
  const qc = useQueryClient();
  const candidates = images.filter((i) => i.album_id !== album.id);
  const [picked, setPicked] = useState<string[]>([]);
  const add = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("church_media_items").update({ album_id: album.id, updated_at: new Date().toISOString() } as never).in("id", picked);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["church_media_items"] });
      qc.invalidateQueries({ queryKey: ["album-images", album.tenant_id] });
      toast.success(`${picked.length} image${picked.length === 1 ? "" : "s"} added to ${album.name}`);
      onClose();
    },
    onError: (err) => toast.error(toUserFacingError(err, "Could not add the images")),
  });
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add images to {album.name}</DialogTitle>
          <DialogDescription>Choose images from your library. An image belongs to one album at a time.</DialogDescription>
        </DialogHeader>
        {candidates.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No other images in the library. Upload images on the Images tab first.</p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[50vh] overflow-y-auto">
            {candidates.map((img) => {
              const on = picked.includes(img.id);
              return (
                <button key={img.id} type="button" aria-pressed={on} aria-label={`Select ${img.title || img.file_name || "image"}`}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== img.id) : [...p, img.id]))}
                  className={`relative aspect-square rounded-lg overflow-hidden border-2 ${on ? "border-orange-500" : "border-transparent"}`}>
                  <img src={img.file_url} alt={img.title || ""} className="h-full w-full object-cover" />
                  {on && <span className="absolute top-1 right-1 h-5 w-5 rounded-full bg-orange-500 text-white flex items-center justify-center"><Check className="h-3 w-3" /></span>}
                  {img.album_id && <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">in another album</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex gap-3 pt-2">
          <Button variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button className="flex-1" disabled={!picked.length || add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Add {picked.length || ""} image{picked.length === 1 ? "" : "s"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AlbumsPanel({ tenantId, userId, readOnly, createRequest }: {
  tenantId: string; userId: string | null; readOnly: boolean;
  /** Changes when the page's "Create album" button is pressed. */
  createRequest: number;
}) {
  const qc = useQueryClient();
  const { data: albums = [], isLoading } = useAlbums(tenantId);
  const { data: images = [] } = useQuery({
    queryKey: ["album-images", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from("church_media_items").select("id, title, file_name, file_url, album_id")
        .eq("tenant_id", tenantId).eq("media_type", "image").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as MediaImage[];
    },
    staleTime: 30_000,
  });
  const [editing, setEditing] = useState<Album | null | undefined>(undefined); // undefined = closed, null = new
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Album | null>(null);
  const [lastCreate, setLastCreate] = useState(createRequest);
  if (createRequest !== lastCreate) { setLastCreate(createRequest); if (!readOnly) setEditing(null); }

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of images) if (i.album_id) m.set(i.album_id, (m.get(i.album_id) ?? 0) + 1);
    return m;
  }, [images]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["album-images", tenantId] });
    qc.invalidateQueries({ queryKey: ["church_media_items"] });
    qc.invalidateQueries({ queryKey: albumsQueryKey(tenantId) });
  };

  const removeImage = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("church_media_items").update({ album_id: null, updated_at: new Date().toISOString() } as never).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { refresh(); toast.success("Removed from the album"); },
    onError: (err) => toast.error(toUserFacingError(err)),
  });
  const setCover = useMutation({
    mutationFn: async ({ albumId, url }: { albumId: string; url: string }) => {
      const { error } = await supabase.from("media_albums").update({ cover_photo_url: url, updated_at: new Date().toISOString() } as never).eq("id", albumId);
      if (error) throw error;
    },
    onSuccess: () => { refresh(); toast.success("Album cover updated"); },
    onError: (err) => toast.error(toUserFacingError(err)),
  });
  const removeAlbum = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("media_albums").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { refresh(); setDeleting(null); setOpenId(null); toast.success("Album deleted; its images are still in the library"); },
    onError: (err) => toast.error(toUserFacingError(err)),
  });

  const open = albums.find((a) => a.id === openId) ?? null;
  const dialogs = (
    <>
      {editing !== undefined && <AlbumDialog album={editing} tenantId={tenantId} userId={userId} onClose={() => setEditing(undefined)} />}
      {adding && open && <AddImagesDialog album={open} images={images} onClose={() => setAdding(false)} />}
      <AlertDialog open={!!deleting} onOpenChange={(v) => { if (!v) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the album "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>The album is removed. Its images stay in your media library.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={() => deleting && removeAlbum.mutate(deleting.id)}>Delete album</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  if (open) {
    const inAlbum = images.filter((i) => i.album_id === open.id);
    return (
      <div data-testid="album-detail">
        <div className="flex flex-wrap items-center gap-3 mb-5">
          <Button variant="outline" size="icon" aria-label="Back to albums" onClick={() => setOpenId(null)}><ArrowLeft className="h-4 w-4" /></Button>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-lg truncate">{open.name}</h2>
            <p className="text-xs text-muted-foreground">{inAlbum.length} image{inAlbum.length === 1 ? "" : "s"} · {open.visibility === "members" ? "Members can see it" : "Staff only"}</p>
          </div>
          {!readOnly && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEditing(open)}><Pencil className="mr-2 h-4 w-4" />Edit</Button>
              <Button variant="outline" className="text-destructive" onClick={() => setDeleting(open)}><Trash2 className="mr-2 h-4 w-4" />Delete</Button>
              <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" />Add images</Button>
            </div>
          )}
        </div>
        {open.description && <p className="text-sm text-muted-foreground mb-4">{open.description}</p>}
        {inAlbum.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2 text-center">
            <ImageIcon className="h-12 w-12 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">No images in this album yet.</p>
          </div>
        ) : (
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
            {inAlbum.map((img) => (
              <div key={img.id} className="group relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700" data-testid="album-image">
                <img src={img.file_url} alt={img.title || ""} className="aspect-square w-full object-cover" />
                {open.cover_photo_url === img.file_url && <span className="absolute top-2 left-2 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">Cover</span>}
                {!readOnly && (
                  <div className="absolute inset-x-0 bottom-0 flex gap-1 bg-black/60 p-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <Button size="sm" variant="secondary" className="h-7 flex-1 text-xs" onClick={() => setCover.mutate({ albumId: open.id, url: img.file_url })}><Star className="mr-1 h-3 w-3" />Cover</Button>
                    <Button size="sm" variant="secondary" className="h-7 flex-1 text-xs" aria-label={`Remove ${img.title || "image"} from album`} onClick={() => removeImage.mutate(img.id)}><X className="mr-1 h-3 w-3" />Remove</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {dialogs}
      </div>
    );
  }

  return (
    <div>
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-48 rounded-xl" />)}</div>
      ) : albums.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
          <FolderOpen className="h-16 w-16 text-muted-foreground/30" />
          <h3 className="font-semibold text-lg">No albums yet</h3>
          <p className="text-sm text-muted-foreground">Create albums to organise your images into collections.</p>
          {!readOnly && <Button onClick={() => setEditing(null)}><Plus className="mr-2 h-4 w-4" />Create Album</Button>}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {albums.map((album) => (
            <button key={album.id} type="button" onClick={() => setOpenId(album.id)} data-testid="album-card"
              className="text-left rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shadow-sm hover:shadow-md transition-shadow">
              <div className="aspect-video bg-slate-100 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
                {album.cover_photo_url ? <img src={album.cover_photo_url} alt="" className="h-full w-full object-cover" /> : <FolderOpen className="h-12 w-12 text-slate-300" />}
              </div>
              <div className="p-4">
                <p className="font-semibold text-sm">{album.name}</p>
                <p className="text-xs text-muted-foreground mt-1">{counts.get(album.id) ?? 0} image{(counts.get(album.id) ?? 0) === 1 ? "" : "s"} · {album.visibility === "members" ? "Members" : "Staff only"}</p>
                {album.description && <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{album.description}</p>}
              </div>
            </button>
          ))}
        </div>
      )}
      {dialogs}
    </div>
  );
}
