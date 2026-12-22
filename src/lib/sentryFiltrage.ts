/**
 * Filtrage des données envoyées à Sentry.
 *
 * Stop Repeat traite des données d'enfants : par minimisation (RGPD), rien qui
 * permette d'identifier un membre du foyer ne doit partir chez ce prestataire.
 * Sans filtre, le SDK transmet les URL PostgREST (`?family_id=eq.<uuid>`), les
 * chemins Storage contenant des UUID, l'URL de la page (avec le jeton de
 * récupération sur /reset-password), les messages console et des sélecteurs DOM
 * qui reprennent des `aria-label` contenant un prénom.
 *
 * Toutes les fonctions sont pures : elles renvoient une copie et ne lèvent
 * jamais d'exception, car une exception dans un hook fait perdre l'envoi.
 */
import type { Breadcrumb, BrowserOptions, Event } from "@sentry/react";

const REGEX_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Groupe d'attribut ajouté par le SDK (`[aria-label="…"]`, `[title="…"]`…) ;
// non gourmand et sans imbrication pour éviter tout retour arrière exponentiel.
const REGEX_ATTRIBUT_SELECTEUR = /\[[^\]\s="]+=".*?"\]/g;
// Motif des erreurs d'unicité Postgres : `Key (colonnes)=(valeurs) …`.
const REGEX_VALEURS_CLE = /(Key \([^)]*\)=\().*?\)(?=$|[\s.,])/g;
const REGEX_CLE_CLS = /^cls\.source\.\d+$/;
const SELECTEUR_MASQUE = "[sélecteur masqué]";

/** Remplace chaque UUID (identifiant de membre, de foyer, de tâche…) par `[id]`. */
export function masquerIdentifiants(texte: string): string {
  return texte.replace(REGEX_UUID, "[id]");
}

/**
 * Garde la structure d'un sélecteur DOM (tag, #id, .classes) utile au
 * diagnostic, mais retire tous ses attributs, qui peuvent contenir un prénom.
 */
export function masquerSelecteur(selecteur: string): string {
  const sansAttributs = selecteur.replace(REGEX_ATTRIBUT_SELECTEUR, "");
  // Un sélecteur propre ne contient jamais de guillemet droit : s'il en reste
  // un, une valeur d'attribut mal formée a échappé au retrait, on masque tout.
  if (sansAttributs.includes('"')) return SELECTEUR_MASQUE;
  return masquerIdentifiants(sansAttributs);
}

/** Masque les valeurs d'un message d'unicité Postgres (elles peuvent contenir un prénom). */
export function masquerValeursCle(texte: string): string {
  return texte.replace(REGEX_VALEURS_CLE, "$1[valeur])");
}

/**
 * Coupe l'URL au premier `?` ou `#` (filtres PostgREST, jetons) puis masque les
 * UUID du chemin. Pas de `new URL()` : il lèverait sur une URL relative.
 */
export function nettoyerUrl(url: string): string {
  const coupures = [url.indexOf("?"), url.indexOf("#")].filter((index) => index >= 0);
  const fin = coupures.length > 0 ? Math.min(...coupures) : url.length;
  return masquerIdentifiants(url.slice(0, fin));
}

function masquerMessage(texte: string): string {
  return masquerIdentifiants(masquerValeursCle(texte));
}

export function filtrerBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const { category, data, message } = breadcrumb;
  // Les messages console peuvent contenir n'importe quelle donnée : jamais envoyés.
  if (category === "console") return null;

  if (category === "fetch" || category === "xhr") {
    if (typeof data?.url !== "string") return { ...breadcrumb };
    return { ...breadcrumb, data: { ...data, url: nettoyerUrl(data.url) } };
  }

  if (category === "navigation") {
    if (!data) return { ...breadcrumb };
    const copie = { ...data };
    if (typeof copie.from === "string") copie.from = nettoyerUrl(copie.from);
    if (typeof copie.to === "string") copie.to = nettoyerUrl(copie.to);
    return { ...breadcrumb, data: copie };
  }

  if (typeof message !== "string") return { ...breadcrumb };
  const estSelecteur = typeof category === "string" && category.startsWith("ui.");
  return { ...breadcrumb, message: estSelecteur ? masquerSelecteur(message) : masquerIdentifiants(message) };
}

// `SpanJSON` n'est pas réexporté par @sentry/react 8 : on le dérive d'Event.
type SpanJson = NonNullable<Event["spans"]>[number];

