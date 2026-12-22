import * as Sentry from "@sentry/react";
import type { ErrorEvent } from "@sentry/react";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

/*
 * Fichier séparé : Sentry.init configure un client global qui ne doit pas
 * influencer les autres tests. beforeSend renvoie null, donc rien ne part sur le réseau.
 */
const evenements: ErrorEvent[] = [];

function Explose(): never {
  throw new Error("boom");
}

describe("AppErrorBoundary et Sentry", () => {
  let consoleError: MockInstance;

  beforeAll(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    Sentry.init({
      dsn: "https://cle-publique@exemple.invalid/1",
      defaultIntegrations: false,
      beforeSend: (evenement) => {
        evenements.push(evenement);
        return null;
      },
    });
  });

  afterAll(async () => {
    await Sentry.close();
    consoleError.mockRestore();
  });

  it("erreur_rendu_remontee_sentry : l'erreur de rendu est envoyée à Sentry", async () => {
    render(
      <AppErrorBoundary recharger={vi.fn()}>
        <Explose />
      </AppErrorBoundary>,
    );

    await waitFor(() => expect(evenements).toHaveLength(1));
    const valeurs = evenements[0].exception?.values ?? [];
    expect(valeurs.some((v) => v.value === "boom")).toBe(true);
  });
});
