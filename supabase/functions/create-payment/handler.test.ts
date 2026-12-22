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
    siteUrl: "https://app.example.test",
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

const ORIGINE_PROD = "https://stop-repeat.tutotech.org";

/** Remplace console.error le temps de l'appel et renvoie les arguments reçus à chaque appel. */
async function captureJournal<T>(action: () => Promise<T>): Promise<{ resultat: T; appels: unknown[][] }> {
  const appels: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    appels.push(args);
  };
  try {
    const resultat = await action();
    return { resultat, appels };
  } finally {
    console.error = original;
  }
}

function requeteAvecOrigine(origine: string | null): Request {
  const headers = new Headers({ Authorization: "Bearer jeton" });
  if (origine) headers.set("origin", origine);
  return new Request("http://localhost/create-payment", { method: "POST", headers });
}

function erreurStripeImitee(): Error {
  return Object.assign(new Error("No such customer: parent@example.test"), {
    type: "StripeInvalidRequestError",
    code: "resource_missing",
    requestId: "req_test",
    param: "email",
    raw: { message: "parent@example.test" },
  });
}

Deno.test("create_payment_origine_appelant_ignoree", async () => {
  const { d, sessions } = deps({ siteUrl: "https://app.example.test" });
  const res = await handleCreatePayment(requeteAvecOrigine("https://exemple.invalid"), d);
  assert.equal(res.status, 200);
  await res.body?.cancel();
  assert.equal(sessions[0].success_url, "https://app.example.test/payment-success");
  assert.equal(sessions[0].cancel_url, "https://app.example.test/dashboard");
});

Deno.test("create_payment_sans_entete_origin", async () => {
  const { d, sessions } = deps({ siteUrl: "https://app.example.test" });
  const res = await handleCreatePayment(requeteAvecOrigine(null), d);
  assert.equal(res.status, 200);
  await res.body?.cancel();
  assert.equal(sessions[0].success_url, "https://app.example.test/payment-success");
  assert.equal(sessions[0].cancel_url, "https://app.example.test/dashboard");
});

Deno.test("create_payment_site_url_absent", async () => {
  for (const siteUrl of [undefined, "", "   "]) {
    const { d, sessions } = deps({ siteUrl });
    const { resultat: res, appels } = await captureJournal(() =>
      handleCreatePayment(requeteAvecOrigine("https://exemple.invalid"), d)
    );
    assert.equal(res.status, 200, `siteUrl=${JSON.stringify(siteUrl)}`);
    await res.body?.cancel();
    assert.equal(sessions[0].success_url, `${ORIGINE_PROD}/payment-success`);
    assert.equal(sessions[0].cancel_url, `${ORIGINE_PROD}/dashboard`);
    assert.deepEqual(appels, [["create-payment : PUBLIC_SITE_URL absent, origine par défaut"]]);
  }
});

Deno.test("create_payment_site_url_invalide", async () => {
  for (const siteUrl of ["pas une url", "ftp://app.example.test", "http://app.example.test", "javascript:alert(1)"]) {
    const { d, sessions } = deps({ siteUrl });
    const { resultat: res, appels } = await captureJournal(() =>
      handleCreatePayment(requeteAvecOrigine("https://exemple.invalid"), d)
    );
    assert.equal(res.status, 200, `siteUrl=${siteUrl}`);
    await res.body?.cancel();
    assert.equal(sessions[0].success_url, `${ORIGINE_PROD}/payment-success`);
    assert.equal(sessions[0].cancel_url, `${ORIGINE_PROD}/dashboard`);
    assert.deepEqual(appels, [["create-payment : PUBLIC_SITE_URL invalide, origine par défaut"]]);
  }
});

Deno.test("create_payment_site_url_local", async () => {
  for (const siteUrl of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
    const { d, sessions } = deps({ siteUrl });
    const { resultat: res, appels } = await captureJournal(() => handleCreatePayment(requeteAvecOrigine(null), d));
    assert.equal(res.status, 200);
    await res.body?.cancel();
    assert.equal(sessions[0].success_url, `${siteUrl}/payment-success`);
    assert.equal(sessions[0].cancel_url, `${siteUrl}/dashboard`);
    assert.deepEqual(appels, []);
  }
});

Deno.test("create_payment_site_url_normalisee", async () => {
  const { d, sessions } = deps({ siteUrl: "https://app.example.test/chemin/?q=1#f" });
  const res = await handleCreatePayment(requeteAvecOrigine(null), d);
  assert.equal(res.status, 200);
  await res.body?.cancel();
  assert.equal(sessions[0].success_url, "https://app.example.test/payment-success");
  assert.equal(sessions[0].cancel_url, "https://app.example.test/dashboard");
});

Deno.test("create_payment_journal_erreur_stripe_sans_email", async () => {
  const { d } = deps({ findCustomerId: () => Promise.reject(erreurStripeImitee()) });
  const { resultat: res, appels } = await captureJournal(() => handleCreatePayment(requete(), d));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "payment_creation_failed" });
  assert.deepEqual(appels, [[
    "create-payment : échec de la création du paiement",
    { type: "StripeInvalidRequestError", code: "resource_missing", requestId: "req_test" },
  ]]);
  assert.equal(JSON.stringify(appels).includes("parent@example.test"), false);
});

Deno.test("create_payment_journal_erreur_inattendue", async () => {
  const { d } = deps({ createSession: () => Promise.reject(new Error("boom parent@example.test")) });
  const { resultat: res, appels } = await captureJournal(() => handleCreatePayment(requete(), d));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "payment_creation_failed" });
  assert.deepEqual(appels, [["create-payment : échec de la création du paiement"]]);
  assert.equal(JSON.stringify(appels).includes("parent@example.test"), false);
});

Deno.test("create_payment_ordre_sans_jeton_sans_prix", async () => {
  let stripeAppele = false;
  const { d, sessions } = deps({
    priceId: undefined,
    getUser: () => Promise.resolve(null),
    findCustomerId: () => {
      stripeAppele = true;
      return Promise.resolve(undefined);
    },
  });
  const res = await handleCreatePayment(requete(null), d);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "unauthorized" });
  assert.equal(stripeAppele, false);
  assert.deepEqual(sessions, []);
});

Deno.test("create_payment_ordre_enfant_sans_prix", async () => {
  let stripeAppele = false;
  const { d, sessions } = deps({
    priceId: undefined,
    isParent: () => Promise.resolve(false),
    findCustomerId: () => {
      stripeAppele = true;
      return Promise.resolve(undefined);
    },
  });
  const res = await handleCreatePayment(requete(), d);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "forbidden" });
  assert.equal(stripeAppele, false);
  assert.deepEqual(sessions, []);
});
