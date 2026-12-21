/**
 * Route protégée : redirige vers /login si l'utilisateur n'est pas connecté,
 * ou vers /dashboard si le rôle effectif (profil affiché, mode enfant compris) ne correspond pas au rôle requis.
 */

import { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { getEffectiveRole } from "@/lib/effectiveRole";

interface Props {
  children: ReactNode;
  /** Rôle optionnel requis pour accéder à la route */
  requiredRole?: "parent" | "child";
}

export default function ProtectedRoute({ children, requiredRole }: Props) {
  const { user, role, loading } = useAuth();
  const { isImpersonating, activeProfile } = useProfileSwitch();
  const effectiveRole = getEffectiveRole(role, isImpersonating, activeProfile);

  // Affiche un spinner pendant le chargement de la session
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  // Redirige vers la page de connexion si non authentifié
  if (!user) return <Navigate to="/login" replace />;

  // Redirige vers le dashboard si le rôle effectif ne correspond pas (ex. : parent en mode enfant)
  if (requiredRole && effectiveRole !== requiredRole) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
