// @ts-nocheck
// One-shot admin helper: ensure Brevo "Newsletter Subscribers" list + optional backfill.
// Secrets: BREVO_API_KEY, BREVO_NEWSLETTER_LIST_ID (optional until set), SUPABASE_*
// Actions (JSON body.action):
//   ensure_list — create/find list, return { listId, created }
//   backfill    — sync all newsletter_subscribers into BREVO_NEWSLETTER_LIST_ID
//   stats       — compare Supabase count vs Brevo list count
// Auth: authorizeAdminRequest (suscriptores edit) OR owner / ADMIN_EMAILS

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authorizeAdminRequest } from "../_shared/adminAuth.ts";
import {
  ensureBrevoList,
  getBrevoListStats,
  syncBrevoContactToList,
} from "../_shared/brevo.ts";

const LIST_NAME = "Newsletter Subscribers";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  // Allow admin JWT *or* any JWT with role=service_role (one-shot CLI / agent ops).
  const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization") ?? "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  let isServiceRole = false;
  if (bearer) {
    try {
      const payloadPart = bearer.split(".")[1];
      if (payloadPart) {
        const jsonPayload = atob(payloadPart.replace(/-/g, "+").replace(/_/g, "/"));
        const claims = JSON.parse(jsonPayload);
        isServiceRole = claims?.role === "service_role";
      }
    } catch (_e) {
      isServiceRole = false;
    }
  }
  // Exact match fallback (covers non-JWT secret keys if ever used as bearer).
  const serviceRoleEnv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  if (!isServiceRole && serviceRoleEnv && bearer === serviceRoleEnv) {
    isServiceRole = true;
  }

  if (!isServiceRole) {
    const auth = await authorizeAdminRequest(req, {
      requiredPermission: { section: "suscriptores", mode: "edit" },
    });
    if (!auth.ok) {
      return json(auth.status, { error: auth.error });
    }
  }

  let body: { action?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = typeof body.action === "string" ? body.action.trim() : "ensure_list";

  const brevoApiKey = Deno.env.get("BREVO_API_KEY")?.trim();
  if (!brevoApiKey) {
    return json(500, { error: "BREVO_API_KEY not configured" });
  }

  if (action === "ensure_list") {
    const ensured = await ensureBrevoList(LIST_NAME, brevoApiKey);
    if (!ensured) {
      return json(502, { error: "Could not create or find Brevo list" });
    }
    return json(200, {
      ok: true,
      listId: ensured.id,
      name: ensured.name,
      created: ensured.created,
      hint: ensured.created
        ? `Set secret: supabase secrets set BREVO_NEWSLETTER_LIST_ID=${ensured.id}`
        : `List already exists. Ensure secret BREVO_NEWSLETTER_LIST_ID=${ensured.id}`,
    });
  }

  const listIdRaw = Deno.env.get("BREVO_NEWSLETTER_LIST_ID")?.trim();
  const listId = Number(listIdRaw);
  if (!Number.isFinite(listId) || listId <= 0) {
    return json(500, {
      error: "BREVO_NEWSLETTER_LIST_ID not configured",
      hint: 'Call action "ensure_list" first, then set the secret and redeploy.',
    });
  }

  if (action === "stats") {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      return json(500, { error: "Supabase env missing" });
    }
    const supabase = createClient(supabaseUrl, serviceKey);
    const { count, error } = await supabase
      .from("newsletter_subscribers")
      .select("id", { count: "exact", head: true });
    if (error) {
      return json(500, { error: error.message });
    }
    const brevo = await getBrevoListStats(listId, brevoApiKey);
    return json(200, {
      ok: true,
      listId,
      supabaseCount: count ?? 0,
      brevo,
    });
  }

  if (action === "backfill") {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      return json(500, { error: "Supabase env missing" });
    }
    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: rows, error } = await supabase
      .from("newsletter_subscribers")
      .select("email,source")
      .order("id", { ascending: true });
    if (error) {
      return json(500, { error: error.message });
    }

    let ok = 0;
    let fail = 0;
    const failures: string[] = [];
    for (const row of rows ?? []) {
      const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
      if (!email) {
        fail += 1;
        continue;
      }
      const source = typeof row.source === "string" && row.source.trim() ? row.source.trim() : "unknown";
      const synced = await syncBrevoContactToList({
        email,
        listId,
        apiKey: brevoApiKey,
        attributes: { ORIGEN_BASE: source },
      });
      if (synced) ok += 1;
      else {
        fail += 1;
        if (failures.length < 20) failures.push(email);
      }
    }

    const brevo = await getBrevoListStats(listId, brevoApiKey);
    return json(200, {
      ok: true,
      listId,
      processed: (rows ?? []).length,
      synced: ok,
      failed: fail,
      failures,
      brevo,
    });
  }

  return json(400, { error: `Unknown action: ${action}` });
});
