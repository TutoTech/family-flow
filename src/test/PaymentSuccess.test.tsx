import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";
import type { ResultatVerification } from "@/lib/verificationPaiement";

const mocks = vi.hoisted(() => ({ verifyPayment: vi.fn<() => Promise<ResultatVerification>>() }));

vi.mock("@/hooks/useFamilyPlan", () => ({
  useFamilyPlan: () => ({ verifyPayment: mocks.verifyPayment }),
}));

import PaymentSuccess, { INTERVALLE_MS, NB_TENTATIVES } from "@/pages/PaymentSuccess";

const TITRE_REUSSITE = "Paiement réussi !";

/** i18n est initialisé avec les vrais minuteurs, avant vi.useFakeTimers (comme UpgradeBannerPaiement.test.tsx). */
async function preparerI18n() {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "fr", fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  return i18n;
}

async function afficher() {
  const i18n = await preparerI18n();
  vi.useFakeTimers();
  const rendu = render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/payment-success"]}>
        <PaymentSuccess />
      </MemoryRouter>
    </I18nextProvider>,
  );
  // Laisse se résoudre la première vérification lancée au montage.
  await act(() => vi.advanceTimersByTimeAsync(0));
  return rendu;
}

async function avancer(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

describe("PaymentSuccess — attente de la confirmation du paiement", () => {
  beforeEach(() => {
    mocks.verifyPayment.mockReset();
  });

  // Indispensable : le afterAll de src/test/setup.ts attend 100 ms avec un vrai setTimeout.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("affiche l'attente tant que le paiement n'est pas confirmé", async () => {
    mocks.verifyPayment.mockReturnValue(new Promise<ResultatVerification>(() => {}));
    await afficher();

    expect(screen.getByRole("status")).toHaveTextContent("Confirmation du paiement…");
    expect(screen.queryByText(TITRE_REUSSITE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("affiche la réussite après confirmation", async () => {
    mocks.verifyPayment
      .mockResolvedValueOnce({ statut: "en_attente" })
      .mockResolvedValueOnce({ statut: "active" });
    await afficher();
    expect(screen.queryByText(TITRE_REUSSITE)).not.toBeInTheDocument();

    await avancer(INTERVALLE_MS);

    expect(screen.getByRole("heading", { name: TITRE_REUSSITE })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aller au tableau de bord" })).toBeInTheDocument();
    expect(mocks.verifyPayment).toHaveBeenCalledTimes(2);
  });

  it("affiche l'échec traduit si la confirmation n'arrive pas", async () => {
    mocks.verifyPayment.mockResolvedValue({ statut: "erreur" });
    await afficher();

    await avancer(NB_TENTATIVES * INTERVALLE_MS);

    expect(screen.getByRole("heading", { name: "Confirmation en attente" })).toBeInTheDocument();
    expect(screen.getByText(fr.payment.pendingDescription)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aller au tableau de bord" })).toBeInTheDocument();
    expect(screen.queryByText(TITRE_REUSSITE)).not.toBeInTheDocument();
    expect(mocks.verifyPayment).toHaveBeenCalledTimes(NB_TENTATIVES);
  });

  it("Réessayer relance la vérification", async () => {
    mocks.verifyPayment.mockResolvedValue({ statut: "erreur" });
    await afficher();
    await avancer(NB_TENTATIVES * INTERVALLE_MS);
    expect(mocks.verifyPayment).toHaveBeenCalledTimes(NB_TENTATIVES);

    mocks.verifyPayment.mockResolvedValue({ statut: "active" });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // L'asyncWrapper de Testing Library attend un vrai setTimeout(0) : on avance l'horloge pendant le clic.
    const clic = user.click(screen.getByRole("button", { name: "Réessayer" }));
    await avancer(0);
    await clic;
    await avancer(0);

    expect(screen.getByRole("heading", { name: TITRE_REUSSITE })).toBeInTheDocument();
    expect(mocks.verifyPayment).toHaveBeenCalledTimes(NB_TENTATIVES + 1);
  });

  it.each([
    ["payment_already_used", "Ce paiement est déjà rattaché à un autre foyer : il ne peut pas activer le vôtre."],
    ["family_already_has_payment", "Votre foyer est déjà rattaché à un autre paiement."],
  ] as const)("affiche le refus %s", async (raison, texte) => {
    mocks.verifyPayment.mockResolvedValue({ statut: "refuse", raison });
    await afficher();

    await avancer(INTERVALLE_MS * 2);

    expect(screen.getByRole("heading", { name: "Paiement non rattaché" })).toBeInTheDocument();
    expect(screen.getByText(texte)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aller au tableau de bord" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    expect(screen.queryByText(TITRE_REUSSITE)).not.toBeInTheDocument();
    expect(mocks.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("arrête les vérifications au démontage", async () => {
    const espionErreur = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.verifyPayment.mockResolvedValue({ statut: "en_attente" });
      const { unmount } = await afficher();
      expect(mocks.verifyPayment).toHaveBeenCalledTimes(1);

      // Démontage pendant l'attente entre deux tentatives.
      await avancer(INTERVALLE_MS / 2);
      unmount();
      await avancer(NB_TENTATIVES * INTERVALLE_MS);

      expect(mocks.verifyPayment).toHaveBeenCalledTimes(1);
      expect(espionErreur).not.toHaveBeenCalled();
    } finally {
      espionErreur.mockRestore();
    }
  });
});
