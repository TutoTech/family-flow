/**
 * Limite d'erreur globale de l'application.
 *
 * Sans elle, une erreur de rendu (ou l'échec du chargement différé d'une page)
 * démonte tout l'arbre React : l'utilisateur se retrouve devant un écran blanc.
 * Sentry.ErrorBoundary remonte aussi l'erreur à Sentry.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Sentry from "@sentry/react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { estErreurChargementFragment, tenterRechargementUnique } from "@/lib/rechargementFragment";

type Etat = "verification" | "rechargement" | "erreur";

interface EcranErreurProps {
  erreur: unknown;
  recharger: () => void;
}

function EcranErreur({ erreur, recharger }: EcranErreurProps) {
  const { t } = useTranslation();
  const [etat, setEtat] = useState<Etat>(() =>
    estErreurChargementFragment(erreur) ? "verification" : "erreur",
  );
  // Protège contre un double appel de l'effet (mode strict) : un seul essai par affichage.
  const dejaTente = useRef(false);
  const titreRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (etat !== "verification" || dejaTente.current) return;
    dejaTente.current = true;
    let ok = false;
    try {
      // L'accès à window.sessionStorage peut lui-même lever (stockage bloqué par le navigateur).
      ok = tenterRechargementUnique(window.sessionStorage, Date.now(), recharger);
    } catch {
      ok = false;
    }
    setEtat(ok ? "rechargement" : "erreur");
  }, [etat, recharger]);

  useEffect(() => {
    // Le focus sur le titre fait annoncer l'écran de secours par les lecteurs d'écran.
    if (etat === "erreur") titreRef.current?.focus();
  }, [etat]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6">
      {etat === "erreur" ? (
        <div className="w-full max-w-md space-y-4 text-center">
          <h1 ref={titreRef} tabIndex={-1} className="text-2xl font-bold text-foreground focus:outline-none">
            {t("errorBoundary.title")}
          </h1>
          <p className="text-muted-foreground">{t("errorBoundary.description")}</p>
          <Button size="lg" className="w-full sm:w-auto" onClick={recharger}>
            {t("errorBoundary.reload")}
          </Button>
        </div>
      ) : (
        <p role="status" className="text-muted-foreground">
          {t("errorBoundary.reloading")}
        </p>
      )}
    </main>
  );
}

interface AppErrorBoundaryProps {
  children: ReactNode;
  /** Injectable pour les tests : window.location.reload n'est pas remplaçable dans jsdom. */
  recharger?: () => void;
}

const rechargerPage = () => window.location.reload();

export function AppErrorBoundary({ children, recharger = rechargerPage }: AppErrorBoundaryProps) {
  return (
    <Sentry.ErrorBoundary fallback={({ error }) => <EcranErreur erreur={error} recharger={recharger} />}>
      {children}
    </Sentry.ErrorBoundary>
  );
}
