// Canva sends the person back here after sign-in (12 Dec 2026). The page hands the code
// and the one-time state to canva-callback while signed in, then returns to Graphics Studio.
import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

export default function CanvaCallback() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = params.get("code");
    const state = params.get("state");
    if (params.get("error") || !code || !state) {
      navigate("/graphics-studio?error=oauth_failed", { replace: true });
      return;
    }
    supabase.functions.invoke("canva-callback", { body: { code, state } })
      .then(async ({ data, error }) => {
        if (!error && data?.ok) { navigate("/graphics-studio?connected=true", { replace: true }); return; }
        // An expired or already-used sign-in gets its own message (19 Dec 2026).
        let reason = "";
        try { reason = (await (error as { context?: Response })?.context?.json())?.error ?? ""; } catch { /* no body */ }
        navigate(`/graphics-studio?error=${reason === "invalid_state" ? "expired" : "connect_failed"}`, { replace: true });
      })
      .catch(() => navigate("/graphics-studio?error=connect_failed", { replace: true }));
  }, [params, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900">
      <div className="text-center space-y-4">
        <Loader2 className="h-10 w-10 animate-spin text-indigo-600 mx-auto" />
        <p className="text-muted-foreground">Connecting your Canva account…</p>
      </div>
    </div>
  );
}
