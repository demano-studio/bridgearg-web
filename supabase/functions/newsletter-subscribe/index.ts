// @ts-nocheck
// Supabase Edge Function: newsletter subscribe (honeypot + upsert + Brevo list sync).
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLIENT_URL, BREVO_API_KEY, BREVO_NEWSLETTER_LIST_ID
// Public form → verify_jwt = false in config.toml

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { escapeHtml, notifyAdmins } from "../_shared/notifyAdmins.ts";
import { syncBrevoContactToList } from "../_shared/brevo.ts";

const brevoApiKey = Deno.env.get("BREVO_API_KEY")?.trim();
const brevoNewsletterListId = Deno.env.get("BREVO_NEWSLETTER_LIST_ID")?.trim();

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value.replace(/\/$/, "")).origin;
  } catch (_e) {
    return null;
  }
}

function getAllowedOrigins(): string[] {
  const origins = new Set<string>();
  const configuredOrigins = [Deno.env.get("CLIENT_URL") ?? "", ...(Deno.env.get("CORS_ORIGIN") ?? "").split(",")];

  for (const candidate of configuredOrigins) {
    const normalized = normalizeOrigin(candidate.trim());
    if (normalized) origins.add(normalized);
  }

  return Array.from(origins);
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = getAllowedOrigins();
  const allowOrigin = allowed.includes(origin) ? origin : (allowed[0] ?? "*");
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function withCors(req: Request, headers: Record<string, string> = {}): Record<string, string> {
  return { ...getCorsHeaders(req), ...headers };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  let body: { email?: unknown; source?: unknown; website?: unknown };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  // Honeypot: bots that fill "website" get a fake success without writing.
  if (typeof body.website === "string" && body.website.trim().length > 0) {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return new Response(JSON.stringify({ error: "A valid email is required" }), {
      status: 400,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  const sourceRaw = typeof body.source === "string" ? body.source.trim().toLowerCase() : "";
  const sourceCleaned = sourceRaw.replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  const source = sourceCleaned || "unknown";

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !supabaseServiceRole) {
    return new Response(JSON.stringify({ error: "Server configuration error" }), {
      status: 500,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceRole);

  // Distinguish first-time subscribe from repeat upserts (no Telegram on revisits).
  const { data: existing, error: existingError } = await supabase
    .from("newsletter_subscribers")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (existingError) {
    console.error("newsletter-subscribe existing check error:", existingError);
  }
  const isNew = !existing;

  const { error } = await supabase.rpc("upsert_subscriber", {
    p_email: email,
    p_source: source,
    p_consent: true,
  });

  if (error) {
    console.error("newsletter-subscribe upsert_subscriber error:", error);
    return new Response(JSON.stringify({ error: "Could not subscribe" }), {
      status: 500,
      headers: withCors(req, { "Content-Type": "application/json" }),
    });
  }

  // Best-effort Brevo sync — never fails the signup if Brevo is down/misconfigured.
  const listId = Number(brevoNewsletterListId);
  if (brevoApiKey && Number.isFinite(listId) && listId > 0) {
    const brevoOk = await syncBrevoContactToList({
      email,
      listId,
      apiKey: brevoApiKey,
      attributes: { ORIGEN_BASE: source },
    });
    if (!brevoOk) {
      console.error("newsletter-subscribe: Brevo sync failed (Supabase signup kept)", { email, source });
    }
  } else {
    console.error("newsletter-subscribe: BREVO_API_KEY / BREVO_NEWSLETTER_LIST_ID not configured");
  }

  if (isNew) {
    await notifyAdmins("suscriptores", {
      telegramHtml: `<b>(SUSCRIPTOR)</b>\n${escapeHtml(email)}`,
      title: "Nuevo suscriptor",
      body: email,
      url: "/admin/suscriptores",
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: withCors(req, { "Content-Type": "application/json" }),
  });
});
