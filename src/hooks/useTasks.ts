/**
 * Hooks de gestion des tâches quotidiennes.
 * - useTodayTasks : récupère, complète, valide et réinitialise les tâches du jour.
 * - useFamilyChildren : liste les enfants d'une famille.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProfileSwitch } from "./useProfileSwitch";
import { useEffect } from "react";
import { useFamilyTimezone } from "@/hooks/useFamilyTimezone";
import { getTodayInTimezone } from "@/lib/timezone";

export function useTodayTasks() {
  const { user, profile } = useAuth();
  const { isImpersonating, activeProfile } = useProfileSwitch();
  // En mode enfant sur l'appareil d'un parent, les actions parent (valider, « Pas fait ») ne sont jamais lancées.
  const childModeActive = isImpersonating && activeProfile?.role === "child";
  const queryClient = useQueryClient();
  const familyId = profile?.family_id;
  // « Aujourd'hui » est le jour du foyer, pas celui de l'UTC : entre minuit et 1 h/2 h à Paris, l'UTC est encore la veille.
  const { timezone, isLoading: timezoneLoading } = useFamilyTimezone();
  const today = getTodayInTimezone(timezone);

  // Génère les instances de tâches du jour au chargement (via fonction RPC)
  // On attend la fin du RPC avant de rafraîchir la liste pour éviter un race condition
  useEffect(() => {
    if (familyId) {
      supabase
        .rpc("generate_daily_task_instances", { _family_id: familyId })
        .then(() => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }));
    }
  }, [familyId, queryClient]);

  /** Requête des tâches du jour avec les détails du template et les photos de preuve */
  const tasksQuery = useQuery({
    // Le fuseau fait partie de la clé : un changement de fuseau recharge les tâches même si la date locale reste la même.
    queryKey: ["today-tasks", familyId, timezone, today],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("task_instances")
        .select(`
          *,
          task_template:task_templates(title, description, icon, points_reward, requires_photo, is_obligatory, display_order, bg_color, child_bg_color),
          evidence:task_evidence_photos(id, storage_key)
        `)
        .eq("family_id", familyId!)
        .eq("scheduled_for_date", today);

      if (error) throw error;
      
      // Une tâche dont l'assigné a supprimé son compte est conservée en historique, mais n'est plus actionnable.
      // Tri côté client : d'abord par task_instance.display_order,
      // puis par task_template.display_order, et enfin par heure d'échéance (due_at).
      // Comme la colonne display_order de task_stances vaut 0 par défaut, les éléments non ordonnés
      // manuellement garderont leur ordre de template. S'ils sont réorganisés (0, 1, 2...), cela primera.
      const sortedData = (data || []).filter((tache) => tache.assigned_to_user_id !== null).sort((a, b) => {
        const instOrderA = a.display_order ?? 0;
        const instOrderB = b.display_order ?? 0;

        if (instOrderA !== instOrderB) {
          return instOrderA - instOrderB;
        }

        const tmplOrderA = a.task_template?.display_order ?? 0;
        const tmplOrderB = b.task_template?.display_order ?? 0;
        
        if (tmplOrderA !== tmplOrderB) {
          return tmplOrderA - tmplOrderB;
        }
        
        // En cas d'égalité sur l'ordre d'affichage, on trie par heure
        const timeA = a.due_at || "";
        const timeB = b.due_at || "";
        return timeA.localeCompare(timeB);
      });

      return sortedData;
    },
    // On attend le fuseau du foyer pour ne pas interroger un mauvais jour puis recharger.
    enabled: !!familyId && !timezoneLoading,
  });

  /** Mutation pour marquer une tâche comme terminée (avec upload de photo optionnel) */
  const completeTask = useMutation({
    mutationFn: async ({ instanceId, photoFile }: { instanceId: string; photoFile?: File }) => {
      // Upload de la photo de preuve si fournie
      if (photoFile) {
        const filePath = `${familyId}/${instanceId}/${Date.now()}.jpg`;
        const { error: uploadError } = await supabase.storage
          .from("task-evidence")
          .upload(filePath, photoFile, { contentType: photoFile.type });
        if (uploadError) throw uploadError;

        // Enregistrement des métadonnées de la photo en base
        await supabase.from("task_evidence_photos").insert({
          task_instance_id: instanceId,
          storage_key: filePath,
          uploaded_by_user_id: user!.id,
          mime_type: photoFile.type,
        });
      }

      // Passage du statut à "en attente de validation"
      const { error } = await supabase
        .from("task_instances")
        .update({
          status: "awaiting_validation",
          completed_at: new Date().toISOString(),
        })
        .eq("id", instanceId);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }),
  });

  /** Mutation pour valider ou rejeter une tâche (côté parent) */
  const validateTask = useMutation({
    mutationFn: async ({ instanceId, approved }: { instanceId: string; approved: boolean }) => {
      if (childModeActive) throw new Error("child_mode_active");
      const { error } = await supabase
        .from("task_instances")
        .update({
          status: approved ? "validated" : "rejected",
          validated_at: new Date().toISOString(),
          validated_by_user_id: user!.id,
        })
        .eq("id", instanceId);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }),
  });

  /** Mutation pour réinitialiser une tâche au statut "en attente" */
  const resetTask = useMutation({
    mutationFn: async (instanceId: string) => {
      const { error } = await supabase
        .from("task_instances")
        .update({
          status: "pending",
          completed_at: null,
          validated_at: null,
          validated_by_user_id: null,
        })
        .eq("id", instanceId);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }),
  });

  /** Mutation pour marquer une tâche comme "Pas à faire" (côté enfant) */
  const skipTask = useMutation({
    mutationFn: async (instanceId: string) => {
      const { error } = await supabase
        .from("task_instances")
        .update({
          status: "skipped",
          completed_at: new Date().toISOString(),
        })
        .eq("id", instanceId);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["today-tasks"] }),
  });

  /** Mutation pour clôturer manuellement une tâche ("Pas fait") et appliquer la pénalité associée.
   *  Une seule RPC (marquer_tache_non_faite) passe le statut et insère la pénalité dans la même transaction :
   *  la base calcule le montant (pénalité de retard du modèle, sinon ses points, au moins 1) et le déclencheur
   *  handle_penalty_logged déduit points et tirelire. Le client n'écrit jamais child_stats.
   *  Renvoie true si la pénalité vient d'être créée, false si l'instance était déjà pénalisée (rejeu). */
  const markNotDone = useMutation({
    mutationFn: async (instanceId: string): Promise<boolean> => {
      if (childModeActive) throw new Error("child_mode_active");
      const { data, error } = await supabase.rpc("marquer_tache_non_faite", { _task_instance_id: instanceId });
      if (error) throw error;
      return data === true;
    },
    // Aussi après une erreur : une tâche qui n'est plus « à faire » doit disparaître des actions affichées.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["today-tasks"] });
      queryClient.invalidateQueries({ queryKey: ["child-stats"] }); // pour mettre à jour les points si perte
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["child-penalties"] });
      queryClient.invalidateQueries({ queryKey: ["recent-penalties"] });
      queryClient.invalidateQueries({ queryKey: ["activity-history"] });
    },
  });

  const updateChildTaskColor = useMutation({
    mutationFn: async ({ templateId, color }: { templateId: string; color: string }) => {
      const { error } = await supabase.rpc("update_child_task_color", {
        p_task_template_id: templateId,
        p_color: color,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["today-tasks"] });
    },
  });

  /** Réorganise dynamiquement une liste d'instances de tâches du jour */
  const reorderDailyTasks = useMutation({
    mutationFn: async (updates: { id: string; display_order: number }[]) => {
      // Exécute les promesses de mise à jour en parallèle
      const promises = updates.map((update) => 
        supabase
          .from("task_instances")
          .update({ display_order: update.display_order })
          .eq("id", update.id)
      );
      
      const results = await Promise.all(promises);
      const firstError = results.find((r) => r.error);
      if (firstError) throw firstError.error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["today-tasks"] });
    },
  });

  return { 
    tasks: tasksQuery.data ?? [], 
    isLoading: tasksQuery.isLoading || timezoneLoading,
    timezone,
    completeTask, validateTask, resetTask, skipTask, markNotDone, updateChildTaskColor, reorderDailyTasks
  };
}

/** Récupère la liste des enfants d'une famille (en croisant profils et rôles) */
export function useFamilyChildren() {
  const { profile } = useAuth();
  const familyId = profile?.family_id;

  return useQuery({
    queryKey: ["family-children", familyId],
    queryFn: async () => {
      // Récupère tous les membres de la famille
      const { data: members } = await supabase
        .from("profiles")
        .select("user_id, name")
        .eq("family_id", familyId!);

      if (!members) return [];

      // Filtre pour ne garder que les enfants via la table user_roles
      const { data: roles } = await supabase
        .from("user_roles")
        .select("user_id, role")
        .in("user_id", members.map((m) => m.user_id));

      const childIds = new Set(roles?.filter((r) => r.role === "child").map((r) => r.user_id) ?? []);
      return members.filter((m) => childIds.has(m.user_id));
    },
    enabled: !!familyId,
  });
}
