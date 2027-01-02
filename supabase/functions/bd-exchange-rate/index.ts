import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Keeps the AUD → Taka exchange rate used for automatic Taka course prices up to date.
 *
 * Any signed-in person's visit can ask for a refresh; the rate is fetched at most about once a
 * day (older than 20 hours). Admins can force a refresh from Settings. The rate comes from a free,
 * public-domain daily feed, with two backups. It is saved in site_settings:
 *   bd_rate_auto, bd_rate_auto_date  – today's market rate and when it was fetched
 *   bd_rate                          – the rate prices use: the market rate plus any % added,
 *                                      or the admin's fixed rate (left alone in fixed mode)
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const SOURCES: { url: string; read: (d: any) => unknown }[] = [
  { url: "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/aud.min.json", read: d => d?.aud?.bdt },
  { url: "https://latest.currency-api.pages.dev/v1/currencies/aud.min.json", read: d => d?.aud?.bdt },
  { url: "https://open.er-api.com/v6/latest/AUD", read: d => d?.rates?.BDT },
];

async function fetchRate(): Promise<{ rate: number; source: string } | null> {
  for (const s of SOURCES) {
    try {
      const res = await fetch(s.url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const rate = Number(s.read(await res.json()));
      // A sanity range: the rate has been around 60–90 Taka per dollar; anything far off is a bad feed
      if (Number.isFinite(rate) && rate > 20 && rate < 400) return { rate, source: new URL(s.url).host };
    } catch { /* try the next source */ }
  }
  return null;
}

const STALE_MS = 20 * 60 * 60 * 1000;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);

    let force = false;
    try { force = !!(await req.json())?.force; } catch { /* no body */ }
    if (force) {
      const { data: p } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (p?.role !== "admin") return json({ error: "Only admins can refresh the rate now." }, 403);
    }

    const { data: rows } = await admin.from("site_settings").select("key, value")
      .in("key", ["bd_rate_mode", "bd_rate_markup", "bd_rate_auto", "bd_rate_auto_date", "bd_rate"]);
    const s = new Map((rows ?? []).map(r => [r.key as string, (r.value as string | null) ?? ""]));
    const lastDate = Date.parse(s.get("bd_rate_auto_date") || "");
    const current = { rate: Number(s.get("bd_rate")) || null, rate_auto: Number(s.get("bd_rate_auto")) || null, date: s.get("bd_rate_auto_date") || null };

    if (!force && Number.isFinite(lastDate) && Date.now() - lastDate < STALE_MS) return json({ ...current, refreshed: false });

    const got = await fetchRate();
    if (!got) return json({ ...current, refreshed: false, error: "Could not reach the exchange rate service. The last rate is still used." }, force ? 502 : 200);

    const now = new Date().toISOString();
    const rateAuto = Math.round(got.rate * 10000) / 10000;
    const mode = s.get("bd_rate_mode") === "fixed" ? "fixed" : "auto";
    const markup = Math.max(0, Math.min(50, Number(s.get("bd_rate_markup")) || 0));
    const upserts = [
      { key: "bd_rate_auto", value: String(rateAuto), updated_at: now },
      { key: "bd_rate_auto_date", value: now, updated_at: now },
    ];
    let rate = current.rate;
    if (mode === "auto") {
      rate = Math.round(rateAuto * (100 + markup)) / 100;   // 2 decimals; prices use exactly this
      upserts.push({ key: "bd_rate", value: String(rate), updated_at: now });
    }
    const { error } = await admin.from("site_settings").upsert(upserts, { onConflict: "key" });
    if (error) return json({ ...current, refreshed: false, error: "Could not save the rate." }, 500);

    return json({ rate, rate_auto: rateAuto, date: now, source: got.source, refreshed: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Unexpected error" }, 500);
  }
});
