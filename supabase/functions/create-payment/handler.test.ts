import assert from "node:assert/strict";
import { type CreatePaymentDeps, handleCreatePayment } from "./handler.ts";

const PARENT = { id: "user-parent", email: "parent@example.test" };

function requete(auth: string | null = "Bearer jeton"): Request {
  const headers = new Headers({ origin: "https://app.example.test" });
  if (auth) headers.set("Authorization", auth);
  return new Request("http://localhost/create-payment", { method: "POST", headers });
}

function deps(surcharge: Partial<CreatePaymentDeps> = {}) {
  const sessions: Parameters<CreatePaymentDeps["createSession"]>[0][] = [];
  const d: CreatePaymentDeps = {
    priceId: "price_test_famille",
    getUser: () => Promise.resolve(PARENT),
    isParent: () => Promise.resolve(true),
    findCustomerId: () => Promise.resolve(undefined),
    createSession: (p) => {
      sessions.push(p);
      return Promise.resolve({ url: "https://checkout.example.test/s" });
    },
    ...surcharge,
  };
  return { d, sessions };
}

Deno.test("create_payment_controle_acces_et_reference", async () => {
  const anonyme = deps({ getUser: () => Promise.resolve(null) });
  const sansJeton = await handleCreatePayment(requete(null), anonyme.d);
  assert.equal(sansJeton.status, 401);
  assert.deepEqual(await sansJeton.json(), { error: "unauthorized" });
  const jetonInvalide = await handleCreatePayment(requete(), anonyme.d);
  assert.equal(jetonInvalide.status, 401);
  await jetonInvalide.body?.cancel();

  const enfant = deps({ isParent: () => Promise.resolve(false) });
  const refus = await handleCreatePayment(requete(), enfant.d);
  assert.equal(refus.status, 403);
  assert.deepEqual(await refus.json(), { error: "forbidden" });
  assert.deepEqual([...anonyme.sessions, ...enfant.sessions], []);

  const parent = deps();
  const ok = await handleCreatePayment(requete(), parent.d);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { url: "https://checkout.example.test/s" });
  assert.equal(parent.sessions.length, 1);
  assert.equal(parent.sessions[0].client_reference_id, PARENT.id);
  assert.deepEqual(parent.sessions[0].metadata, { user_id: PARENT.id });
  assert.equal(parent.sessions[0].customer_email, PARENT.email);
  assert.equal(parent.sessions[0].success_url, "https://app.example.test/payment-success");
});

Deno.test("client_stripe_existant_reutilise", async () => {
  const { d, sessions } = deps({ findCustomerId: () => Promise.resolve("cus_test") });
  const res = await handleCreatePayment(requete(), d);
  assert.equal(res.status, 200);
  await res.body?.cancel();
  assert.equal(sessions[0].customer, "cus_test");
  assert.equal(sessions[0].customer_email, undefined);
});

Deno.test("create_payment_prix_non_configure", async () => {
  for (const priceId of [undefined, "", "   "]) {
    let clientCherche = false;
    const { d, sessions } = deps({
      priceId,
      findCustomerId: () => {
        clientCherche = true;
        return Promise.resolve(undefined);
      },
    });
    const res = await handleCreatePayment(requete(), d);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "payment_not_configured" });
    assert.equal(clientCherche, false);
    assert.deepEqual(sessions, []);
  }
});

Deno.test("create_payment_prix_configure", async () => {
  const { d, sessions } = deps({ priceId: " price_test_conf " });
  const res = await handleCreatePayment(requete(), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { url: "https://checkout.example.test/s" });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].priceId, "price_test_conf");
  assert.equal(sessions[0].client_reference_id, PARENT.id);
  assert.deepEqual(sessions[0].metadata, { user_id: PARENT.id });
});

Deno.test("create_payment_echec_stripe", async () => {
  const sansUrl = deps({ priceId: "price_test_conf", createSession: () => Promise.resolve({ url: null }) });
  const leve = deps({ priceId: "price_test_conf", createSession: () => Promise.reject(new Error("stripe")) });
  for (const { d } of [sansUrl, leve]) {
    const res = await handleCreatePayment(requete(), d);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "payment_creation_failed" });
  }
});
