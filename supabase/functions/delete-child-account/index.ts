import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { handleDeleteChildAccount } from "./handler.ts";

Deno.serve(avecCors({ contexte: "delete-child-account", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) =>
  handleDeleteChildAccount(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client porteur du jeton de l'appelant : sert uniquement à l'identifier.
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    // Client service_role : lectures de contrôle, PIN, Storage et suppression du compte.
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Adaptateur explicite vers l'interface minimale du handler : il n'expose que ce qu'il utilise.
    return {
      userClient: { auth: { getUser: () => userClient.auth.getUser() } },
      adminClient: {
        from: (table: string) => ({
          select: (columns: string) => ({
            eq: (column: string, value: string) => ({
              maybeSingle: async () => {
                const { data, error } = await admin.from(table).select(columns).eq(column, value).maybeSingle();
                return { data: data as Record<string, string | null> | null, error };
              },
            }),
          }),
        }),
        rpc: (fn, args) => admin.rpc(fn, args),
        storage: {
          from: (bucket: string) => ({
            list: (path, options) => admin.storage.from(bucket).list(path, options),
            remove: (paths) => admin.storage.from(bucket).remove(paths),
          }),
        },
        auth: {
          admin: {
            getUserById: (userId: string) => admin.auth.admin.getUserById(userId),
            deleteUser: (userId: string) => admin.auth.admin.deleteUser(userId),
          },
        },
      },
    };
  })
));
