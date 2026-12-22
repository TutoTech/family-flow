import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Liste vide : seul le nom du panneau est vérifié, sans abonnement temps réel.
vi.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({ notifications: [], unreadCount: 0, loading: false, markAsRead: vi.fn(), markAllAsRead: vi.fn(), refetch: vi.fn() }),
}));

import NotificationBell from "@/components/dashboard/NotificationBell";

vi.setConfig({ testTimeout: 30000 });

const TRADUCTIONS = { fr, en } as const;

// WCAG 4.1.2 : le panneau s'ouvre avec role="dialog" ; sans nom, axe signale `aria-dialog-name` (sérieux).
describe("NotificationBell : nom accessible du panneau", () => {
  it.each([["FR", "fr"], ["EN", "en"]] as const)("panneau nommé %s", async (_langue, lng) => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <NotificationBell />
        </MemoryRouter>
      </I18nextProvider>,
    );
    await user.click(screen.getByRole("button", { name: TRADUCTIONS[lng].notifications.title }));
    expect(await screen.findByRole("dialog", { name: TRADUCTIONS[lng].notifications.title })).toBeInTheDocument();
  });
});
