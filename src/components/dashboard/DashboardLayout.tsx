/**
 * Layout principal du tableau de bord.
 * Contient la barre de navigation avec logo, sélecteur de compte,
 * thème, notifications, paramètres et déconnexion.
 */

import { ReactNode, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { LogOut, Home, Settings, Menu } from "lucide-react";
import logo from "@/assets/logo.png";
import NotificationBell from "@/components/dashboard/NotificationBell";
import AccountSwitcher from "@/components/dashboard/AccountSwitcher";
import PinUnlockDialog from "@/components/dashboard/PinUnlockDialog";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { getEffectiveRole } from "@/lib/effectiveRole";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

interface Props {
  children: ReactNode;
  title: string;
}

export default function DashboardLayout({ children, title }: Props) {
  const { t } = useTranslation();
  const { signOut, role } = useAuth();
  const { isImpersonating, activeProfile } = useProfileSwitch();
  // Les accès parent (paramètres) suivent le profil affiché : rien en mode enfant.
  const effectiveRole = getEffectiveRole(role, isImpersonating, activeProfile);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  /** Déconnexion et redirection vers la page d'accueil */
  const handleSignOut = async () => {
    setOpen(false);
    await signOut();
    navigate("/");
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Barre de navigation supérieure */}
      <header className="border-b border-border bg-card sticky top-0 z-40">
        <div className="container mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 shrink-0 min-w-0">
            <img src={logo} alt="Stop Repeat" className="h-7 w-7 sm:h-8 sm:w-8 shrink-0" />
            <h1 className="text-sm sm:text-lg font-bold text-foreground truncate max-w-[120px] sm:max-w-none" style={{ fontFamily: "var(--font-display)" }}>
              {title}
            </h1>
          </Link>

          {/* Desktop actions */}
          <div className="hidden sm:flex items-center gap-1">
            <AccountSwitcher />
            <ThemeToggle />
            <NotificationBell />
            {effectiveRole === "parent" && (
              <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("nav.settings")} onClick={() => navigate("/settings")}>
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
            <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("nav.home")} onClick={() => navigate("/dashboard")}>
              <Home className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("nav.signOut")} onClick={handleSignOut}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {/* Mobile actions */}
          <div className="flex sm:hidden items-center gap-1">
            <AccountSwitcher />
            <NotificationBell />
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("nav.menu")}>
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-[260px] p-4">
                <SheetHeader className="mb-4">
                  <SheetTitle className="text-left">{t("nav.menu")}</SheetTitle>
                </SheetHeader>
                <div className="flex flex-col gap-2">
                  <Button variant="ghost" className="justify-start gap-2" onClick={() => { setOpen(false); navigate("/dashboard"); }}>
                    <Home className="h-4 w-4" aria-hidden="true" />
                    {t("nav.home")}
                  </Button>
                  {effectiveRole === "parent" && (
                    <Button variant="ghost" className="justify-start gap-2" onClick={() => { setOpen(false); navigate("/settings"); }}>
                      <Settings className="h-4 w-4" aria-hidden="true" />
                      {t("nav.settings")}
                    </Button>
                  )}
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-sm text-muted-foreground">{t("theme.label")}</span>
                    <ThemeToggle />
                  </div>
                  <Button variant="ghost" className="justify-start gap-2 text-destructive dark:text-red-400" onClick={handleSignOut}>
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    {t("nav.signOut")}
                  </Button>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
      {/* Contenu principal de la page */}
      <main className="container mx-auto px-3 sm:px-4 py-4 sm:py-8">
        {children}
      </main>
      <PinUnlockDialog />
    </div>
  );
}