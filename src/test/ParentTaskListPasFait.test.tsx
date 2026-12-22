import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// WORK-461 : toasts du bouton « Pas fait = pénalité » selon le résultat de la RPC.
const { mutateAsyncMock, toastMock } = vi.hoisted(() => ({
  mutateAsyncMock: vi.fn(),
  toastMock: vi.fn(),
}));

const tache = {
  id: "instance-1",
  task_template_id: "modele-1",
  assigned_to_user_id: "enfant-1",
  status: "pending",
  display_order: 0,
  due_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
  evidence: [],
  task_template: {
    title: "Mettre la table",
    description: null,
    icon: null,
    points_reward: 10,
    requires_photo: false,
    is_obligatory: false,
    display_order: 0,
    bg_color: null,
    child_bg_color: null,
  },
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: "fr" } }),
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: vi.fn() } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "parent-1" }, role: "parent" }) }));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({ isImpersonating: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("@/components/dashboard/CreateTaskDialog", () => ({ default: () => null }));
vi.mock("@/hooks/useTasks", () => {
  const inerte = { mutateAsync: vi.fn() };
  return {
    useTodayTasks: () => ({
      tasks: [tache],
      isLoading: false,
      validateTask: inerte,
      resetTask: inerte,
      reorderDailyTasks: inerte,
      markNotDone: { mutateAsync: mutateAsyncMock },
    }),
    useFamilyChildren: () => ({ data: [{ user_id: "enfant-1", name: "Sam" }] }),
  };
});

import ParentTaskList from "@/components/dashboard/ParentTaskList";

type ToastArg = { title?: string; description?: string; variant?: string };

async function cliquerPasFait() {
  const user = userEvent.setup();
  render(<ParentTaskList />);
  await user.click(screen.getByRole("button", { name: "taskList.btnNotDone" }));
  await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
  expect(mutateAsyncMock).toHaveBeenCalledWith("instance-1");
  return toastMock.mock.calls[0][0] as ToastArg;
}

describe("ParentTaskList — « Pas fait » (WORK-461)", () => {
  beforeEach(() => {
    mutateAsyncMock.mockReset();
    toastMock.mockReset();
  });

  it("CA-26 toast pénalité appliquée", async () => {
    mutateAsyncMock.mockResolvedValue(true);
    expect(await cliquerPasFait()).toEqual({ title: "penalties.penaltyApplied" });
  });

  it("CA-27 toast pénalité déjà appliquée", async () => {
    mutateAsyncMock.mockResolvedValue(false);
    const arg = await cliquerPasFait();
    expect(arg).toEqual({ title: "taskList.notDoneAlreadyPenalized" });
    expect(arg.variant).toBeUndefined();
  });

  it("CA-28 message traduit task_not_pending", async () => {
    mutateAsyncMock.mockRejectedValue({ message: "task_not_pending" });
    const arg = await cliquerPasFait();
    expect(arg).toEqual({ title: "common.error", description: "taskList.notDoneNotPending", variant: "destructive" });
    expect(JSON.stringify(toastMock.mock.calls)).not.toContain("task_not_pending");
  });

  it("CA-29 autre erreur inchangée", async () => {
    mutateAsyncMock.mockRejectedValue(new Error("forbidden"));
    expect(await cliquerPasFait()).toEqual({ title: "common.error", description: "forbidden", variant: "destructive" });
  });

  it("CA-30 clés i18n fr et en", () => {
    for (const cle of ["notDoneAlreadyPenalized", "notDoneNotPending"] as const) {
      const valeurFr = fr.taskList[cle];
      const valeurEn = en.taskList[cle];
      expect(typeof valeurFr).toBe("string");
      expect(typeof valeurEn).toBe("string");
      expect(valeurFr.trim()).not.toBe("");
      expect(valeurEn.trim()).not.toBe("");
      expect(valeurFr).not.toBe(valeurEn);
    }
  });
});
