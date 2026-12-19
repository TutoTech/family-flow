export type DeleteChildAccountErrorKind =
  | "unauthorized"
  | "parentOnly"
  | "notSameFamily"
  | "targetNotChild"
  | "invalidPin"
  | "pinRateLimited"
  | "storageCleanupFailed"
  | "deleteFailed"
  | "generic";

// Map et non objet littéral : un code comme « toString » ne doit pas résoudre vers le prototype.
const KIND_BY_CODE = new Map<string, DeleteChildAccountErrorKind>([
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_same_family", "notSameFamily"],
  ["target_not_child", "targetNotChild"],
  ["invalid_pin", "invalidPin"],
  ["pin_rate_limited", "pinRateLimited"],
  ["storage_cleanup_failed", "storageCleanupFailed"],
  ["delete_failed", "deleteFailed"],
]);

/**
 * Classe une réponse d'erreur de l'Edge Function delete-child-account pour choisir le message affiché.
 * `code` est le champ structuré de la réponse JSON ; le statut HTTP ne sert que de repli quand le corps
 * n'est pas exploitable (non JSON, proxy…). Une erreur réseau n'a ni statut ni code.
 */
export function classifyDeleteChildAccountError(status?: number, code?: string): DeleteChildAccountErrorKind {
  const kind = code === undefined ? undefined : KIND_BY_CODE.get(code);
  if (kind) return kind;
  if (code === undefined) {
    if (status === 429) return "pinRateLimited";
    if (status === 401) return "unauthorized";
    if (status === 403) return "parentOnly";
  }
  return "generic";
}
