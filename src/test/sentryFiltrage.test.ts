import { describe, expect, it } from "vitest";
import {
  filtrerBreadcrumb,
  filtrerEvenement,
  filtrerSpan,
  masquerSelecteur,
  nettoyerUrl,
  optionsFiltrageSentry,
} from "@/lib/sentryFiltrage";

// Données fictives uniquement : aucun DSN ni domaine réel.
const UUID_A = "3f1c2a9e-5b7d-4c1e-9a2b-1234567890ab";
const UUID_B = "0b6d1f2e-7c4a-4e3b-8d1f-abcdefabcdef";
const API = "https://api.exemple.test";
const TACHES = `${API}/rest/v1/task_instances`;
const TACHES_FAMILLE = `${TACHES}?family_id=eq.${UUID_A}`;

describe("sentryFiltrage — URL", () => {
  it("nettoyerUrl_retire_la_chaine_de_requete", () => {
    expect(nettoyerUrl(`${TACHES}?child_id=eq.${UUID_A}&select=*`)).toBe(TACHES);
  });

  it("nettoyerUrl_retire_le_fragment", () => {
    expect(nettoyerUrl("/reset-password#access_token=abc.def&type=recovery")).toBe("/reset-password");
  });

  it("nettoyerUrl_masque_les_uuid_du_chemin", () => {
    const url = `${API}/storage/v1/object/task-evidence/${UUID_A}/${UUID_B.toUpperCase()}/1700000000000.jpg`;
    expect(nettoyerUrl(url)).toBe(`${API}/storage/v1/object/task-evidence/[id]/[id]/1700000000000.jpg`);
  });

  it("nettoyerUrl_conserve_une_url_propre", () => {
    expect(nettoyerUrl(`${API}/rest/v1/rewards`)).toBe(`${API}/rest/v1/rewards`);
    expect(nettoyerUrl("/dashboard")).toBe("/dashboard");
  });

  it("nettoyerUrl_chaine_vide", () => {
    expect(nettoyerUrl("")).toBe("");
  });
});

describe("sentryFiltrage — sélecteurs", () => {
  it("masquerSelecteur_retire_tous_les_attributs", () => {
    expect(
      masquerSelecteur('form#profil > input#prenom.champ[type="text"][name="prenom"][aria-label="Prénom "Léa""]'),
    ).toBe("form#profil > input#prenom.champ");
  });

  it("masquerSelecteur_repli_si_reste_suspect", () => {
    expect(masquerSelecteur('button[title="Points"] de Léa"]')).toBe("[sélecteur masqué]");
  });
});

describe("sentryFiltrage — breadcrumbs", () => {
  it("filtrerBreadcrumb_ignore_console", () => {
    expect(filtrerBreadcrumb({ category: "console", level: "log", message: `profil ${UUID_A} chargé` })).toBeNull();
  });

  it("filtrerBreadcrumb_nettoie_fetch", () => {
    const entree = { category: "fetch", type: "http", data: { method: "GET", status_code: 200, url: TACHES_FAMILLE } };
    const resultat = filtrerBreadcrumb(entree);
    expect(resultat?.data?.url).toBe(TACHES);
    expect(resultat?.data?.method).toBe("GET");
    expect(resultat?.data?.status_code).toBe(200);
    expect(resultat?.type).toBe("http");
    expect(entree.data.url).toBe(TACHES_FAMILLE);
  });

  it("filtrerBreadcrumb_nettoie_xhr", () => {
    const resultat = filtrerBreadcrumb({ category: "xhr", type: "http", data: { method: "GET", status_code: 200, url: TACHES_FAMILLE } });
    expect(resultat?.data?.url).toBe(TACHES);
  });

  it("filtrerBreadcrumb_nettoie_navigation", () => {
    const resultat = filtrerBreadcrumb({
      category: "navigation",
      data: { from: "/reset-password#access_token=abc", to: `/dashboard?enfant=${UUID_A}` },
    });
    expect(resultat?.data?.from).toBe("/reset-password");
    expect(resultat?.data?.to).toBe("/dashboard");
  });

  it("filtrerBreadcrumb_masque_ui", () => {
    const resultat = filtrerBreadcrumb({ category: "ui.click", message: `div#tache-${UUID_A} > button` });
    expect(resultat?.message).toBe("div#tache-[id] > button");
    expect(resultat?.category).toBe("ui.click");
  });

  it("filtrerBreadcrumb_retire_attributs_ui", () => {
    const resultat = filtrerBreadcrumb({
      category: "ui.click",
      message: 'div.carte > button.h-8[aria-label="Supprimer le compte de Léa"][title="Supprimer le compte"]',
    });
    expect(resultat?.message).toBe("div.carte > button.h-8");
  });

  it("filtrerBreadcrumb_tolere_donnees_incompletes", () => {
    const sansData = filtrerBreadcrumb({ category: "fetch" });
    expect(sansData).not.toBeNull();
    expect(sansData?.data).toBeUndefined();
    const urlNonChaine = filtrerBreadcrumb({ category: "fetch", data: { url: 42 } });
    expect(urlNonChaine).not.toBeNull();
    expect(urlNonChaine?.data?.url).toBe(42);
  });
});

