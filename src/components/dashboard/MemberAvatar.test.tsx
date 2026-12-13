import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const createSignedUrl = vi.fn();
const from = vi.fn(() => ({ createSignedUrl }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: (bucket: string) => from(bucket) } },
}));

import MemberAvatar from "./MemberAvatar";

const afficher = (avatarUrl: string | null, name = "Léa Martin") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemberAvatar avatarUrl={avatarUrl} name={name} />
    </QueryClientProvider>
  );

describe("MemberAvatar", () => {
  beforeEach(() => {
    createSignedUrl.mockReset();
    from.mockClear();
  });

  it("affiche un emoji sans appeler Storage", () => {
    afficher("🦊");
    expect(screen.getByText("🦊")).toBeInTheDocument();
    expect(from).not.toHaveBeenCalled();
  });

  it("signe le chemin dans le bucket avatars à l'affichage", async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://exemple/signe" }, error: null });
    afficher("uuid-lea/avatar");
    await waitFor(() => expect(createSignedUrl).toHaveBeenCalledWith("uuid-lea/avatar", 3600));
    expect(from).toHaveBeenCalledWith("avatars");
    // En attendant le chargement de l'image, les initiales restent visibles.
    expect(screen.getByText("LM")).toBeInTheDocument();
  });

  it("retombe sur les initiales si le fichier est introuvable", async () => {
    createSignedUrl.mockResolvedValue({ data: null, error: new Error("Object not found") });
    afficher("uuid-lea/avatar");
    await waitFor(() => expect(createSignedUrl).toHaveBeenCalled());
    expect(screen.getByText("LM")).toBeInTheDocument();
  });

  it("renouvelle l'URL signée avant son expiration sans démonter le composant", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://exemple/signe" }, error: null });
      afficher("uuid-lea/avatar");
      await waitFor(() => expect(createSignedUrl).toHaveBeenCalledTimes(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(56 * 60 * 1000);
      });
      await waitFor(() => expect(createSignedUrl).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });
});
