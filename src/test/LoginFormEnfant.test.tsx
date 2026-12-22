import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { rpcMock, signInMock, toastMock, navigateMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  signInMock: vi.fn(),
  toastMock: vi.fn(),
  navigateMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: rpcMock, auth: {} } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ signIn: signInMock }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useNavigate: () => navigateMock,
}));

import LoginForm from "@/components/auth/LoginForm";

// Remplit et envoie le formulaire de connexion enfant.
function connecterEnfant() {
  render(<MemoryRouter><LoginForm /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "common.child" }));
  fireEvent.change(screen.getByLabelText("auth.firstName"), { target: { value: "Personne" } });
  fireEvent.change(screen.getByLabelText("auth.childFamilyCode"), { target: { value: "zzzzzzzzzzzz" } });
  fireEvent.change(screen.getByLabelText("auth.password"), { target: { value: "secret-test-1" } });
  fireEvent.click(screen.getByRole("button", { name: "auth.loginButton" }));
}

describe("LoginForm : connexion enfant", () => {
  beforeEach(() => [rpcMock, signInMock, toastMock, navigateMock].forEach((mock) => mock.mockReset()));

  it("affiche « trop de tentatives » quand la base bloque l'appareil", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: "too_many_attempts" } });
    connecterEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith({
        title: "auth.loginError",
        description: "auth.tooManyAttempts",
        variant: "destructive",
      }),
    );
    expect(rpcMock).toHaveBeenCalledWith("get_child_login_email", { _child_name: "Personne", _invite_code: "zzzzzzzzzzzz" });
    expect(signInMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("affiche « aucun enfant trouvé » quand le code ou le prénom est inconnu", async () => {
    rpcMock.mockResolvedValue({ data: null, error: null });
    connecterEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "auth.loginError", description: "auth.childNotFound", variant: "destructive" }),
      ),
    );
    expect(signInMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
