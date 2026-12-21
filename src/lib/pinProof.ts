/**
 * Preuve PIN parentale côté serveur : la base refuse les actions réservées au parent sans preuve récente (5 minutes)
 * avec une erreur 42501, et les Edge Functions répondent 403 « pin_proof_required ». Ce module repère ces refus
 * dans les réponses HTTP et prévient l'interface, qui propose alors de saisir le PIN.
 */

/** Refus dû à l'absence de preuve PIN récente (ou à un refus de droits, que l'interface vérifie ensuite). */
export function isPinProofRequiredError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown; error?: unknown };
  if (e.code === "42501" || e.code === "pin_proof_required") return true;
  return [e.message, e.error].some((v) => typeof v === "string" && v.includes("pin_proof_required"));
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Abonnement aux demandes de PIN ; renvoie la fonction de désabonnement. */
export function onPinProofRequired(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Demande à l'interface de proposer la saisie du PIN parental. */
export function requestPinProof(): void {
  listeners.forEach((listener) => listener());
}

function urlDe(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * fetch transparent pour le client Supabase : la réponse est rendue telle quelle, et un refus 401/403 de l'API de
 * données ou d'une Edge Function dont le corps signale une preuve PIN manquante déclenche requestPinProof().
 */
export async function pinProofFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if ((response.status === 401 || response.status === 403) && /\/(rest|functions)\/v1\//.test(urlDe(input))) {
    try {
      const body: unknown = await response.clone().json();
      if (isPinProofRequiredError(body)) requestPinProof();
    } catch {
      // Corps non JSON : rien à signaler.
    }
  }
  return response;
}
