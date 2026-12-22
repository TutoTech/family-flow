/**
 * Changement de profil : PIN vérifié côté serveur, profil enfant persistant et routes parentales.
 * Le client Supabase et l'authentification sont doublés ; le fournisseur de profil, le sélecteur et les
 * routes sont les vrais composants.
 */
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/i18n";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  auth: {
    user: { id: "p1" } as { id: string } | null,
    role: "parent" as "parent" | "child" | null,
    loading: false,
  },
  members: [] as Array<{ user_id: string; name: string; avatar_url: string | null; role: "parent" | "child"; has_pin: boolean }>,
  membersError: null as { code: string; message: string } | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: mocks.rpc, from: mocks.from, auth: { signOut: vi.fn() } },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.auth.user,
    profile: { name: "Papa", family_id: "fam", avatar_url: null },
    role: mocks.auth.role,
    loading: mocks.auth.loading,
  }),
}));
vi.mock("@/hooks/useFamilyMembers", () => ({ useFamilyMembers: () => ({ data: mocks.members, error: mocks.membersError }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock("@/components/dashboard/AvatarEditorDialog", () => ({ default: () => null }));
// Les avatars (URL signée via React Query) ne concernent pas ces scénarios.
vi.mock("@/hooks/useAvatarSrc", () => ({ useAvatarSrc: () => ({ emoji: null, src: undefined }) }));

import { ProfileSwitchProvider, useProfileSwitch } from "@/hooks/useProfileSwitch";
import AccountSwitcher from "@/components/dashboard/AccountSwitcher";
import ProtectedRoute from "@/components/auth/ProtectedRoute";
import SetPinDialog from "@/components/dashboard/SetPinDialog";
import { CHILD_MODE_STORAGE_KEY } from "@/lib/childMode";

vi.setConfig({ testTimeout: 30000 });

const ENFANT = { userId: "c1", name: "Léa", role: "child" as const, avatarUrl: null };

const wrapper = ({ children }: { children: ReactNode }) => <ProfileSwitchProvider>{children}</ProfileSwitchProvider>;

/** Réponse RPC selon le nom de la fonction. */
function repondre(table: Record<string, { data?: unknown; error?: unknown }>) {
  mocks.rpc.mockImplementation((fn: string) => Promise.resolve({ data: null, error: null, ...(table[fn] ?? {}) }));
}

beforeAll(async () => {
  await i18n.changeLanguage("fr");
});

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.from.mockReset();
  mocks.toastError.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.auth.user = { id: "p1" };
  mocks.auth.role = "parent";
  mocks.auth.loading = false;
  mocks.members = [
    { user_id: "p1", name: "Papa", avatar_url: null, role: "parent", has_pin: true },
    { user_id: "c1", name: "Léa", avatar_url: null, role: "child", has_pin: false },
  ];
  mocks.membersError = null;
  sessionStorage.clear();
  repondre({ activate_child_mode: {}, get_active_child_mode: { data: null } });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.elementFromPoint = () => null;
});

afterEach(() => {
  cleanup();
});

describe("useProfileSwitch", () => {
  it("persiste_impersonation_au_rechargement", async () => {
    const premier = renderHook(() => useProfileSwitch(), { wrapper });
    await act(async () => {
      expect(await premier.result.current.switchTo(ENFANT)).toBe(true);
    });
    expect(premier.result.current.isImpersonating).toBe(true);
    premier.unmount();

    // Rechargement : nouveau montage, même onglet (sessionStorage conservé), même utilisateur.
    const second = renderHook(() => useProfileSwitch(), { wrapper });
    expect(second.result.current.isImpersonating).toBe(true);
    expect(second.result.current.activeProfile?.role).toBe("child");
    await waitFor(() => expect(second.result.current.childModeReady).toBe(true));
    second.unmount();

    // Autre utilisateur : l'état stocké ne s'applique pas et est purgé.
    mocks.auth.user = { id: "p2" };
    const autre = renderHook(() => useProfileSwitch(), { wrapper });
    await waitFor(() => expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull());
    expect(autre.result.current.isImpersonating).toBe(false);
    autre.unmount();

    // Déconnexion : purge également.
    sessionStorage.setItem(CHILD_MODE_STORAGE_KEY, JSON.stringify({ ownerUserId: "p1", profile: ENFANT }));
    mocks.auth.user = null;
    const deconnecte = renderHook(() => useProfileSwitch(), { wrapper });
    await waitFor(() => expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull());
    expect(deconnecte.result.current.isImpersonating).toBe(false);
  });

  it("entree_mode_enfant_revoque_preuve_pin", async () => {
    const { result } = renderHook(() => useProfileSwitch(), { wrapper });
    await act(async () => {
      await result.current.switchTo(ENFANT);
    });
    // activate_child_mode révoque la preuve PIN côté serveur dans la même transaction.
    expect(mocks.rpc).toHaveBeenCalledWith("activate_child_mode", { _child_user_id: "c1" });
  });

  it("echec_revocation_maintient_mode_parent", async () => {
    repondre({ activate_child_mode: { error: { message: "réseau" } }, get_active_child_mode: { data: null } });
    const { result } = renderHook(() => useProfileSwitch(), { wrapper });
    let retour = true;
    await act(async () => {
      retour = await result.current.switchTo(ENFANT);
    });
    expect(retour).toBe(false);
    expect(result.current.isImpersonating).toBe(false);
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
    expect(mocks.toastError).toHaveBeenCalledWith(i18n.t("accountSwitcher.childModeError"));
  });
});

describe("AccountSwitcher", () => {
  it("sortie_impersonation_exige_pin_serveur", async () => {
    sessionStorage.setItem(CHILD_MODE_STORAGE_KEY, JSON.stringify({ ownerUserId: "p1", profile: ENFANT }));
    const user = userEvent.setup();
    let etat: ReturnType<typeof useProfileSwitch> | null = null;
    function Sonde() {
      etat = useProfileSwitch();
      return null;
    }
    render(<ProfileSwitchProvider><AccountSwitcher /><Sonde /></ProfileSwitchProvider>);
    await waitFor(() => expect(etat?.childModeReady).toBe(true));

    // Mauvais PIN : refus serveur, le mode enfant reste actif.
    repondre({ verify_parent_pin: { data: [{ valid: false, locked_until: null, remaining_attempts: 4 }] } });
    await user.click(screen.getByRole("button", { name: /Léa/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Papa/ }));
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "0000");
    expect(await screen.findByRole("alert")).toHaveTextContent(i18n.t("accountSwitcher.wrongPin"));
    expect(etat?.isImpersonating).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("verify_parent_pin", { _pin: "0000", _target_user_id: "p1" });

    // Bon PIN : retour au profil parent après confirmation serveur.
    repondre({ verify_parent_pin: { data: [{ valid: true, locked_until: null, remaining_attempts: 5 }] } });
    await user.type(screen.getByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "1234");
    await waitFor(() => expect(etat?.isImpersonating).toBe(false));
    expect(sessionStorage.getItem(CHILD_MODE_STORAGE_KEY)).toBeNull();
    // Aucune lecture du hash du PIN depuis le navigateur.
    expect(mocks.from).not.toHaveBeenCalledWith("profiles");
  });
});

describe("AccountSwitcher pendant une mise à jour du serveur", () => {
  it("mise_a_jour_serveur_en_cours : message clair, aucun changement de profil proposé", async () => {
    // Interface déjà déployée, base pas encore migrée : la RPC des PIN n'existe pas encore (PostgREST PGRST202).
    mocks.members = [];
    mocks.membersError = { code: "PGRST202", message: "Could not find the function public.get_family_pins without parameters" };
    const user = userEvent.setup();
    render(<ProfileSwitchProvider><AccountSwitcher /></ProfileSwitchProvider>);
    await user.click(await screen.findByRole("button", { name: /Papa/ }));
    expect(await screen.findByText(i18n.t("common.serverUpdating"))).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Léa/ })).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalledWith("activate_child_mode", expect.anything());
  });
});

