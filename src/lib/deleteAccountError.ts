export type DeleteAccountErrorKind = "unauthorized" | "parentOnly" | "lastParentWithChildren" | "deleteFailed" | "pinProofRequired" | "generic";

/**
 * Classe une réponse d'erreur de l'Edge Function delete-account pour choisir le message affiché.
 * `code` est le champ structuré de la réponse JSON ; le statut HTTP ne sert que de repli quand le
 * corps n'est pas exploitable (non JSON, proxy…). Une erreur réseau n'a ni statut ni code.
 */
export function classifyDeleteAccountError(status?: number, code?: string): DeleteAccountErrorKind {
  if (code === "unauthorized") return "unauthorized";
  if (code === "parent_only") return "parentOnly";
  if (code === "last_parent_with_children") return "lastParentWithChildren";
  if (code === "delete_failed") return "deleteFailed";
  if (code === "pin_proof_required") return "pinProofRequired";
  if (code === undefined) {
    if (status === 401) return "unauthorized";
    if (status === 403) return "parentOnly";
  }
  return "generic";
}
