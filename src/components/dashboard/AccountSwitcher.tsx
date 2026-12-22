/**
 * Sélecteur de compte (Account Switcher).
 * Permet à un parent d'afficher le tableau de bord d'un enfant (mode enfant confirmé par le serveur) ou d'un
 * autre parent. Le retour au profil parent et l'accès au profil d'un parent exigent son code PIN, vérifié par
 * le serveur (verify_parent_pin) : le navigateur ne lit jamais le hash du PIN.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { useFamilyMembers, FamilyMember } from "@/hooks/useFamilyMembers";
import { isServerFunctionMissing } from "@/lib/serverUpdate";
import { supabase } from "@/integrations/supabase/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronDown, Shield, Users, ArrowLeft, Pencil } from "lucide-react";
import { toast } from "sonner";
import { pinRefusalMessage, readPinCheck } from "@/lib/pinCheck";
import AvatarEditorDialog from "./AvatarEditorDialog";
import MemberAvatar from "./MemberAvatar";
import PinField from "./PinField";

/** Parent dont le PIN est demandé (soi-même pour quitter le mode enfant, ou un autre parent). */
interface PinTarget {
  userId: string;
  name: string;
  avatarUrl: string | null;
}

export default function AccountSwitcher() {
  const { t } = useTranslation();
  const { user, profile, role } = useAuth();
  const { activeProfile, isImpersonating, isSwitching, switchTo, switchBack } = useProfileSwitch();
  const { data: allMembers = [], error: membersError } = useFamilyMembers();
  const [pinTarget, setPinTarget] = useState<PinTarget | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);

  // En mode enfant, seuls l'enfant affiché, ses frères et sœurs et le parent connecté sont proposés.
  const childModeActive = isImpersonating && activeProfile?.role === "child";
  const members = childModeActive
    ? allMembers.filter((m) => m.role === "child" || m.user_id === user?.id)
    : allMembers;
  const self = allMembers.find((m) => m.user_id === user?.id);

  const openPinDialog = (target: PinTarget) => {
    setPin("");
    setPinError(null);
    setPinTarget(target);
  };

  /** Retour à son propre profil : toujours soumis au PIN quand un autre profil est affiché. */
  const requestSwitchBack = () => {
    if (!user) return;
    openPinDialog({
      userId: user.id,
      name: self?.name ?? profile?.name ?? "",
      avatarUrl: self?.avatar_url ?? profile?.avatar_url ?? null,
    });
  };

  /** Gère le clic sur un membre de la famille */
  const handleMemberClick = async (member: FamilyMember) => {
    if (member.user_id === activeProfile?.userId || isSwitching) return;

    if (member.user_id === user?.id) {
      requestSwitchBack();
      return;
    }

    if (member.role === "parent") {
      if (!member.has_pin) {
        toast.error(t("accountSwitcher.noPinSet"));
        return;
      }
      openPinDialog({ userId: member.user_id, name: member.name, avatarUrl: member.avatar_url });
      return;
    }

    // Le mode enfant n'est ouvert que si le parent connecté a un PIN pour en sortir.
    if (role === "parent" && !self?.has_pin) {
      toast.error(t("accountSwitcher.pinSetupRequired"));
      return;
    }
    const ok = await switchTo({
      userId: member.user_id,
      name: member.name,
      role: member.role,
      avatarUrl: member.avatar_url,
    });
    if (ok) toast.success(t("accountSwitcher.switched", { name: member.name }));
  };

  /** Fait vérifier le PIN saisi par le serveur ; le profil ne change qu'après sa réponse. */
  const verifyPin = async (value: string) => {
    if (!pinTarget || value.length !== 4 || verifying) return;
    setVerifying(true);
    setPinError(null);
    try {
      const { data, error } = await supabase.rpc("verify_parent_pin", {
        _pin: value,
        _target_user_id: pinTarget.userId,
      });
      if (error) throw error;
      const check = readPinCheck(data);
      if (!check?.valid) {
        setPinError(pinRefusalMessage(t, check));
        setPin("");
        return;
      }
      const target = pinTarget;
      setPinTarget(null);
      if (target.userId === user?.id) {
        switchBack();
      } else {
        await switchTo({ userId: target.userId, name: target.name, role: "parent", avatarUrl: target.avatarUrl });
      }
      toast.success(t("accountSwitcher.switched", { name: target.name }));
    } catch {
      setPinError(t("accountSwitcher.childModeError"));
      setPin("");
    } finally {
      setVerifying(false);
    }
  };

  const pinDialog = (
    <Dialog open={!!pinTarget} onOpenChange={(open) => { if (!open) setPinTarget(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" aria-hidden="true" />
            {t("accountSwitcher.pinRequired")}
          </DialogTitle>
          <DialogDescription>
            {t("accountSwitcher.enterPin", { name: pinTarget?.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-6 py-4">
          <MemberAvatar
            avatarUrl={pinTarget?.avatarUrl ?? null}
            name={pinTarget?.name ?? "?"}
            className="h-16 w-16"
            textClass="text-lg"
          />
          <PinField
            label={t("accountSwitcher.pinInputLabel")}
            value={pin}
            onChange={(v) => { setPin(v); if (v) setPinError(null); }}
            onComplete={(v) => void verifyPin(v)}
            disabled={verifying}
            error={pinError}
            autoFocus
          />
          <Button
            onClick={() => void verifyPin(pin)}
            disabled={pin.length !== 4 || verifying}
            className="w-full"
          >
            {verifying ? t("common.loading") : t("accountSwitcher.unlock")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  // Base pas encore à jour (déploiement en cours) : aucun changement de profil, un message l'explique.
  if (profile?.family_id && !isImpersonating && isServerFunctionMissing(membersError)) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="gap-2 px-2">
            <MemberAvatar
              avatarUrl={activeProfile?.avatarUrl ?? null}
              name={activeProfile?.name ?? "?"}
              className="h-6 w-6"
              textClass="text-xs"
            />
            <span className="sr-only text-sm font-medium sm:not-sr-only">{activeProfile?.name}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="flex items-center gap-2">
            <Users className="h-4 w-4" aria-hidden="true" />
            {t("accountSwitcher.title")}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">{t("common.serverUpdating")}</p>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  // Pas de sélecteur si pas de famille ou un seul membre
  if (!profile?.family_id || members.length <= 1) {
    // Un profil affiché autre que le sien : le retour passe toujours par le PIN.
    if (isImpersonating) {
      return (
        <>
          <Button variant="ghost" size="sm" className="gap-2 px-2" onClick={requestSwitchBack}>
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            <span className="text-xs">{t("common.back")}</span>
          </Button>
          {pinDialog}
        </>
      );
    }
    return null;
  }

  return (
    <>
      {/* Menu déroulant de sélection de profil */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="gap-2 px-2" disabled={isSwitching}>
            <MemberAvatar
              avatarUrl={activeProfile?.avatarUrl ?? null}
              name={activeProfile?.name ?? "?"}
              className="h-6 w-6"
              textClass="text-xs"
            />
            <span className="sr-only text-sm font-medium sm:not-sr-only">
              {activeProfile?.name}
            </span>
            {/* Indicateur d'impersonation */}
            {isImpersonating && (
              <span className="text-[10px] text-muted-foreground" aria-hidden="true">(👀)</span>
            )}
            <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="flex items-center gap-2">
            <Users className="h-4 w-4" aria-hidden="true" />
            {t("accountSwitcher.title")}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {members.map((member) => {
            const isActive = member.user_id === activeProfile?.userId;
            return (
              <DropdownMenuItem
                key={member.user_id}
                onClick={() => void handleMemberClick(member)}
                className={`flex items-center gap-3 cursor-pointer ${isActive ? "bg-muted" : ""}`}
              >
                <MemberAvatar
                  avatarUrl={member.avatar_url}
                  name={member.name}
                  roleClass={member.role === "parent" ? "bg-primary/10 text-primary" : "bg-secondary/10 text-secondary"}
                />
                <div className="flex-1">
                  <p className="text-sm font-medium">{member.name}</p>
                  <p className="text-xs text-muted-foreground">{t(`common.${member.role}`)}</p>
                </div>
                {/* Icône cadenas pour les comptes parent non actifs */}
                {member.role === "parent" && !isActive && (
                  <Shield className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                )}
                {isActive && (
                  <span className="text-xs text-primary font-medium" aria-hidden="true">✓</span>
                )}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          {/* Bouton pour modifier son avatar */}
          <DropdownMenuItem
            onClick={() => setAvatarEditorOpen(true)}
            className="flex items-center gap-3 cursor-pointer"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {t("avatar.editAvatar")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AvatarEditorDialog open={avatarEditorOpen} onOpenChange={setAvatarEditorOpen} />
      {pinDialog}
    </>
  );
}
