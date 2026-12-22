/**
 * Page de retour de Stripe après un paiement.
 * Interroge verify-payment à intervalle régulier et n'annonce la réussite qu'une fois le Plan Famille confirmé ;
 * affiche un refus pour un paiement non rattachable, et un état « confirmation en attente » avec « Réessayer »
 * si rien n'est confirmé après NB_TENTATIVES essais.
 */

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, Clock, Loader2, type LucideIcon } from "lucide-react";
import { useFamilyPlan } from "@/hooks/useFamilyPlan";
import { Button } from "@/components/ui/button";
import type { RaisonRefus } from "@/lib/verificationPaiement";

/** Nombre de vérifications par cycle (environ 30 s avec INTERVALLE_MS). */
export const NB_TENTATIVES = 10;
/** Délai entre deux vérifications, en millisecondes. */
export const INTERVALLE_MS = 3000;

type Etat = "attente" | "reussi" | "refuse" | "echec";

const ICONES: Record<Etat, LucideIcon> = { attente: Loader2, reussi: Check, refuse: AlertCircle, echec: Clock };

const CLE_REFUS: Record<RaisonRefus, string> = {
  payment_already_used: "payment.paymentAlreadyUsed",
  family_already_has_payment: "payment.familyAlreadyHasPayment",
};

export default function PaymentSuccess() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { verifyPayment } = useFamilyPlan();
  const [etat, setEtat] = useState<Etat>("attente");
  const [raison, setRaison] = useState<RaisonRefus>();
  const [cycle, setCycle] = useState(0);

  // verifyPayment change d'identité quand useAuth renvoie un nouvel objet : lue via une ref pour ne pas relancer le cycle.
  const verifyPaymentRef = useRef(verifyPayment);
  verifyPaymentRef.current = verifyPayment;

  useEffect(() => {
    let annule = false;
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    const patienter = () =>
      new Promise<void>((resolve) => {
        minuteur = setTimeout(resolve, INTERVALLE_MS);
      });

    async function verifier() {
      setEtat("attente");
      for (let tentative = 1; tentative <= NB_TENTATIVES; tentative++) {
        const resultat = await verifyPaymentRef.current();
        if (annule) return;
        if (resultat.statut === "active") {
          setEtat("reussi");
          return;
        }
        if (resultat.statut === "refuse") {
          setRaison(resultat.raison);
          setEtat("refuse");
          return;
        }
        if (tentative < NB_TENTATIVES) {
          await patienter();
          if (annule) return;
        }
      }
      setEtat("echec");
    }

    void verifier();
    return () => {
      annule = true;
      clearTimeout(minuteur);
    };
  }, [cycle]);

  const Icone = ICONES[etat];
  const titre = {
    attente: t("payment.confirmingTitle"),
    reussi: t("payment.successTitle"),
    refuse: t("payment.refusedTitle"),
    echec: t("payment.pendingTitle"),
  }[etat];
  const description = {
    attente: t("payment.confirmingDescription"),
    reussi: t("payment.successDescription"),
    refuse: raison ? t(CLE_REFUS[raison]) : "",
    echec: t("payment.pendingDescription"),
  }[etat];
  const estErreur = etat === "refuse";

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="text-center w-full max-w-md space-y-6">
        <div
          className={`mx-auto w-16 h-16 rounded-full flex items-center justify-center ${
            estErreur ? "bg-destructive/10" : "bg-primary/10"
          }`}
        >
          <Icone
            aria-hidden="true"
            className={`h-8 w-8 ${estErreur ? "text-destructive" : "text-primary"} ${
              etat === "attente" ? "animate-spin motion-reduce:animate-none" : ""
            }`}
          />
        </div>
        <div role="status" aria-live="polite" className="space-y-3">
          <h1 className="text-2xl font-bold text-foreground font-display">{titre}</h1>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {etat !== "attente" && (
          <div className="space-y-3">
            {etat === "echec" && (
              <Button onClick={() => setCycle((c) => c + 1)} className="w-full">
                {t("payment.retry")}
              </Button>
            )}
            <Button
              onClick={() => navigate("/dashboard")}
              variant={etat === "echec" ? "outline" : "default"}
              className="w-full"
            >
              {t("payment.goToDashboard")}
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
