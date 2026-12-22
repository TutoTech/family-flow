import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { toast as sonnerToast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "@/hooks/use-toast";

// WORK-547 : les toasts de l'API useToast passent par Sonner, dont la structure ne produit ni
// <li role="status"> dans un <ol> (axe « list ») ni focus proxy aria-hidden focusable (axe « aria-hidden-focus »).

async function afficher(options: Parameters<typeof toast>[0]): Promise<HTMLElement> {
  render(<Toaster />);
  act(() => {
    toast(options);
  });
  let el: HTMLElement | null = null;
  await waitFor(() => {
    el = document.querySelector<HTMLElement>("[data-sonner-toast]");
    expect(el).not.toBeNull();
  });
  return el as unknown as HTMLElement;
}

describe("Toasts accessibles (adaptateur useToast → Sonner)", () => {
  afterEach(() => {
    sonnerToast.dismiss();
    cleanup();
  });

  it("CA-05 : toast dans une liste valide", async () => {
    const el = await afficher({ title: "Bien joué !", description: "Ta tâche a été envoyée pour validation." });

    expect(screen.getByText("Bien joué !")).toBeVisible();
    expect(screen.getByText("Ta tâche a été envoyée pour validation.")).toBeVisible();
    expect(el.tagName).toBe("LI");
    expect(el).not.toHaveAttribute("role");
    for (const ol of Array.from(document.querySelectorAll("ol"))) {
      for (const enfant of Array.from(ol.children)) {
        expect(enfant.tagName).toBe("LI");
      }
    }
  });

  it("CA-06 : aucun élément aria-hidden focusable", async () => {
    const el = await afficher({ title: "Bien joué !", description: "Ta tâche a été envoyée pour validation." });

    expect(document.querySelectorAll('[aria-hidden="true"][tabindex]:not([tabindex="-1"])')).toHaveLength(0);
    const conteneur = el.closest("section");
    expect(conteneur).not.toBeNull();
    expect(conteneur).toHaveAttribute("aria-live", "polite");
  });

  it("CA-07 : toast sans titre", async () => {
    await afficher({ description: "Ta tâche a été envoyée pour validation." });

    expect(screen.getAllByText("Ta tâche a été envoyée pour validation.")).toHaveLength(1);
  });

  it("CA-08 : variante destructive en toast d'erreur", async () => {
    const erreur = await afficher({ title: "Erreur", description: "Réessaie dans un instant.", variant: "destructive" });

    expect(erreur).toHaveAttribute("data-type", "error");
    expect(erreur).toHaveTextContent("Erreur");
    expect(erreur).toHaveTextContent("Réessaie dans un instant.");

    sonnerToast.dismiss();
    cleanup();

    const parDefaut = await afficher({ title: "Bien joué !", description: "Ta tâche a été envoyée pour validation." });
    expect(parDefaut).not.toHaveAttribute("data-type", "error");
  });
});
