import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// WORK-547 : la pastille du compteur des filtres de tâches doit atteindre 4,5:1, filtre actif comme inactif.
const { toastMock } = vi.hoisted(() => ({ toastMock: vi.fn() }));

const modele = {
  description: null,
  icon: null,
  points_reward: 10,
  requires_photo: false,
  is_obligatory: false,
  display_order: 0,
  bg_color: null,
  child_bg_color: null,
};
const echeance = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
const tachePending = {
  id: "instance-1",
  task_template_id: "modele-1",
  assigned_to_user_id: "enfant-1",
  status: "pending",
  due_at: echeance,
  task_template: { ...modele, title: "Ranger sa chambre" },
};
const tacheValidee = {
  id: "instance-2",
  task_template_id: "modele-2",
  assigned_to_user_id: "enfant-1",
  status: "validated",
  due_at: echeance,
  task_template: { ...modele, title: "Mettre la table", display_order: 1 },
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
    tasks: [tachePending, tacheValidee],
    isLoading: false,
    timezone: "Europe/Paris",
    completeTask: { mutateAsync: vi.fn() },
    skipTask: { mutateAsync: vi.fn() },
    updateChildTaskColor: { mutateAsync: vi.fn() },
  }),
}));

import ChildTaskList from "@/components/dashboard/ChildTaskList";

/** Pastilles : span enfant direct d'un bouton de filtre, dont le texte est le compteur. */
function pastilles(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("button > span")).filter((el) =>
    /^\d+$/.test(el.textContent ?? ""),
  );
}

describe("ChildTaskList — pastille du compteur des filtres", () => {
  it("CA-04 : pastilles en couleurs contrastées", () => {
    render(<ChildTaskList />);
    expect(screen.getByText("Ranger sa chambre")).toBeInTheDocument();

    const toutes = pastilles();
    const active = toutes.filter((el) => el.textContent === "2");
    const inactives = toutes.filter((el) => el.textContent === "1");
    expect(active).toHaveLength(1);
    expect(inactives.length).toBeGreaterThan(0);

    expect(active[0]).toHaveClass("bg-primary-foreground", "text-primary");
    for (const el of inactives) {
      expect(el).toHaveClass("bg-background", "text-foreground");
    }
    for (const el of toutes) {
      expect(el).not.toHaveClass("text-muted-foreground");
      expect(el).not.toHaveClass("bg-muted-foreground/10");
    }
  });
});
