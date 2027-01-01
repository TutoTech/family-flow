import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { handleResetChildPassword } from "./handler.ts";

Deno.serve(avecCors({ contexte: "reset-child-password", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) =>
  handleResetChildPassword(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client porteur du jeton de l'appelant : identité et preuve PIN récente.
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    // Client service_role : lectures de contrôle et réinitialisation du mot de passe.
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Adaptateur explicite vers l'interface minimale du handler.
    return {
      userClient: {
        auth: { getUser: () => userClient.auth.getUser() },
        rpc: (fn: "has_recent_parent_pin") => userClient.rpc(fn),
      },
      adminClient: {
        from: (table: "user_roles" | "profiles") => ({
          select: (columns: string) => ({
            eq: (column: string, value: string) => ({
              single: () => admin.from(table).select(columns).eq(column, value).single(),
            }),
          }),
        }),
        auth: {
          admin: {
            updateUserById: (userId: string, attributes: { password: string }) =>
              admin.auth.admin.updateUserById(userId, attributes),
          },
        },
      },
    };
  })
));
