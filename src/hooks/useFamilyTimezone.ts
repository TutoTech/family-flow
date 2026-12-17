/**
 * Fuseau horaire IANA du foyer courant (family_settings.timezone), mis en cache 5 minutes.
 * Tant que la valeur n'est pas chargée, ou si la lecture échoue, le fuseau par défaut sert de repli.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { DEFAULT_TIMEZONE, isValidTimezone } from "@/lib/timezone";

export function useFamilyTimezone() {
  const { profile } = useAuth();
  const familyId = profile?.family_id;

  const query = useQuery({
    queryKey: ["family-timezone", familyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("family_settings")
        .select("timezone")
        .eq("family_id", familyId!)
        .maybeSingle();
      if (error) throw error;
      return data?.timezone ?? DEFAULT_TIMEZONE;
    },
    enabled: !!familyId,
    staleTime: 5 * 60 * 1000,
  });

  const timezone = isValidTimezone(query.data) ? query.data : DEFAULT_TIMEZONE;
  // Une erreur de lecture ne bloque pas l'écran : on retombe sur le fuseau par défaut.
  const isLoading = !!familyId && query.isLoading;
  return { timezone, isLoading };
}
