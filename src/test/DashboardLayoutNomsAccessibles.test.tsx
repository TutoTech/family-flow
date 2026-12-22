import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({
  role: "parent" as "parent" | "child",
  signOut: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role: mocks.role, signOut: mocks.signOut }) }));
vi.mock("@/components/dashboard/AccountSwitcher", () => ({ default: () => null }));
vi.mock("@/components/dashboard/NotificationBell", () => ({ default: () => null }));
// Hors mode enfant : le rôle affiché est celui de la session (seul le nom des boutons est vérifié ici).
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({ isImpersonating: false, activeProfile: null }) }));
vi.mock("@/components/dashboard/PinUnlockDialog", () => ({ default: () => null }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));

import DashboardLayout from "@/components/dashboard/DashboardLayout";

vi.setConfig({ testTimeout: 30000 });

// L'espace insécable des guillemets français peut être normalisée par le calcul du nom accessible.
const nom = (attendu: string) => (n: string) => n.replace(/\s+/g, " ") === attendu.replace(/\s+/g, " ");

async function afficher(lng: "fr" | "en", role: "parent" | "child") {
  mocks.role = role;
  const i18n = i18next.createInstance();
  await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <DashboardLayout title="T">contenu</DashboardLayout>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

function iconeMasquee(bouton: HTMLElement) {
  const svg = bouton.querySelector("svg");
  expect(svg).not.toBeNull();
  expect(svg?.getAttribute("aria-hidden")).toBe("true");
}

describe("DashboardLayout : noms accessibles", () => {
  it("parent FR : boutons d'en-tête nommés", async () => {
    await afficher("fr", "parent");
    for (const libelle of ["Paramètres", "Accueil", "Déconnexion", "Menu"]) {
      iconeMasquee(screen.getByRole("button", { name: nom(libelle) }));
    }
  });

  it("parent EN : boutons d'en-tête traduits", async () => {
    await afficher("en", "parent");
    for (const libelle of ["Settings", "Home", "Sign out", "Menu"]) {
      iconeMasquee(screen.getByRole("button", { name: nom(libelle) }));
    }
    expect(screen.queryByRole("button", { name: "Déconnexion" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Paramètres" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Accueil" })).toBeNull();
  });

  it("enfant FR : pas de réglages, boutons nommés", async () => {
    await afficher("fr", "child");
    expect(screen.queryByRole("button", { name: "Paramètres" })).toBeNull();
    for (const libelle of ["Accueil", "Déconnexion", "Menu"]) {
      expect(screen.getByRole("button", { name: nom(libelle) })).toBeInTheDocument();
    }
  });

  it("panneau mobile EN traduit", async () => {
    await afficher("en", "parent");
    await userEvent.click(screen.getByRole("button", { name: "Menu" }));
    const panneau = within(screen.getByRole("dialog"));
    expect(panneau.getByRole("heading", { name: "Menu" })).toBeInTheDocument();
    for (const libelle of ["Home", "Settings", "Sign out"]) {
      expect(panneau.getByRole("button", { name: nom(libelle) })).toBeInTheDocument();
    }
    expect(panneau.getByText("Theme")).toBeInTheDocument();
    for (const francais of ["Accueil", "Paramètres", "Thème", "Déconnexion"]) {
      expect(panneau.queryByText(francais)).toBeNull();
    }
  });

  // WCAG 1.4.3 : en sombre, `text-destructive` seul ne fait que 3,67:1 sur le fond du panneau.
  it("déconnexion mobile contrastée en sombre", async () => {
    await afficher("fr", "parent");
    await userEvent.click(screen.getByRole("button", { name: "Menu" }));
    const panneau = within(screen.getByRole("dialog"));
    expect(panneau.getByRole("button", { name: nom("Déconnexion") })).toHaveClass("text-destructive", "dark:text-red-400");
  });
});
