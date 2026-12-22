import { getErrorMessage } from "@/lib/utils";

export type RegenerateInviteCodeErrorKind = "pinProofRequired" | "deletionInProgress" | "generic";

/** Classe un refus de regenerate_family_invite_code d'après le message de l'exception SQL. */
export function classifyRegenerateInviteCodeError(error: unknown): RegenerateInviteCodeErrorKind {
  const message = getErrorMessage(error);
  if (message.includes("pin_proof_required")) return "pinProofRequired";
  if (message.includes("deletion_in_progress")) return "deletionInProgress";
  return "generic";
}
