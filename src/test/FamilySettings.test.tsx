import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({
  role: "parent" as "parent" | "child",
  isImpersonating: false,
  // Rôle du profil affiché pendant l'impersonation (un autre parent, ou un enfant en mode enfant).
  impersonatedRole: "parent" as "parent" | "child",
  pinHash: null as string | null,
  pinRpcError: null as { code: string; message: string } | null,
  getSession: vi.fn(),
  signOut: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  updateSettings: vi.fn(),
  updateResult: { error: null as { message: string } | null },
}));

// Base doublée : réglages du foyer, et présence d'un PIN via la RPC has_parent_pin (le hash n'est plus lisible).
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: mocks.getSession, signOut: mocks.signOut },
    rpc: async (fn: string) => (fn === "has_parent_pin"
      ? (mocks.pinRpcError ? { data: null, error: mocks.pinRpcError } : { data: mocks.pinHash !== null, error: null })
      : { data: null, error: null }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: async () => (table === "family_settings"
            ? {
              data: {
                points_to_money_rate: 0.1, streak_bonus_percent: 10, penalty_threshold_per_day: 3, tts_delay_minutes: 5,
                parent_alert_delay_minutes: 15, photo_retention_days: 7,
                notifications_retention_days: 30, history_retention_days: 365,
                currency: "EUR", auto_validate_after_midnight: false, timezone: "Europe/Paris",
              },
              error: null,
            }
            : { data: null, error: null }),
        }),
      }),
      update: (payload: unknown) => ({
        eq: async (column: string, value: string) => {
          mocks.updateSettings(payload, column, value);
          return mocks.updateResult;
        },
      }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "p1" }, profile: { family_id: "fam-1" }, role: mocks.role }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({
    isImpersonating: mocks.isImpersonating,
    activeProfile: mocks.isImpersonating
      ? { userId: "autre", name: "Autre", role: mocks.impersonatedRole }
      : { userId: "p1", name: "Parent", role: mocks.role },
  }),
}));
vi.mock("@/hooks/useSkin", () => ({ useSkin: () => ({ skin: "maison", setSkin: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/dashboard/SetPinDialog", () => ({ default: () => null }));

import FamilySettingsPage from "@/pages/FamilySettings";

// La page complète et la saisie réelle au clavier dépassent 5 s sur un runner chargé.
vi.setConfig({ testTimeout: 30000 });

const fetchMock = vi.fn();

async function creerI18n(lng: "fr" | "en") {
  const instance = i18next.createInstance();
  await instance.init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  return instance;
}

async function afficher(lng: "fr" | "en" = "fr") {
  const i18n = await creerI18n(lng);
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/settings"]}>
          <Routes>
            <Route path="/settings" element={<FamilySettingsPage />} />
            <Route path="/" element={<p>Accueil public</p>} />
            <Route path="/dashboard" element={<p>Tableau de bord</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>,
  );
  return i18n;
}

function reponse(status: number, corps: unknown): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(corps), { status }));
}
const appels = (fonction: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(`/functions/v1/${fonction}`)) as [string, RequestInit][];

const MOTS = {
  fr: { ouvrir: "Supprimer le foyer", confirmer: "Oui, supprimer le foyer", mot: "SUPPRIMER", champ: "Tapez SUPPRIMER pour confirmer", pin: "Code PIN parental", annuler: "Annuler" },
  en: { ouvrir: "Delete household", confirmer: "Yes, delete the household", mot: "DELETE", champ: "Type DELETE to confirm", pin: "Parental PIN", annuler: "Cancel" },
} as const;

async function ouvrirDialogueFoyer(user: ReturnType<typeof userEvent.setup>, lng: "fr" | "en" = "fr") {
  await user.click(await screen.findByRole("button", { name: MOTS[lng].ouvrir }));
  return within(await screen.findByRole("alertdialog"));
}

beforeEach(() => {
  [mocks.getSession, mocks.signOut, mocks.toastSuccess, mocks.toastError, mocks.updateSettings, fetchMock].forEach((mock) => mock.mockReset());
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: "jeton-fictif" } } });
  mocks.signOut.mockResolvedValue({});
  mocks.updateResult = { error: null };
  mocks.role = "parent";
  mocks.isImpersonating = false;
  mocks.impersonatedRole = "parent";
  mocks.pinHash = null;
  mocks.pinRpcError = null;
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
  vi.stubEnv("VITE_SUPABASE_URL", "http://supabase.test");
});

