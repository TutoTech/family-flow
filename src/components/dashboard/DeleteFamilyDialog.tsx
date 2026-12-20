/**
 * Confirmation de suppression définitive du foyer (RGPD).
 * Appelle l'Edge Function delete-family : le serveur décide du foyer cible (jamais envoyé par le navigateur) et
 * demande le PIN parental seulement s'il est configuré. Le nettoyage Storage est borné par invocation : tant que le
 * serveur répond 202, on rappelle la fonction à la suite, avec le même jeton et le même PIN, jusqu'au 200.
 */

import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { classifyDeleteFamilyError, type DeleteFamilyErrorKind } from "@/lib/deleteFamilyError";

/** Garde-fou : 20 appels Storage par invocation couvrent déjà ~1 000 fichiers ; au-delà de 200 tours, on s'arrête. */
const MAX_CONTINUATIONS = 200;

interface DeleteFamilyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Vrai si un PIN parental est configuré : le champ est alors affiché et rempli avant l'envoi. */
  pinRequired: boolean;
  /** Vrai quand le parent arrive après un refus 409 « dernier parent avec enfants ». */
  lastParentNotice?: boolean;
  /** Élément qui reprend le focus à la fermeture (le bouton qui a ouvert le dialogue). */
  returnFocusRef: RefObject<HTMLElement>;
  /** Appelé dès qu'une réponse 202 prouve que la suppression est commencée : la reprise reste proposée. */
  onStarted: () => void;
  /** Appelé après le 200, une fois le foyer réellement supprimé. */
  onDeleted: () => void | Promise<void>;
  /** Vrai si une suppression est déjà commencée : le bouton devient « Reprendre ». */
  resuming?: boolean;
}

export default function DeleteFamilyDialog({
  open,
  onOpenChange,
  pinRequired,
  lastParentNotice = false,
  returnFocusRef,
  onStarted,
  onDeleted,
  resuming = false,
}: DeleteFamilyDialogProps) {
  const { t } = useTranslation();
  const [confirmText, setConfirmText] = useState("");
  const [pin, setPin] = useState("");
  const [running, setRunning] = useState(false);
  const [inProgress, setInProgress] = useState(false);
  const [errorKind, setErrorKind] = useState<DeleteFamilyErrorKind | null>(null);
  // Le double clic arrive avant que React ait rendu le bouton désactivé : un verrou synchrone l'écarte.
  const busy = useRef(false);

  const confirmWord = t("settings.confirmWord");
  const showPin = pinRequired || errorKind === "invalidPin" || errorKind === "pinRateLimited";
  const ready = confirmText === confirmWord && (!showPin || pin.length === 4);

  const finish = () => {
    busy.current = false;
    setRunning(false);
    setInProgress(false);
  };

  const fail = (kind: DeleteFamilyErrorKind) => {
    setErrorKind(kind);
    // Un PIN refusé est ressaisi ; le mot de confirmation, lui, est conservé.
    if (kind === "invalidPin" || kind === "pinRateLimited") setPin("");
    finish();
  };

  const handleDelete = async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setErrorKind(null);
    try {
      for (let tour = 0; tour <= MAX_CONTINUATIONS; tour++) {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          fail("unauthorized");
          return;
        }
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/delete-family`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify(pin ? { pin } : {}),
        });
        if (res.status === 202) {
          setInProgress(true);
          onStarted();
          continue;
        }
        if (!res.ok) {
          // Le corps peut ne pas être du JSON (proxy, panne) : on retombe sur le statut HTTP.
          const data: { code?: string } = await res.json().catch(() => ({}));
          fail(classifyDeleteFamilyError(res.status, data.code));
          return;
        }
        // Succès annoncé seulement après le 200 : le serveur a tout supprimé.
        toast.success(t("settings.deleteFamilySuccess"));
        finish();
        setConfirmText("");
        setPin("");
        onOpenChange(false);
        await onDeleted();
        return;
      }
      fail("generic");
    } catch {
      fail(classifyDeleteFamilyError());
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Aucune fermeture pendant l'envoi : la suppression ne s'annule plus une fois commencée.
        if (running) return;
        if (!next) {
          setConfirmText("");
          setPin("");
          setErrorKind(null);
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-destructive dark:text-red-400">{t("settings.deleteFamilyConfirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-left">
              {lastParentNotice && (
                <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-foreground">
                  {t("settings.deleteFamilyLastParentNotice")}
                </p>
              )}
              <p>{t("settings.deleteFamilyConfirmDesc")}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="delete-family-confirm" className="text-sm">{t("settings.typeConfirm")}</Label>
            <Input
              id="delete-family-confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={confirmWord}
              autoComplete="off"
              disabled={running}
            />
          </div>
          {showPin && (
            <div className="space-y-2">
              <Label htmlFor="delete-family-pin" className="text-sm">{t("settings.deleteFamilyPinLabel")}</Label>
              <InputOTP id="delete-family-pin" maxLength={4} pattern="^[0-9]*$" inputMode="numeric" value={pin} onChange={setPin} disabled={running}>
                <InputOTPGroup>
                  {[0, 1, 2, 3].map((index) => <InputOTPSlot key={index} index={index} />)}
                </InputOTPGroup>
              </InputOTP>
            </div>
          )}
          {/* Région live toujours présente : les annonces (progression, erreur) sont lues une seule fois à leur apparition. */}
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {inProgress ? t("settings.deleteFamilyProgress") : ""}
          </div>
          {errorKind && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive dark:text-red-400">
              {t(`settings.deleteFamilyErrors.${errorKind}`)}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={running}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!ready || running}
            onClick={(e) => { e.preventDefault(); void handleDelete(); }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {running ? t("common.loading") : resuming ? t("settings.deleteFamilyResumeButton") : t("settings.deleteFamilyConfirmButton")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