describe("ProtectedRoute", () => {
  it("routes_parent_redirigent_en_mode_enfant", async () => {
    sessionStorage.setItem(CHILD_MODE_STORAGE_KEY, JSON.stringify({ ownerUserId: "p1", profile: ENFANT }));
    for (const chemin of ["/settings", "/tasks"]) {
      render(
        <ProfileSwitchProvider>
          <MemoryRouter initialEntries={[chemin]}>
            <Routes>
              <Route path="/dashboard" element={<p>Tableau de bord</p>} />
              <Route path="/settings" element={<ProtectedRoute requiredRole="parent"><p>Paramètres</p></ProtectedRoute>} />
              <Route path="/tasks" element={<ProtectedRoute requiredRole="parent"><p>Modèles</p></ProtectedRoute>} />
            </Routes>
          </MemoryRouter>
        </ProfileSwitchProvider>,
      );
      expect(await screen.findByText("Tableau de bord")).toBeInTheDocument();
      expect(screen.queryByText("Paramètres")).not.toBeInTheDocument();
      expect(screen.queryByText("Modèles")).not.toBeInTheDocument();
      cleanup();
    }
  });
});

describe("SetPinDialog", () => {
  it("set_pin_exige_ancien_pin", async () => {
    repondre({ set_parent_pin: { data: "ok" } });
    const onPinSet = vi.fn();
    const user = userEvent.setup();
    render(<SetPinDialog hasExistingPin onPinSet={onPinSet} />);
    await user.click(screen.getByRole("button", { name: i18n.t("accountSwitcher.changePin") }));
    expect(screen.getByText(i18n.t("accountSwitcher.enterOldPin"))).toBeInTheDocument();
    // Le 4e chiffre fait passer à l'étape suivante (ancien PIN, nouveau PIN), chaque champ a son propre nom.
    await user.type(screen.getByLabelText(i18n.t("accountSwitcher.oldPinInputLabel")), "1234");
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "5678");
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinConfirmInputLabel")), "5678");
    await user.click(screen.getByRole("button", { name: i18n.t("common.save") }));
    await waitFor(() => expect(onPinSet).toHaveBeenCalled());
    expect(mocks.rpc).toHaveBeenCalledWith("set_parent_pin", { _old: "1234", _new: "5678" });
  });

  it("ancien PIN refusé : message dans role=alert, retour à l'étape de l'ancien PIN", async () => {
    repondre({ set_parent_pin: { data: "invalid_old_pin" } });
    const onPinSet = vi.fn();
    const user = userEvent.setup();
    render(<SetPinDialog hasExistingPin onPinSet={onPinSet} />);
    await user.click(screen.getByRole("button", { name: i18n.t("accountSwitcher.changePin") }));
    await user.type(screen.getByLabelText(i18n.t("accountSwitcher.oldPinInputLabel")), "0000");
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "5678");
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinConfirmInputLabel")), "5678");
    await user.click(screen.getByRole("button", { name: i18n.t("common.save") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(i18n.t("accountSwitcher.wrongOldPin"));
    expect(screen.getByText(i18n.t("accountSwitcher.enterOldPin"))).toBeInTheDocument();
    expect(onPinSet).not.toHaveBeenCalled();
  });

  it("première configuration sans ancien PIN", async () => {
    repondre({ set_parent_pin: { data: "ok" } });
    const user = userEvent.setup();
    render(<SetPinDialog hasExistingPin={false} />);
    await user.click(screen.getByRole("button", { name: i18n.t("accountSwitcher.setPin") }));
    await user.type(screen.getByLabelText(i18n.t("accountSwitcher.pinInputLabel")), "2468");
    await user.type(await screen.findByLabelText(i18n.t("accountSwitcher.pinConfirmInputLabel")), "2468");
    await user.click(screen.getByRole("button", { name: i18n.t("common.save") }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("set_parent_pin", { _old: null, _new: "2468" }));
  });
});
