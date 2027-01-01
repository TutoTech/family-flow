import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";
import { estAppelServiceRole } from "../_shared/serviceRole.ts";

// Web Push using the web-push library
import webpush from "https://esm.sh/web-push@3.6.7";

Deno.serve(async (req) => {
  // Seul le déclencheur de la base (clé service_role lue dans Vault) peut envoyer un push : avec la clé
  // anonyme, n'importe qui pouvait viser n'importe quel utilisateur.
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!estAppelServiceRole(req.headers.get("Authorization"), serviceRoleKey)) {
    return json({ error: "unauthorized" }, 401);
  }

  try {
    const { user_id, title, body, type, metadata } = await req.json();

    const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    const rawEmail = Deno.env.get("VAPID_EMAIL") || "noreply@stoprepeat.app";
    const vapidEmail = rawEmail.startsWith("mailto:") ? rawEmail : `mailto:${rawEmail}`;

    if (!vapidPublicKey || !vapidPrivateKey) {
      return json({ error: "vapid_not_configured" }, 500);
    }

    webpush.setVapidDetails(vapidEmail, vapidPublicKey, vapidPrivateKey);

    // Get device tokens for the user
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey!);

    const { data: tokens } = await supabase
      .from("device_tokens")
      .select("push_token")
      .eq("user_id", user_id)
      .eq("platform", "web");

    if (!tokens || tokens.length === 0) {
      return json({ sent: 0 });
    }

    const payload = JSON.stringify({ title, body, type, metadata });

    let sent = 0;
    for (const token of tokens) {
      try {
        const subscription = JSON.parse(token.push_token);
        await webpush.sendNotification(subscription, payload);
        sent++;
      } catch (err) {
        console.error("Push failed for token:", err);
        // Remove invalid tokens
        if ((err as any).statusCode === 410 || (err as any).statusCode === 404) {
          await supabase.from("device_tokens").delete().eq("push_token", token.push_token);
        }
      }
    }

    return json({ sent });
  } catch (err) {
    console.error("Send push error:", err);
    return json({ error: "internal_error" }, 500);
  }
});
