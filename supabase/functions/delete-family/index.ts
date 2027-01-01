import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { handleDeleteFamily } from "./handler.ts";

Deno.serve(avecCors({ contexte: "delete-family", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) =>
  handleDeleteFamily(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client porteur du jeton de l'appelant : sert uniquement à l'identifier.
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    // Client service_role : journal, PIN, Storage, comptes Auth et suppression du foyer.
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
                return { data: data as Record<string, unknown> | null, error };
              },
            }),
          }),
          update: (values: Record<string, unknown>) => ({
            eq: (column: string, value: string) => admin.from(table).update(values).eq(column, value),
          }),
          delete: () => ({
            eq: (column: string, value: string) => admin.from(table).delete().eq(column, value),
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
            deleteUser: (userId: string) => admin.auth.admin.deleteUser(userId),
          },
        },
      },
    };
  })
));
