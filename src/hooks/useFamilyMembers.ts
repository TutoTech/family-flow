/**
 * Hook pour récupérer les membres d'une famille.
 * Croise les tables `profiles` et `user_roles` pour déterminer le rôle (parent/enfant) ; la présence d'un code PIN
 * vient de la RPC get_family_pins (le hash du PIN n'est pas lisible depuis le navigateur).
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface FamilyMember {
  user_id: string;
  name: string;
  avatar_url: string | null;
  role: "parent" | "child";
  /** Indique si le membre a défini un code PIN de sécurité */
  has_pin: boolean;
}

export function useFamilyMembers() {
  const { profile: currentProfile, user } = useAuth();

  return useQuery({
    queryKey: ["family-members", currentProfile?.family_id],
    queryFn: async () => {
      if (!currentProfile?.family_id) return [];

      // Récupère les profils actifs de la famille
      const { data: profiles, error: profilesError } = await supabase
        .from("profiles")
        .select("user_id, name, avatar_url")
        .eq("family_id", currentProfile.family_id)
        .eq("is_active", true);

      if (profilesError) throw profilesError;
      if (!profiles) return [];

      // Récupère les rôles correspondants
      const { data: roles, error: rolesError } = await supabase
        .from("user_roles")
        .select("user_id, role")
        .in("user_id", profiles.map((p) => p.user_id));

      if (rolesError) throw rolesError;

      // Présence d'un PIN par parent du foyer (booléen seulement)
      const { data: pins, error: pinsError } = await supabase.rpc("get_family_pins");
      if (pinsError) throw pinsError;
      const pinSet = new Set((pins ?? []).filter((p) => p.has_pin).map((p) => p.user_id));

      // Construit une map userId → rôle pour un accès rapide
      const roleMap = new Map(roles?.map((r) => [r.user_id, r.role as "parent" | "child"]) ?? []);

      return profiles.map((p) => ({
        user_id: p.user_id,
        name: p.name,
        avatar_url: p.avatar_url,
        role: roleMap.get(p.user_id) ?? "child",
        has_pin: pinSet.has(p.user_id),
      })) as FamilyMember[];
    },
    enabled: !!currentProfile?.family_id && !!user,
  });
}
