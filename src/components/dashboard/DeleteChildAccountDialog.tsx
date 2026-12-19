/**
 * Confirmation de suppression définitive d'un compte enfant (RGPD).
 * Appelle l'Edge Function delete-child-account : le serveur décide si un PIN parental est requis, le champ
 * PIN reste donc toujours affiché et facultatif côté interface.
 */

import { useState } from "react";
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
import { classifyDeleteChildAccountError, type DeleteChildAccountErrorKind } from "@/lib/deleteChildAccountError";

interface DeleteChildAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  childId: string;
  childName: string;
  onDeleted: () => void;
}

export default function DeleteChildAccountDialog({ open, onOpenChange, childId, childName, onDeleted }: DeleteChildAccountDialogProps) {
  const { t } = useTranslation();
  const [confirmText, setConfirmText] = useState("");
  const [pin, setPin] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [errorKind, setErrorKind] = useState<DeleteChildAccountErrorKind | null>(null);
  // Sans AlertDialogTrigger, Radix ne sait pas où rendre le focus : on mémorise l'élément qui a ouvert le dialogue.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  const reset = () => {
    setConfirmText("");
    setPin("");
    setErrorKind(null);
  };

  const fail = (kind: DeleteChildAccountErrorKind) => {
    setErrorKind(kind);
    // Un PIN refusé est ressaisi ; le mot de confirmation, lui, est conservé.
    if (kind === "invalidPin" || kind === "pinRateLimited") setPin("");
    setDeleting(false);
  };

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setErrorKind(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        fail("unauthorized");
        return;
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/delete-child-account`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ child_id: childId, ...(pin ? { pin } : {}) }),
      });
      if (!res.ok) {
        // Le corps peut ne pas être du JSON (proxy, panne) : on retombe sur le statut HTTP.
        const data: { code?: string } = await res.json().catch(() => ({}));
        fail(classifyDeleteChildAccountError(res.status, data.code));
        return;
      }
      toast.success(t("family.deleteChildSuccess", { name: childName }));
      reset();
      setDeleting(false);
      onOpenChange(false);
      onDeleted();
    } catch {
      fail(classifyDeleteChildAccountError());
    }
  };

  const confirmWord = t("settings.confirmWord");

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!deleting) { if (!next) reset(); onOpenChange(next); } }}>
      <AlertDialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener?.isConnected) opener.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-destructive dark:text-red-400">{t("family.deleteChildConfirmTitle", { name: childName })}</AlertDialogTitle>
          <AlertDialogDescription>{t("family.deleteChildConfirmDesc", { name: childName })}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="delete-child-confirm" className="text-sm">{t("settings.typeConfirm")}</Label>
            <Input
              id="delete-child-confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={confirmWord}
              autoComplete="off"
              disabled={deleting}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-child-pin" className="text-sm">{t("family.deleteChildPinLabel")}</Label>
            <InputOTP id="delete-child-pin" maxLength={4} pattern="^[0-9]*$" inputMode="numeric" value={pin} onChange={setPin} disabled={deleting}>
              <InputOTPGroup>
                {[0, 1, 2, 3].map((index) => <InputOTPSlot key={index} index={index} />)}
              </InputOTPGroup>
            </InputOTP>
          </div>
          {errorKind && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive dark:text-red-400">
              {t(`family.deleteChildErrors.${errorKind}`)}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={confirmText !== confirmWord || deleting}
            onClick={(e) => { e.preventDefault(); void handleDelete(); }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting ? t("common.loading") : t("family.deleteChildConfirmButton")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
