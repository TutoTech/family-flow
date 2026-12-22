import assert from "node:assert/strict";
import { type CheckoutSessionLite, estSessionDeLUtilisateur, handleVerifyPayment, type VerifyPaymentDeps } from "./handler.ts";

const PARENT = { id: "user-parent", email: "parent@example.test" };

function requete(auth: string | null = "Bearer jeton"): Request {
  const headers = new Headers();
  if (auth) headers.set("Authorization", auth);
  return new Request("http://localhost/verify-payment", { method: "POST", headers });
}

function session(surcharge: Partial<CheckoutSessionLite> = {}): CheckoutSessionLite {
  return {
    mode: "payment",
    payment_status: "paid",
    payment_intent: "pi_test_1",
    client_reference_id: PARENT.id,
    metadata: { user_id: PARENT.id },
    ...surcharge,
  };
}

function deps(surcharge: Partial<VerifyPaymentDeps> = {}, sessions: CheckoutSessionLite[] = [session()]) {
  const state = { claims: [] as string[], stripe: 0 };
  const d: VerifyPaymentDeps = {
    getUser: () => Promise.resolve(PARENT),
    isParent: () => Promise.resolve(true),
    getFamily: () => Promise.resolve({ familyId: "foyer-a", plan: "free" }),
    listSessions: () => {
      state.stripe++;
      return Promise.resolve(sessions);
    },
    claim: (familyId, pi) => {
      state.claims.push(`${familyId}|${pi}`);
      return Promise.resolve({ data: "ok", error: null });
    },
    ...surcharge,
  };
  return { d, state };
}

Deno.test("refus_non_authentifie_et_enfant", async () => {
  const anonyme = deps({ getUser: () => Promise.resolve(null) });
  const sansJeton = await handleVerifyPayment(requete(null), anonyme.d);
  assert.equal(sansJeton.status, 401);
  assert.deepEqual(await sansJeton.json(), { error: "unauthorized" });
  const inconnu = await handleVerifyPayment(requete(), anonyme.d);
  assert.equal(inconnu.status, 401);
  await inconnu.body?.cancel();

  const enfant = deps({ isParent: () => Promise.resolve(false) });
  const res = await handleVerifyPayment(requete(), enfant.d);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "forbidden" });
  assert.equal(anonyme.state.stripe + enfant.state.stripe, 0);
  assert.deepEqual([...anonyme.state.claims, ...enfant.state.claims], []);
});

Deno.test("succes_parent_session_liee", async () => {
  const { d, state } = deps();
  const res = await handleVerifyPayment(requete(), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { plan: "family" });
  assert.deepEqual(state.claims, ["foyer-a|pi_test_1"]);
});

Deno.test("ignore_client_reference_id_different", async () => {
  const { d, state } = deps({}, [session({ client_reference_id: "autre-user-id", metadata: {} })]);
  const res = await handleVerifyPayment(requete(), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { plan: "free" });
  assert.deepEqual(state.claims, []);
});

Deno.test("ignore_session_sans_lien_utilisateur_et_metadata_discordante", async () => {
  for (const s of [
    session({ client_reference_id: null, metadata: {} }),
    session({ client_reference_id: null, metadata: { user_id: "autre-user-id" } }),
    // Un seul champ concordant ne suffit pas si l'autre désigne quelqu'un d'autre.
    session({ client_reference_id: PARENT.id, metadata: { user_id: "autre-user-id" } }),
  ]) {
    const { d, state } = deps({}, [s]);
    const res = await handleVerifyPayment(requete(), d);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { plan: "free" });
    assert.deepEqual(state.claims, []);
  }
});

Deno.test("session_liee_par_un_seul_champ_acceptee", () => {
  assert.equal(estSessionDeLUtilisateur(session({ client_reference_id: null }), PARENT.id), true);
  assert.equal(estSessionDeLUtilisateur(session({ metadata: null }), PARENT.id), true);
  assert.equal(estSessionDeLUtilisateur(session({ payment_status: "unpaid" }), PARENT.id), false);
  assert.equal(estSessionDeLUtilisateur(session({ mode: "subscription" }), PARENT.id), false);
  assert.equal(estSessionDeLUtilisateur(session({ payment_intent: null }), PARENT.id), false);
});

Deno.test("refus_paiement_deja_consomme", async () => {
  const appels: string[] = [];
  const { d } = deps({
    claim: (familyId, pi) => {
      appels.push(`${familyId}|${pi}`);
      return Promise.resolve({ data: "payment_already_used", error: null });
    },
  });
  const res = await handleVerifyPayment(requete(), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "payment_already_used" });
  assert.deepEqual(appels, ["foyer-a|pi_test_1"]);
});

