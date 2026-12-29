/**
 * Passcode-gated family contribution helper (`GET /contribute`).
 *
 * Protected by `_middleware.ts` (NOT listed in OPEN_API_PATHS), so
 * unauthenticated requests receive the HTTP 401 passcode gate page.
 *
 * Zero R2/KV, zero hardcoded email addresses:
 * - If `env.CONTRIBUTE_EMAIL` is set, responds with 302 -> `mailto:` with
 *   sanitized, length-capped `subject` and `body`.
 * - Otherwise, renders a warm editorial HTML fallback inviting the relative
 *   to reply to the family member who shared their invitation.
 */

import type { PagesContext } from "../types";

const FALLBACK_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'";

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function sanitizeSubject(raw: string | null): string {
  const cleaned = (raw ?? "Family archive note")
    .replace(/[\r\n\u0000-\u001f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return (cleaned || "Family archive note").slice(0, 160);
}

function sanitizeBody(raw: string | null): string {
  const cleaned = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, "")
    .trim();
  return cleaned.slice(0, 1200);
}

function isValidEmail(addr: string): boolean {
  return /^[^\s@<>?,;:\r\n]+@[^\s@<>?,;:\r\n]+\.[^\s@<>?,;:\r\n]+$/.test(addr);
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const subject = sanitizeSubject(url.searchParams.get("subject"));
  const body = sanitizeBody(url.searchParams.get("body"));
  const rawEmail = (env.CONTRIBUTE_EMAIL ?? "").trim();

  if (rawEmail && isValidEmail(rawEmail)) {
    const query = new URLSearchParams();
    query.set("subject", subject);
    if (body) query.set("body", body);
    const mailto = `mailto:${rawEmail}?${query.toString().replace(/\+/g, "%20")}`;
    return new Response(null, {
      status: 302,
      headers: {
        Location: mailto,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  const contextHtml = body
    ? `<pre class="note-box">${escapeHtml(body)}</pre>`
    : `<p class="hint">Include the person's name, any dates or places you remember, and feel free to attach scans or family photographs.</p>`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Share a photo, story, or correction</title>
<link rel="icon" href="/favicon.svg">
<style>
:root{color-scheme:light dark;--paper:#f6f4ee;--ink:#14130f;--muted:#6f6a5e;--rule:#d9d4c7;--accent:#1f5a43;--surface:#ffffff}
@media (prefers-color-scheme:dark){:root{--paper:#0f100e;--ink:#eceadf;--muted:#98937f;--rule:#2b2c27;--accent:#8fd0ae;--surface:#161714}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:2rem 1.5rem;background:var(--paper);color:var(--ink);font:400 1rem/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:30rem}
.rule{height:1px;background:var(--ink);margin-bottom:1.1rem}
.eyebrow{margin-bottom:2rem;display:flex;justify-content:space-between;font:500 .6875rem/1 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
h1{margin:0 0 .9rem;font:400 clamp(1.75rem,6vw,2.25rem)/1.12 "Iowan Old Style","Palatino Linotype",Palatino,ui-serif,Georgia,serif;letter-spacing:-.015em}
p{margin:0 0 1rem;color:var(--muted)}
.subject{margin:1.25rem 0 .6rem;font:500 .8125rem/1.4 ui-monospace,"SF Mono",Menlo,Consolas,monospace;color:var(--ink)}
.note-box{margin:0 0 1.25rem;padding:1rem;border:1px solid var(--rule);border-radius:6px;background:var(--surface);color:var(--ink);white-space:pre-wrap;word-break:break-word;font:.875rem/1.5 ui-sans-serif,system-ui,sans-serif}
.hint{padding:.85rem 1rem;border-left:2px solid var(--rule);background:var(--surface);font-size:.9375rem}
.back{display:inline-flex;align-items:center;gap:.4rem;margin-top:.75rem;padding:.55rem .95rem;border:1px solid var(--ink);border-radius:4px;color:var(--ink);text-decoration:none;font-size:.875rem;font-weight:500}
.back:hover{background:var(--ink);color:var(--paper)}
footer{margin-top:2.5rem;padding-top:1rem;border-top:1px solid var(--rule);font-size:.8125rem;color:var(--muted)}
</style>
</head>
<body>
<main>
<div class="rule"></div>
<div class="eyebrow"><span>Found</span><span>Family note</span></div>
<h1>Share a photo, story, or correction.</h1>
<p>Direct email forwarding is not turned on yet for this archive. Please reply directly to the family member who sent your invitation and include the note below—you can attach photos or document scans right in your reply.</p>
<p class="subject">Suggested subject: ${escapeHtml(subject)}</p>
${contextHtml}
<a class="back" href="/">&larr; Back to the archive</a>
<footer>Shared by invitation only. Nothing here is indexed or public.</footer>
</main>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": FALLBACK_CSP,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
