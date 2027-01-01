import { avecCors, json } from "../_shared/http.ts";

Deno.serve(avecCors({ contexte: "push-vapid-key", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, () => {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  if (!publicKey) return json({ error: "vapid_not_configured" }, 500);
  return json({ publicKey });
}));
