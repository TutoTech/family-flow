import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  interpreterEvenement,
  sessionAchetePlanFamille,
  type EvenementStripe,
} from "../../supabase/functions/stripe-webhook/logique";
import { handleStripeWebhook, type StripeWebhookDeps } from "../../supabase/functions/stripe-webhook/handler";

const UTILISATEUR = "0b6f1c3e-2a4d-4e5f-8a9b-1c2d3e4f5a6b";
const PRIX_FAMILLE = "price_test_famille";

function session(surcharge: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "cs_test_1",
    mode: "payment",
    payment_status: "paid",
    payment_intent: "pi_test_1",
    client_reference_id: UTILISATEUR,
    metadata: {},
    ...surcharge,
  };
}

function evenement(type: string, objet: Record<string, unknown>, id = "evt_test_1"): EvenementStripe {
  return { id, type, data: { object: objet } };
}

function requete(signature: string | null = "t=1,v1=signature-test", methode = "POST"): Request {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (signature !== null) headers.set("stripe-signature", signature);
  return new Request("http://localhost/stripe-webhook", {
    method: methode,
    headers,
    body: methode === "POST" ? '{"corps":"brut"}' : undefined,
  });
}

function montage(evt: EvenementStripe, surcharge: Partial<StripeWebhookDeps> = {}) {
  const verifierSignature = vi.fn<StripeWebhookDeps["verifierSignature"]>(() => Promise.resolve(evt));
  const prixDesArticles = vi.fn<StripeWebhookDeps["prixDesArticles"]>(() => Promise.resolve([PRIX_FAMILLE]));
  const traiter = vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.resolve({ data: "ok", error: null }));
  const deps: StripeWebhookDeps = {
    secretWebhook: "secret-de-test",
    prixPlanFamille: PRIX_FAMILLE,
    verifierSignature,
    prixDesArticles,
    traiter,
    ...surcharge,
  };
  return { deps, verifierSignature, prixDesArticles, traiter };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("stripe-webhook — handler", () => {
  it("active le plan sur checkout.session.completed payé", async () => {
    const m = montage(evenement("checkout.session.completed", session()));
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, result: "ok" });
    expect(m.verifierSignature).toHaveBeenCalledWith('{"corps":"brut"}', "t=1,v1=signature-test", "secret-de-test");
    expect(m.prixDesArticles).toHaveBeenCalledWith("cs_test_1");
    expect(m.traiter).toHaveBeenCalledTimes(1);
    expect(m.traiter).toHaveBeenCalledWith({
      eventId: "evt_test_1",
      eventType: "checkout.session.completed",
      action: "activer",
      paymentIntentId: "pi_test_1",
      userId: UTILISATEUR,
    });
  });

  it("active le plan sur async_payment_succeeded", async () => {
    const m = montage(evenement("checkout.session.async_payment_succeeded", session({ client_reference_id: null, metadata: { user_id: UTILISATEUR } })));
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, result: "ok" });
    expect(m.traiter).toHaveBeenCalledTimes(1);
    expect(m.traiter).toHaveBeenCalledWith(expect.objectContaining({
      action: "activer",
      eventType: "checkout.session.async_payment_succeeded",
      userId: UTILISATEUR,
    }));
  });

  it("rétrograde sur remboursement total", async () => {
    const m = montage(evenement("charge.refunded", { id: "ch_test_1", refunded: true, payment_intent: "pi_test_1" }), {
      traiter: vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.resolve({ data: "revoked", error: null })),
    });
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, result: "revoked" });
    expect(m.deps.traiter).toHaveBeenCalledTimes(1);
    expect(m.deps.traiter).toHaveBeenCalledWith({
      eventId: "evt_test_1",
      eventType: "charge.refunded",
      action: "revoquer",
      paymentIntentId: "pi_test_1",
      userId: null,
    });
    // Le remboursement ne dépend pas du produit acheté : aucun appel Stripe supplémentaire.
    expect(m.prixDesArticles).not.toHaveBeenCalled();
  });

  it("refuse une signature invalide", async () => {
    const m = montage(evenement("checkout.session.completed", session()), {
      verifierSignature: vi.fn<StripeWebhookDeps["verifierSignature"]>(() => Promise.reject(new Error("No signatures found"))),
    });
    const res = await handleStripeWebhook(requete("t=1,v1=falsifiee"), m.deps);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_signature" });
    expect(m.traiter).not.toHaveBeenCalled();
    expect(m.prixDesArticles).not.toHaveBeenCalled();
  });

  it("refuse une requête sans signature", async () => {
    for (const signature of [null, "   "]) {
      const m = montage(evenement("checkout.session.completed", session()));
      const res = await handleStripeWebhook(requete(signature), m.deps);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "missing_signature" });
      expect(m.verifierSignature).not.toHaveBeenCalled();
      expect(m.traiter).not.toHaveBeenCalled();
    }
  });

  it("500 si le secret est absent", async () => {
    for (const secretWebhook of [undefined, ""]) {
      const m = montage(evenement("checkout.session.completed", session()), { secretWebhook });
      const res = await handleStripeWebhook(requete(), m.deps);

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "webhook_not_configured" });
      expect(m.verifierSignature).not.toHaveBeenCalled();
      expect(m.traiter).not.toHaveBeenCalled();
    }
  });

  it("500 si le traitement échoue", async () => {
    const enErreur = montage(evenement("checkout.session.completed", session()), {
      traiter: vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.resolve({ data: null, error: { message: "connexion perdue" } })),
    });
    const r1 = await handleStripeWebhook(requete(), enErreur.deps);
    expect(r1.status).toBe(500);
    expect(await r1.json()).toEqual({ error: "processing_failed" });

    // Spec-Nitpick 2 : traiter qui lève donne la même réponse.
    const quiLeve = montage(evenement("charge.refunded", { refunded: true, payment_intent: "pi_test_1" }), {
      traiter: vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.reject(new Error("réseau"))),
    });
    const r2 = await handleStripeWebhook(requete(), quiLeve.deps);
    expect(r2.status).toBe(500);
    expect(await r2.json()).toEqual({ error: "processing_failed" });
  });

  it("refuse une méthode autre que POST", async () => {
    const m = montage(evenement("checkout.session.completed", session()));
    const res = await handleStripeWebhook(requete(null, "GET"), m.deps);

    expect(res.status).toBe(405);
    expect(await res.json()).toEqual({ error: "method_not_allowed" });
    expect(m.verifierSignature).not.toHaveBeenCalled();
    expect(m.traiter).not.toHaveBeenCalled();
  });

  it("acquitte un résultat non nominal sans erreur", async () => {
    const m = montage(evenement("checkout.session.completed", session()), {
      traiter: vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.resolve({ data: "payment_already_used", error: null })),
    });
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, result: "payment_already_used" });
    expect(console.warn).toHaveBeenCalledWith("stripe-webhook : événement à réconcilier", "evt_test_1", "payment_already_used");
  });
});

