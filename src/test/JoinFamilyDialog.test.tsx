import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { rpcMock, fromMock, toastMock } = vi.hoisted(() => ({ rpcMock: vi.fn(), fromMock: vi.fn(), toastMock: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: rpcMock, from: fromMock } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "00000000-0000-4000-8000-000000000001" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import JoinFamilyDialog from "@/components/dashboard/JoinFamilyDialog";

// Ouvre le dialogue, saisit le code et valide.
function renderAndSubmit(code: string) {
  const onOpenChange = vi.fn();
  const onJoined = vi.fn();
  render(<JoinFamilyDialog open onOpenChange={onOpenChange} onJoined={onJoined} />);
  fireEvent.change(screen.getByLabelText("family.inviteCode"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "family.join" }));
  return { onOpenChange, onJoined };
}

describe("JoinFamilyDialog", () => {
  beforeEach(() => [rpcMock, fromMock, toastMock].forEach((mock) => mock.mockReset()));

  it("appelle la RPC d'adhésion sans mise à jour directe du profil", async () => {
    rpcMock.mockResolvedValue({ data: [{ joined_family_id: "b-id", joined_family_name: "Foyer B" }], error: null });
    const { onOpenChange, onJoined } = renderAndSubmit("  AbC123  ");
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("join_family_by_invite_code", { _code: "abc123" });
    expect(fromMock).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "family.welcomeJoined" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("n'envoie qu'une requête si Entrée est pressée deux fois pendant le chargement", async () => {
    let terminer: (valeur: { data: { joined_family_id: string; joined_family_name: string }[]; error: null }) => void = () => {};
    rpcMock.mockReturnValue(new Promise((resolve) => { terminer = resolve; }));
    const onJoined = vi.fn();
    render(<JoinFamilyDialog open onOpenChange={vi.fn()} onJoined={onJoined} />);
    const champ = screen.getByLabelText("family.inviteCode");
    fireEvent.change(champ, { target: { value: "abc123" } });
    fireEvent.keyDown(champ, { key: "Enter" });
    fireEvent.keyDown(champ, { key: "Enter" });
    terminer({ data: [{ joined_family_id: "b-id", joined_family_name: "Foyer B" }], error: null });
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(toastMock).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });

  it.each([
    ["too_many_attempts", "family.tooManyAttempts"],
    ["invalid_invite_code", "family.invalidCode"],
    ["already_in_family", "family.alreadyInFamily"],
    ["Family member limit reached: maximum 1 child(ren) for free plan", "payment.limitReached"],
    ["boom", "common.error"],
  ])("affiche le message adapté au refus (%s)", async (message, expectedTitle) => {
    rpcMock.mockResolvedValue({ data: null, error: { message } });
    const { onJoined } = renderAndSubmit("abc123");
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: expectedTitle, variant: "destructive" })),
    );
    expect(onJoined).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "family.join" })).toBeEnabled());
  });

  it("une réponse sans ligne est traitée comme un code invalide", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    const { onOpenChange, onJoined } = renderAndSubmit("zzzzzzzzzzzz");
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        title: "family.invalidCode",
        description: "family.invalidCodeDesc",
        variant: "destructive",
      }),
    );
    expect(onJoined).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(toastMock).not.toHaveBeenCalledWith(expect.objectContaining({ title: "family.welcomeJoined" }));
    // Le code reste saisi pour pouvoir le corriger.
    expect(screen.getByLabelText("family.inviteCode")).toHaveValue("zzzzzzzzzzzz");
    await waitFor(() => expect(screen.getByRole("button", { name: "family.join" })).toBeEnabled());
  });
});
