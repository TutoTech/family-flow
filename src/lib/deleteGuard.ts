/**
 * Suppressions soumises à la preuve PIN : sans preuve récente, la base ne supprime aucune ligne et ne renvoie pas
 * d'erreur (filtre RLS). Ce module transforme ce « 0 ligne » en erreur explicite et, pour un parent dont la preuve
 * a expiré, propose la saisie du PIN.
 */

import i18n from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { requestPinProof } from "@/lib/pinProof";

export async function assertRowsDeleted(rows: unknown[] | null, parentMode: boolean): Promise<void> {
  if (rows && rows.length > 0) return;
  if (parentMode) {
    const { data: recent } = await supabase.rpc("has_recent_parent_pin");
    if (recent !== true) {
      requestPinProof();
      throw new Error(i18n.t("accountSwitcher.pinProofExpired"));
    }
  }
  throw new Error(i18n.t("settings.deleteAccountErrors.generic"));
}
