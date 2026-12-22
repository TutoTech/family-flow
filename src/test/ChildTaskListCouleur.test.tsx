import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// WORK-459 : couleur de fond choisie par l'enfant sur une tâche du jour.
const { mutateAsyncMock, toastMock } = vi.hoisted(() => ({
  mutateAsyncMock: vi.fn(),
  toastMock: vi.fn(),
}));

const tache = {
  id: "instance-1",
  task_template_id: "modele-1",
  assigned_to_user_id: "enfant-1",
  status: "pending",
  due_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
  task_template: {
    title: "Ranger sa chambre",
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
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "enfant-1" } }) }));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({ isImpersonating: false, activeProfile: null }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("@/hooks/useTasks", () => ({
  useTodayTasks: () => ({
    tasks: [tache],
    isLoading: false,
    timezone: "Europe/Paris",
    completeTask: { mutateAsync: vi.fn() },
    skipTask: { mutateAsync: vi.fn() },
    updateChildTaskColor: { mutateAsync: mutateAsyncMock },
  }),
}));

import ChildTaskList from "@/components/dashboard/ChildTaskList";

async function choisirRouge() {
  const user = userEvent.setup();
  render(<ChildTaskList />);
  await user.click(screen.getByRole("button", { name: "childTasks.myColor" }));
  await user.click(await screen.findByTitle("Rouge"));
}

describe("ChildTaskList — couleur de fond choisie par l'enfant", () => {
  beforeEach(() => {
    mutateAsyncMock.mockReset();
    toastMock.mockReset();
  });

  it("CA-12 : choisir « Rouge » envoie le modèle et la couleur, sans toast d'erreur", async () => {
    mutateAsyncMock.mockResolvedValue(undefined);
    await choisirRouge();

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    expect(mutateAsyncMock).toHaveBeenCalledWith({ templateId: "modele-1", color: "bg-red-100 dark:bg-red-900/40" });
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("CA-13 : un refus de la base affiche le message traduit, jamais le message technique", async () => {
    mutateAsyncMock.mockRejectedValue({ message: "forbidden", code: "42501" });
    await choisirRouge();

    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(toastMock).toHaveBeenCalledWith({
      title: "common.error",
      description: "childTasks.colorUpdateError",
      variant: "destructive",
    });
    expect(JSON.stringify(toastMock.mock.calls)).not.toContain("forbidden");
  });
});
