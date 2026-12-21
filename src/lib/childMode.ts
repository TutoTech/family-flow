/**
 * Persistance, dans l'onglet, du profil enfant affiché sur l'appareil d'un parent. Le serveur reste la référence :
 * ce stockage sert seulement à réafficher le bon profil après un rechargement, jamais à donner un droit.
 */

export const CHILD_MODE_STORAGE_KEY = "stoprepeat:impersonatedProfile";

/** Profil actif (réel ou affiché à la place du parent). */
export interface ActiveProfile {
  userId: string;
  name: string;
  role: "parent" | "child";
  avatarUrl?: string | null;
}

export interface StoredChildMode {
  ownerUserId: string;
  profile: ActiveProfile;
}

function estProfil(valeur: unknown): valeur is ActiveProfile {
  if (!valeur || typeof valeur !== "object") return false;
  const p = valeur as Record<string, unknown>;
  return typeof p.userId === "string" && typeof p.name === "string" && (p.role === "parent" || p.role === "child");
}

export function readStoredChildMode(): StoredChildMode | null {
  try {
    const brut = sessionStorage.getItem(CHILD_MODE_STORAGE_KEY);
    if (!brut) return null;
    const valeur: unknown = JSON.parse(brut);
    if (!valeur || typeof valeur !== "object") return null;
    const { ownerUserId, profile } = valeur as Record<string, unknown>;
    return typeof ownerUserId === "string" && estProfil(profile) ? { ownerUserId, profile } : null;
  } catch {
    return null;
  }
}

export function writeStoredChildMode(value: StoredChildMode): void {
  sessionStorage.setItem(CHILD_MODE_STORAGE_KEY, JSON.stringify(value));
}

export function clearStoredChildMode(): void {
  sessionStorage.removeItem(CHILD_MODE_STORAGE_KEY);
}
