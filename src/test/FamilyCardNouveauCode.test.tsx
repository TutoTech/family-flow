import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { fromMock, rpcMock, toastMock, authState, switchState } = vi.hoisted(() => ({
  fromMock: vi.fn(),
  rpcMock: vi.fn(),
  toastMock: vi.fn(),
  authState: { role: "parent" as "parent" | "child" },
  switchState: { isImpersonating: false },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: fromMock, rpc: rpcMock },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "p1" }, profile: { family_id: "fam" }, role: authState.role }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({ activeProfile: { userId: "p1" }, isImpersonating: switchState.isImpersonating }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key) }),
}));

import FamilyCard from "@/components/dashboard/FamilyCard";

const writeTextMock = vi.fn();
const reloadMock = vi.fn();
const originalLocation = window.location;

// Foyer simulé au code « aaaa1111 », lu via supabase.from(...).
function mockFoyer() {
  fromMock.mockImplementation((table: string) => {
    if (table === "families") {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: "fam", name: "Foyer", invite_code: "aaaa1111" } }) }) }) };
    }
    if (table === "profiles") {
      return { select: () => ({ eq: () => Promise.resolve({ data: [
        { user_id: "p1", name: "Papa", avatar_url: null },
        { user_id: "c1", name: "Léa", avatar_url: null },
      ] }) }) };
    }
    return { select: () => ({ in: () => Promise.resolve({ data: [{ user_id: "p1", role: "parent" }, { user_id: "c1", role: "child" }] }) }) };
  });
}

function renderCard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FamilyCard />
    </QueryClientProvider>,
  );
}

const boutonNouveauCode = () => screen.findByRole("button", { name: "family.newInviteCode" });
const confirmation = () => screen.getByRole("alertdialog", { name: "family.newInviteCodeTitle" });
const boutonConfirmer = () => within(confirmation()).getByRole("button", { name: /^family\.newInviteCode(Confirm|Creating)$/ });

async function ouvrirConfirmation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await boutonNouveauCode());
  return confirmation();
}

describe("FamilyCard : nouveau code du foyer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = "parent";
    switchState.isImpersonating = false;
    mockFoyer();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: writeTextMock }, configurable: true });
    Object.defineProperty(window, "location", { value: { ...originalLocation, reload: reloadMock }, configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { value: originalLocation, configurable: true });
  });

  it("affiche le bouton Nouveau code à un parent hors usurpation", async () => {
    renderCard();
    expect(await boutonNouveauCode()).toBeInTheDocument();
  });

  it("masque le bouton Nouveau code à un compte enfant", async () => {
    authState.role = "child";
    renderCard();
    expect(await screen.findByText("aaaa1111")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "family.newInviteCode" })).not.toBeInTheDocument();
  });

  it("masque le bouton Nouveau code pendant une usurpation de profil", async () => {
    switchState.isImpersonating = true;
    renderCard();
    expect(await screen.findByText("aaaa1111")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "family.newInviteCode" })).not.toBeInTheDocument();
  });

  it("ouvre une confirmation accessible sans appeler le serveur", async () => {
    const user = userEvent.setup();
    renderCard();
    const dialogue = await ouvrirConfirmation(user);
    expect(dialogue).toHaveAccessibleDescription("family.newInviteCodeDesc");
    expect(within(dialogue).getByRole("button", { name: "common.cancel" })).toBeInTheDocument();
    expect(within(dialogue).getByRole("button", { name: "family.newInviteCodeConfirm" })).toBeInTheDocument();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("affiche le nouveau code sans rechargement après confirmation", async () => {
    let terminer: (value: { data: string; error: null }) => void = () => {};
    rpcMock.mockReturnValue(new Promise((resolve) => { terminer = resolve; }));
    const user = userEvent.setup();
    renderCard();
    await ouvrirConfirmation(user);
    await user.dblClick(boutonConfirmer());
    expect(boutonConfirmer()).toBeDisabled();
    expect(boutonConfirmer()).toHaveAccessibleName("family.newInviteCodeCreating");

    terminer({ data: "0123456789ab", error: null });
    expect(await screen.findByText("0123456789ab")).toBeInTheDocument();
    expect(screen.queryByText("aaaa1111")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("regenerate_family_invite_code");
    expect(toastMock).toHaveBeenCalledWith({ title: "family.newInviteCodeSuccess", description: "family.newInviteCodeSuccessDesc" });
    expect(fromMock.mock.calls.filter(([table]) => table === "families")).toHaveLength(1);
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("ferme la confirmation sans erreur quand le PIN est requis", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: "42501", message: "pin_proof_required" } });
    const user = userEvent.setup();
    renderCard();
    await ouvrirConfirmation(user);
    await user.click(boutonConfirmer());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(toastMock).not.toHaveBeenCalled();
    expect(screen.getByText("aaaa1111")).toBeInTheDocument();
    const bouton = await boutonNouveauCode();
    expect(bouton).toBeEnabled();
    await user.click(bouton);
    expect(confirmation()).toBeInTheDocument();
  });

  it("affiche le refus d'un foyer en cours de suppression", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: "P0001", message: "deletion_in_progress" } });
    const user = userEvent.setup();
    renderCard();
    await ouvrirConfirmation(user);
    await user.click(boutonConfirmer());
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith({
      title: "family.newInviteCodeError",
      description: "family.newInviteCodeDeletionInProgress",
      variant: "destructive",
    }));
    expect(confirmation()).toBeInTheDocument();
    expect(screen.getByText("aaaa1111")).toBeInTheDocument();
  });

  it("affiche un message générique en cas d'erreur inattendue", async () => {
    rpcMock.mockRejectedValue(new Error("Failed to fetch"));
    const user = userEvent.setup();
    renderCard();
    await ouvrirConfirmation(user);
    await user.click(boutonConfirmer());
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith({
      title: "family.newInviteCodeError",
      description: "family.newInviteCodeErrorDesc",
      variant: "destructive",
    }));
    expect(confirmation()).toBeInTheDocument();
    await waitFor(() => expect(boutonConfirmer()).toBeEnabled());
    expect(screen.getByText("aaaa1111")).toBeInTheDocument();
  });

  it("annuler ne renouvelle pas le code", async () => {
    const user = userEvent.setup();
    renderCard();
    const dialogue = await ouvrirConfirmation(user);
    await user.click(within(dialogue).getByRole("button", { name: "common.cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(rpcMock).not.toHaveBeenCalled();
    expect(screen.getByText("aaaa1111")).toBeInTheDocument();
  });

  it("copie le nouveau code après renouvellement", async () => {
    rpcMock.mockResolvedValue({ data: "0123456789ab", error: null });
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: writeTextMock }, configurable: true });
    renderCard();
    await ouvrirConfirmation(user);
    await user.click(boutonConfirmer());
    expect(await screen.findByText("0123456789ab")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "family.copyInviteCode" }));
    expect(writeTextMock).toHaveBeenCalledWith("0123456789ab");
  });
});
