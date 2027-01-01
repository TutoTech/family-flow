import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";
import PrivacyPolicy from "@/pages/PrivacyPolicy";

async function afficherPolitique(lng: "fr" | "en" = "fr") {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng,
    fallbackLng: "fr",
    resources: { fr: { translation: fr }, en: { translation: en } },
    interpolation: { escapeValue: false },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/confidentialite"]}>
        <Routes>
          <Route path="/confidentialite" element={<PrivacyPolicy />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("PrivacyPolicy (/confidentialite)", () => {
  it("politique_confidentialite_conservation_et_droits : structure accessible, durées exactes et droits en libre-service", async () => {
    await afficherPolitique("fr");

    const main = screen.getByRole("main");
    expect(main).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    const texte = main.textContent ?? "";
    expect(texte).toContain("Dernière mise à jour\u00A0: 01/01/2027");
    expect(texte).not.toContain("[JJ/MM/AAAA]");
    expect(texte).not.toContain("[30]");

    // CA-31 : section 2, la langue d'affichage est une donnée de profil.
    expect(texte).toMatch(/2\. Données collectées.*Données de profil.*avatar, langue d'affichage, appartenance.*3\. Finalités/s);

    // Section 8 : durées de conservation exactes et préservation des soldes/tirelires/badges.
    expect(texte).toMatch(/Photos de preuve.*7 jours par défaut.*1 à 30 jours/s);
    expect(texte).toMatch(/Notifications lues.*30 jours par défaut.*7 à 90 jours.*notifications non lues ne sont pas supprimées/s);
    expect(texte).toMatch(/Historique d'activité.*365 jours par défaut.*90 à 730 jours/s);
    expect(texte).toMatch(/Soldes, tirelires et badges des enfants.*soldes actuels.*tirelire.*badges.*indépendamment de la purge de l'historique/s);

    // Section 9 : droits RGPD en libre-service.
    expect(texte).toMatch(/Export des données du foyer.*archive JSON/s);
    expect(texte).toMatch(/Suppression d'un compte enfant.*compte d'un enfant/s);
    expect(texte).toMatch(/Suppression du compte parent ou du foyer complet.*dernier parent.*suppression complète du foyer/s);

    // Section 11 : purge automatique quotidienne documentée.
    expect(texte).toContain(
      "Purge automatique quotidienne des photos de preuve, notifications lues et historiques expirés selon les durées choisies par le foyer",
    );
  });

  it("politique_confidentialite_sentry : la page mentionne Sentry et les données transmises ou retirées", async () => {
    await afficherPolitique("fr");

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const texte = screen.getByRole("main").textContent ?? "";
    expect(texte).toMatch(
      /Suivi des erreurs \(Sentry\).*message d'erreur.*page concernée.*navigateur.*retire les identifiants des membres du foyer.*libellés des éléments d'interface.*paramètres des adresses web.*cookies.*messages de la console.*adresse IP/s,
    );
  });
});
