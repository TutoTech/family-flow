import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { getSessionMock, fromMock, toastSuccessMock, authState, switchState } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  fromMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  authState: { role: "parent" as "parent" | "child" },
  switchState: { isImpersonating: false },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: getSessionMock }, from: fromMock },
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccessMock, error: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "p1" }, profile: { family_id: "fam" }, role: authState.role }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({
  useProfileSwitch: () => ({ activeProfile: { userId: "p1" }, isImpersonating: switchState.isImpersonating }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key) }),
}));

import DeleteChildAccountDialog from "@/components/dashboard/DeleteChildAccountDialog";
import FamilyCard from "@/components/dashboard/FamilyCard";

const fetchMock = vi.fn();

function renderDialog() {
  const onDeleted = vi.fn();
  const onOpenChange = vi.fn();
  render(<DeleteChildAccountDialog open onOpenChange={onOpenChange} childId="c1" childName="Léa" onDeleted={onDeleted} />);
  return { onDeleted, onOpenChange };
}

const confirmer = () => screen.getByRole("button", { name: "family.deleteChildConfirmButton" });
const saisirConfirmation = (user: ReturnType<typeof userEvent.setup>) =>
  user.type(screen.getByLabelText("settings.typeConfirm"), "settings.confirmWord");

function reponse(status: number, corps: unknown) {
  return Promise.resolve(new Response(JSON.stringify(corps), { status }));
}

beforeEach(() => {
  [getSessionMock, fromMock, toastSuccessMock, fetchMock].forEach((mock) => mock.mockReset());
  getSessionMock.mockResolvedValue({ data: { session: { access_token: "jeton-fictif" } } });
  vi.stubGlobal("fetch", fetchMock);
  // jsdom n'implémente pas ResizeObserver, requis par input-otp.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // input-otp sonde la position du pointeur après la saisie ; jsdom n'a pas elementFromPoint.
  document.elementFromPoint = () => null;
  vi.stubEnv("VITE_SUPABASE_URL", "http://supabase.test");
  authState.role = "parent";
  switchState.isImpersonating = false;
});

describe("DeleteChildAccountDialog", () => {
  it("garde le bouton désactivé tant que le mot de confirmation n'est pas saisi, sans exiger le PIN", async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(screen.getByText("family.deleteChildPinLabel")).toBeInTheDocument();
    expect(confirmer()).toBeDisabled();
    await user.type(screen.getByLabelText("settings.typeConfirm"), "settings.confirm");
    expect(confirmer()).toBeDisabled();
    await user.type(screen.getByLabelText("settings.typeConfirm"), "Word");
    expect(confirmer()).toBeEnabled();
  });

  it("supprime sans PIN : requête POST authentifiée, sans champ pin, puis onDeleted", async () => {
    fetchMock.mockReturnValue(reponse(200, { success: true }));
    const user = userEvent.setup();
    const { onDeleted, onOpenChange } = renderDialog();
    await saisirConfirmation(user);
    await user.click(confirmer());
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://supabase.test/functions/v1/delete-child-account");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jeton-fictif");
    expect(JSON.parse(init.body as string)).toEqual({ child_id: "c1" });
    expect(toastSuccessMock).toHaveBeenCalledWith("family.deleteChildSuccess:Léa");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("envoie le PIN saisi dans la requête", async () => {
    fetchMock.mockReturnValue(reponse(200, { success: true }));
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    await saisirConfirmation(user);
    await user.type(screen.getByLabelText("family.deleteChildPinLabel"), "1234");
    await user.click(confirmer());
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({ child_id: "c1", pin: "1234" });
  });

  it("403 invalid_pin : message dans role=alert, PIN vidé, confirmation conservée", async () => {
    fetchMock.mockReturnValue(reponse(403, { code: "invalid_pin" }));
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    await saisirConfirmation(user);
    const champPin = screen.getByLabelText("family.deleteChildPinLabel");
    await user.type(champPin, "9999");
    await user.click(confirmer());
    expect(await screen.findByRole("alert")).toHaveTextContent("family.deleteChildErrors.invalidPin");
    expect(champPin).toHaveValue("");
    expect(screen.getByLabelText("settings.typeConfirm")).toHaveValue("settings.confirmWord");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("429 pin_rate_limited : message de blocage temporaire", async () => {
    fetchMock.mockReturnValue(reponse(429, { code: "pin_rate_limited" }));
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    await saisirConfirmation(user);
    await user.click(confirmer());
    expect(await screen.findByRole("alert")).toHaveTextContent("family.deleteChildErrors.pinRateLimited");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("403 not_same_family : message dédié, rien n'est supprimé", async () => {
    fetchMock.mockReturnValue(reponse(403, { code: "not_same_family" }));
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    await saisirConfirmation(user);
    await user.click(confirmer());
    expect(await screen.findByRole("alert")).toHaveTextContent("family.deleteChildErrors.notSameFamily");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("erreur réseau : message générique", async () => {
    fetchMock.mockRejectedValue(new TypeError("réseau"));
    const user = userEvent.setup();
    renderDialog();
    await saisirConfirmation(user);
    await user.click(confirmer());
    expect(await screen.findByRole("alert")).toHaveTextContent("family.deleteChildErrors.generic");
  });

  it("session absente : message de session expirée, aucune requête", async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });
    const user = userEvent.setup();
    renderDialog();
    await saisirConfirmation(user);
    await user.click(confirmer());
    expect(await screen.findByRole("alert")).toHaveTextContent("family.deleteChildErrors.unauthorized");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("n'envoie qu'une requête en cas de double clic pendant le chargement", async () => {
    let terminer: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { terminer = resolve; }));
    const user = userEvent.setup();
    const { onDeleted } = renderDialog();
    await saisirConfirmation(user);
    const bouton = confirmer();
    await user.dblClick(bouton);
    terminer(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// FamilyCard : profils du foyer lus via supabase.from(...).
function mockFoyer() {
  fromMock.mockImplementation((table: string) => {
    if (table === "families") {
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: "fam", name: "Foyer", invite_code: "abc123" } }) }) }) };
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

describe("FamilyCard : suppression d'un compte enfant", () => {
  beforeEach(mockFoyer);

  it("affiche le bouton de suppression uniquement pour un parent hors impersonation sur les lignes enfant", async () => {
    renderCard();
    expect(await screen.findByRole("button", { name: "family.deleteChildAccountAria:Léa" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "family.deleteChildAccountAria:Papa" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^family\.deleteChildAccountAria/ })).toHaveLength(1);
  });

  it("n'affiche aucun bouton de suppression à un enfant connecté", async () => {
    authState.role = "child";
    renderCard();
    await screen.findByText("Léa");
    expect(screen.queryByRole("button", { name: /^family\.deleteChildAccountAria/ })).not.toBeInTheDocument();
  });

  it("n'affiche aucun bouton de suppression pendant l'impersonation d'un enfant", async () => {
    switchState.isImpersonating = true;
    renderCard();
    await screen.findByText("Léa");
    expect(screen.queryByRole("button", { name: /^family\.deleteChildAccountAria/ })).not.toBeInTheDocument();
  });

  it("ouvre le dialogue de confirmation du bon enfant", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: "family.deleteChildAccountAria:Léa" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("family.deleteChildConfirmTitle:Léa");
  });

  it("rend le focus au bouton déclencheur quand on ferme le dialogue avec Échap", async () => {
    const user = userEvent.setup();
    renderCard();
    const declencheur = await screen.findByRole("button", { name: "family.deleteChildAccountAria:Léa" });
    await user.click(declencheur);
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(declencheur).toHaveFocus());
  });
});
