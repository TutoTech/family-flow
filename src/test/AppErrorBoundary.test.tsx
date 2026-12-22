import { lazy, Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

const CLE = "sr-rechargement-fragment";

function Explose(): never {
  throw new Error("boom");
}

async function afficher(contenu: ReactNode, recharger: () => void, lng: "fr" | "en" = "fr") {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng,
    fallbackLng: "fr",
    resources: { fr: { translation: fr }, en: { translation: en } },
    interpolation: { escapeValue: false },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <AppErrorBoundary recharger={recharger}>{contenu}</AppErrorBoundary>
    </I18nextProvider>,
  );
}

/** Page dont le fragment JavaScript n'existe plus (onglet ouvert pendant un déploiement). */
function creerPageEnErreur() {
  return lazy(() =>
    Promise.reject(
      new TypeError("Failed to fetch dynamically imported module: /assets/Dashboard-abc123.js"),
    ),
  );
}

describe("AppErrorBoundary", () => {
  let consoleError: MockInstance;

  beforeEach(() => {
    window.sessionStorage.clear();
    // React journalise toute erreur capturée par une limite : bruit attendu dans ces tests.
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("ecran_secours_fr : une erreur de rendu affiche l'écran de secours en français", async () => {
    await afficher(<Explose />, vi.fn());

    const titre = screen.getByRole("heading", { level: 1, name: "Oups, un problème est survenu" });
    expect(screen.getByRole("button", { name: "Recharger" })).toBeInTheDocument();
    await waitFor(() => expect(titre).toHaveFocus());
  });

  it("ecran_secours_en : l'écran de secours est traduit en anglais", async () => {
    await afficher(<Explose />, vi.fn(), "en");

    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("bouton_recharger_seul_declencheur_erreur_ordinaire : recharge uniquement au clic", async () => {
    const recharger = vi.fn();
    await afficher(<Explose />, recharger);

    expect(recharger).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Recharger" }));
    expect(recharger).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CLE)).toBeNull();
  });

  it("fragment_rechargement_automatique_unique : un fragment introuvable recharge une seule fois", async () => {
    const recharger = vi.fn();
    const PageEnErreur = creerPageEnErreur();
    await afficher(
      <Suspense fallback={null}>
        <PageEnErreur />
      </Suspense>,
      recharger,
    );

    await waitFor(() => expect(recharger).toHaveBeenCalledTimes(1));
    expect(Number.isFinite(Number(window.sessionStorage.getItem(CLE)))).toBe(true);
    expect(window.sessionStorage.getItem(CLE)).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Mise à jour de l'application…");
    expect(screen.queryByRole("button", { name: "Recharger" })).not.toBeInTheDocument();
  });

  it("fragment_second_echec_sans_boucle : un second échec dans la minute affiche l'écran de secours", async () => {
    window.sessionStorage.setItem(CLE, String(Date.now() - 1_000));
    const recharger = vi.fn();
    const PageEnErreur = creerPageEnErreur();
    await afficher(
      <Suspense fallback={null}>
        <PageEnErreur />
      </Suspense>,
      recharger,
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Oups, un problème est survenu" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recharger" })).toBeInTheDocument();
    expect(recharger).not.toHaveBeenCalled();
  });
});
