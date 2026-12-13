/**
 * Adresse affichable d'un avatar : signe à la demande les photos du bucket privé « avatars »
 * et met l'URL signée en cache un peu moins longtemps qu'elle ne reste valable.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AVATAR_BUCKET, AVATAR_SIGNED_URL_SECONDS, parseAvatar } from "@/lib/avatar";

export function useAvatarSrc(value: string | null | undefined) {
  const source = parseAvatar(value);
  const path = source.kind === "storage" ? source.path : null;

  const { data: signedUrl } = useQuery({
    queryKey: ["avatar-signed-url", path],
    enabled: path !== null,
    staleTime: (AVATAR_SIGNED_URL_SECONDS - 5 * 60) * 1000,
    // staleTime seul ne relance rien : un avatar resté affiché garderait une URL expirée.
    // On la renouvelle donc 5 min avant son expiration, même onglet en arrière-plan.
    refetchInterval: (AVATAR_SIGNED_URL_SECONDS - 5 * 60) * 1000,
    refetchIntervalInBackground: true,
    gcTime: AVATAR_SIGNED_URL_SECONDS * 1000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.storage
        .from(AVATAR_BUCKET)
        .createSignedUrl(path as string, AVATAR_SIGNED_URL_SECONDS);
      // Fichier absent ou accès refusé : on affiche les initiales plutôt qu'une image cassée.
      if (error) return null;
      return data?.signedUrl ?? null;
    },
  });

  return {
    emoji: source.kind === "emoji" ? source.emoji : null,
    src: source.kind === "url" ? source.url : signedUrl ?? undefined,
  };
}
