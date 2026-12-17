import { createClient } from "@supabase/supabase-js";
import { type DeleteAccountClients, handleDeleteAccount } from "./handler.ts";

Deno.serve((req) =>
  handleDeleteAccount(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    return {
      // Client porteur du jeton de l'appelant : sert uniquement à l'identifier.
      userClient: createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      }),
      // Client service_role : lecture du rôle et suppression du compte.
      // Le typage générique du client dépasse la profondeur d'instanciation de TypeScript face à
      // l'interface minimale du handler : on le restreint explicitement à ce que le handler utilise.
      adminClient: createClient(supabaseUrl, serviceRoleKey) as unknown as DeleteAccountClients["adminClient"],
    };
  })
);
