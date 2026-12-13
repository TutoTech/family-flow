import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { rpcMock, fromMock, toastMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  toastMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: rpcMock, from: fromMock },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "00000000-0000-4000-8000-000000000001" } }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import JoinFamilyDialog from "@/components/dashboard/JoinFamilyDialog";

function renderDialog() {
  const onOpenChange = vi.fn();
  const onJoined = vi.fn();
  render(<JoinFamilyDialog open onOpenChange={onOpenChange} onJoined={onJoined} />);
  return { onOpenChange, onJoined };
}

function submit(code: string) {
  fireEvent.change(screen.getByLabelText("family.inviteCode"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "family.join" }));
}

describe("JoinFamilyDialog", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    fromMock.mockReset();
    toastMock.mockReset();
  });

  it("appelle la RPC d'adhésion sans mise à jour directe du profil", async () => {
    rpcMock.mockResolvedValue({
      data: [{ joined_family_id: "b-id", joined_family_name: "Foyer B" }],
      error: null,
    });
    const { onOpenChange, onJoined } = renderDialog();

    submit("  AbC123  ");

    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("join_family_by_invite_code", { _code: "abc123" });
    expect(fromMock).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "family.welcomeJoined" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    ["invalid_invite_code", "family.invalidCode"],
    ["already_in_family", "family.alreadyInFamily"],
    ["Family member limit reached: maximum 1 child(ren) for free plan", "payment.limitReached"],
    ["boom", "common.error"],
  ])("affiche le message adapté au refus (%s)", async (message, expectedTitle) => {
    rpcMock.mockResolvedValue({ data: null, error: { message } });
    const { onJoined } = renderDialog();

    submit("abc123");

    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: expectedTitle, variant: "destructive" }),
      ),
    );
    expect(onJoined).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "family.join" })).toBeEnabled());
  });
});
