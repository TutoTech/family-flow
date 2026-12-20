export type ExportFamilyErrorKind =
  | "unauthorized"
  | "parentOnly"
  | "notInFamily"
  | "deletionInProgress"
  | "exportFailed"
  | "generic";

// Map et non objet littéral : un code comme « toString » ne doit pas résoudre vers le prototype.
const KIND_BY_CODE = new Map<string, ExportFamilyErrorKind>([
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_in_family", "notInFamily"],
  ["deletion_in_progress", "deletionInProgress"],
  ["export_failed", "exportFailed"],
]);

/**
 * Classe une réponse d'erreur de l'Edge Function export-family-data pour choisir le message affiché.
 * `code` est le champ structuré de la réponse JSON ; le statut HTTP ne sert que de repli quand le corps
 * n'est pas exploitable (non JSON, proxy…). Une erreur réseau n'a ni statut ni code.
 */
export function classifyExportFamilyError(status?: number, code?: string): ExportFamilyErrorKind {
  const kind = code === undefined ? undefined : KIND_BY_CODE.get(code);
  if (kind) return kind;
  if (code === undefined) {
    if (status === 401) return "unauthorized";
    if (status === 403) return "parentOnly";
    if (status === 409) return "deletionInProgress";
  }
  return "generic";
}