const CLES_URL_SPAN = ["url", "http.url", "lcp.url", "transaction"];
// `http.query` / `http.fragment` ne sont pas produits par les spans fetch en
// 8.55.2 : retirés par défense en profondeur. `user` est ajouté par les spans
// autonomes (INP) de browser-utils et contient l'e-mail ou l'identifiant.
const CLES_SPAN_RETIREES = ["user", "http.query", "http.fragment"];

type DonneesSpan = SpanJson["data"];

function nettoyerDonneesSpan(data: DonneesSpan): DonneesSpan {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return data;
  const copie: Record<string, unknown> = { ...data };
  for (const cle of CLES_SPAN_RETIREES) delete copie[cle];
  for (const [cle, valeur] of Object.entries(copie)) {
    if (typeof valeur !== "string") continue;
    if (CLES_URL_SPAN.includes(cle)) copie[cle] = nettoyerUrl(valeur);
    else if (cle === "lcp.element" || REGEX_CLE_CLS.test(cle)) copie[cle] = masquerSelecteur(valeur);
  }
  return copie;
}

/** Ne renvoie jamais `null` : le SDK jetterait le span au lieu de l'envoyer nettoyé. */
export function filtrerSpan(span: SpanJson): SpanJson {
  const copie: SpanJson = { ...span };
  if (typeof copie.description === "string") {
    const estInteraction = typeof copie.op === "string" && copie.op.startsWith("ui.");
    copie.description = estInteraction ? masquerSelecteur(copie.description) : nettoyerUrl(copie.description);
  }
  if ("data" in copie) copie.data = nettoyerDonneesSpan(copie.data);
  return copie;
}

type Requete = NonNullable<Event["request"]>;

function filtrerRequete(request: Requete): Requete {
  const { cookies, query_string, headers, ...reste } = request;
  const copie: Requete = { ...reste };
  if (typeof copie.url === "string") copie.url = nettoyerUrl(copie.url);
  // Le Referer porte l'URL complète (fragment compris) : seul le User-Agent reste.
  const userAgent = headers?.["User-Agent"];
  if (userAgent !== undefined) copie.headers = { "User-Agent": userAgent };
  return copie;
}

/** Sert à la fois pour `beforeSend` (erreurs) et `beforeSendTransaction`. */
export function filtrerEvenement<T extends Event>(event: T): T {
  const { user, ...reste } = event;
  const copie = { ...reste } as T;

  if (copie.request) copie.request = filtrerRequete(copie.request);
  if (typeof copie.transaction === "string") copie.transaction = nettoyerUrl(copie.transaction);
  if (typeof copie.message === "string") copie.message = masquerMessage(copie.message);

  if (Array.isArray(copie.exception?.values)) {
    copie.exception = {
      ...copie.exception,
      values: copie.exception.values.map((exception) => {
        const resultat = { ...exception };
        if (typeof resultat.value === "string") resultat.value = masquerMessage(resultat.value);
        if (Array.isArray(resultat.stacktrace?.frames)) {
          resultat.stacktrace = {
            ...resultat.stacktrace,
            frames: resultat.stacktrace.frames.map((frame) =>
              typeof frame.filename === "string" ? { ...frame, filename: nettoyerUrl(frame.filename) } : { ...frame },
            ),
          };
        }
        return resultat;
      }),
    };
  }

  if (Array.isArray(copie.breadcrumbs)) {
    copie.breadcrumbs = copie.breadcrumbs
      .map(filtrerBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }

  // Les spans enfants passent aussi par `beforeSendSpan` : la double passe est
  // idempotente et protège si le SDK change ce comportement.
  if (Array.isArray(copie.spans)) copie.spans = copie.spans.map(filtrerSpan);

  // Le span racine (LCP, CLS, URL de la page) n'est pas transmis à `beforeSendSpan`.
  if (copie.contexts?.trace?.data) {
    copie.contexts = {
      ...copie.contexts,
      trace: { ...copie.contexts.trace, data: nettoyerDonneesSpan(copie.contexts.trace.data) },
    };
  }

  return copie;
}

export const optionsFiltrageSentry = {
  sendDefaultPii: false,
  beforeBreadcrumb: filtrerBreadcrumb,
  beforeSend: filtrerEvenement,
  beforeSendTransaction: filtrerEvenement,
  beforeSendSpan: filtrerSpan,
} satisfies Partial<BrowserOptions>;
