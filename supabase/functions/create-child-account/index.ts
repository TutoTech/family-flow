import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { handleCreateChildAccount } from "./handler.ts";

Deno.serve(avecCors({ contexte: "create-child-account", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) =>
  handleCreateChildAccount(
    req,
    // Client admin (service role) pour créer des utilisateurs et contourner les RLS
    createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
  )
));
