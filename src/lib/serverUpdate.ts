/**
 * Mise à jour du serveur en cours : l'interface est déployée quelques minutes avant la base, et une RPC qu'elle
 * appelle peut ne pas encore exister. PostgREST répond alors PGRST202 (fonction introuvable) ; PostgreSQL 42883 si
 * l'appel atteint la base. Ces erreurs ne doivent ni ouvrir d'accès ni être confondues avec une absence de PIN.
 */
export function isServerFunctionMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "PGRST202" || code === "42883";
}
