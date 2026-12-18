import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Reponse = { data: unknown; error: null };
interface Constructeur extends PromiseLike<Reponse> {
  select: () => Constructeur;
  eq: () => Constructeur;
  gte: () => Constructeur;
  update: (charge: unknown) => Constructeur;
  insert: (charge: unknown) => Constructeur;
  single: () => Promise<Reponse>;
  maybeSingle: () => Promise<Reponse>;
}

const mocks = vi.hoisted(() => ({
  role: "child" as "parent" | "child",
  /** Écritures reçues par la base doublée, dans l'ordre. */
  ecritures: [] as { table: string; operation: "update" | "insert"; charge: unknown }[],
}));

// Base doublée : les lectures renvoient une tâche, un taux et des statistiques ; les écritures sont enregistrées.
vi.mock("@/integrations/supabase/client", () => {
  const donnees: Record<string, unknown> = {
    task_instances: {
      id: "inst-1",
      assigned_to_user_id: "enfant-1",
      task_template: { title: "Ranger", points_reward: 10, overdue_penalty_enabled: false, overdue_penalty_points: 0 },
    },
    family_settings: { points_to_money_rate: 0.1, timezone: "Europe/Paris" },
    child_stats: { current_points: 100, wallet_balance: 5 },
  };
  const construire = (table: string): Constructeur => {
    const reponse = (): Reponse => ({ data: donnees[table] ?? null, error: null });
    const b: Constructeur = {
      select: () => b,
      eq: () => b,
      gte: () => b,
      update: (charge) => {
        mocks.ecritures.push({ table, operation: "update", charge });
        return b;
      },
      insert: (charge) => {
        mocks.ecritures.push({ table, operation: "insert", charge });
        return b;
      },
      single: async () => reponse(),
      // Aucune pénalité récente : seule la condition de rôle décide d'écrire.
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok, ko) => Promise.resolve(reponse()).then(ok, ko),
    };
    return b;
  };
  return { supabase: { from: construire, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1" }, profile: { family_id: "fam-1" }, role: mocks.role }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({}) }));
vi.mock("@/hooks/useFamilyTimezone", () => ({ useFamilyTimezone: () => ({ timezone: "Europe/Paris", isLoading: false }) }));

import { useTodayTasks } from "@/hooks/useTasks";

function appeler() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useTodayTasks(), { wrapper });
}

const ecrituresSurTable = (table: string) => mocks.ecritures.filter((e) => e.table === table);

describe("CA-21 : markNotDone selon le rôle", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mocks.ecritures.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("enfant : met la tâche à not_done sans écrire dans penalties_log ni child_stats, au premier appel comme après 60 s", async () => {
    mocks.role = "child";
    const { result } = appeler();

    await act(async () => {
      await result.current.markNotDone.mutateAsync("inst-1");
    });
    vi.setSystemTime(Date.now() + 61_000);
    await act(async () => {
      await result.current.markNotDone.mutateAsync("inst-1");
    });

    const taches = ecrituresSurTable("task_instances");
    expect(taches).toHaveLength(2);
    for (const e of taches) expect(e.charge).toMatchObject({ status: "not_done" });
    expect(ecrituresSurTable("penalties_log")).toHaveLength(0);
    expect(ecrituresSurTable("child_stats")).toHaveLength(0);
  });

  it("parent : applique la pénalité et le débit comme avant", async () => {
    mocks.role = "parent";
    const { result } = appeler();

    await act(async () => {
      await result.current.markNotDone.mutateAsync("inst-1");
    });

    expect(ecrituresSurTable("task_instances")).toHaveLength(1);
    expect(ecrituresSurTable("penalties_log")).toEqual([
      expect.objectContaining({
        operation: "insert",
        charge: expect.objectContaining({ child_id: "enfant-1", points_amount: 10, wallet_amount: 1 }),
      }),
    ]);
    expect(ecrituresSurTable("child_stats")).toEqual([
      expect.objectContaining({ operation: "update", charge: { current_points: 90, wallet_balance: 4 } }),
    ]);
  });
});
