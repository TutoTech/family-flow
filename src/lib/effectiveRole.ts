/**
 * Rôle effectif : celui du profil affiché, sans jamais dépasser le rôle réel de la session. Un compte enfant qui
 * affiche un profil parent reste un enfant (la base lui refuse de toute façon les actions parentales).
 */
export function getEffectiveRole(
  role: "parent" | "child" | null,
  isImpersonating: boolean,
  activeProfile: { role: "parent" | "child" } | null | undefined,
): "parent" | "child" | null {
  if (role !== "parent") return role;
  return isImpersonating ? activeProfile?.role ?? null : role;
}
