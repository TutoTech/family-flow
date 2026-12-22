import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";

const { invokeMock, signInMock, toastMock, navigateMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  signInMock: vi.fn(),
  toastMock: vi.fn(),
  navigateMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: invokeMock }, auth: {} } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ signUp: vi.fn(), signIn: signInMock }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useNavigate: () => navigateMock,
}));

import SignupForm from "@/components/auth/SignupForm";

// Remplit et envoie le formulaire d'inscription enfant.
function inscrireEnfant() {
  render(<MemoryRouter><SignupForm /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "common.child" }));
  fireEvent.change(screen.getByLabelText("auth.firstName"), { target: { value: "Tom" } });
  fireEvent.change(screen.getByLabelText("auth.childFamilyCode"), { target: { value: "000000000000" } });
  fireEvent.change(screen.getByLabelText("auth.password"), { target: { value: "secret-test-1" } });
  fireEvent.change(screen.getByLabelText("auth.confirmPassword"), { target: { value: "secret-test-1" } });
  fireEvent.click(screen.getByRole("button", { name: "auth.signupButton" }));
}

// Réponse non 2xx de create-child-account : functions.invoke renvoie une FunctionsHttpError, sans data.
const refusHttp = (status: number, code: string) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify({ error: code }), { status })),
});

describe("SignupForm : inscription enfant refusée", () => {
  beforeEach(() => [invokeMock, signInMock, toastMock, navigateMock].forEach((mock) => mock.mockReset()));

  it.each([
    [404, "invalid_invite_code", "family.invalidCodeDesc"],
    [409, "name_already_taken", "family.childNameTaken"],
    [403, "plan_limit_reached", "payment.limitReachedDesc"],
    [400, "password_too_short", "auth.passwordTooShort"],
  ])("un refus %i (%s) affiche le message traduit %s", async (status, code, message) => {
    invokeMock.mockResolvedValue(refusHttp(status, code));
    inscrireEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "auth.signupError", description: message, variant: "destructive" }),
      ),
    );
    expect(signInMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("affiche « trop de tentatives » sur une réponse 429", async () => {
    invokeMock.mockResolvedValue(refusHttp(429, "too_many_attempts"));
    inscrireEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "auth.signupError", description: "auth.tooManyAttempts", variant: "destructive" }),
      ),
    );
    expect(signInMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("un code inconnu en statut non 2xx garde le message générique, sans détail du serveur", async () => {
    invokeMock.mockResolvedValue(refusHttp(500, "détail interne du serveur"));
    inscrireEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "auth.signupError", description: "Edge Function returned a non-2xx status code" }),
      ),
    );
    expect(signInMock).not.toHaveBeenCalled();
  });

  it("une erreur réseau sans réponse exploitable garde son message", async () => {
    invokeMock.mockResolvedValue({ data: null, error: new FunctionsFetchError(new TypeError("Failed to fetch")) });
    inscrireEnfant();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "auth.signupError", description: "Failed to send a request to the Edge Function" }),
      ),
    );
    expect(signInMock).not.toHaveBeenCalled();
  });

  it("un succès connecte l'enfant avec l'email renvoyé", async () => {
    invokeMock.mockResolvedValue({ data: { auth_email: "tom@example.test" }, error: null });
    signInMock.mockResolvedValue(undefined);
    inscrireEnfant();
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/dashboard"));
    expect(signInMock).toHaveBeenCalledWith("tom@example.test", "secret-test-1");
  });
});
