import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";
import type { TaskTemplate } from "@/hooks/useTaskTemplates";

const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });

const mocks = vi.hoisted(() => ({ templates: [] as TaskTemplate[] }));

function modele(id: string, title: string, display_order: number): TaskTemplate {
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
    display_order,
    bg_color: null,
    child_bg_color: null,
    auto_validate_after_midnight: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

mocks.templates = [modele("t1", "Ranger la chambre", 0), modele("t2", "Mettre la table", 1)];

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role: "parent", loading: false }) }));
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
vi.mock("@/hooks/useTasks", () => ({ useFamilyChildren: () => ({ data: [] }) }));
vi.mock("@/hooks/useVacationMode", () => ({ useVacationMode: () => ({ isVacationMode: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/dashboard/EditTaskDialog", () => ({ default: () => null }));
vi.mock("@/components/dashboard/CreateTaskDialog", () => ({ default: () => null }));

import TaskTemplatesPage from "@/pages/TaskTemplates";

vi.setConfig({ testTimeout: 30000 });

// L'espace insécable des guillemets français peut être normalisée par le calcul du nom accessible.
const nom = (attendu: string) => (n: string) => n.replace(/\s+/g, " ") === attendu.replace(/\s+/g, " ");

async function afficher(lng: "fr" | "en") {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <TaskTemplatesPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("TaskTemplates : noms accessibles", () => {
  it("FR : boutons de ligne nommés avec le titre", async () => {
    await afficher("fr");
    for (const libelle of [
      "Monter « Ranger la chambre »",
      "Descendre « Ranger la chambre »",
      "Dupliquer « Ranger la chambre »",
      "Modifier « Ranger la chambre »",
      "Supprimer « Ranger la chambre »",
    ]) {
      expect(screen.getByRole("button", { name: nom(libelle) })).toBeInTheDocument();
    }
    expect(screen.getByRole("switch", { name: nom("Tâche « Ranger la chambre » active") })).toBeInTheDocument();
  });

  it("FR : bouton retour nommé", async () => {
    await afficher("fr");
    expect(screen.getByRole("button", { name: "Retour" })).toBeInTheDocument();
  });

  it("EN : noms traduits", async () => {
    await afficher("en");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    for (const libelle of [
      "Move “Ranger la chambre” up",
      "Edit “Mettre la table”",
      "Delete “Mettre la table”",
      "Duplicate “Mettre la table”",
    ]) {
      expect(screen.getByRole("button", { name: nom(libelle) })).toBeInTheDocument();
    }
    expect(screen.getByRole("switch", { name: nom("Task “Mettre la table” active") })).toBeInTheDocument();
  });

  it("FR : le bouton supprimer nommé vise la bonne tâche", async () => {
    await afficher("fr");
    await userEvent.click(screen.getByRole("button", { name: nom("Supprimer « Mettre la table »") }));
    const confirmation = screen.getByRole("alertdialog");
    expect(within(confirmation).getByText(/Mettre la table/)).toBeInTheDocument();
    expect(within(confirmation).queryByText(/Ranger la chambre/)).toBeNull();
  });
});
