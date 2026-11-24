// @ts-nocheck
// Public soft-capture for Acquire email modal (pre-Continue).
// Upserts purchase_verifications with status 'lead'. verify_jwt = false.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const RATE_LIMIT_MS = 5_000;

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

  origins.add("https://www.bridgearg.net");
  origins.add("https://bridgearg.net");

  return Array.from(origins);
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = getAllowedOrigins();
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const allowOrigin = allowed.includes(origin) || local ? origin || "*" : (allowed[0] ?? "*");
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

function json(req: Request, status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: withCors(req, { "Content-Type": "application/json" }),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return json(req, 405, { error: "Method not allowed" });
  }

  let body: { artworkId?: number; email?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { error: "Invalid JSON body" });
  }

  const artworkId = body.artworkId;
  if (typeof artworkId !== "number" || artworkId < 1) {
    return json(req, 400, { error: "artworkId required (number >= 1)" });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(req, 400, { error: "A valid email is required" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !supabaseServiceRole) {
    return json(req, 500, { error: "Server configuration error" });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceRole);

  const { data: artwork, error: artworkError } = await supabase
    .from("artworks")
    .select("id, status, deleted_at")
    .eq("id", artworkId)
    .is("deleted_at", null)
    .maybeSingle();

  if (artworkError || !artwork) {
    return json(req, 404, { error: "Artwork not found" });
  }

  const { data: existingRows, error: findError } = await supabase
    .from("purchase_verifications")
    .select("id, status, updated_at, created_at")
    .eq("artwork_id", artworkId)
    .ilike("buyer_email", email)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1);

  if (findError) {
    console.error("checkout-lead find error:", findError);
    return json(req, 500, { error: "Failed to save lead" });
  }

  const existing = existingRows?.[0] as
    | { id: string; status: string; updated_at: string | null; created_at: string }
    | undefined;

  if (existing) {
    const touchAt = existing.updated_at || existing.created_at;
    const ageMs = Date.now() - new Date(touchAt).getTime();
    if (Number.isFinite(ageMs) && ageMs < RATE_LIMIT_MS) {
      return json(req, 200, { ok: true, id: existing.id, status: existing.status, rateLimited: true });
    }

    // Never downgrade pending/approved/etc. Only refresh lead rows.
    if (existing.status === "lead") {
      const { error: updateError } = await supabase
        .from("purchase_verifications")
        .update({ status: "lead", buyer_email: email })
        .eq("id", existing.id);

      if (updateError) {
        console.error("checkout-lead update error:", updateError);
        return json(req, 500, { error: "Failed to save lead" });
      }
    }

    return json(req, 200, { ok: true, id: existing.id, status: existing.status });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("purchase_verifications")
    .insert({ artwork_id: artworkId, status: "lead", buyer_email: email })
    .select("id, status")
    .single();

  if (insertError || !inserted?.id) {
    console.error("checkout-lead insert error:", insertError);
    return json(req, 500, { error: "Failed to save lead" });
  }

  return json(req, 200, { ok: true, id: inserted.id, status: inserted.status ?? "lead" });
});
