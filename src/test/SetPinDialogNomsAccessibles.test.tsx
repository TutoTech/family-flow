import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Aucun accès réseau : ce test ne vérifie que les noms accessibles, jamais l'enregistrement du PIN.
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "p1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import SetPinDialog from "@/components/dashboard/SetPinDialog";

vi.setConfig({ testTimeout: 30000 });

// input-otp observe sa taille : jsdom ne fournit pas ResizeObserver.
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
});

const MOTS = {
  fr: { ouvrir: fr.accountSwitcher.changePin, suivant: fr.common.next, actuel: "Code PIN actuel", saisie: "Code PIN à 4 chiffres", confirmation: "Confirmation du code PIN" },
  en: { ouvrir: en.accountSwitcher.changePin, suivant: en.common.next, actuel: "Current PIN code", saisie: "4-digit PIN code", confirmation: "Confirm PIN code" },
} as const;

async function ouvrir(lng: "fr" | "en") {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  const user = userEvent.setup();
  render(
    <I18nextProvider i18n={i18n}>
      <SetPinDialog hasExistingPin />
    </I18nextProvider>,
  );
  await user.click(screen.getByRole("button", { name: MOTS[lng].ouvrir }));
  // Changement d'un PIN existant : le code actuel est demandé d'abord (champ nommé lui aussi), puis le 4e chiffre
  // passe à la saisie du nouveau code.
  const actuel = await screen.findByLabelText(MOTS[lng].actuel);
  expect(actuel.tagName).toBe("INPUT");
  await user.type(actuel, "0000");
  return user;
}

// RGAA 11.1 / WCAG 1.3.1 et 4.1.2 : le champ PIN n'a pas de libellé visible,
// il doit donc porter un nom accessible traduit (sinon axe signale `label`, critique).
describe("SetPinDialog : noms accessibles des champs PIN", () => {
  it.each([["FR", "fr"], ["EN", "en"]] as const)("saisie %s : champ PIN nommé", async (_langue, lng) => {
    await ouvrir(lng);
    const champ = await screen.findByLabelText(MOTS[lng].saisie);
    expect(champ.tagName).toBe("INPUT");
  });

  it.each([["FR", "fr"], ["EN", "en"]] as const)("confirmation %s : champ nommé", async (_langue, lng) => {
    const user = await ouvrir(lng);
    // Le 4e chiffre déclenche onComplete : l'étape « confirmation » s'affiche sans clic sur « Suivant ».
    await user.type(await screen.findByLabelText(MOTS[lng].saisie), "1234");
    expect(screen.queryByRole("button", { name: MOTS[lng].suivant })).toBeNull();
    const champ = await screen.findByLabelText(MOTS[lng].confirmation);
    expect(champ.tagName).toBe("INPUT");
    expect(screen.queryByLabelText(MOTS[lng].saisie)).toBeNull();
  });
});