describe("FamilySettings : suppression du foyer", () => {
  it.each(["fr", "en"] as const)("confirmation_foyer_fr_en (%s) : saisie exacte, annulation, PIN, 202 puis 200", async (lng) => {
    const mots = MOTS[lng];
    mocks.pinHash = "hash-opaque";
    const user = userEvent.setup();
    await afficher(lng);

    // Annulation avant démarrage : aucune requête, la saisie est oubliée.
    let dialogue = await ouvrirDialogueFoyer(user, lng);
    expect(dialogue.getByRole("button", { name: mots.confirmer })).toBeDisabled();
    await user.type(dialogue.getByLabelText(mots.champ), mots.mot);
    await user.click(dialogue.getByRole("button", { name: mots.annuler }));
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // Le focus revient au bouton qui a ouvert le dialogue.
    await waitFor(() => expect(screen.getByRole("button", { name: mots.ouvrir })).toHaveFocus());

    dialogue = await ouvrirDialogueFoyer(user, lng);
    const champ = dialogue.getByLabelText(mots.champ);
    expect(champ).toHaveValue("");
    // Action désactivée tant que la saisie n'est pas exacte, puis tant que le PIN n'est pas complet.
    await user.type(champ, mots.mot.slice(0, -1));
    expect(dialogue.getByRole("button", { name: mots.confirmer })).toBeDisabled();
    await user.type(champ, mots.mot.slice(-1));
    expect(dialogue.getByRole("button", { name: mots.confirmer })).toBeDisabled();
    await user.type(dialogue.getByLabelText(mots.pin), "1234");
    const confirmer = dialogue.getByRole("button", { name: mots.confirmer });
    expect(confirmer).toBeEnabled();

    // Deux 202 puis un 200 ; la deuxième requête ne part qu'après la réponse de la première.
    const reponses: Array<() => Promise<Response>> = [
      () => reponse(202, { code: "cleanup_in_progress" }),
      () => reponse(202, { code: "cleanup_in_progress" }),
      () => reponse(200, { success: true }),
    ];
    const ordre: string[] = [];
    fetchMock.mockImplementation(() => {
      ordre.push(`requete-${ordre.filter((e) => e.startsWith("requete")).length + 1}`);
      return reponses.shift()!().finally(() => ordre.push("reponse"));
    });
    await user.dblClick(confirmer); // le double clic ne déclenche qu'une seule suite de requêtes
    await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());

    expect(ordre).toEqual(["requete-1", "reponse", "requete-2", "reponse", "requete-3", "reponse"]);
    expect(appels("delete-family")).toHaveLength(3);
    for (const [, init] of appels("delete-family")) {
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jeton-fictif");
      expect(JSON.parse(init.body as string)).toEqual({ pin: "1234" });
    }
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith((lng === "fr" ? fr : en).settings.deleteFamilySuccess);
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("sans PIN configuré : aucun champ PIN et un corps vide", async () => {
    fetchMock.mockImplementation(() => reponse(200, { success: true }));
    const user = userEvent.setup();
    await afficher("fr");
    const dialogue = await ouvrirDialogueFoyer(user);
    expect(dialogue.queryByLabelText(MOTS.fr.pin)).not.toBeInTheDocument();
    await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
    await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));
    await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());
    expect(JSON.parse(appels("delete-family")[0][1].body as string)).toEqual({});
  });

  it("progression : le message est annoncé dans une région status et l'action reste verrouillée jusqu'au 200", async () => {
    let terminer: (r: Response) => void = () => {};
    fetchMock
      .mockImplementationOnce(() => reponse(202, { code: "cleanup_in_progress" }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { terminer = resolve; }));
    const user = userEvent.setup();
    await afficher("fr");
    const dialogue = await ouvrirDialogueFoyer(user);
    await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
    await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));
    expect(await dialogue.findByRole("status")).toHaveTextContent(fr.settings.deleteFamilyProgress);
    expect(dialogue.getByRole("button", { name: MOTS.fr.annuler })).toBeDisabled();
    // Échap ne ferme pas le dialogue pendant la suppression.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    terminer(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("dernier_parent_propose_suppression_foyer : 409 sur le compte, dialogue du foyer sans aucun appel delete-family", async () => {
    fetchMock.mockImplementation((url: string) => (String(url).endsWith("/delete-account")
      ? reponse(409, { code: "last_parent_with_children" })
      : reponse(200, { success: true })));
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await screen.findByRole("button", { name: "Supprimer mon compte" }));
    let dialogue = within(await screen.findByRole("alertdialog"));
    await user.type(dialogue.getByLabelText("Tapez SUPPRIMER pour confirmer"), "SUPPRIMER");
    await user.click(dialogue.getByRole("button", { name: "Oui, supprimer mon compte" }));

    // Le dialogue du foyer s'ouvre avec l'explication ; aucune suppression n'est lancée.
    await screen.findByText(fr.settings.deleteFamilyConfirmTitle);
    dialogue = within(screen.getByRole("alertdialog"));
    expect(dialogue.getByText(fr.settings.deleteFamilyLastParentNotice)).toBeInTheDocument();
    expect(appels("delete-account")).toHaveLength(1);
    expect(appels("delete-family")).toHaveLength(0);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
    // Confirmation indépendante : la saisie du compte n'est pas reprise.
    const champ = dialogue.getByLabelText("Tapez SUPPRIMER pour confirmer");
    expect(champ).toHaveValue("");
    expect(dialogue.getByRole("button", { name: MOTS.fr.confirmer })).toBeDisabled();
    await user.type(champ, "SUPPRIMER");
    await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));
    await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());
    expect(appels("delete-family")).toHaveLength(1);
  });

  it("action_absente_enfant_et_impersonation", async () => {
    // Enfant : la page est inaccessible, retour au tableau de bord sans aucun bouton de suppression.
    mocks.role = "child";
    const { unmount } = render(<span />);
    unmount();
    await afficher("fr");
    expect(await screen.findByText("Tableau de bord")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MOTS.fr.ouvrir })).not.toBeInTheDocument();
  });

  it("action_absente_en_impersonation : le parent qui affiche le profil d'un autre parent ne voit pas l'action", async () => {
    mocks.isImpersonating = true;
    await afficher("fr");
    expect(await screen.findByRole("button", { name: "Supprimer mon compte" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MOTS.fr.ouvrir })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("erreurs_et_reprise", () => {
    const cas: Array<[string, () => Promise<Response>, keyof typeof fr.settings.deleteFamilyErrors]> = [
      ["401 unauthorized", () => reponse(401, { code: "unauthorized" }), "unauthorized"],
      ["403 parent_only", () => reponse(403, { code: "parent_only" }), "parentOnly"],
      ["403 invalid_pin", () => reponse(403, { code: "invalid_pin" }), "invalidPin"],
      ["429 pin_rate_limited", () => reponse(429, { code: "pin_rate_limited" }), "pinRateLimited"],
      ["409 deletion_in_progress", () => reponse(409, { code: "deletion_in_progress" }), "deletionInProgress"],
      ["503 deletion_busy", () => reponse(503, { code: "deletion_busy" }), "deletionBusy"],
      ["500 storage_cleanup_failed", () => reponse(500, { code: "storage_cleanup_failed" }), "storageCleanupFailed"],
      ["500 delete_failed", () => reponse(500, { code: "delete_failed" }), "deleteFailed"],
      ["500 JSON illisible", () => Promise.resolve(new Response("<html>panne</html>", { status: 500 })), "generic"],
      ["réseau absent", () => Promise.reject(new TypeError("réseau")), "generic"],
    ];

    it.each(cas)("%s : message traduit, action réessayable, puis succès à la nouvelle soumission", async (_nom, premiere, kind) => {
      mocks.pinHash = "hash-opaque";
      fetchMock.mockImplementationOnce(premiere).mockImplementation(() => reponse(200, { success: true }));
      const user = userEvent.setup();
      await afficher("fr");
      const dialogue = await ouvrirDialogueFoyer(user);
      await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
      await user.type(dialogue.getByLabelText(MOTS.fr.pin), "1234");
      await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));

      // Une seule annonce, avec le texte traduit : jamais le texte brut du serveur.
      const alerte = await dialogue.findByRole("alert");
      expect(alerte).toHaveTextContent(fr.settings.deleteFamilyErrors[kind]);
      expect(dialogue.getAllByRole("alert")).toHaveLength(1);
      expect(mocks.toastSuccess).not.toHaveBeenCalled();
      expect(mocks.signOut).not.toHaveBeenCalled();
      // La confirmation est conservée ; le PIN n'est vidé que s'il a été refusé.
      expect(dialogue.getByLabelText(MOTS.fr.champ)).toHaveValue(MOTS.fr.mot);
      const pinRefuse = kind === "invalidPin" || kind === "pinRateLimited";
      if (pinRefuse) {
        expect(dialogue.getByLabelText(MOTS.fr.pin)).toHaveValue("");
        expect(dialogue.getByRole("button", { name: MOTS.fr.confirmer })).toBeDisabled();
        await user.type(dialogue.getByLabelText(MOTS.fr.pin), "1234");
      }
      const reessayer = dialogue.getByRole("button", { name: MOTS.fr.confirmer });
      expect(reessayer).toBeEnabled();
      await user.click(reessayer);
      await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());
      expect(appels("delete-family")).toHaveLength(2);
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    });

    it("session absente : message de session expirée, aucune requête", async () => {
      mocks.getSession.mockResolvedValue({ data: { session: null } });
      const user = userEvent.setup();
      await afficher("fr");
      const dialogue = await ouvrirDialogueFoyer(user);
      await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
      await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));
      expect(await dialogue.findByRole("alert")).toHaveTextContent(fr.settings.deleteFamilyErrors.unauthorized);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("interruption après un 202 : la reprise reste proposée au même parent", async () => {
      fetchMock
        .mockImplementationOnce(() => reponse(202, { code: "cleanup_in_progress" }))
        .mockImplementationOnce(() => Promise.reject(new TypeError("réseau")))
        .mockImplementation(() => reponse(200, { success: true }));
      const user = userEvent.setup();
      await afficher("fr");
      let dialogue = await ouvrirDialogueFoyer(user);
      await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
      await user.click(dialogue.getByRole("button", { name: MOTS.fr.confirmer }));
      expect(await dialogue.findByRole("alert")).toHaveTextContent(fr.settings.deleteFamilyErrors.generic);
      // Le bouton de reprise remplace le libellé initial, dans le dialogue comme dans la page.
      expect(dialogue.getByRole("button", { name: fr.settings.deleteFamilyResumeButton })).toBeEnabled();
      await user.click(dialogue.getByRole("button", { name: MOTS.fr.annuler }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: fr.settings.deleteFamilyResume }));
      dialogue = within(await screen.findByRole("alertdialog"));
      await user.type(dialogue.getByLabelText(MOTS.fr.champ), MOTS.fr.mot);
      await user.click(dialogue.getByRole("button", { name: fr.settings.deleteFamilyResumeButton }));
      await waitFor(() => expect(screen.getByText("Accueil public")).toBeInTheDocument());
      expect(appels("delete-family")).toHaveLength(3);
    });
  });
});

