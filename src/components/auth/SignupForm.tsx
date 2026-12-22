/**
 * Formulaire d'inscription.
 * - Parent : prénom + email + mot de passe (inchangé)
 * - Enfant : prénom + code famille + mot de passe (sans email)
 *   → l'email synthétique est généré côté serveur (edge function create-child-account)
 */

import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { UserPlus, Mail, Lock, User, Users, Baby, Hash } from "lucide-react";
import { getErrorMessage } from "@/lib/utils";
import { lireCodeErreurFonction } from "@/lib/edgeFunctionError";

type AppRole = "parent" | "child";

export default function SignupForm() {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [familyCode, setFamilyCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState<AppRole>("parent");
  const [isLoading, setIsLoading] = useState(false);
  const { signUp, signIn } = useAuth();
  const navigate = useNavigate();

  /** Inscription parent (flux inchangé) */
  const handleParentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      await signUp(email, password, name, "parent");
      toast({ title: t("auth.signupSuccess"), description: t("auth.signupWelcome") });
      navigate("/dashboard");
    } catch (error) {
      toast({ title: t("auth.signupError"), description: getErrorMessage(error), variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  /** Inscription enfant via edge function (sans email) */
  const handleChildSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      toast({ title: t("auth.signupError"), description: t("auth.passwordMismatch"), variant: "destructive" });
      return;
    }
    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-child-account", {
        body: { name: name.trim(), family_invite_code: familyCode.trim(), password },
      });

      // Un refus de la fonction arrive en statut non 2xx : son code est alors dans le corps de l'erreur.
      const errorCode = data?.error ?? (await lireCodeErreurFonction(error));
      if (errorCode === "too_many_attempts") {
        throw new Error(t("auth.tooManyAttempts"));
      } else if (errorCode === "invalid_invite_code") {
        throw new Error(t("family.invalidCodeDesc"));
      } else if (errorCode === "name_already_taken") {
        throw new Error(t("family.childNameTaken"));
      } else if (errorCode === "plan_limit_reached") {
        throw new Error(t("payment.limitReachedDesc"));
      } else if (errorCode === "password_too_short") {
        throw new Error(t("auth.passwordTooShort"));
      } else if (data?.error) {
        throw new Error(data.error);
      }
      // Code inconnu en statut non 2xx : message générique d'origine, sans détail venu du serveur.
      if (error) throw error;

      // Connexion automatique avec l'email synthétique retourné
      await signIn(data.auth_email, password);
      toast({ title: t("auth.signupSuccess"), description: t("auth.signupWelcome") });
      navigate("/dashboard");
    } catch (error) {
      toast({ title: t("auth.signupError"), description: getErrorMessage(error), variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Card className="w-full max-w-md shadow-elevated border-border/50">
      <CardHeader className="text-center space-y-2">
        <CardTitle className="text-2xl font-bold text-foreground">{t("auth.signupTitle")}</CardTitle>
        <CardDescription className="text-muted-foreground">{t("auth.signupSubtitle")}</CardDescription>
      </CardHeader>
      <form onSubmit={role === "parent" ? handleParentSubmit : handleChildSubmit}>
        <CardContent className="space-y-4">
          {/* Sélection du rôle : parent ou enfant */}
          <div className="space-y-2">
            <Label>{t("auth.iAm")}</Label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setRole("parent")}
                className={`flex items-center justify-center gap-2 p-3 rounded-lg border-2 transition-all ${role === "parent" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/40"}`}
              >
                <Users className="h-5 w-5" /><span className="font-semibold">{t("common.parent")}</span>
              </button>
              <button
                type="button"
                onClick={() => setRole("child")}
                className={`flex items-center justify-center gap-2 p-3 rounded-lg border-2 transition-all ${role === "child" ? "border-secondary bg-secondary/10 text-secondary" : "border-border text-muted-foreground hover:border-secondary/40"}`}
              >
                <Baby className="h-5 w-5" /><span className="font-semibold">{t("common.child")}</span>
              </button>
            </div>
          </div>

          {/* Champ prénom (commun) */}
          <div className="space-y-2">
            <Label htmlFor="name">{t("auth.firstName")}</Label>
            <div className="relative">
              <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                id="name"
                type="text"
                placeholder={t("auth.firstNamePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="pl-10"
                required
                maxLength={50}
              />
            </div>
          </div>

          {role === "parent" ? (
            /* ── Champs parent ── */
            <div className="space-y-2">
              <Label htmlFor="signup-email">{t("auth.email")}</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="signup-email"
                  type="email"
                  placeholder="votre@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10"
                  required
                />
              </div>
            </div>
          ) : (
            /* ── Code famille (enfant uniquement) ── */
            <div className="space-y-2">
              <Label htmlFor="family-code">{t("auth.childFamilyCode")}</Label>
              <div className="relative">
                <Hash className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="family-code"
                  type="text"
                  placeholder={t("auth.childFamilyCodePlaceholder")}
                  value={familyCode}
                  onChange={(e) => setFamilyCode(e.target.value)}
                  className="pl-10 font-mono tracking-wider"
                  required
                  maxLength={20}
                />
              </div>
            </div>
          )}

          {/* Champ mot de passe (commun) */}
          <div className="space-y-2">
            <Label htmlFor="signup-password">{t("auth.password")}</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                id="signup-password"
                type="password"
                placeholder={t("auth.passwordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10"
                required
                minLength={6}
              />
            </div>
          </div>

          {/* Confirmation du mot de passe (enfant uniquement) */}
          {role === "child" && (
            <div className="space-y-2">
              <Label htmlFor="confirm-password">{t("auth.confirmPassword")}</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="confirm-password"
                  type="password"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="pl-10"
                  required
                  minLength={6}
                />
              </div>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-col gap-3">
          <Button type="submit" className="w-full" variant="hero" disabled={isLoading}>
            <UserPlus className="mr-2 h-4 w-4" />
            {isLoading ? t("auth.signingUp") : t("auth.signupButton")}
          </Button>

          {/* Google OAuth uniquement pour les parents */}
          {role === "parent" && (
            <>
              <div className="relative w-full">
                <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-border" /></div>
                <div className="relative flex justify-center text-xs uppercase"><span className="bg-card px-2 text-muted-foreground">{t("common.or")}</span></div>
              </div>
              <Button type="button" variant="outline" className="w-full" onClick={async () => {
                const { error } = await supabase.auth.signInWithOAuth({
                  provider: "google",
                  options: { redirectTo: window.location.origin + "/" },
                });
                if (error) toast({ title: t("common.error"), description: String(error.message ?? error), variant: "destructive" });
              }}>
                <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
                {t("auth.continueGoogle")}
              </Button>
            </>
          )}

          <p className="text-sm text-muted-foreground">
            {t("auth.hasAccount")}{" "}<Link to="/login" className="text-primary font-semibold hover:underline">{t("nav.login")}</Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