describe("sentryFiltrage — événements", () => {
  it("filtrerEvenement_retire_user", () => {
    const resultat = filtrerEvenement({ user: { id: UUID_A, email: "parent@exemple.test", ip_address: "{{auto}}" } });
    expect("user" in resultat).toBe(false);
  });

  it("filtrerEvenement_retire_cookies_et_query_string", () => {
    const resultat = filtrerEvenement({ request: { cookies: { sb: "x" }, query_string: `child_id=eq.${UUID_A}` } });
    expect("cookies" in (resultat.request ?? {})).toBe(false);
    expect("query_string" in (resultat.request ?? {})).toBe(false);
  });

  it("filtrerEvenement_nettoie_request_url", () => {
    const resultat = filtrerEvenement({ request: { url: "https://app.exemple.test/reset-password?lang=fr#access_token=abc" } });
    expect(resultat.request?.url).toBe("https://app.exemple.test/reset-password");
  });

  it("filtrerEvenement_reduit_headers_a_user_agent", () => {
    const avecUa = filtrerEvenement({
      request: { headers: { "User-Agent": "UA-test", Referer: `https://app.exemple.test/dashboard?enfant=${UUID_A}` } },
    });
    expect(avecUa.request?.headers).toEqual({ "User-Agent": "UA-test" });
    const sansUa = filtrerEvenement({ request: { headers: { Referer: "https://app.exemple.test/" } } });
    expect("headers" in (sansUa.request ?? {})).toBe(false);
  });

  it("filtrerEvenement_masque_message_exception_frames", () => {
    const resultat = filtrerEvenement({
      message: `échec ${UUID_A}`,
      exception: {
        values: [
          {
            type: "Error",
            value: `Profil introuvable : ${UUID_A}`,
            stacktrace: { frames: [{ filename: "https://app.exemple.test/reset-password#access_token=abc" }] },
          },
        ],
      },
    });
    const exception = resultat.exception?.values?.[0];
    expect(resultat.message).toBe("échec [id]");
    expect(exception?.value).toBe("Profil introuvable : [id]");
    expect(exception?.type).toBe("Error");
    expect(exception?.stacktrace?.frames?.[0].filename).toBe("https://app.exemple.test/reset-password");
  });

  it("filtrerEvenement_masque_valeurs_cle", () => {
    const resultat = filtrerEvenement({
      exception: { values: [{ type: "Error", value: `Key (family_id, name)=(${UUID_A}, Léa (2)) already exists.` }] },
    });
    expect(resultat.exception?.values?.[0].value).toBe("Key (family_id, name)=([valeur]) already exists.");
  });

  it("filtrerEvenement_nettoie_spans", () => {
    const resultat = filtrerEvenement({
      type: "transaction",
      spans: [
        {
          span_id: "a",
          trace_id: "b",
          start_timestamp: 0,
          op: "http.client",
          description: `GET ${TACHES_FAMILLE}`,
          data: {
            url: TACHES_FAMILLE,
            "http.url": TACHES_FAMILLE,
            "http.query": `?family_id=eq.${UUID_A}`,
            "http.fragment": "#x",
            "http.method": "GET",
          },
        },
      ],
    });
    const span = resultat.spans?.[0];
    expect(span?.description).toBe(`GET ${TACHES}`);
    expect(span?.data?.url).toBe(TACHES);
    expect(span?.data?.["http.url"]).toBe(TACHES);
    expect(span?.data && "http.query" in span.data).toBe(false);
    expect(span?.data && "http.fragment" in span.data).toBe(false);
    expect(span?.data?.["http.method"]).toBe("GET");
    expect(JSON.stringify(resultat)).not.toContain("3f1c2a9e");
  });

  it("filtrerEvenement_nettoie_trace_racine", () => {
    const resultat = filtrerEvenement({
      type: "transaction",
      transaction: `/dashboard?enfant=${UUID_A}`,
      contexts: {
        trace: {
          trace_id: "b",
          span_id: "a",
          data: { url: `https://app.exemple.test/dashboard?enfant=${UUID_A}`, "http.query": "?enfant=x" },
        },
      },
    });
    const trace = resultat.contexts?.trace;
    expect(resultat.transaction).toBe("/dashboard");
    expect(trace?.data?.url).toBe("https://app.exemple.test/dashboard");
    expect(trace?.data && "http.query" in trace.data).toBe(false);
    expect(trace?.trace_id).toBe("b");
  });

  it("filtrerEvenement_nettoie_lcp_cls", () => {
    const resultat = filtrerEvenement({
      type: "transaction",
      contexts: {
        trace: {
          trace_id: "b",
          span_id: "a",
          data: {
            "lcp.element": 'div.profil > img.avatar[alt="Avatar de Léa"]',
            "cls.source.1": 'p.solde[title="Points de Léa"]',
            "lcp.url": `${API}/storage/v1/object/sign/avatars/${UUID_A}/avatar.png?token=eyJabc`,
            "lcp.size": 1200,
          },
        },
      },
    });
    const data = resultat.contexts?.trace?.data;
    expect(data?.["lcp.element"]).toBe("div.profil > img.avatar");
    expect(data?.["cls.source.1"]).toBe("p.solde");
    expect(data?.["lcp.url"]).toBe(`${API}/storage/v1/object/sign/avatars/[id]/avatar.png`);
    expect(data?.["lcp.size"]).toBe(1200);
    expect(JSON.stringify(resultat)).not.toContain("Léa");
    expect(JSON.stringify(resultat)).not.toContain("token");
  });

  it("filtrerEvenement_tolere_evenement_minimal", () => {
    expect(filtrerEvenement({})).toEqual({});
    expect(() =>
      filtrerEvenement({
        request: {},
        exception: { values: [{}] },
        spans: [{ span_id: "a", trace_id: "b", start_timestamp: 0 }],
        contexts: {},
      }),
    ).not.toThrow();
  });
});

