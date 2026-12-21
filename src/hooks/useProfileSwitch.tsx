/**
 * Hook de changement de profil (impersonation).
 * Un parent peut afficher le tableau de bord d'un enfant sur son appareil sans changer de session : le mode enfant
 * est alors enregistré côté serveur pour la session (activate_child_mode), qui borne les écritures à cet enfant et
 * retire toute preuve PIN parentale. Le profil affiché survit au rechargement de l'onglet ; la sortie exige le PIN
 * (vérifié par le serveur, voir AccountSwitcher).
 */

import { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  type ActiveProfile,
  clearStoredChildMode,
  readStoredChildMode,
  writeStoredChildMode,
} from "@/lib/childMode";

export type { ActiveProfile } from "@/lib/childMode";

interface ProfileSwitchContextType {
  activeProfile: ActiveProfile | null;
  /** Vrai si le parent visualise le dashboard d'un autre membre */
  isImpersonating: boolean;
  /** Vrai quand le serveur a confirmé le mode enfant : les actions enfant sont alors possibles */
  childModeReady: boolean;
  /** Échec de confirmation du mode enfant après un rechargement (le profil enfant reste affiché) */
  childModeError: boolean;
  /** Vrai pendant l'appel serveur d'entrée ou de changement de profil */
  isSwitching: boolean;
  /** Basculer vers le profil d'un autre membre ; false si le serveur a refusé ou n'a pas répondu */
  switchTo: (profile: ActiveProfile) => Promise<boolean>;
  /** Revenir à son propre profil (après vérification du PIN par le serveur) */
  switchBack: () => void;
  /** Redemander au serveur la confirmation du mode enfant affiché */
  retryChildMode: () => Promise<boolean>;
}

const ProfileSwitchContext = createContext<ProfileSwitchContextType | undefined>(undefined);

async function activerModeEnfant(childUserId: string): Promise<boolean> {
  try {
    const { error } = await supabase.rpc("activate_child_mode", { _child_user_id: childUserId });
    return !error;
  } catch {
    // Réseau absent : le mode enfant n'est pas activable hors ligne.
    return false;
  }
}

export function ProfileSwitchProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { user, profile, role, loading } = useAuth();
  // Initialisation paresseuse : le profil enfant est affiché dès le premier rendu après un rechargement.
  const [impersonated, setImpersonated] = useState<ActiveProfile | null>(() => readStoredChildMode()?.profile ?? null);
  const [childModeReady, setChildModeReady] = useState(false);
  const [childModeError, setChildModeError] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const restaurationFaite = useRef<string | null>(null);

  const userId = user?.id;
  const isParent = role === "parent";

  // Le profil stocké n'appartient qu'à l'utilisateur qui l'a choisi : purge à la déconnexion ou au changement de compte.
  useEffect(() => {
    if (loading) return;
    const stored = readStoredChildMode();
    if (!userId || (stored && stored.ownerUserId !== userId)) {
      clearStoredChildMode();
      setImpersonated(null);
      setChildModeReady(false);
      setChildModeError(false);
      restaurationFaite.current = null;
    }
  }, [loading, userId]);

  // Après un rechargement : le serveur confirme le mode enfant affiché, ou signale un mode enfant ouvert dans un
  // autre onglet de la même session (le profil parent n'est jamais rendu sans PIN).
  useEffect(() => {
    if (loading || !userId || !isParent || restaurationFaite.current === userId) return;
    restaurationFaite.current = userId;
    let annule = false;

    const restaurer = async () => {
      const stored = readStoredChildMode();
      if (stored && stored.ownerUserId === userId) {
        if (stored.profile.role !== "child") {
          setChildModeReady(true);
          return;
        }
        const ok = await activerModeEnfant(stored.profile.userId);
        if (annule) return;
        setChildModeReady(ok);
        setChildModeError(!ok);
        return;
      }
      try {
        const { data: enfantActif } = await supabase.rpc("get_active_child_mode");
        if (annule || !enfantActif) return;
        const { data: fiche } = await supabase
          .from("profiles")
          .select("user_id, name, avatar_url")
          .eq("user_id", enfantActif)
          .single();
        if (annule) return;
        const p: ActiveProfile = {
          userId: enfantActif,
          name: fiche?.name ?? "",
          role: "child",
          avatarUrl: fiche?.avatar_url ?? null,
        };
        writeStoredChildMode({ ownerUserId: userId, profile: p });
        setImpersonated(p);
        setChildModeReady(true);
      } catch {
        // Sans réponse, rien n'est restauré : les écritures parentales restent de toute façon soumises au PIN.
      }
    };
    void restaurer();
    return () => {
      annule = true;
      restaurationFaite.current = null;
    };
  }, [loading, userId, isParent]);

  /** Profil réel de l'utilisateur connecté */
  const realProfile: ActiveProfile | null = user
    ? { userId: user.id, name: profile?.name ?? "", role: role ?? "parent", avatarUrl: profile?.avatar_url }
    : null;

  /** Profil effectif : impersoné s'il y en a un, sinon le profil réel */
  const activeProfile = impersonated ?? realProfile;
  const isImpersonating = !!impersonated;

  const switchBack = useCallback(() => {
    clearStoredChildMode();
    setImpersonated(null);
    setChildModeReady(false);
    setChildModeError(false);
  }, []);

  const switchTo = useCallback(async (p: ActiveProfile): Promise<boolean> => {
    if (!userId) return false;
    // Sélectionner son propre profil annule l'impersonation (la sortie du mode enfant passe par le PIN).
    if (p.userId === userId) {
      switchBack();
      return true;
    }
    // Seule une session parent ouvre un mode enfant côté serveur ; un compte enfant n'affiche qu'une vue.
    if (p.role === "child" && isParent) {
      setIsSwitching(true);
      const ok = await activerModeEnfant(p.userId);
      setIsSwitching(false);
      if (!ok) {
        toast.error(t("accountSwitcher.childModeError"));
        return false;
      }
    }
    writeStoredChildMode({ ownerUserId: userId, profile: p });
    setImpersonated(p);
    setChildModeReady(true);
    setChildModeError(false);
    return true;
  }, [userId, isParent, switchBack, t]);

  const retryChildMode = useCallback(async (): Promise<boolean> => {
    if (!impersonated || impersonated.role !== "child") return false;
    setIsSwitching(true);
    const ok = await activerModeEnfant(impersonated.userId);
    setIsSwitching(false);
    setChildModeReady(ok);
    setChildModeError(!ok);
    return ok;
  }, [impersonated]);

  return (
    <ProfileSwitchContext.Provider
      value={{
        activeProfile,
        isImpersonating,
        // Un compte enfant qui affiche un frère ou une sœur n'ouvre aucun mode côté serveur : rien à confirmer.
        childModeReady: childModeReady || (role === "child" && isImpersonating),
        childModeError,
        isSwitching,
        switchTo,
        switchBack,
        retryChildMode,
      }}
    >
      {children}
    </ProfileSwitchContext.Provider>
  );
}

/** Hook pour accéder au système de changement de profil */
export function useProfileSwitch() {
  const context = useContext(ProfileSwitchContext);
  if (!context) throw new Error("useProfileSwitch must be used within ProfileSwitchProvider");
  return context;
}
