// @ts-nocheck
/** Shared Brevo contacts helpers for Edge Functions. */

export type BrevoContactSyncParams = {
  email: string;
  listId: number;
  attributes?: Record<string, string | undefined>;
  apiKey?: string;
};

/**
 * Create/update a Brevo contact and attach to a list.
 * Best-effort: returns false on any failure; never throws.
 */
export async function syncBrevoContactToList(params: BrevoContactSyncParams): Promise<boolean> {
  const apiKey = (params.apiKey ?? Deno.env.get("BREVO_API_KEY") ?? "").trim();
  if (!apiKey) {
    console.error("brevo: BREVO_API_KEY not configured");
    return false;
  }
  if (!Number.isFinite(params.listId) || params.listId <= 0) {
    console.error("brevo: invalid listId", params.listId);
    return false;
  }

  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.attributes ?? {})) {
    if (typeof v === "string" && v.trim()) attributes[k] = v.trim();
  }

  try {
    const res = await fetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        email: params.email.trim().toLowerCase(),
        attributes: Object.keys(attributes).length ? attributes : undefined,
        listIds: [params.listId],
        updateEnabled: true,
      }),
    });
    if (!res.ok) {
      console.error("brevo: contacts error", res.status, await res.text());
      return false;
    }
    return true;
  } catch (e) {
    console.error("brevo: contacts failed", e);
    return false;
  }
}

/** Find a contact list by exact name (case-insensitive). */
export async function findBrevoListByName(
  name: string,
  apiKey = Deno.env.get("BREVO_API_KEY")?.trim() ?? "",
): Promise<{ id: number; name: string; uniqueSubscribers?: number } | null> {
  if (!apiKey) return null;
  const target = name.trim().toLowerCase();
  let offset = 0;
  const limit = 50;
  for (;;) {
    const res = await fetch(
      `https://api.brevo.com/v3/contacts/lists?limit=${limit}&offset=${offset}`,
      {
        headers: { Accept: "application/json", "api-key": apiKey },
      },
    );
    if (!res.ok) {
      console.error("brevo: list lists error", res.status, await res.text());
      return null;
    }
    const payload = await res.json();
    const lists = Array.isArray(payload?.lists) ? payload.lists : [];
    for (const item of lists) {
      if (String(item?.name ?? "").trim().toLowerCase() === target) {
        return {
          id: Number(item.id),
          name: String(item.name),
          uniqueSubscribers: item.uniqueSubscribers != null ? Number(item.uniqueSubscribers) : undefined,
        };
      }
    }
    if (lists.length < limit) break;
    offset += limit;
    if (offset > 500) break;
  }
  return null;
}

/** Create a Brevo list (folderId optional; retries with folderId=1 if needed). */
export async function createBrevoList(
  name: string,
  apiKey = Deno.env.get("BREVO_API_KEY")?.trim() ?? "",
): Promise<{ id: number; name: string } | null> {
  if (!apiKey) {
    console.error("brevo: BREVO_API_KEY not configured");
    return null;
  }

  async function attempt(body: Record<string, unknown>) {
    const res = await fetch("https://api.brevo.com/v3/contacts/lists", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    return { ok: res.ok, status: res.status, parsed };
  }

  let result = await attempt({ name });
  if (!result.ok) {
    result = await attempt({ name, folderId: 1 });
  }
  if (!result.ok) {
    console.error("brevo: create list failed", result.status, result.parsed);
    return null;
  }
  const id = Number(result.parsed.id);
  if (!Number.isFinite(id)) {
    console.error("brevo: create list missing id", result.parsed);
    return null;
  }
  return { id, name };
}

export async function ensureBrevoList(
  name: string,
  apiKey = Deno.env.get("BREVO_API_KEY")?.trim() ?? "",
): Promise<{ id: number; name: string; created: boolean } | null> {
  const existing = await findBrevoListByName(name, apiKey);
  if (existing && Number.isFinite(existing.id)) {
    return { id: existing.id, name: existing.name, created: false };
  }
  const created = await createBrevoList(name, apiKey);
  if (!created) return null;
  return { ...created, created: true };
}

export async function getBrevoListStats(
  listId: number,
  apiKey = Deno.env.get("BREVO_API_KEY")?.trim() ?? "",
): Promise<{ id: number; name?: string; uniqueSubscribers?: number; totalSubscribers?: number } | null> {
  if (!apiKey || !Number.isFinite(listId)) return null;
  const res = await fetch(`https://api.brevo.com/v3/contacts/lists/${listId}`, {
    headers: { Accept: "application/json", "api-key": apiKey },
  });
  if (!res.ok) {
    console.error("brevo: get list error", res.status, await res.text());
    return null;
  }
  const payload = await res.json();
  return {
    id: Number(payload.id),
    name: payload.name != null ? String(payload.name) : undefined,
    uniqueSubscribers: payload.uniqueSubscribers != null ? Number(payload.uniqueSubscribers) : undefined,
    totalSubscribers: payload.totalSubscribers != null ? Number(payload.totalSubscribers) : undefined,
  };
}
