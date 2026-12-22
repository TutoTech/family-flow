import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// WORK-461 : « Pas fait » passe par une seule RPC ; la déduction est faite en base, jamais par le client.
const mocks = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  /** Tables lues ou écrites par le hook, et méthodes appelées dessus. */
  tables: [] as string[],
  methodes: [] as { table: string; methode: string }[],
}));

// Constructeur de requête doublé : enregistre chaque table et chaque méthode, et répond une liste vide.
function requete(table: string) {
  const constructeur: Record<string, unknown> = {};
  for (const methode of ["select", "eq", "update", "insert", "upsert", "delete", "single", "maybeSingle", "gte"]) {
    constructeur[methode] = (..._args: unknown[]) => {
      mocks.methodes.push({ table, methode });
      return constructeur;
    };
  }
  constructeur.then = (resoudre: (valeur: { data: unknown[]; error: null }) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(resoudre);
  return constructeur;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpcMock,
    from: (table: string) => {
      mocks.tables.push(table);
      return requete(table);
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "parent-1" }, profile: { family_id: "fam-1" } }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({}) }));
vi.mock("@/hooks/useFamilyTimezone", () => ({
  useFamilyTimezone: () => ({ timezone: "Europe/Paris", isLoading: false }),
}));

import { useTodayTasks } from "@/hooks/useTasks";

const RPC = "marquer_tache_non_faite";

async function preparer(reponse: { data: unknown; error: unknown }) {
  mocks.rpcMock.mockImplementation(async (nom: string) =>
    nom === RPC ? reponse : { data: null, error: null },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidateSpy = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useTodayTasks(), { wrapper });
  // Laisse le chargement initial (génération du jour puis invalidation, liste des tâches) se terminer, puis
  // oublie ses invalidations : seules celles de la mutation comptent.
  await waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["today-tasks"] }));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  invalidateSpy.mockClear();
  return { result, invalidateSpy };
}

const appelsRpc = () => mocks.rpcMock.mock.calls.filter(([nom]) => nom === RPC);
const tablesInterdites = () =>
  mocks.tables.filter((table) => ["child_stats", "penalties_log", "family_settings"].includes(table));
const ecrituresTaches = () =>
  mocks.methodes.filter((m) => m.table === "task_instances" && ["update", "insert", "upsert", "delete"].includes(m.methode));

describe("markNotDone (WORK-461)", () => {
  beforeEach(() => {
    mocks.rpcMock.mockReset();
    mocks.tables.length = 0;
    mocks.methodes.length = 0;
  });

  it("CA-23 n'appelle que la RPC et n'écrit jamais child_stats", async () => {
    const { result } = await preparer({ data: true, error: null });

    await expect(result.current.markNotDone.mutateAsync("inst-1")).resolves.toBe(true);

    expect(appelsRpc()).toEqual([[RPC, { _task_instance_id: "inst-1" }]]);
    expect(tablesInterdites()).toEqual([]);
    expect(ecrituresTaches()).toEqual([]);
  });

  it("CA-24 renvoie false sans nouvelle pénalité", async () => {
    const { result } = await preparer({ data: false, error: null });

    await expect(result.current.markNotDone.mutateAsync("inst-1")).resolves.toBe(false);

    expect(appelsRpc()).toHaveLength(1);
    expect(mocks.tables).not.toContain("child_stats");
  });

  it("CA-25 rejette et invalide today-tasks", async () => {
    const erreur = { message: "task_not_pending", code: "55000" };
    const { result, invalidateSpy } = await preparer({ data: null, error: erreur });

    await expect(result.current.markNotDone.mutateAsync("inst-1")).rejects.toBe(erreur);

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["today-tasks"] });
    expect(mocks.tables).not.toContain("child_stats");
  });
});
