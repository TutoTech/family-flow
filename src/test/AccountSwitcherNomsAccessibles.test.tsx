import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({ switchTo: vi.fn(), switchBack: vi.fn() }));

// Aucun accès réseau : la vérification du PIN n'est pas exercée ici, seul le nom du champ l'est.
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "p1" }, profile: { family_id: "fam-1" } }) }));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({
    activeProfile: { userId: "p1", name: "Parent courant", role: "parent", avatarUrl: null },
    isImpersonating: false,
    switchTo: mocks.switchTo,
    switchBack: mocks.switchBack,
  }),
}));
vi.mock("@/hooks/useFamilyMembers", () => ({
  useFamilyMembers: () => ({
    data: [
      { user_id: "p1", name: "Parent courant", avatar_url: null, role: "parent", has_pin: true },
      { user_id: "p2", name: "Second parent", avatar_url: null, role: "parent", has_pin: true },
      { user_id: "c1", name: "Enfant", avatar_url: null, role: "child", has_pin: false },
    ],
  }),
}));
vi.mock("@/components/dashboard/AvatarEditorDialog", () => ({ default: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AccountSwitcher from "@/components/dashboard/AccountSwitcher";

vi.setConfig({ testTimeout: 30000 });

// jsdom n'implémente pas ces API utilisées par le menu Radix ; on les double ici seulement
// pour ne pas modifier le comportement des autres suites.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
});

async function ouvrirMenu(lng: "fr" | "en" = "fr") {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  const user = userEvent.setup();
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <AccountSwitcher />
      </QueryClientProvider>
    </I18nextProvider>,
  );
  await user.click(screen.getByRole("button", { name: /Parent courant/ }));
  return user;
}

// RGAA 11.1 / WCAG 1.3.1 et 4.1.2 : le champ PIN du contrôle parental doit être nommé.
describe("AccountSwitcher : nom accessible du champ PIN", () => {
  it("PIN vers un autre parent : champ nommé", async () => {
    const user = await ouvrirMenu("fr");
    await user.click(await screen.findByRole("menuitem", { name: /Second parent/ }));
    const dialogue = await screen.findByRole("dialog", { name: fr.accountSwitcher.pinRequired });
    const champ = screen.getByLabelText("Code PIN à 4 chiffres");
    expect(champ.tagName).toBe("INPUT");
    expect(dialogue).toContainElement(champ);
    expect(mocks.switchTo).not.toHaveBeenCalled();
  });

  it("PIN vers un autre parent EN : champ nommé", async () => {
    const user = await ouvrirMenu("en");
    await user.click(await screen.findByRole("menuitem", { name: /Second parent/ }));
    await screen.findByRole("dialog", { name: en.accountSwitcher.pinRequired });
    expect(screen.getByLabelText("4-digit PIN code").tagName).toBe("INPUT");
  });

  it("vers un enfant : aucun dialogue PIN (comportement inchangé)", async () => {
    const user = await ouvrirMenu("fr");
    await user.click(await screen.findByRole("menuitem", { name: /Enfant/ }));
    await waitFor(() => expect(mocks.switchTo).toHaveBeenCalledWith(expect.objectContaining({ userId: "c1" })));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Code PIN à 4 chiffres")).toBeNull();
  });
});
