import { getErrorMessage } from "@/lib/utils";

/** Refus levé par le déclencheur handle_redemption_approved quand le solde de points ne couvre pas le coût. */
export function isInsufficientPointsError(error: unknown): boolean {
  return getErrorMessage(error).includes("insufficient_points");
}