describe("FamilySettings : export des données du foyer", () => {
  const NOM_FICHIER = "stop-repeat-export-2026-12-20.json";
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();
  let clics: HTMLAnchorElement[];

  const boutonExport = (lng: "fr" | "en") =>
    screen.findByRole("button", { name: (lng === "fr" ? fr : en).settings.exportDataButton });
  const reponseExport = () =>
    Promise.resolve(new Response('{"export_version":1}', {
      status: 200,
      headers: { "Content-Disposition": `attachment; filename="${NOM_FICHIER}"` },
    }));

  beforeEach(() => {
    [createObjectURL, revokeObjectURL].forEach((mock) => mock.mockReset());
    createObjectURL.mockReturnValue("blob:export-fictif");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    clics = [];
    // jsdom n'implémente pas la navigation : on observe le lien cliqué sans le suivre.
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clics.push(this);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["fr", "en"] as const)("export_donnees_foyer_fr_en (%s) : chargement, anti-double-clic et téléchargement", async (lng) => {
    const textes = (lng === "fr" ? fr : en).settings;
    let terminer: (r: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { terminer = resolve; }));
    const user = userEvent.setup();
    await afficher(lng);
    const bouton = await boutonExport(lng);

    await user.dblClick(bouton);
    const occupe = await screen.findByRole("button", { name: textes.exportDataLoading });
    expect(occupe).toBeDisabled();
    expect(occupe).toHaveAttribute("aria-busy", "true");
    expect(appels("export-family-data")).toHaveLength(1);

    terminer(new Response('{"export_version":1}', { status: 200, headers: { "Content-Disposition": `attachment; filename="${NOM_FICHIER}"` } }));
    await waitFor(() => expect(screen.getByRole("button", { name: textes.exportDataButton })).toBeEnabled());

    const [, init] = appels("export-family-data")[0];
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Bearer .+/);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    // Le Blob vient de Response.blob() (Node) : on vérifie sa forme plutôt que le constructeur de jsdom.
    expect(await (createObjectURL.mock.calls[0][0] as Blob).text()).toBe('{"export_version":1}');
    expect(clics).toHaveLength(1);
    expect(clics[0].download).toBe(NOM_FICHIER);
    expect(clics[0].isConnected).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:export-fictif");
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(textes.exportDataSuccess);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("nom de fichier non sûr dans l'en-tête : repli sur un nom généré", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response("{}", {
      status: 200,
      headers: { "Content-Disposition": 'attachment; filename="../../evil name.json"' },
    })));
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await boutonExport("fr"));
    await waitFor(() => expect(clics).toHaveLength(1));
    expect(clics[0].download).toMatch(/^stop-repeat-export-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it("export_absent_enfant : redirection sans bouton ni requête", async () => {
    mocks.role = "child";
    await afficher("fr");
    expect(await screen.findByText("Tableau de bord")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: fr.settings.exportDataButton })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("export_absent_impersonation : la page s'affiche sans la section d'export", async () => {
    mocks.isImpersonating = true;
    await afficher("fr");
    expect(await screen.findByRole("button", { name: "Supprimer mon compte" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: fr.settings.exportDataButton })).not.toBeInTheDocument();
    expect(screen.queryByText(fr.settings.exportDataTitle)).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pin_mise_a_jour_serveur_en_cours : message clair au lieu d'inviter à définir un PIN", async () => {
    // Interface déjà déployée, base pas encore migrée : has_parent_pin n'existe pas encore (PostgREST PGRST202).
    mocks.pinRpcError = { code: "PGRST202", message: "Could not find the function public.has_parent_pin without parameters" };
    await afficher("fr");
    expect(await screen.findByText(fr.common.serverUpdating)).toBeInTheDocument();
    expect(screen.queryByText(fr.accountSwitcher.pinSetupRequired)).not.toBeInTheDocument();
  });

  it("parametres_redirigent_en_mode_enfant : aucune section ni requête, retour au tableau de bord", async () => {
    mocks.isImpersonating = true;
    mocks.impersonatedRole = "child";
    await afficher("fr");
    expect(await screen.findByText("Tableau de bord")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Supprimer mon compte" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: fr.settings.exportDataButton })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("export_session_absente : message de session expirée, aucune requête", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await boutonExport("fr"));
    expect(await screen.findByRole("alert")).toHaveTextContent(fr.settings.exportDataErrors.unauthorized);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: fr.settings.exportDataButton })).toBeEnabled();
  });

  const erreurs: Array<[string, () => Promise<Response>, keyof typeof fr.settings.exportDataErrors]> = [
    ["401 unauthorized", () => reponse(401, { code: "unauthorized" }), "unauthorized"],
    ["403 parent_only", () => reponse(403, { code: "parent_only" }), "parentOnly"],
    ["403 not_in_family", () => reponse(403, { code: "not_in_family" }), "notInFamily"],
    ["409 deletion_in_progress", () => reponse(409, { code: "deletion_in_progress" }), "deletionInProgress"],
    ["500 export_failed", () => reponse(500, { code: "export_failed" }), "exportFailed"],
    ["500 corps HTML illisible", () => Promise.resolve(new Response("<html>panne</html>", { status: 500 })), "generic"],
    ["réseau absent", () => Promise.reject(new TypeError("réseau")), "generic"],
  ];

  it.each(erreurs)("%s : une alerte traduite, aucun téléchargement, bouton réactivé", async (_nom, premiere, kind) => {
    fetchMock.mockImplementationOnce(premiere);
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await boutonExport("fr"));
    const alerte = await screen.findByRole("alert");
    // Comparaison exacte : les espaces insécables de la typographie française doivent être conservés.
    expect(alerte.textContent).toBe(fr.settings.exportDataErrors[kind]);
    expect(alerte).not.toHaveTextContent("panne");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clics).toHaveLength(0);
    expect(screen.getByRole("button", { name: fr.settings.exportDataButton })).toBeEnabled();
  });

  it("export_reprise_reussie_apres_erreur : l'alerte disparaît et le téléchargement a lieu", async () => {
    fetchMock.mockImplementationOnce(() => reponse(500, { code: "export_failed" })).mockImplementation(reponseExport);
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await boutonExport("fr"));
    expect(await screen.findByRole("alert")).toHaveTextContent(fr.settings.exportDataErrors.exportFailed);

    await user.click(screen.getByRole("button", { name: fr.settings.exportDataButton }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    await waitFor(() => expect(clics).toHaveLength(1));
    expect(clics[0].download).toBe(NOM_FICHIER);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(appels("export-family-data")).toHaveLength(2);
  });
});

