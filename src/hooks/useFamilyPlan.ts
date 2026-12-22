/**
 * Hook de gestion du plan familial (gratuit ou premium).
 * Récupère le plan actuel, gère les limites de membres,
 * et fournit les fonctions de paiement et de vérification.
 */

import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { lancerPaiementFamille } from "@/lib/paiementStripe";
import { lireCodeErreurFonction } from "@/lib/edgeFunctionError";
import { classerVerificationPaiement, type ResultatVerification } from "@/lib/verificationPaiement";

export type FamilyPlan = "free" | "family";

/** Limites du plan gratuit : 1 parent, 1 enfant */
const FREE_LIMITS = { maxParents: 1, maxChildren: 1 };
/** Limites du plan famille : 2 parents, enfants illimités */
const FAMILY_LIMITS = { maxParents: 2, maxChildren: 99 };

export function useFamilyPlan() {
  const { user, profile } = useAuth();
  const [plan, setPlan] = useState<FamilyPlan>("free");
  const [loading, setLoading] = useState(true);

  /** Récupère le plan de la famille depuis la base de données */
  const fetchPlan = useCallback(async () => {
    if (!profile?.family_id) {
      setPlan("free");
      setLoading(false);
      return;
    }

    const { data } = await supabase
      .from("families")
      .select("*")
      .eq("id", profile.family_id)
      .single();

    const familyPlan = data?.plan;
    setPlan(familyPlan === "family" ? "family" : "free");
    setLoading(false);
  }, [profile?.family_id]);

  useEffect(() => {
    fetchPlan();
  }, [fetchPlan]);

  /** Limites actuelles selon le plan */
  const limits = plan === "family" ? FAMILY_LIMITS : FREE_LIMITS;

  /** Vérifie le paiement via Stripe, met à jour le plan s'il est confirmé et renvoie le résultat classé. */
  const verifyPayment = useCallback(async (): Promise<ResultatVerification> => {
    if (!user) return { statut: "erreur" };
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("verify-payment");
      const codeErreur = error ? await lireCodeErreurFonction(error) : undefined;
      const resultat = classerVerificationPaiement(data, !!error, codeErreur);
      if (resultat.statut === "active") {
        setPlan("family");
        // Re-récupère depuis la BDD pour confirmer la mise à jour
        await fetchPlan();
      }
      return resultat;
    } catch {
      // Panne réseau ou exception du client : la page retentera la vérification.
      return { statut: "erreur" };
    } finally {
      setLoading(false);
    }
  }, [user, fetchPlan]);

  /** Lance le paiement : redirige vers la session Stripe Checkout créée par le serveur, ou rejette avec une ErreurPaiement. */
  const startPayment = useCallback(() => lancerPaiementFamille(), []);

  return { plan, loading, limits, startPayment, verifyPayment, refetch: fetchPlan };
}
