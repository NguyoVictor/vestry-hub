// Streaming providers (Finding 16 part 1). Saved per church; used when creating
// streams so the same link is not typed every time. Embedding only: no provider
// secrets are stored or sent to the browser.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Star, Trash2, Tv } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toUserFacingError } from "@/lib/userFacingError";
import { embedUrl, FormProblem, PROVIDERS, streamLinkProblem, type LivestreamConfig, type StreamProvider } from "@/lib/livestream";

export const providersQueryKey = (tenantId: string) => ["livestream-configs", tenantId];

export function useLivestreamProviders(tenantId: string) {
  return useQuery({
    queryKey: providersQueryKey(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase.from("livestream_configs").select("*")
        .eq("tenant_id", tenantId).order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as LivestreamConfig[];
    },
    enabled: !!tenantId,
    staleTime: 60_000,
  });
}

export function EmbedPreview({ src, title }: { src: string | null; title: string }) {
  if (!src) return <div className="flex aspect-video items-center justify-center rounded-lg bg-muted text-sm text-muted-foreground">No preview: check the link.</div>;
  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
      <iframe src={src} title={title} className="absolute inset-0 h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
    </div>
  );
}

function ProviderDialog({ tenantId, editing, onClose }: { tenantId: string; editing: LivestreamConfig | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState<StreamProvider>(editing?.platform_type ?? "youtube");
  const [name, setName] = useState(editing?.name ?? "");
  const [url, setUrl] = useState(editing?.platform_url ?? "");
  const [subscribeUrl, setSubscribeUrl] = useState(editing?.subscribe_url ?? "");
  const [showPreview, setShowPreview] = useState(false);
  const problem = streamLinkProblem(type, url);
  const preview = embedUrl(type, url);

  const save = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new FormProblem("Please give the provider a name.");
      if (problem) throw new FormProblem(problem);
      if (subscribeUrl && !/^https:\/\//.test(subscribeUrl)) throw new FormProblem("The follow link must start with https://");
      const row = {
        name: name.trim(), platform_type: type, platform_url: url.trim(), embed_url: preview,
        subscribe_url: subscribeUrl.trim() || null,
        subscribe_label: subscribeUrl.trim() ? (type === "youtube" ? "Subscribe on YouTube" : type === "facebook" ? "Follow on Facebook" : "Follow us") : null,
        updated_at: new Date().toISOString(),
      };
      const { error } = editing
        ? await supabase.from("livestream_configs").update(row as never).eq("id", editing.id)
        : await supabase.from("livestream_configs").insert({ ...row, tenant_id: tenantId } as never);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: providersQueryKey(tenantId) }); toast.success(editing ? "Provider updated" : "Provider saved"); onClose(); },
    onError: (e: unknown) => toast.error(e instanceof FormProblem ? e.message : toUserFacingError(e, "Could not save the provider")),
  });

  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit provider" : "Add streaming provider"}</DialogTitle>
          <DialogDescription>Streams are shown in the app from their public link. No passwords or access tokens are needed or stored.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="prov-type">Provider</Label>
            <Select value={type} onValueChange={v => { setType(v as StreamProvider); setShowPreview(false); }}>
              <SelectTrigger id="prov-type" aria-label="Provider"><SelectValue /></SelectTrigger>
              <SelectContent>{PROVIDERS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label htmlFor="prov-name">Name</Label><Input id="prov-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Main YouTube channel" maxLength={80} /></div>
          <div>
            <Label htmlFor="prov-url">{type === "jitsi" ? "Meeting link or room name" : "Stream or channel link"}</Label>
            <Input id="prov-url" value={url} onChange={e => { setUrl(e.target.value); setShowPreview(false); }} placeholder={PROVIDERS.find(p => p.value === type)?.hint} />
            {url && problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
          </div>
          <div><Label htmlFor="prov-follow">Follow / subscribe link (optional)</Label><Input id="prov-follow" value={subscribeUrl} onChange={e => setSubscribeUrl(e.target.value)} placeholder="https://…" /></div>
          <Button type="button" variant="outline" size="sm" disabled={!!problem} onClick={() => setShowPreview(true)}>Test link</Button>
          {showPreview && <EmbedPreview src={preview} title="Provider preview" />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save provider"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LivestreamProviders({ tenantId, readOnly }: { tenantId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const { data: providers = [], isLoading } = useLivestreamProviders(tenantId);
  const [editing, setEditing] = useState<LivestreamConfig | null | "new">(null);
  const [deleting, setDeleting] = useState<LivestreamConfig | null>(null);

  const makeDefault = useMutation({
    mutationFn: async (id: string) => {
      const { error: e1 } = await supabase.from("livestream_configs").update({ is_default: false } as never).eq("tenant_id", tenantId).neq("id", id);
      if (e1) throw e1;
      const { error: e2 } = await supabase.from("livestream_configs").update({ is_default: true } as never).eq("id", id);
      if (e2) throw e2;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: providersQueryKey(tenantId) }); toast.success("Default provider set"); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Could not set the default")),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from("livestream_configs").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: providersQueryKey(tenantId) }); toast.success("Provider removed"); setDeleting(null); },
    onError: (e: unknown) => toast.error(toUserFacingError(e, "Could not remove the provider")),
  });

  return (
    <div className="space-y-4" data-testid="livestream-providers">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Streaming providers</h3>
          <p className="text-sm text-muted-foreground">Save your YouTube, Facebook, Jitsi or other stream links once and pick them when you create a stream.</p>
        </div>
        {!readOnly && <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-4 w-4" />Add provider</Button>}
      </div>
      {isLoading ? <Skeleton className="h-20 w-full" /> : providers.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No providers yet.{!readOnly && " Add one to start streaming."}</div>
      ) : (
        <div className="space-y-2">
          {providers.map(p => (
            <div key={p.id} data-testid="provider-row" className="flex items-center gap-3 rounded-lg border p-3">
              <Tv className="h-5 w-5 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-medium">{p.name}</span>
                  <Badge variant="secondary">{PROVIDERS.find(x => x.value === p.platform_type)?.label ?? p.platform_type}</Badge>
                  {p.is_default && <Badge>Default</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground">{p.platform_url}</p>
              </div>
              {!readOnly && (
                <div className="flex gap-1">
                  {!p.is_default && <Button size="icon" variant="ghost" aria-label={`Make ${p.name} the default`} onClick={() => makeDefault.mutate(p.id)}><Star className="h-4 w-4" /></Button>}
                  <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => setDeleting(p)}><Trash2 className="h-4 w-4" /></Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Full API connections (YouTube/Google OAuth, Facebook page tokens, secured Jitsi) are not set up. Streams are embedded from their public links, so the providers' own viewer and recording figures are not available in the app.
      </p>
      {editing && <ProviderDialog tenantId={tenantId} editing={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <AlertDialog open={!!deleting} onOpenChange={v => !v && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Remove this provider?</AlertDialogTitle>
            <AlertDialogDescription>Streams that used "{deleting?.name}" keep their own link.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && remove.mutate(deleting.id)}>Remove provider</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
