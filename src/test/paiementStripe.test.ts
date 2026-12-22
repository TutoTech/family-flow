import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunctionsHttpError } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mocks.invoke } },
}));

import { CLE_ERREUR_PAIEMENT, ErreurPaiement, cleErreurPaiement, lancerPaiementFamille } from "@/lib/paiementStripe";

function erreurHttp(status: number, corps: unknown) {
  return new FunctionsHttpError(new Response(JSON.stringify(corps), { status }));
}

async function rejetDe(promesse: Promise<unknown>): Promise<ErreurPaiement> {
  const err = await promesse.then(
    () => { throw new Error("la promesse aurait dû être rejetée"); },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ErreurPaiement);
  return err as ErreurPaiement;
}

describe("lancerPaiementFamille", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
  });

  it("redirige vers la session Checkout", async () => {
    const url = "https://checkout.stripe.com/c/pay/cs_test_1";
    mocks.invoke.mockResolvedValue({ data: { url }, error: null });
    const rediriger = vi.fn();

    await lancerPaiementFamille(rediriger);

    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("create-payment");
    expect(rediriger).toHaveBeenCalledTimes(1);
    expect(rediriger).toHaveBeenCalledWith(url);
  });

  it("refuse une URL hors Stripe Checkout", async () => {
    const rediriger = vi.fn();
    for (const url of ["https://exemple.invalid/x", "https://checkout.stripe.com.exemple.invalid/x", undefined, 42]) {
      mocks.invoke.mockResolvedValue({ data: { url }, error: null });
      expect((await rejetDe(lancerPaiementFamille(rediriger))).kind).toBe("generic");
    }
    mocks.invoke.mockResolvedValue({ data: null, error: null });
    expect((await rejetDe(lancerPaiementFamille(rediriger))).kind).toBe("generic");
    expect(rediriger).not.toHaveBeenCalled();
  });

  it("classe 403 en parentOnly", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: erreurHttp(403, { error: "forbidden" }) });
    const rediriger = vi.fn();
    expect((await rejetDe(lancerPaiementFamille(rediriger))).kind).toBe("parentOnly");
    expect(rediriger).not.toHaveBeenCalled();
  });

  it("classe 401 en unauthorized", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: erreurHttp(401, { error: "unauthorized" }) });
    expect((await rejetDe(lancerPaiementFamille(vi.fn()))).kind).toBe("unauthorized");
  });

  it("classe payment_not_configured", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: erreurHttp(500, { error: "payment_not_configured" }) });
    expect((await rejetDe(lancerPaiementFamille(vi.fn()))).kind).toBe("notConfigured");
  });

  it("classe un code inconnu ou hérité du prototype en generic", async () => {
    for (const code of ["payment_creation_failed", "toString", "constructor"]) {
      mocks.invoke.mockResolvedValue({ data: null, error: erreurHttp(500, { error: code }) });
      expect((await rejetDe(lancerPaiementFamille(vi.fn()))).kind).toBe("generic");
    }
  });

  it("classe une erreur réseau en generic", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: new Error("réseau") });
    const rediriger = vi.fn();
    expect((await rejetDe(lancerPaiementFamille(rediriger))).kind).toBe("generic");
    expect(rediriger).not.toHaveBeenCalled();
  });
});

describe("cleErreurPaiement", () => {
  it("donne la clé du cas, et la clé générique pour une erreur quelconque", () => {
    expect(cleErreurPaiement(new ErreurPaiement("notConfigured"))).toBe(CLE_ERREUR_PAIEMENT.notConfigured);
    expect(cleErreurPaiement(new Error("x"))).toBe("payment.startErrorGeneric");
  });
});
