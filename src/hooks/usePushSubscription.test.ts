import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));

import { fetchVapidPublicKey } from "./usePushSubscription";

describe("fetchVapidPublicKey", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("interroge push-vapid-key par le client Supabase, sans reconstruire d'adresse *.supabase.co", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    invoke.mockResolvedValue({ data: { publicKey: "cle-publique" }, error: null });

    await expect(fetchVapidPublicKey()).resolves.toBe("cle-publique");
    expect(invoke).toHaveBeenCalledWith("push-vapid-key", { method: "GET" });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("renvoie null si la fonction répond en erreur", async () => {
    invoke.mockResolvedValue({ data: null, error: new Error("VAPID not configured") });
    await expect(fetchVapidPublicKey()).resolves.toBeNull();
  });

  it("renvoie null si la réponse ne contient pas de clé", async () => {
    invoke.mockResolvedValue({ data: {}, error: null });
    await expect(fetchVapidPublicKey()).resolves.toBeNull();
  });
});