Deno.test("paiement_deja_consomme_puis_autre_session_valide", async () => {
  const sessions = [session({ payment_intent: "pi_pris" }), session({ payment_intent: "pi_libre" })];
  const { d } = deps({
    claim: (_f, pi) => Promise.resolve({ data: pi === "pi_pris" ? "payment_already_used" : "ok", error: null }),
  }, sessions);
  const res = await handleVerifyPayment(requete(), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { plan: "family" });
});

Deno.test("refus_remplacement_paiement_foyer", async () => {
  const { d } = deps({ claim: () => Promise.resolve({ data: "family_already_has_payment", error: null }) });
  const res = await handleVerifyPayment(requete(), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "family_already_has_payment" });
});

Deno.test("idempotence_meme_foyer", async () => {
  // Foyer déjà payant : réponse immédiate, sans Stripe ni écriture.
  const deja = deps({ getFamily: () => Promise.resolve({ familyId: "foyer-a", plan: "family" }) });
  const res = await handleVerifyPayment(requete(), deja.d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { plan: "family" });
  assert.equal(deja.state.stripe, 0);
  assert.deepEqual(deja.state.claims, []);
});

Deno.test("sans_foyer_sans_session_et_erreur_rpc", async () => {
  const sansFoyer = deps({ getFamily: () => Promise.resolve({ familyId: null, plan: null }) });
  const r1 = await handleVerifyPayment(requete(), sansFoyer.d);
  assert.deepEqual(await r1.json(), { plan: "free" });
  assert.equal(sansFoyer.state.stripe, 0);

  const aucune = deps({}, []);
  const r2 = await handleVerifyPayment(requete(), aucune.d);
  assert.deepEqual(await r2.json(), { plan: "free" });

  const erreur = deps({ claim: () => Promise.resolve({ data: null, error: { message: "boom" } }) });
  const r3 = await handleVerifyPayment(requete(), erreur.d);
  assert.equal(r3.status, 500);
  await r3.body?.cancel();
});

Deno.test("verify_payment_paiement_rembourse", async () => {
  // Paiement remboursé (ligne « revoquer » du journal du webhook) : le foyer reste au plan gratuit, sans erreur.
  const rembourse = deps({ claim: () => Promise.resolve({ data: "payment_refunded", error: null }) });
  const res = await handleVerifyPayment(requete(), rembourse.d);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { plan: "free" });

  // Une autre session liée, non remboursée, reste réclamable.
  const reponses = ["payment_refunded", "ok"];
  const ensuite = deps(
    { claim: () => Promise.resolve({ data: reponses.shift(), error: null }) },
    [session(), session({ payment_intent: "pi_test_2" })],
  );
  const res2 = await handleVerifyPayment(requete(), ensuite.d);
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), { plan: "family" });
});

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

const ERREUR_VERIFICATION = { error: "Une erreur est survenue lors de la vérification du paiement." };

Deno.test("verify_payment_journal_erreur_stripe_sans_email", async () => {
  const erreurStripe = Object.assign(new Error("No such customer: parent@example.test"), {
    type: "StripeInvalidRequestError",
    code: "resource_missing",
    requestId: "req_test",
    param: "email",
    raw: { message: "parent@example.test" },
  });
  const { d } = deps({ listSessions: () => Promise.reject(erreurStripe) });
  const { resultat: res, appels } = await captureJournal(() => handleVerifyPayment(requete(), d));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), ERREUR_VERIFICATION);
  assert.deepEqual(appels, [[
    "verify-payment : échec de la vérification",
    { type: "StripeInvalidRequestError", code: "resource_missing", requestId: "req_test" },
  ]]);
  assert.equal(JSON.stringify(appels).includes(PARENT.email), false);
});

Deno.test("verify_payment_journal_erreur_claim_code_seul", async () => {
  const erreur = { message: "m parent@example.test", details: "d parent@example.test", hint: "h", code: "P0001" };
  const { d } = deps({ claim: () => Promise.resolve({ data: null, error: erreur }) });
  const { resultat: res, appels } = await captureJournal(() => handleVerifyPayment(requete(), d));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), ERREUR_VERIFICATION);
  assert.deepEqual(appels, [["verify-payment : échec de claim_stripe_payment", { code: "P0001" }]]);
  assert.equal(JSON.stringify(appels).includes(PARENT.email), false);
});
