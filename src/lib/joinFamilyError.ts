export type JoinFamilyErrorKind = "tooManyAttempts" | "invalidCode" | "alreadyInFamily" | "limitReached" | "generic";

/**
 * Classe un refus de la RPC join_family_by_invite_code pour choisir le message affiché.
 * Les codes viennent des RAISE EXCEPTION de la RPC et du trigger de quotas du foyer.
 */
export function classifyJoinFamilyError(message: string): JoinFamilyErrorKind {
  // Testé en premier : pendant le blocage, la base ne vérifie aucun code et ne renvoie que ce refus.
  if (message.includes("too_many_attempts")) return "tooManyAttempts";
  if (message.includes("invalid_invite_code")) return "invalidCode";
  if (message.includes("already_in_family")) return "alreadyInFamily";
  if (message.includes("Family member limit reached")) return "limitReached";
  return "generic";
}

/**
 * Lit la réponse de la RPC join_family_with_code : NULL pour un code refusé, sinon le foyer rejoint.
 * La RPC renvoie un scalaire (une seule ligne, quelle que soit l'issue) pour que la forme de la réponse ne révèle
 * jamais si un code est bon.
 */
export function readJoinedFamily(data: unknown): { id: string; name: string } | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const { joined_family_id: id, joined_family_name: name } = data as Record<string, unknown>;
  return typeof id === "string" && typeof name === "string" ? { id, name } : null;
}
