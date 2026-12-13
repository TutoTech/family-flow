/**
 * Lecture de la colonne profiles.avatar_url, qui peut contenir :
 *   - un emoji (avatar choisi dans la liste) ;
 *   - le chemin d'une photo dans le bucket privé « avatars » (`<user_id>/avatar`), signé à l'affichage ;
 *   - une ancienne URL signée (avant l'issue #57), valable 7 jours seulement, gardée telle quelle.
 *
 * On enregistre un chemin et non une URL signée : une URL signée expire et rien ne la renouvelait.
 */

export const AVATAR_BUCKET = "avatars";

/** Durée de validité des URL signées à l'affichage ; le cache de requête les renouvelle avant. */
export const AVATAR_SIGNED_URL_SECONDS = 60 * 60;

export type AvatarSource =
  | { kind: "none" }
  | { kind: "emoji"; emoji: string }
  | { kind: "storage"; path: string }
  | { kind: "url"; url: string };

/** Chemin unique de la photo d'un utilisateur : un nouvel envoi remplace l'ancien fichier. */
export function avatarStoragePath(userId: string): string {
  return `${userId}/avatar`;
}

export function parseAvatar(value: string | null | undefined): AvatarSource {
  const v = value?.trim();
  if (!v) return { kind: "none" };
  if (/^https?:\/\//i.test(v)) return { kind: "url", url: v };
  // Un emoji ne contient jamais « / » ; un chemin Storage toujours (dossier = identifiant utilisateur).
  if (v.includes("/")) return { kind: "storage", path: v };
  return { kind: "emoji", emoji: v };
}
