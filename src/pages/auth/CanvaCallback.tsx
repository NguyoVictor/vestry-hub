import { useEffect } from "react";
import { Loader2 } from "lucide-react";

export default function CanvaCallback() {
useEffect(() => {
  const qs = window.location.search;
  if (!qs) {
    window.location.replace("/graphics-studio?error=missing_params");
    return;
  }
  window.location.replace(
    `https://crjdsxxkspvdwknrmijs.supabase.co/functions/v1/canva-callback${qs}`
  );
}, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900">
      <div className="text-center space-y-4">
        <Loader2 className="h-10 w-10 animate-spin text-indigo-600 mx-auto" />
        <p className="text-muted-foreground">Connecting your Canva account…</p>
        <p className="text-xs text-muted-foreground">This should only take a moment</p>
      </div>
    </div>
  );
}
