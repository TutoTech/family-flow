/** La langue affichée est enregistrée pour que la base écrive les notifications dans celle du destinataire. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  envois: vi.fn(),
  user: { id: "p1" } as { id: string } | null,
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }));

import LocaleSync from "@/components/LocaleSync";

/** Comme le client Supabase, la requête ne part que si quelqu'un attend la réponse (`then`). */
function requete(reponse: { data: null; error: { code: string } | null }) {
  return {
    then: (ok: (r: typeof reponse) => unknown, ko?: (e: unknown) => unknown) => {
      mocks.envois();
      return Promise.resolve(reponse).then(ok, ko);
    },
  };
}

async function monter(lng: string) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({ lng, fallbackLng: "fr", resources: { fr: { translation: fr }, en: { translation: en } } });
  const rendu = render(
    <I18nextProvider i18n={i18n}>
      <LocaleSync />
    </I18nextProvider>,
  );
  return { i18n, ...rendu };
}

describe("LocaleSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "p1" };
    mocks.rpc.mockImplementation(() => requete({ data: null, error: null }));
  });

  it("enregistre la langue à la connexion", async () => {
    await monter("en");
    await waitFor(() => expect(mocks.envois).toHaveBeenCalledTimes(1));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("set_my_locale", { _locale: "en" });
  });

  it("enregistre le changement de langue", async () => {
    const { i18n } = await monter("en");
    await act(async () => {
      await i18n.changeLanguage("fr");
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenLastCalledWith("set_my_locale", { _locale: "fr" });
    expect(mocks.envois).toHaveBeenCalledTimes(2);
  });

  it("langue non prise en charge", async () => {
    await monter("de");
    await waitFor(() => expect(mocks.envois).toHaveBeenCalledTimes(1));
    expect(mocks.rpc).toHaveBeenCalledWith("set_my_locale", { _locale: "fr" });
  });

  it("aucun appel sans session", async () => {
    mocks.user = null;
    const { i18n } = await monter("en");
    await act(async () => {
      await i18n.changeLanguage("fr");
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("RPC absente", async () => {
    mocks.rpc.mockImplementation(() => requete({ data: null, error: { code: "PGRST202" } }));
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = await monter("en");
    await waitFor(() => expect(mocks.envois).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe("");
    expect(erreurs).not.toHaveBeenCalled();
    erreurs.mockRestore();
  });
});
