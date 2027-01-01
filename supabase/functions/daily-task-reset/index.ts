import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { estAppelServiceRole } from "../_shared/serviceRole.ts";
import {
  conserverInstancesDHier,
  listerDatesDHierDistinctes,
  lireHierParFoyer,
  normaliserInstances,
  preparerPenalitesRetard,
} from "./logique.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Seul l'ordonnanceur (clé service_role lue dans Vault) peut déclencher cette fonction : elle agit sur
  // tous les foyers avec les droits service_role.
  const cleServiceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!estAppelServiceRole(req.headers.get("Authorization"), cleServiceRole)) {
    return new Response(JSON.stringify({ error: "Accès refusé" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, cleServiceRole!);

    // ── Step 1: Apply overdue penalties on yesterday's uncompleted tasks ──
    // « Hier » se calcule dans le fuseau de chaque foyer : en UTC, un foyer en Europe/Paris verrait encore
    // « aujourd'hui » comme la veille entre 00:00 et 02:00 heure locale.
    const maintenant = new Date();
    // Si la lecture échoue, l'exception part dans le catch ci-dessous (réponse 500) avant toute écriture.
    const hierParFoyer = await lireHierParFoyer(supabase, maintenant);

    // Récupère les instances de tâches non complétées d'hier avec leur config de pénalité
    const { data: instancesCandidates } = await supabase
      .from("task_instances")
      .select(`
        id,
        assigned_to_user_id,
        family_id,
        status,
        scheduled_for_date,
        task_template:task_templates(
          title,
          overdue_penalty_enabled,
          overdue_penalty_points
        )
      `)
      .in("scheduled_for_date", listerDatesDHierDistinctes(hierParFoyer, maintenant))
      .in("status", ["pending", "late", "skipped"]);
    const overdueInstances = conserverInstancesDHier(
      (instancesCandidates ?? []) as { family_id: string; scheduled_for_date: string; id: string; status: string }[],
      hierParFoyer,
      maintenant,
    );

    let penaltiesApplied = 0;

    // Récupère un parent par famille (nécessaire pour logged_by_parent_id)
    const familyIds = Array.from(
      new Set((overdueInstances ?? []).map((i: { family_id: string }) => i.family_id))
    );
    const familyParents = new Map<string, string>();
    const familyRates = new Map<string, number>();
    if (familyIds.length > 0) {
      const { data: parentRows } = await supabase
        .from("profiles")
        .select("user_id, family_id, user_roles!inner(role)")
        .in("family_id", familyIds)
        .eq("user_roles.role", "parent");
      for (const p of (parentRows ?? []) as { user_id: string; family_id: string }[]) {
        if (!familyParents.has(p.family_id)) {
          familyParents.set(p.family_id, p.user_id);
        }
      }

      // Taux de conversion points -> argent par famille (le taux par défaut est appliqué dans logique.ts)
      const { data: settingsRows } = await supabase
        .from("family_settings")
        .select("family_id, points_to_money_rate")
        .in("family_id", familyIds);
      for (const row of (settingsRows ?? []) as { family_id: string; points_to_money_rate: number | null }[]) {
        if (row.points_to_money_rate != null) {
          familyRates.set(row.family_id, Number(row.points_to_money_rate));
        }
      }
    }

    // Marquer en retard les tâches encore "pending"
    for (const instance of overdueInstances ?? []) {
      if (instance.status === "pending") {
        await supabase
          .from("task_instances")
          .update({ status: "late" })
          .eq("id", instance.id);
      }
    }

    // Pénalités automatiques : la base écrit la ligne une seule fois par instance et déduit points et
    // tirelire dans le même ordre (déclencheur), donc une ré-exécution ne pénalise jamais deux fois.
    const penalites = preparerPenalitesRetard(
      normaliserInstances(overdueInstances),
      familyParents,
      familyRates,
    );
    for (const penalite of penalites) {
      const { data: appliquee, error: penaltyError } = await supabase.rpc("enregistrer_penalite_retard", {
        _task_instance_id: penalite.task_instance_id,
        _child_id: penalite.child_id,
        _family_id: penalite.family_id,
        _logged_by_parent_id: penalite.logged_by_parent_id,
        _points_amount: penalite.points_amount,
        _wallet_amount: penalite.wallet_amount,
        _custom_title: penalite.custom_title,
      });
      if (penaltyError) {
        console.error("Pénalité de retard non enregistrée :", penaltyError.message);
      } else if (appliquee === true) {
        penaltiesApplied++;
      }
    }

    // ── Step 2: Generate today's task instances for all families ──
    const { data: families, error: fErr } = await supabase
      .from("families")
      .select("id");

    if (fErr) throw fErr;

    let generated = 0;
    for (const family of families ?? []) {
      const { error } = await supabase.rpc("generate_daily_task_instances", {
        _family_id: family.id,
      });
      if (!error) generated++;
    }

    // ── Step 3: Update all streaks based on yesterday's performance ──
    const { error: streakError } = await supabase.rpc("update_all_streaks");
    if (streakError) throw streakError;

    // ── Step 4: Auto-validate awaiting_validation tasks from previous days ──
    const { data: autoValidatedCount, error: autoValError } = await supabase.rpc(
      "auto_validate_pending_tasks"
    );
    if (autoValError) console.error("Auto-validate error:", autoValError);

    return new Response(
      JSON.stringify({
        success: true,
        families_processed: generated,
        penalties_applied: penaltiesApplied,
        overdue_tasks_checked: overdueInstances?.length ?? 0,
        streaks_updated: true,
        auto_validated: autoValidatedCount ?? 0,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    // Fonction d'ordonnanceur : elle ne manipule que des identifiants techniques, le détail peut être journalisé.
    console.error("daily-task-reset : échec", err);
    return new Response(
      JSON.stringify({ error: "internal_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
