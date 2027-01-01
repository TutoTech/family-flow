import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { handleDeleteAccount } from "./handler.ts";

Deno.serve(avecCors({ contexte: "delete-account", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) =>
  handleDeleteAccount(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client porteur du jeton de l'appelant : sert uniquement à l'identifier.
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    // Client service_role : lecture du rôle et suppression du compte.
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Adaptateur explicite vers l'interface minimale du handler : il n'expose que ce qu'il utilise.
    return {
      userClient: {
        auth: { getUser: () => userClient.auth.getUser() },
        rpc: (fn: "has_recent_parent_pin") => userClient.rpc(fn),
      },
      adminClient: {
        from: (table: string) => ({
          select: (columns: string) => ({
            eq: (column: string, value: string) => ({
              single: () => admin.from(table).select(columns).eq(column, value).single(),
            }),
          }),
        }),
        familyRoles: async (familyId: string) => {
          // Deux lectures bornées au foyer de l'appelant : ses membres, puis leurs rôles.
          const { data: members, error: membersError } = await admin.from("profiles").select("user_id").eq("family_id", familyId);
          if (membersError || !members) return { data: null, error: membersError ?? new Error("members") };
          const { data, error } = await admin.from("user_roles").select("role").in("user_id", members.map((m) => m.user_id));
          return { data, error };
        },
        auth: { admin: { deleteUser: (userId: string) => admin.auth.admin.deleteUser(userId) } },
      },
    };
  })
));
