import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const PARENT_ID = "00000000-0000-4000-8000-000000000301";

const { fromMock, updateMock, eqMock, toastMock } = vi.hoisted(() => ({
  fromMock: vi.fn(),
  updateMock: vi.fn(),
  eqMock: vi.fn(),
  toastMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fromMock } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: PARENT_ID }, profile: { family_id: "00000000-0000-4000-8000-000000000300" } }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({ isImpersonating: false }) }));
vi.mock("@/hooks/useRewards", () => ({
  useFamilyRewards: () => ({ data: [], isLoading: false }),
  usePendingRedemptions: () => ({
    data: [
      {
        id: "00000000-0000-4000-8000-000000000305",
        reward: { title: "Sortie cinéma", cost_points: 500, icon: "🎬" },
      },
    ],
  }),
}));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "€" }) }));
vi.mock("@/hooks/usePenalties", () => ({ useFamilyChildren: () => ({ data: [] }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? key + ":" + JSON.stringify(options) : key),
  }),
}));
vi.mock("@/components/dashboard/CreateRewardDialog", () => ({ default: () => null }));
vi.mock("@/components/dashboard/EditRewardDialog", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ManualAdjustmentDialog", () => ({ ManualAdjustmentDialog: () => null }));

import ParentRewardList from "@/components/dashboard/ParentRewardList";

// Rend la liste dans un QueryClient espionné, puis clique sur le bouton d'approbation.
function renderAndApprove() {
  const queryClient = new QueryClient();
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <QueryClientProvider client={queryClient}>
      <ParentRewardList />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^rewards\.approveRequest/ }));
  return { invalidateSpy };
}

type ToastArg = { title?: string; description?: string; variant?: string };
const toastArgs = () => toastMock.mock.calls.map(([arg]) => arg as ToastArg);

describe("ParentRewardList", () => {
  beforeEach(() => {
    [fromMock, updateMock, eqMock, toastMock].forEach((mock) => mock.mockReset());
    fromMock.mockReturnValue({ update: updateMock });
    updateMock.mockReturnValue({ eq: eqMock });
  });

  it("CA-12 : solde insuffisant, message traduit et pas de message technique", async () => {
    eqMock.mockResolvedValue({ error: { code: "P0001", message: "insufficient_points" } });
    renderAndApprove();
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    const [arg] = toastArgs();
    expect(arg.title).toBe("rewards.insufficientBalanceTitle");
    expect(arg.description?.startsWith("rewards.insufficientBalanceDesc")).toBe(true);
    expect(arg.description).toContain('"cost":500');
    expect(arg.description).toContain('"title":"Sortie cinéma"');
    expect(arg.variant).toBe("destructive");
    expect(toastArgs().some((a) => a.title === "common.error")).toBe(false);
    expect(toastArgs().some((a) => JSON.stringify(a).includes("insufficient_points"))).toBe(false);
  });

  it("CA-13 : refus pour solde insuffisant, requêtes invalidées", async () => {
    eqMock.mockResolvedValue({ error: { code: "P0001", message: "insufficient_points" } });
    const { invalidateSpy } = renderAndApprove();
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["pending-redemptions"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["child-stats"] });
  });

  it("CA-14 : approbation réussie", async () => {
    eqMock.mockResolvedValue({ error: null });
    renderAndApprove();
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(fromMock).toHaveBeenCalledWith("reward_redemptions");
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "approved", approved_by_parent_id: PARENT_ID }));
    expect(eqMock).toHaveBeenCalledWith("id", "00000000-0000-4000-8000-000000000305");
    const [arg] = toastArgs();
    expect(arg.title).toBe("rewards.rewardApproved");
    expect(arg.variant).not.toBe("destructive");
  });

  it("CA-15 : autre erreur, message générique", async () => {
    eqMock.mockResolvedValue({ error: { message: "boom" } });
    renderAndApprove();
    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    const [arg] = toastArgs();
    expect(arg.title).toBe("common.error");
    expect(arg.variant).toBe("destructive");
    expect(toastArgs().some((a) => a.title === "rewards.insufficientBalanceTitle")).toBe(false);
  });

  it("CA-16 : boutons nommés et clés FR/EN présentes", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ParentRewardList />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /^rewards\.approveRequest/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^rewards\.rejectRequest/ })).toBeInTheDocument();

    for (const dictionnaire of [fr, en]) {
      const rewards = dictionnaire.rewards as Record<string, unknown>;
      for (const cle of ["insufficientBalanceTitle", "insufficientBalanceDesc", "approveRequest", "rejectRequest"]) {
        expect(typeof rewards[cle]).toBe("string");
        expect((rewards[cle] as string).length).toBeGreaterThan(0);
      }
      expect(rewards.insufficientBalanceDesc).toContain("{{cost}}");
      expect(rewards.insufficientBalanceDesc).toContain("{{title}}");
    }
  });
});