describe("stripe-webhook — contrôle de l'article payé (ADR)", () => {
  it("ignore une session payée d'un autre prix", async () => {
    for (const prix of [["price_autre_produit"], [PRIX_FAMILLE, "price_autre_produit"], [], [null]]) {
      const m = montage(evenement("checkout.session.completed", session()), {
        prixDesArticles: vi.fn<StripeWebhookDeps["prixDesArticles"]>(() => Promise.resolve(prix)),
      });
      const res = await handleStripeWebhook(requete(), m.deps);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true, ignored: "article_non_reconnu" });
      expect(m.traiter).not.toHaveBeenCalled();
    }
  });

  it("500 sans prix configuré, uniquement pour une activation", async () => {
    const activation = montage(evenement("checkout.session.completed", session()), { prixPlanFamille: undefined });
    const r1 = await handleStripeWebhook(requete(), activation.deps);
    expect(r1.status).toBe(500);
    expect(await r1.json()).toEqual({ error: "webhook_not_configured" });
    expect(activation.prixDesArticles).not.toHaveBeenCalled();
    expect(activation.traiter).not.toHaveBeenCalled();

    const remboursement = montage(evenement("charge.refunded", { refunded: true, payment_intent: "pi_test_1" }), {
      prixPlanFamille: "",
      traiter: vi.fn<StripeWebhookDeps["traiter"]>(() => Promise.resolve({ data: "revoked", error: null })),
    });
    const r2 = await handleStripeWebhook(requete(), remboursement.deps);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ received: true, result: "revoked" });
  });

  it("500 si la lecture des articles échoue", async () => {
    const m = montage(evenement("checkout.session.completed", session()), {
      prixDesArticles: vi.fn<StripeWebhookDeps["prixDesArticles"]>(() => Promise.reject(new Error("API Stripe indisponible"))),
    });
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "processing_failed" });
    expect(m.traiter).not.toHaveBeenCalled();
  });

  it("sessionAchetePlanFamille exige au moins un article, tous au prix attendu", () => {
    expect(sessionAchetePlanFamille([PRIX_FAMILLE], PRIX_FAMILLE)).toBe(true);
    expect(sessionAchetePlanFamille([PRIX_FAMILLE, PRIX_FAMILLE], PRIX_FAMILLE)).toBe(true);
    expect(sessionAchetePlanFamille([], PRIX_FAMILLE)).toBe(false);
    expect(sessionAchetePlanFamille(["price_autre"], PRIX_FAMILLE)).toBe(false);
    expect(sessionAchetePlanFamille([PRIX_FAMILLE, null], PRIX_FAMILLE)).toBe(false);
  });
});

