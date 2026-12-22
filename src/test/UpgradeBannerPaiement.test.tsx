import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({ startPayment: vi.fn(), toast: vi.fn() }));

// UpgradeBanner importe le client Supabase, dont la création échoue sans variables VITE_*.
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("@/hooks/useFamilyPlan", () => ({
  useFamilyPlan: () => ({ plan: "free", loading: false, startPayment: mocks.startPayment, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));

import UpgradeBanner from "@/components/dashboard/UpgradeBanner";
import { ErreurPaiement } from "@/lib/paiementStripe";

async function afficher() {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "fr", fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  render(
    <I18nextProvider i18n={i18n}>
      <UpgradeBanner />
    </I18nextProvider>,
  );
}

describe("UpgradeBanner — lancement du paiement", () => {
  it("affiche l'erreur traduite si le paiement ne démarre pas", async () => {
    mocks.startPayment.mockRejectedValue(new ErreurPaiement("parentOnly"));
    const user = userEvent.setup();
    await afficher();

    const bouton = screen.getByRole("button", { name: "Passer au Plan Famille — 10€" });
    await user.click(bouton);

    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect(mocks.toast).toHaveBeenCalledWith({
      title: "Erreur",
      description: "Seul un parent peut souscrire au Plan Famille.",
      variant: "destructive",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Passer au Plan Famille — 10€" })).not.toBeDisabled());
    expect(mocks.startPayment).toHaveBeenCalledTimes(1);
  });
});
