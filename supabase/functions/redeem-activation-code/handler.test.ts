import assert from "node:assert/strict";
import { handleRedeem, type RedeemDeps } from "./handler.ts";

const PARENT = { id: "user-parent" };

function requete(code: unknown, auth: string | null = "Bearer jeton"): Request {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (auth) headers.set("Authorization", auth);
  return new Request("http://localhost/redeem", { method: "POST", headers, body: JSON.stringify({ code }) });
}

function deps(surcharge: Partial<RedeemDeps> = {}) {
  const appels: string[] = [];
  const d: RedeemDeps = {
    getUser: () => Promise.resolve(PARENT),
    isParent: () => Promise.resolve(true),
    redeem: (code, userId) => {
      appels.push(`${code}|${userId}`);
      return Promise.resolve({ data: { status: "ok", plan: "family" }, error: null });
    },
    ...surcharge,
  };
  return { d, appels };
}

Deno.test("redeem_valide_parent", async () => {
  const { d, appels } = deps();
  const res = await handleRedeem(requete("  abcd-1234 "), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, plan: "family" });
  assert.deepEqual(appels, ["ABCD-1234|user-parent"]);
});

Deno.test("refus_code_deja_utilise", async () => {
  const { d } = deps({ redeem: () => Promise.resolve({ data: { status: "code_already_used" }, error: null }) });
  const res = await handleRedeem(requete("ABCD-1234"), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "code_already_used" });
});

Deno.test("refus_erreur_rpc", async () => {
  // L'échec de la mise à niveau du foyer annule le code côté SQL : jamais de succès affiché.
  const { d } = deps({ redeem: () => Promise.resolve({ data: null, error: { message: "family_not_found" } }) });
  const res = await handleRedeem(requete("ABCD-1234"), d);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "internal_error" });
});

Deno.test("refus_non_authentifie_et_enfant", async () => {
  const { d, appels } = deps({ getUser: () => Promise.resolve(null) });
  const sansEntete = await handleRedeem(requete("ABCD-1234", null), d);
  assert.equal(sansEntete.status, 401);
  assert.deepEqual(await sansEntete.json(), { error: "unauthorized" });
  const jetonInconnu = await handleRedeem(requete("ABCD-1234"), d);
  assert.equal(jetonInconnu.status, 401);
  await jetonInconnu.body?.cancel();

  const enfant = deps({ isParent: () => Promise.resolve(false) });
  const res = await handleRedeem(requete("ABCD-1234"), enfant.d);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "forbidden" });
  assert.deepEqual([...appels, ...enfant.appels], []);
});

Deno.test("mapping_statuts_et_validation", async () => {
  const cas: Array<[string, number]> = [["no_family", 400], ["code_not_found", 404], ["inconnu", 500]];
  for (const [status, http] of cas) {
    const { d } = deps({ redeem: () => Promise.resolve({ data: { status }, error: null }) });
    const res = await handleRedeem(requete("ABCD-1234"), d);
    assert.equal(res.status, http, status);
    await res.body?.cancel();
  }
  for (const code of ["abc", "X".repeat(41), 42, undefined]) {
    const { d, appels } = deps();
    const res = await handleRedeem(requete(code), d);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "invalid_code" });
    assert.deepEqual(appels, []);
  }
});
