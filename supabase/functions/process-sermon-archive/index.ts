import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, requireSignedIn, type AiRequest } from "../_shared/ai.ts";

// ── Text extraction ───────────────────────────────────────────────────────────

async function extractText(fileUrl: string, mimeType: string, fileName: string): Promise<string> {
  const res = await fetch(fileUrl);
  if (!res.ok) throw new Error(`Failed to fetch file: ${res.status}`);

  const ext = fileName.split(".").pop()?.toLowerCase() || "";

  // Plain text formats — read directly
  if (
    mimeType.includes("text/plain") ||
    mimeType.includes("text/markdown") ||
    ext === "txt" || ext === "md"
  ) {
    return await res.text();
  }

  // RTF — strip RTF control words, extract readable text
  if (mimeType.includes("rtf") || ext === "rtf") {
    const raw = await res.text();
    // Strip RTF control sequences and extract plain text
    const stripped = raw
      .replace(/\{\\[^}]*\}/g, "")          // remove groups like {\fonttbl ...}
      .replace(/\\[a-z]+\d*\s?/g, " ")       // remove control words like \par \b \fs24
      .replace(/[{}\\]/g, " ")               // remove remaining braces and backslashes
      .replace(/\s+/g, " ")
      .trim();
    return stripped;
  }

  // PDF — use Groq to extract/summarize since we can't parse binary in Deno easily
  // We'll send the raw bytes as base64 and ask Groq to extract the text content
  if (mimeType.includes("pdf") || ext === "pdf") {
    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    // Try to extract readable ASCII text from PDF (works for text-based PDFs)
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const raw = decoder.decode(bytes);
    // Extract text between BT (begin text) and ET (end text) markers in PDF
    const textChunks: string[] = [];
    const btEtRegex = /BT([\s\S]*?)ET/g;
    let match;
    while ((match = btEtRegex.exec(raw)) !== null) {
      const block = match[1];
      // Extract strings in parentheses (PDF text objects)
      const strRegex = /\(([^)]+)\)/g;
      let strMatch;
      while ((strMatch = strRegex.exec(block)) !== null) {
        const text = strMatch[1]
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "")
          .replace(/\\t/g, " ")
          .replace(/\\\(/g, "(")
          .replace(/\\\)/g, ")")
          .replace(/\\\\/g, "\\");
        if (text.trim().length > 1) textChunks.push(text);
      }
    }
    const extracted = textChunks.join(" ").replace(/\s+/g, " ").trim();
    if (extracted.length > 100) return extracted;
    // Fallback: return raw printable ASCII if PDF parsing yields little
    return raw.replace(/[^\x20-\x7E\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50000);
  }

  // DOCX — it's a ZIP containing word/document.xml, extract XML text
  if (
    mimeType.includes("wordprocessingml") ||
    mimeType.includes("msword") ||
    ext === "docx" || ext === "doc"
  ) {
    // For DOCX: read as text and extract content between <w:t> tags
    const buffer = await res.arrayBuffer();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const raw = decoder.decode(buffer);
    const textMatches = raw.match(/<w:t[^>]*>([^<]+)<\/w:t>/g) || [];
    const extracted = textMatches
      .map(t => t.replace(/<[^>]+>/g, ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (extracted.length > 50) return extracted;
    // Fallback for older .doc format
    return raw.replace(/[^\x20-\x7E\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50000);
  }

  // Fallback — try reading as text
  return await res.text();
}

// ── Summarise ─────────────────────────────────────────────────────────────────

function summaryPrompt(text: string, title: string): string {
  return `You are analysing a sermon or teaching document to extract key information about a church's doctrine, message tone, and delivery style.

Document Title: "${title}"

Document Content:
${text.slice(0, 8000)}

Please extract and summarise:
1. The main theological themes and doctrines taught
2. The preaching/teaching style and tone
3. Key scripture passages used
4. Recurring phrases or language patterns
5. The church's apparent values and beliefs

Keep the summary concise (300-500 words) and focused on what would help an AI generate sermons in this church's voice.`;
}

// ── Handler ───────────────────────────────────────────────────────────────────
// Before 7 Dec anyone could call this with any archive id (no sign-in) and it ran
// with full rights. Now the caller must be staff of the church that owns the
// archive, and each run counts as one AI request.

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  let archiveId = "";
  try {
    const body = await req.json().catch(() => ({}));
    archiveId = typeof body.archiveId === "string" ? body.archiveId : "";
    if (!archiveId) throw new AiError("archive_required", 400);
    await requireSignedIn(req, service);

    const { data: archive } = await service.from("sermon_archives").select("*").eq("id", archiveId).maybeSingle();
    // Same reply for "missing" and "another church's" so ids cannot be probed.
    if (!archive) throw new AiError("forbidden", 403);
    request = await beginAiRequest(req, service, String(archive.tenant_id), "process-sermon-archive");

    const path = String(archive.storage_path || archive.file_url || "");
    if (!path.startsWith(`${archive.tenant_id}/`)) throw new AiError("forbidden", 403);
    const { data: signed } = await service.storage.from("sermon-archives").createSignedUrl(path, 300);
    if (!signed?.signedUrl) throw new AiError("file_missing", 404, "The archive file could not be found.");

    const ext = String(archive.file_name ?? "").split(".").pop()?.toLowerCase();
    const mime = ext === "pdf" ? "application/pdf"
      : ext === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : "text/plain";
    const rawText = await extractText(signed.signedUrl, mime, archive.file_name || "document.txt");
    if (!rawText || rawText.trim().length < 20) {
      await service.from("sermon_archives").update({ status: "failed", extracted_text: "Could not extract readable text from this file.", updated_at: new Date().toISOString() }).eq("id", archiveId);
      throw new AiError("no_text", 422, "Could not read text from this file. Try a TXT or DOCX file.");
    }

    const summary = await chatCompletion([{ role: "user", content: summaryPrompt(rawText, String(archive.title ?? "")) }], { maxTokens: 1200 });
    const { error: updateErr } = await service
      .from("sermon_archives")
      .update({ extracted_text: summary, status: "processed", updated_at: new Date().toISOString() })
      .eq("id", archiveId);
    if (updateErr) throw updateErr;
    return aiJson({ success: true, summary });
  } catch (err) {
    await failAiRequest(service, request);
    if (request && archiveId && !(err instanceof AiError && err.code === "no_text")) {
      await service.from("sermon_archives").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", archiveId);
    }
    return aiErrorResponse("process-sermon-archive", err);
  }
});
