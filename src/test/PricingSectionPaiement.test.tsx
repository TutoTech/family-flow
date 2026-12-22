import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "enfant-1", email: "enfant@example.test" } } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
// ErreurPaiement est prise dans le module réel, à l'intérieur de la fabrique (vi.mock est remonté avant les imports) :
// c'est ainsi la même classe que celle importée par PricingSection, et l'instanceof fonctionne.
vi.mock("@/lib/paiementStripe", async (orig) => {
  const reel = await orig<typeof import("@/lib/paiementStripe")>();
  return { ...reel, lancerPaiementFamille: vi.fn(() => Promise.reject(new reel.ErreurPaiement("parentOnly"))) };
});

import PricingSection from "@/components/landing/PricingSection";
import { lancerPaiementFamille } from "@/lib/paiementStripe";

describe("PricingSection — lancement du paiement", () => {
  it("affiche le refus traduit si le paiement ne démarre pas", async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: "fr", fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
    const hrefAvant = window.location.href;
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <PricingSection />
        </MemoryRouter>
      </I18nextProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Acheter pour 10€" }));

    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect(lancerPaiementFamille).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith({
      title: "Erreur",
      description: "Seul un parent peut souscrire au Plan Famille.",
      variant: "destructive",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Acheter pour 10€" })).not.toBeDisabled());
    expect(window.location.href).toBe(hrefAvant);
  });
});
