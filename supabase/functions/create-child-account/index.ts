import { createClient } from "@supabase/supabase-js";
import { handleCreateChildAccount } from "./handler.ts";

Deno.serve((req) =>
  handleCreateChildAccount(
    req,
    // Client admin (service role) pour créer des utilisateurs et contourner les RLS
    createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
  )
);
