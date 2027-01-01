import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// WORK-576 : les listes de filtre n'avaient pas de nom pour les lecteurs d'écran (axe `button-name`).
const inerte = { mutateAsync: vi.fn() };
const enfants = [
  { user_id: "enfant-1", name: "Sam" },
  { user_id: "enfant-2", name: "Alex" },
];

vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: vi.fn() } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "parent-1" }, role: "parent" }) }));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({ isImpersonating: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/dashboard/CreateTaskDialog", () => ({ default: () => null }));
vi.mock("@/hooks/useTasks", () => ({
  useTodayTasks: () => ({
    tasks: [
      {
        id: "instance-1",
        task_template_id: "modele-1",
        assigned_to_user_id: "enfant-1",
        status: "pending",
        display_order: 0,
        due_at: "2027-01-01T18:00:00Z",
        evidence: [],
        task_template: { title: "Mettre la table", points_reward: 10, display_order: 0 },
      },
    ],
    isLoading: false,
    validateTask: inerte,
    resetTask: inerte,
    reorderDailyTasks: inerte,
    markNotDone: inerte,
  }),
  useFamilyChildren: () => ({ data: enfants }),
}));
vi.mock("@/hooks/useActivityHistory", () => ({
  useActivityHistory: () => ({
    data: [
      {
        id: "a1",
        type: "task_validated",
        title: "Mettre la table",
        icon: "🍽",
        points: 10,
        timestamp: "2027-01-01T10:00:00Z",
        childId: "enfant-1",
        childName: "Sam",
      },
    ],
    isLoading: false,
  }),
}));
vi.mock("@/hooks/useWeeklyStats", () => ({
  useWeeklyStats: () => ({ dailyStats: [], weeklyStats: [], loading: false }),
}));
// Les graphiques ne sont pas l'objet du test et jsdom n'a pas de ResizeObserver.
vi.mock("recharts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("recharts")>()),
  ResponsiveContainer: () => null,
}));

import ParentTaskList from "@/components/dashboard/ParentTaskList";
import ActivityHistory from "@/components/dashboard/ActivityHistory";
import StatsCharts from "@/components/dashboard/StatsCharts";

async function afficher(lng: "fr" | "en", ecran: ReactNode) {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  render(<I18nextProvider i18n={i18n}>{ecran}</I18nextProvider>);
}

const LANGUES = [
  { titre: "noms en français", lng: "fr", parEnfant: "Filtrer par enfant", parType: "Filtrer par type d'activité" },
  { titre: "noms en anglais", lng: "en", parEnfant: "Filter by child", parType: "Filter by activity type" },
] as const;

describe.each(LANGUES)("$titre", ({ lng, parEnfant, parType }) => {
  it("Tâches du jour : filtre par enfant", async () => {
    await afficher(lng, <ParentTaskList />);
    expect(screen.getByRole("combobox", { name: parEnfant })).toBeInTheDocument();
  });

  it("Historique : filtres par type et par enfant", async () => {
    await afficher(lng, <ActivityHistory />);
    expect(screen.getByRole("combobox", { name: parType })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: parEnfant })).toBeInTheDocument();
  });

  it("Statistiques : filtre par enfant", async () => {
    await afficher(lng, <StatsCharts />);
    expect(screen.getByRole("combobox", { name: parEnfant })).toBeInTheDocument();
  });
});
