import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// WORK-547 : le libellé des onglets du tableau de bord enfant doit rester lisible (contraste AA).
// La couleur de section passe par le fond, la bordure et l'anneau, jamais par le texte.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: "fr" } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "enfant-1" }, profile: { family_id: "foyer-1" } }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({ isImpersonating: false, activeProfile: null }),
}));
vi.mock("@/hooks/useFamilyPlan", () => ({ useFamilyPlan: () => ({ plan: "family" }) }));
vi.mock("@/hooks/useRewards", () => ({ useChildStats: () => ({ data: undefined }) }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ state: null, pathname: "/dashboard" }),
}));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/dashboard/FamilyCard", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ChildTaskList", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ChildRewardShop", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ActivityHistory", () => ({ default: () => null }));
vi.mock("@/components/dashboard/SavingsGoalCard", () => ({ default: () => null }));
vi.mock("@/components/dashboard/PremiumBadge", () => ({ PremiumGate: () => null }));
vi.mock("@/components/dashboard/ChildPenaltyHistory", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ChildRulesList", () => ({ default: () => null }));
vi.mock("@/components/dashboard/LevelProgressCard", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ChildLedgerCard", () => ({ default: () => null }));
vi.mock("@/components/dashboard/BadgesDisplay", () => ({ default: () => null }));
vi.mock("@/components/dashboard/BadgeCelebration", () => ({ default: () => null }));
vi.mock("@/components/dashboard/LevelCelebration", () => ({ default: () => null }));

import ChildDashboard from "@/components/dashboard/ChildDashboard";

const ONGLETS_INACTIFS = ["penalties", "rules", "rewards", "savings", "history"];
const CLASSE_INTERDITE = /^(opacity-.*|text-(success|destructive|secondary|brass|info|muted-foreground))$/;

const onglet = (id: string) => screen.getByRole("button", { name: `childDashboard.tabs.${id}` });

describe("ChildDashboard — contraste des onglets", () => {
  it("CA-01 : onglets inactifs en text-foreground sans opacité", () => {
    render(<ChildDashboard name="Lea" />);

    for (const id of ONGLETS_INACTIFS) {
      const bouton = onglet(id);
      expect(bouton).toHaveAttribute("aria-pressed", "false");
      expect(bouton).toHaveClass("text-foreground");
      const interdites = Array.from(bouton.classList).filter((c) => CLASSE_INTERDITE.test(c));
      expect(interdites, `onglet ${id}`).toEqual([]);
    }
  });

  it("CA-02 : onglet actif aria-pressed et text-foreground", async () => {
    const user = userEvent.setup();
    render(<ChildDashboard name="Lea" />);

    await user.click(onglet("rewards"));

    const actif = onglet("rewards");
    expect(actif).toHaveAttribute("aria-pressed", "true");
    expect(actif).toHaveClass("text-foreground", "font-semibold");
    expect(actif).not.toHaveClass("text-brass-foreground");
    expect(onglet("tasks")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  });

  it("CA-03 : historique actif en bg-foreground text-background", async () => {
    const user = userEvent.setup();
    render(<ChildDashboard name="Lea" />);

    await user.click(onglet("history"));

    const actif = onglet("history");
    expect(actif).toHaveAttribute("aria-pressed", "true");
    expect(actif).toHaveClass("bg-foreground", "text-background");
  });
});