describe("stripe-webhook — interpréterEvenement", () => {
  it.each([
    ["litige", evenement("charge.dispute.created", { id: "dp_test_1", payment_intent: "pi_test_1" }), "type_non_gere"],
    ["remboursement partiel", evenement("charge.refunded", { refunded: false, payment_intent: "pi_test_1" }), "remboursement_partiel"],
    ["remboursement sans paiement", evenement("charge.refunded", { refunded: true, payment_intent: null }), "sans_payment_intent"],
    ["session non payée", evenement("checkout.session.completed", session({ payment_status: "unpaid" })), "paiement_non_finalise"],
    ["abonnement", evenement("checkout.session.completed", session({ mode: "subscription" })), "mode_non_paiement"],
    ["session sans payment_intent", evenement("checkout.session.completed", session({ payment_intent: null })), "sans_payment_intent"],
    ["session sans identifiant", evenement("checkout.session.completed", session({ id: undefined })), "sans_session"],
    ["session sans utilisateur", evenement("checkout.session.completed", session({ client_reference_id: null, metadata: null })), "sans_utilisateur"],
    ["deux ids différents", evenement("checkout.session.completed", session({ metadata: { user_id: "1a2b3c4d-1a2b-4c3d-8e9f-0a1b2c3d4e5f" } })), "liaison_incoherente"],
    ["id utilisateur non UUID", evenement("checkout.session.completed", session({ client_reference_id: "pas-un-uuid" })), "utilisateur_invalide"],
  ])("ignore les événements hors périmètre : %s", (_cas, evt, raison) => {
    expect(interpreterEvenement(evt)).toEqual({ action: "ignorer", raison });
  });

  it("ignore les événements hors périmètre : le handler acquitte sans traiter", async () => {
    const m = montage(evenement("charge.dispute.created", { id: "dp_test_1", payment_intent: "pi_test_1" }));
    const res = await handleStripeWebhook(requete(), m.deps);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, ignored: "type_non_gere" });
    expect(m.traiter).not.toHaveBeenCalled();
  });

  it("accepte des ids de liaison identiques aux espaces près", () => {
    const evt = evenement("checkout.session.completed", session({ client_reference_id: ` ${UTILISATEUR} `, metadata: { user_id: UTILISATEUR } }));
    expect(interpreterEvenement(evt)).toEqual({
      action: "activer",
      paymentIntentId: "pi_test_1",
      userId: UTILISATEUR,
      sessionId: "cs_test_1",
    });
  });
});
