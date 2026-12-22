/**
 * Lecture de la réponse de verify_parent_pin et message de refus associé.
 */

import type { TFunction } from "i18next";

/** Ligne renvoyée par la RPC verify_parent_pin. */
export interface PinCheckRow {
  valid: boolean;
  locked_until: string | null;
  remaining_attempts: number;
}

/** Lit la réponse de verify_parent_pin (tableau d'une ligne) sans faire confiance à sa forme. */
export function readPinCheck(data: unknown): PinCheckRow | null {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (typeof r.valid !== "boolean") return null;
  return {
    valid: r.valid,
    locked_until: typeof r.locked_until === "string" ? r.locked_until : null,
    remaining_attempts: typeof r.remaining_attempts === "number" ? r.remaining_attempts : 0,
  };
}

/** Message affiché après un refus du serveur. */
export function pinRefusalMessage(t: TFunction, row: PinCheckRow | null): string {
  if (!row) return t("common.error");
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const time = new Date(row.locked_until).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    return `${t("accountSwitcher.pinLockedShort")} ${t("accountSwitcher.pinLocked", { time })}`;
  }
  return `${t("accountSwitcher.wrongPin")}. ${t("accountSwitcher.attemptsRemaining", { count: row.remaining_attempts })}`;
}
