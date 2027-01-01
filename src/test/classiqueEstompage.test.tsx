import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { TaskTemplate } from "@/hooks/useTaskTemplates";

// WORK-576 : en Classique, l'estompage par opacité rendait des textes illisibles. Les classes
// d'origine restent (Maison inchangé), des variantes `classique:` les neutralisent.
const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });

const mocks = vi.hoisted(() => ({ templates: [] as TaskTemplate[] }));

function modele(id: string, title: string, surcharge: Partial<TaskTemplate> = {}): TaskTemplate {
  return {
    id,
    title,
    description: null,
    icon: null,
    points_reward: 10,
    due_time: "18:00:00",
    recurrence_type: "daily",
    assigned_to_user_id: null,
    requires_photo: false,
    overdue_penalty_enabled: false,
    overdue_penalty_points: 0,
    is_obligatory: false,
    is_active: true,
    disabled_during_vacation: false,
    display_order: 0,
    bg_color: null,
    child_bg_color: null,
    auto_validate_after_midnight: null,
    created_at: "2027-01-01T00:00:00Z",
    ...surcharge,
  };
}

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: "fr" } }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "enfant-1" }, role: "parent", loading: false }) }));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({ isImpersonating: false, activeProfile: null }) }));
vi.mock("@/hooks/useTaskTemplates", () => ({
  useTaskTemplates: () => ({
    templates: mocks.templates,
    isLoading: false,
    deleteTemplate: mutation(),
    toggleActive: mutation(),
    reorderTemplates: mutation(),
    updateTemplate: mutation(),
  }),
}));
vi.mock("@/hooks/useTasks", () => ({
  useFamilyChildren: () => ({ data: [] }),
  useTodayTasks: () => ({
    tasks: [
      {
        id: "instance-1",
        task_template_id: "modele-1",
        assigned_to_user_id: "enfant-1",
        status: "validated",
        due_at: "2027-01-01T18:00:00Z",
        task_template: {
          title: "Arroser les plantes",
          description: null,
          icon: null,
          points_reward: 10,
          requires_photo: false,
          is_obligatory: false,
          display_order: 0,
          bg_color: "bg-red-100 dark:bg-red-900/40",
          child_bg_color: null,
        },
      },
    ],
    isLoading: false,
    timezone: "Europe/Paris",
    completeTask: mutation(),
    skipTask: mutation(),
    updateChildTaskColor: mutation(),
  }),
}));
vi.mock("@/hooks/useCalendarTasks", () => ({ useCalendarTasks: () => ({ tasks: [], children: [], isLoading: false }) }));
vi.mock("@/hooks/useFamilyTimezone", () => ({ useFamilyTimezone: () => ({ timezone: "Europe/Paris" }) }));
vi.mock("@/hooks/useVacationMode", () => ({ useVacationMode: () => ({ isVacationMode: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/dashboard/EditTaskDialog", () => ({ default: () => null }));
vi.mock("@/components/dashboard/CreateTaskDialog", () => ({ default: () => null }));

import TaskTemplatesPage from "@/pages/TaskTemplates";
import ChildTaskList from "@/components/dashboard/ChildTaskList";
import FamilyCalendar from "@/components/dashboard/FamilyCalendar";

vi.setConfig({ testTimeout: 30000 });

const afficherModeles = (...templates: TaskTemplate[]) => {
  mocks.templates = templates;
  render(
    <MemoryRouter>
      <TaskTemplatesPage />
    </MemoryRouter>,
  );
};

// La carte n'a pas de rôle : on remonte depuis son titre, que l'utilisateur voit.
const carte = (titre: string) => screen.getByText(titre).closest('[class*="rounded-lg"]');

describe("Classique : lisibilité sans estompage (WORK-576)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("modèle inactif", () => {
    afficherModeles(
      modele("t1", "Ranger la chambre", { is_active: false }),
      modele("t2", "Mettre la table", { display_order: 1 }),
    );

    expect(carte("Ranger la chambre")).toHaveClass("opacity-50", "classique:opacity-100", "classique:border-dashed");
    expect(screen.getByText("taskTemplates.inactive")).toBeInTheDocument();
    for (const classe of ["opacity-50", "classique:opacity-100", "classique:border-dashed"]) {
      expect(carte("Mettre la table")).not.toHaveClass(classe);
    }
  });

  it("tâche colorée terminée", () => {
    render(<ChildTaskList />);

    expect(carte("Arroser les plantes")).toHaveClass("opacity-60", "classique:opacity-100");
    // Le filtre porte le même libellé : on cherche le badge dans la carte.
    expect(within(carte("Arroser les plantes") as HTMLElement).getByText("taskList.validated")).toBeInTheDocument();
  });

  it("jour hors du mois", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 15, 12));
    render(<FamilyCalendar />);
    const classes = ["opacity-40", "classique:opacity-100", "classique:bg-muted", "classique:text-muted-foreground"];

    // Janvier 2027 affiche deux « 31 » : le premier est le 31 décembre.
    const jours31 = screen.getAllByRole("button", { name: "31" });
    expect(jours31).toHaveLength(2);
    expect(jours31[0]).toHaveClass(...classes);
    for (const classe of classes) {
      expect(screen.getByRole("button", { name: "12" })).not.toHaveClass(classe);
    }
  });

  it("badge vacances", () => {
    afficherModeles(modele("t1", "Sortir le chien", { disabled_during_vacation: true }));

    const badge = screen.getByText("taskTemplates.vacationSuspended");
    expect(badge).toHaveClass("text-amber-600", "classique:text-warning");
  });
});
