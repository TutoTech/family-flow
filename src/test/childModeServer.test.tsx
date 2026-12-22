/**
 * Mode enfant confirmé par le serveur, sortie par PIN, hors-ligne, déconnexion et re-saisie du PIN parental.
 * Le client Supabase est doublé ; les composants et le fournisseur de profil sont réels.
 */
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  signOut: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  auth: {
    user: { id: "p1" } as { id: string } | null,
    role: "parent" as "parent" | "child" | null,
    loading: false,
  },
  members: [] as Array<{ user_id: string; name: string; avatar_url: string | null; role: "parent" | "child"; has_pin: boolean }>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: mocks.from,
    auth: {
      signOut: mocks.signOut,
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.auth.user,
    profile: { name: "Papa", family_id: "fam", avatar_url: null },
    role: mocks.auth.role,
    loading: mocks.auth.loading,
  }),
}));
vi.mock("@/hooks/useFamilyMembers", () => ({ useFamilyMembers: () => ({ data: mocks.members }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock("@/components/dashboard/AvatarEditorDialog", () => ({ default: () => null }));
// Les avatars (URL signée via React Query) ne concernent pas ces scénarios.
vi.mock("@/hooks/useAvatarSrc", () => ({ useAvatarSrc: () => ({ emoji: null, src: undefined }) }));

import { ProfileSwitchProvider, useProfileSwitch } from "@/hooks/useProfileSwitch";
import AccountSwitcher from "@/components/dashboard/AccountSwitcher";
import ChildModeGate from "@/components/dashboard/ChildModeGate";
import PinUnlockDialog from "@/components/dashboard/PinUnlockDialog";
import { CHILD_MODE_STORAGE_KEY } from "@/lib/childMode";
import { isPinProofRequiredError, pinProofFetch } from "@/lib/pinProof";

vi.setConfig({ testTimeout: 30000 });

const ENFANT = { userId: "c1", name: "Léa", role: "child" as const, avatarUrl: null };
const wrapper = ({ children }: { children: ReactNode }) => <ProfileSwitchProvider>{children}</ProfileSwitchProvider>;

function repondre(table: Record<string, { data?: unknown; error?: unknown } | (() => Promise<unknown>)>) {
  mocks.rpc.mockImplementation((fn: string) => {
    const entree = table[fn];
    if (typeof entree === "function") return entree();
    return Promise.resolve({ data: null, error: null, ...(entree ?? {}) });
  });
}

/** Promesse résolue à la demande : simule une réponse serveur en attente. */
function differe<T>() {
  let resoudre: (valeur: T) => void = () => undefined;
  const promesse = new Promise<T>((r) => { resoudre = r; });
  return { promesse, resoudre };
}

function enModeEnfant() {
  sessionStorage.setItem(CHILD_MODE_STORAGE_KEY, JSON.stringify({ ownerUserId: "p1", profile: ENFANT }));
}

let etat: ReturnType<typeof useProfileSwitch> | null = null;
function Sonde() {
  etat = useProfileSwitch();
  return null;
}

beforeAll(async () => {
  await i18n.changeLanguage("fr");
});

beforeEach(() => {
  [mocks.rpc, mocks.from, mocks.signOut, mocks.toastError, mocks.toastSuccess].forEach((m) => m.mockReset());
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.auth.user = { id: "p1" };
  mocks.auth.role = "parent";
  mocks.auth.loading = false;
  mocks.members = [
    { user_id: "p1", name: "Papa", avatar_url: null, role: "parent", has_pin: true },
    { user_id: "c1", name: "Léa", avatar_url: null, role: "child", has_pin: false },
  ];
  sessionStorage.clear();
  etat = null;
  repondre({ activate_child_mode: {}, get_active_child_mode: { data: null } });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18n.changeLanguage("fr");
});

describe("entrée et restauration du mode enfant", () => {
  it("active_et_restaure_apres_confirmation_serveur", async () => {
    const activation = differe<{ data: null; error: null }>();
    repondre({ activate_child_mode: () => activation.promesse, get_active_child_mode: { data: null } });
    const { result, unmount } = renderHook(() => useProfileSwitch(), { wrapper });
    let entree: Promise<boolean> = Promise.resolve(false);
    act(() => {
      entree = result.current.switchTo(ENFANT);
    });
    // Tant que le serveur n'a pas confirmé, rien ne change.
    expect(result.current.isImpersonating).toBe(false);
    expect(result.current.isSwitching).toBe(true);
    await act(async () => {
      activation.resoudre({ data: null, error: null });
      expect(await entree).toBe(true);
    });
    expect(result.current.isImpersonating).toBe(true);
    expect(result.current.childModeReady).toBe(true);
    unmount();

    // Rechargement : le profil enfant est restauré, puis confirmé par le serveur avant de devenir actionnable.
    const restauration = differe<{ data: null; error: null }>();
    repondre({ activate_child_mode: () => restauration.promesse, get_active_child_mode: { data: null } });
    render(
      <ProfileSwitchProvider>
        <Sonde />
        <ChildModeGate><button type="button">Terminer la tâche</button></ChildModeGate>
      </ProfileSwitchProvider>,
    );
    expect(etat?.activeProfile?.role).toBe("child");
    expect(screen.queryByRole("button", { name: "Terminer la tâche" })).not.toBeInTheDocument();
    await act(async () => {
      restauration.resoudre({ data: null, error: null });
    });
    expect(await screen.findByRole("button", { name: "Terminer la tâche" })).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledWith("activate_child_mode", { _child_user_id: "c1" });
  });

  it("echec_activation_conserve_profil", async () => {
    // Entrée : l'échec laisse le profil parent.
    repondre({ activate_child_mode: { error: { code: "42501", message: "forbidden" } }, get_active_child_mode: { data: null } });
    const { result, unmount } = renderHook(() => useProfileSwitch(), { wrapper });
    await act(async () => {
      expect(await result.current.switchTo(ENFANT)).toBe(false);
    });
    expect(result.current.isImpersonating).toBe(false);
    expect(result.current.activeProfile?.role).toBe("parent");
    unmount();

    // Restauration : l'échec garde le profil enfant (jamais le parent sans PIN) mais refuse les actions.
    enModeEnfant();
    const user = userEvent.setup();
    render(
      <ProfileSwitchProvider>
        <Sonde />
        <ChildModeGate><button type="button">Terminer la tâche</button></ChildModeGate>
      </ProfileSwitchProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(i18n.t("accountSwitcher.childModeError"));
    expect(etat?.activeProfile?.role).toBe("child");
    expect(screen.queryByRole("button", { name: "Terminer la tâche" })).not.toBeInTheDocument();
    // Nouvel essai réussi : les actions enfant deviennent disponibles.
    repondre({ activate_child_mode: {}, get_active_child_mode: { data: null } });
    await user.click(screen.getByRole("button", { name: i18n.t("common.retry") }));
    expect(await screen.findByRole("button", { name: "Terminer la tâche" })).toBeInTheDocument();
  });

  it("hors_ligne_ne_change_pas_de_profil", async () => {
    repondre({
      activate_child_mode: () => Promise.reject(new TypeError("Failed to fetch")),
      get_active_child_mode: { data: null },
    });
    const user = userEvent.setup();
    render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
    await user.click(screen.getByRole("button", { name: /Papa/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Léa/ }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(i18n.t("accountSwitcher.childModeError")));
    expect(i18n.t("accountSwitcher.childModeError")).toMatch(/réessayez/i);
    expect(etat?.isImpersonating).toBe(false);
    expect(etat?.activeProfile?.userId).toBe("p1");
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
    // Aucune écriture enfant n'est lancée.
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("refuse d'entrer en mode enfant sans PIN parental configuré", async () => {
    mocks.members[0].has_pin = false;
    const user = userEvent.setup();
    render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
    await user.click(screen.getByRole("button", { name: /Papa/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Léa/ }));
    expect(mocks.toastError).toHaveBeenCalledWith(i18n.t("accountSwitcher.pinSetupRequired"));
    expect(mocks.rpc).not.toHaveBeenCalledWith("activate_child_mode", expect.anything());
    expect(etat?.isImpersonating).toBe(false);
  });
});

describe("sortie du mode enfant", () => {
  async function ouvrirSortie(user: ReturnType<typeof userEvent.setup>) {
    enModeEnfant();
    render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
    await waitFor(() => expect(etat?.childModeReady).toBe(true));
    await user.click(screen.getByRole("button", { name: /Léa/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Papa/ }));
    return screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel"));
  }

  it("sortie_refuse_pin_invalide_ou_verrouille", async () => {
    const user = userEvent.setup();
    const champ = await ouvrirSortie(user);
    repondre({ verify_parent_pin: { data: [{ valid: false, locked_until: null, remaining_attempts: 3 }] } });
    await user.type(champ, "0000");
    const alerte = await screen.findByRole("alert");
    expect(alerte).toHaveTextContent(i18n.t("accountSwitcher.wrongPin"));
    expect(alerte).toHaveTextContent(i18n.t("accountSwitcher.attemptsRemaining", { count: 3 }));
    expect(etat?.isImpersonating).toBe(true);

    const fin = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    repondre({ verify_parent_pin: { data: [{ valid: false, locked_until: fin, remaining_attempts: 0 }] } });
    await user.type(champ, "9999");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(i18n.t("accountSwitcher.pinLockedShort")));
    expect(etat?.isImpersonating).toBe(true);
    expect(etat?.activeProfile?.role).toBe("child");
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).not.toBeNull();
  });

  it("sortie_pin_valide_revient_parent", async () => {
    const user = userEvent.setup();
    const champ = await ouvrirSortie(user);
    const verification = differe<{ data: unknown; error: null }>();
    repondre({ verify_parent_pin: () => verification.promesse });
    await user.type(champ, "1234");
    // Le profil parent n'est rendu qu'après la réponse du serveur.
    expect(etat?.isImpersonating).toBe(true);
    await act(async () => {
      verification.resoudre({ data: [{ valid: true, locked_until: null, remaining_attempts: 5 }], error: null });
    });
    await waitFor(() => expect(etat?.isImpersonating).toBe(false));
    expect(etat?.activeProfile?.userId).toBe("p1");
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
  });

  it("aucun retour au profil parent sans PIN, même sans autre membre affiché", async () => {
    mocks.members = [];
    enModeEnfant();
    const user = userEvent.setup();
    render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
    await waitFor(() => expect(etat?.childModeReady).toBe(true));
    await user.click(screen.getByRole("button", { name: i18n.t("common.back") }));
    expect(await screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel"))).toBeInTheDocument();
    expect(etat?.isImpersonating).toBe(true);
  });
});

describe("déconnexion", () => {
  it("deconnexion_revoque_et_efface_le_mode", async () => {
    const { AuthProvider, useAuth } = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
    enModeEnfant();
    const ordre: string[] = [];
    mocks.rpc.mockImplementation((fn: string) => {
      ordre.push(fn);
      return Promise.resolve({ data: null, error: null });
    });
    mocks.signOut.mockImplementation(() => {
      ordre.push("signOut");
      return Promise.resolve({ error: null });
    });
    const { result } = renderHook(() => useAuth(), { wrapper: ({ children }) => <AuthProvider>{children}</AuthProvider> });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.signOut();
    });
    expect(ordre).toEqual(["revoke_child_mode", "signOut"]);
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
  });

  it("la déconnexion aboutit même si la révocation échoue", async () => {
    const { AuthProvider, useAuth } = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
    enModeEnfant();
    mocks.rpc.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    const { result } = renderHook(() => useAuth(), { wrapper: ({ children }) => <AuthProvider>{children}</AuthProvider> });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.signOut();
    });
    expect(mocks.signOut).toHaveBeenCalled();
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
  });
});

describe("messages d'erreur", () => {
  it("etats_erreur_traduits_et_accessibles", async () => {
    for (const langue of ["fr", "en"] as const) {
      await i18n.changeLanguage(langue);
      enModeEnfant();
      const user = userEvent.setup();
      render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
      await waitFor(() => expect(etat?.childModeReady).toBe(true));
      await user.click(screen.getByRole("button", { name: /Léa/ }));
      await user.click(await screen.findByRole("menuitem", { name: /Papa/ }));
      const champ = await screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel"));
      repondre({ verify_parent_pin: { data: [{ valid: false, locked_until: null, remaining_attempts: 2 }] } });
      await user.type(champ, "0000");
      const alerte = await screen.findByRole("alert");
      // Message traduit, une seule région d'alerte, reliée au champ, et saisie vidée pour un nouvel essai.
      expect(alerte).toHaveTextContent(i18n.t("accountSwitcher.wrongPin"));
      expect(alerte.textContent).not.toMatch(/accountSwitcher\./);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(champ).toHaveAttribute("aria-describedby", alerte.id);
      expect(champ).toHaveValue("");
      cleanup();
      sessionStorage.clear();
    }
    for (const cle of ["pinProofRequired", "pinSetupRequired", "pinLocked", "pinLockedShort", "childModeError", "childModePending",
      "enterOldPin", "wrongOldPin", "unlocked", "unlockTitle", "oldPinInputLabel"]) {
      for (const langue of ["fr", "en"]) {
        expect(i18n.exists(`accountSwitcher.${cle}`, { lng: langue }), `${langue}: accountSwitcher.${cle}`).toBe(true);
      }
    }
  });
});

describe("re-saisie du PIN parental", () => {
  function reponseRefus(corps: unknown) {
    return Promise.resolve(new Response(JSON.stringify(corps), { status: 403, headers: { "Content-Type": "application/json" } }));
  }

  it("re_saisie_pin_apres_expiration_5_min", async () => {
    repondre({
      get_active_child_mode: { data: null },
      has_recent_parent_pin: { data: false },
      has_parent_pin: { data: true },
      verify_parent_pin: { data: [{ valid: true, locked_until: null, remaining_attempts: 5 }] },
    });
    vi.stubGlobal("fetch", vi.fn(() => reponseRefus({ code: "42501", message: "pin_proof_required" })));
    const user = userEvent.setup();
    render(<ProfileSwitchProvider><PinUnlockDialog /></ProfileSwitchProvider>);

    // Une écriture parentale refusée faute de preuve récente ouvre le dialogue.
    const res = await pinProofFetch("http://supabase.test/rest/v1/task_instances?id=eq.1", { method: "PATCH" });
    expect(res.status).toBe(403);
    expect(await screen.findByRole("dialog")).toHaveTextContent(i18n.t("accountSwitcher.pinProofRequired"));

    await user.type(screen.getByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "1234");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.rpc).toHaveBeenCalledWith("verify_parent_pin", { _pin: "1234" });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(i18n.t("accountSwitcher.unlocked"));
  });

  it("pas de dialogue en mode enfant ni quand la preuve est encore valide", async () => {
    repondre({ get_active_child_mode: { data: null }, has_recent_parent_pin: { data: true }, has_parent_pin: { data: true } });
    vi.stubGlobal("fetch", vi.fn(() => reponseRefus({ code: "42501", message: "new row violates row-level security policy" })));
    render(<ProfileSwitchProvider><PinUnlockDialog /></ProfileSwitchProvider>);
    await pinProofFetch("http://supabase.test/rest/v1/rewards", { method: "POST" });
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("has_recent_parent_pin"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    cleanup();

    enModeEnfant();
    repondre({ activate_child_mode: {}, get_active_child_mode: { data: null }, has_recent_parent_pin: { data: false } });
    render(<ProfileSwitchProvider><PinUnlockDialog /><Sonde /></ProfileSwitchProvider>);
    await waitFor(() => expect(etat?.childModeReady).toBe(true));
    await pinProofFetch("http://supabase.test/rest/v1/savings_goals", { method: "POST" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sans PIN configuré : invitation à en définir un", async () => {
    repondre({ get_active_child_mode: { data: null }, has_recent_parent_pin: { data: false }, has_parent_pin: { data: false } });
    vi.stubGlobal("fetch", vi.fn(() => reponseRefus({ error: "pin_proof_required", code: "pin_proof_required" })));
    render(<ProfileSwitchProvider><PinUnlockDialog /></ProfileSwitchProvider>);
    await pinProofFetch("http://supabase.test/functions/v1/delete-account", { method: "POST" });
    expect(await screen.findByRole("dialog")).toHaveTextContent(i18n.t("accountSwitcher.pinSetupRequired"));
  });

  it("isPinProofRequiredError reconnaît les refus de la base et des Edge Functions", () => {
    expect(isPinProofRequiredError({ code: "42501", message: "x" })).toBe(true);
    expect(isPinProofRequiredError({ error: "pin_proof_required" })).toBe(true);
    expect(isPinProofRequiredError({ code: "pin_proof_required" })).toBe(true);
    expect(isPinProofRequiredError(new Error("pin_proof_required"))).toBe(true);
    expect(isPinProofRequiredError({ code: "23505", message: "duplicate" })).toBe(false);
    expect(isPinProofRequiredError(null)).toBe(false);
  });
});