describe("FamilySettings : conservation des données (WORK-505)", () => {
  it.each(["fr", "en"] as const)("conservation_donnees_fr_en (%s) : affichage des défauts et enregistrement nominal", async (lng) => {
    const textes = (lng === "fr" ? fr : en).settings;
    const user = userEvent.setup();
    await afficher(lng);

    const champNotifs = (await screen.findByLabelText(textes.notificationsRetentionLabel)) as HTMLInputElement;
    const champHistorique = screen.getByLabelText(textes.historyRetentionLabel) as HTMLInputElement;
    expect(champNotifs.value).toBe("30");
    expect(champHistorique.value).toBe("365");

    await user.clear(champNotifs);
    await user.type(champNotifs, "14");
    await user.clear(champHistorique);
    await user.type(champHistorique, "180");
    await user.click(screen.getByRole("button", { name: textes.saveButton }));

    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledTimes(1));
    expect(mocks.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        notifications_retention_days: 14,
        history_retention_days: 180,
      }),
      "family_id",
      "fam-1",
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(textes.saved);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("validation_bornes_notifications_retention : refuse 6, 91 et vide avec aria-invalid, role=alert relié et focus", async () => {
    const user = userEvent.setup();
    await afficher("fr");
    const champNotifs = (await screen.findByLabelText(fr.settings.notificationsRetentionLabel)) as HTMLInputElement;
    const boutonSauver = screen.getByRole("button", { name: fr.settings.saveButton });

    for (const valeur of ["6", "91", ""]) {
      await user.clear(champNotifs);
      if (valeur) {
        await user.type(champNotifs, valeur);
      }
      await user.click(boutonSauver);

      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect(champNotifs.value).toBe(valeur);
      expect(champNotifs).toHaveAttribute("aria-invalid", "true");
      const alerte = await screen.findByRole("alert");
      expect(alerte).toHaveTextContent(fr.settings.validationNotificationsRetention);
      expect(alerte.id).not.toBe("");
      expect((champNotifs.getAttribute("aria-describedby") ?? "").split(/\s+/)).toContain(alerte.id);
      expect(champNotifs).toHaveFocus();
    }
  });

  it("validation_bornes_history_retention : refuse 89, 731 et vide avec aria-invalid, role=alert relié et focus", async () => {
    const user = userEvent.setup();
    await afficher("fr");
    const champHistorique = (await screen.findByLabelText(fr.settings.historyRetentionLabel)) as HTMLInputElement;
    const boutonSauver = screen.getByRole("button", { name: fr.settings.saveButton });

    for (const valeur of ["89", "731", ""]) {
      await user.clear(champHistorique);
      if (valeur) {
        await user.type(champHistorique, valeur);
      }
      await user.click(boutonSauver);

      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect(champHistorique.value).toBe(valeur);
      expect(champHistorique).toHaveAttribute("aria-invalid", "true");
      const alerte = await screen.findByRole("alert");
      expect(alerte).toHaveTextContent(fr.settings.validationHistoryRetention);
      expect(alerte.id).not.toBe("");
      expect((champHistorique.getAttribute("aria-describedby") ?? "").split(/\s+/)).toContain(alerte.id);
      expect(champHistorique).toHaveFocus();
    }
  });

  it("erreur_serveur_enregistrement_retention : toast d'erreur, valeurs conservées et bouton réactivé", async () => {
    mocks.updateResult = { error: { message: "db_error" } };
    const user = userEvent.setup();
    await afficher("fr");

    const champNotifs = (await screen.findByLabelText(fr.settings.notificationsRetentionLabel)) as HTMLInputElement;
    const champHistorique = screen.getByLabelText(fr.settings.historyRetentionLabel) as HTMLInputElement;
    const boutonSauver = screen.getByRole("button", { name: fr.settings.saveButton });

    await user.clear(champNotifs);
    await user.type(champNotifs, "20");
    await user.clear(champHistorique);
    await user.type(champHistorique, "180");
    await user.click(boutonSauver);

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(fr.settings.saveError));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(champNotifs.value).toBe("20");
    expect(champHistorique.value).toBe("180");
    expect(boutonSauver).toBeEnabled();
  });

  it("retention_absente_enfant : redirection vers /dashboard sans champ ni requête update", async () => {
    mocks.role = "child";
    await afficher("fr");

    expect(await screen.findByText("Tableau de bord")).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.settings.notificationsRetentionLabel)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(fr.settings.historyRetentionLabel)).not.toBeInTheDocument();
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });
});

describe("FamilySettings : contraste de la zone de danger (WORK-523)", () => {
  // WCAG 1.4.3 : en sombre, `text-destructive` seul (#c64339 sur #121716) ne fait que 3,67:1 ;
  // `dark:text-red-400` reprend le motif du titre « Zone de danger » et dépasse 4,5:1.
  it("titre de suppression de compte contrasté en sombre", async () => {
    const user = userEvent.setup();
    await afficher("fr");
    await user.click(await screen.findByRole("button", { name: fr.settings.deleteAccount }));
    const dialogue = within(await screen.findByRole("alertdialog"));
    const titre = dialogue.getByRole("heading", { name: fr.settings.deleteAccountConfirmTitle });
    expect(titre).toHaveClass("text-destructive", "dark:text-red-400");
  });
});
