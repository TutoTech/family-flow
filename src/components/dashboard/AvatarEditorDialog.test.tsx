import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const ordre: string[] = [];
const remove = vi.fn();
const eq = vi.fn();
const update = vi.fn(() => ({ eq }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => ({
        remove: (...a: unknown[]) => remove(...a),
        createSignedUrl: async () => ({ data: { signedUrl: "https://exemple/signe" }, error: null }),
      }),
    },
    from: () => ({ update: (...a: unknown[]) => update(...a) }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "uuid-lea" }, profile: { name: "Léa", avatar_url: "uuid-lea/avatar" } }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import AvatarEditorDialog from "./AvatarEditorDialog";

const afficher = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AvatarEditorDialog open onOpenChange={() => {}} />
    </QueryClientProvider>
  );

describe("AvatarEditorDialog : suppression de la photo", () => {
  beforeEach(() => {
    ordre.length = 0;
    remove.mockReset().mockImplementation(async () => {
      ordre.push("storage");
      return { data: [], error: null };
    });
    eq.mockReset().mockImplementation(async () => {
      ordre.push("profil");
      return { error: null };
    });
    update.mockClear();
    Object.defineProperty(window, "location", { value: { reload: vi.fn() }, writable: true });
  });

  it("retire le fichier avant de vider le profil", async () => {
    afficher();
    fireEvent.click(screen.getByText("avatar.remove"));
    await waitFor(() => expect(ordre).toEqual(["storage", "profil"]));
    expect(remove).toHaveBeenCalledWith(["uuid-lea/avatar"]);
    expect(update).toHaveBeenCalledWith({ avatar_url: null });
  });

  it("ne touche pas au profil si Storage échoue, pour ne pas laisser de photo orpheline", async () => {
    remove.mockResolvedValue({ data: null, error: new Error("Storage indisponible") });
    afficher();
    fireEvent.click(screen.getByText("avatar.remove"));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(update).not.toHaveBeenCalled();
  });
});
