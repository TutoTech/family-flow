export type DeleteFamilyErrorKind =
  | "unauthorized"
  | "parentOnly"
  | "notInFamily"
  | "invalidPin"
  | "pinRateLimited"
  | "deletionInProgress"
  | "deletionBusy"
  | "storageCleanupFailed"
  | "deleteFailed"
  | "generic";

// Map et non objet littéral : un code comme « toString » ne doit pas résoudre vers le prototype.
const KIND_BY_CODE = new Map<string, DeleteFamilyErrorKind>([
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_in_family", "notInFamily"],
  ["invalid_pin", "invalidPin"],
  ["pin_rate_limited", "pinRateLimited"],
  ["deletion_in_progress", "deletionInProgress"],
  ["deletion_busy", "deletionBusy"],
  ["storage_cleanup_failed", "storageCleanupFailed"],
  ["delete_failed", "deleteFailed"],
]);

/**
 * Classe une réponse d'erreur de l'Edge Function delete-family pour choisir le message affiché.
 * `code` est le champ structuré de la réponse JSON ; le statut HTTP ne sert que de repli quand le corps
 * n'est pas exploitable (non JSON, proxy…). Une erreur réseau n'a ni statut ni code.
 */
export function classifyDeleteFamilyError(status?: number, code?: string): DeleteFamilyErrorKind {
  const kind = code === undefined ? undefined : KIND_BY_CODE.get(code);
  if (kind) return kind;
  if (code === undefined) {
    if (status === 429) return "pinRateLimited";
    if (status === 401) return "unauthorized";
    if (status === 403) return "parentOnly";
  }
  return "generic";
}