describe("sentryFiltrage — spans autonomes", () => {
  it("filtrerSpan_nettoie_span_inp", () => {
    const resultat = filtrerSpan({
      span_id: "a",
      trace_id: "b",
      start_timestamp: 0,
      op: "ui.interaction.click",
      description: `div#tache-${UUID_A}.carte > button[aria-label="Valider la tâche de Léa"]`,
      data: { transaction: `/dashboard?enfant=${UUID_A}`, user: "parent@exemple.test", "sentry.op": "ui.interaction.click" },
    });
    expect(resultat.description).toBe("div#tache-[id].carte > button");
    expect(resultat.data?.transaction).toBe("/dashboard");
    expect(resultat.data && "user" in resultat.data).toBe(false);
    expect(resultat.data?.["sentry.op"]).toBe("ui.interaction.click");
    expect(resultat.op).toBe("ui.interaction.click");
  });

  it("filtrerSpan_nettoie_span_http", () => {
    const resultat = filtrerSpan({
      span_id: "a",
      trace_id: "b",
      start_timestamp: 0,
      op: "http.client",
      description: `GET ${TACHES_FAMILLE}`,
      data: { url: TACHES_FAMILLE },
    });
    expect(resultat.description).toBe(`GET ${TACHES}`);
    expect(resultat.data?.url).toBe(TACHES);
  });

  it("filtrerSpan_tolere_span_minimal", () => {
    const resultat = filtrerSpan({ span_id: "a", trace_id: "b", start_timestamp: 0 });
    expect(resultat).not.toBeNull();
    expect(resultat).toEqual({ span_id: "a", trace_id: "b", start_timestamp: 0 });
  });
});

describe("sentryFiltrage — options", () => {
  it("optionsFiltrageSentry_configure_les_hooks", () => {
    expect(optionsFiltrageSentry.sendDefaultPii).toBe(false);
    expect(optionsFiltrageSentry.beforeBreadcrumb).toBe(filtrerBreadcrumb);
    expect(optionsFiltrageSentry.beforeSend).toBe(filtrerEvenement);
    expect(optionsFiltrageSentry.beforeSendTransaction).toBe(filtrerEvenement);
    expect(optionsFiltrageSentry.beforeSendSpan).toBe(filtrerSpan);
  });
});
