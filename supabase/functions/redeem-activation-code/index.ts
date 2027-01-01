import { createClient } from "npm:@supabase/supabase-js@2";
import { avecCors } from "../_shared/http.ts";
import { handleRedeem } from "./handler.ts";

Deno.serve(avecCors({ contexte: "redeem-activation-code", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) => {
  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  );

  return handleRedeem(req, {
    getUser: async (token) => {
      const { data } = await supabaseClient.auth.getUser(token);
      return data.user ? { id: data.user.id } : null;
    },
    isParent: async (userId) => {
      const { data } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .eq("role", "parent")
        .maybeSingle();
      return data?.role === "parent";
    },
    redeem: (code, userId) =>
      supabaseAdmin.rpc("redeem_activation_code", { _code: code, _user_id: userId }),
  });
}));
