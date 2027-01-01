import { createClient } from "@supabase/supabase-js";
import { avecCors } from "../_shared/http.ts";
import { ENTETES_EXPORT, handleExportFamilyData } from "./handler.ts";

const OPTIONS_CORS = { contexte: "export-family-data", siteUrl: Deno.env.get("PUBLIC_SITE_URL"), entetes: ENTETES_EXPORT };

Deno.serve(avecCors(OPTIONS_CORS, (req) =>
  handleExportFamilyData(req, (authHeader) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client porteur du jeton de l'appelant : sert uniquement à l'identifier.
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    // Client service_role : lecture des données du foyer (les notifications des autres membres échappent à la RLS).
    const admin = createClient(supabaseUrl, serviceRoleKey);

    type Lecture = PromiseLike<{ data: unknown; error: unknown }>;
    interface Requete {
      maybeSingle(): Lecture;
      order(column: string, options: { ascending: boolean }): { range(from: number, to: number): Lecture };
    }
    const filtre = (requete: Requete) => ({
      maybeSingle: async () => {
        const { data, error } = await requete.maybeSingle();
        return { data: data as Record<string, unknown> | null, error };
      },
      order: (column: string, options: { ascending: boolean }) => ({
        range: async (from: number, to: number) => {
          const { data, error } = await requete.order(column, options).range(from, to);
          return { data: data as Record<string, unknown>[] | null, error };
        },
      }),
    });

    // Adaptateur explicite vers l'interface minimale du handler : il n'expose que des lectures.
    return {
      userClient: { auth: { getUser: () => userClient.auth.getUser() } },
      adminClient: {
        from: (table: string) => ({
          select: (columns: string) => ({
            eq: (column: string, value: string) => filtre(admin.from(table).select(columns).eq(column, value)),
            in: (column: string, values: string[]) => filtre(admin.from(table).select(columns).in(column, values)),
          }),
        }),
      },
    };
  })
));
