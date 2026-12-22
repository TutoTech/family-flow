/**
 * API de toasts de l'application (`useToast` / `toast`), branchée sur Sonner.
 *
 * Pourquoi : le Toaster Radix rendait chaque toast dans un `<li role="status">` à l'intérieur d'un `<ol>`
 * (violation axe « list ») et entourait la liste de focus proxies `aria-hidden` focusables (violation
 * « aria-hidden-focus »), sans réglage possible par des props. Sonner, déjà utilisé par le PIN parental,
 * rend une `<section aria-live="polite">` sans ces défauts. On garde l'ancienne signature pour ne toucher
 * aucun appelant.
 */
import type { ReactNode } from "react";
import { toast as sonnerToast } from "sonner";

/** Options acceptées par les appels existants (title, description, variant). */
export interface ToastOptions {
  title?: ReactNode;
  description?: ReactNode;
  variant?: "default" | "destructive";
}

function toast({ title, description, variant }: ToastOptions) {
  // Sans titre, la description devient le message principal (elle n'est pas affichée deux fois).
  const message = title ?? description;
  const data = title !== undefined && description !== undefined ? { description } : undefined;
  const id = variant === "destructive" ? sonnerToast.error(message, data) : sonnerToast(message, data);

  return {
    id: String(id),
    dismiss: () => sonnerToast.dismiss(id),
  };
}

/** Conservé pour l'API existante ; ce n'est plus un hook à état. */
function useToast() {
  return {
    toast,
    dismiss: (id?: string | number) => sonnerToast.dismiss(id),
  };
}

export { useToast, toast };
