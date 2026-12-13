export type JoinFamilyErrorKind = "invalidCode" | "alreadyInFamily" | "limitReached" | "generic";

/**
 * Classe un refus de la RPC join_family_by_invite_code pour choisir le message affiché.
 * Les codes viennent des RAISE EXCEPTION de la RPC et du trigger de quotas du foyer.
 */
export function classifyJoinFamilyError(message: string): JoinFamilyErrorKind {
  if (message.includes("invalid_invite_code")) return "invalidCode";
  if (message.includes("already_in_family")) return "alreadyInFamily";
  if (message.includes("Family member limit reached")) return "limitReached";
  return "generic";
}
