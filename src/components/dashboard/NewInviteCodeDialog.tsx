/**
 * Confirmation du renouvellement du code du foyer.
 * Explique que l'ancien code cesse aussitôt de fonctionner, puis appelle la RPC regenerate_family_invite_code.
 * Sans preuve PIN récente, le serveur refuse (pin_proof_required) : pinProofFetch ouvre déjà le dialogue de PIN,
 * la confirmation se ferme donc sans message et le parent relance l'action après avoir saisi son PIN.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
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
import { classifyRegenerateInviteCodeError } from "@/lib/regenerateInviteCodeError";

interface NewInviteCodeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRegenerated: (code: string) => void;
}

export default function NewInviteCodeDialog({ open, onOpenChange, onRegenerated }: NewInviteCodeDialogProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  // Garde synchrone : un double clic ne doit jamais lancer deux renouvellements.
  const inFlight = useRef(false);
  // Sans AlertDialogTrigger, Radix ne sait pas où rendre le focus : on mémorise l'élément qui a ouvert le dialogue,
  // avant que le dialogue ne prenne le focus.
  const opener = useRef<HTMLElement | null>(null);
  // Fermeture due à la demande de PIN : le dialogue de PIN est déjà ouvert et a pris le focus, il ne faut pas le lui
  // reprendre.
  const pinDialogTookOver = useRef(false);

  useLayoutEffect(() => {
    if (open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      pinDialogTookOver.current = false;
    }
  }, [open]);

  const failWith = (description: string) => {
    toast({ title: t("family.newInviteCodeError"), description, variant: "destructive" });
  };

  const regenerate = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      let result: { data: unknown; error: unknown };
      try {
        result = await supabase.rpc("regenerate_family_invite_code");
      } catch (networkError) {
        result = { data: null, error: networkError };
      }
      const { data, error } = result;
      if (!error && typeof data === "string") {
        onRegenerated(data);
        onOpenChange(false);
        toast({ title: t("family.newInviteCodeSuccess"), description: t("family.newInviteCodeSuccessDesc") });
        return;
      }
      const kind = error ? classifyRegenerateInviteCodeError(error) : "generic";
      if (kind === "pinProofRequired") {
        // Le dialogue de PIN est déjà ouvert par pinProofFetch : pas de message d'erreur ici.
        pinDialogTookOver.current = true;
        onOpenChange(false);
      } else if (kind === "deletionInProgress") {
        failWith(t("family.newInviteCodeDeletionInProgress"));
      } else {
        failWith(t("family.newInviteCodeErrorDesc"));
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <AlertDialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!pinDialogTookOver.current && opener.current?.isConnected) opener.current.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t("family.newInviteCodeTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("family.newInviteCodeDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={(e) => { e.preventDefault(); void regenerate(); }}>
            {pending ? t("family.newInviteCodeCreating") : t("family.newInviteCodeConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
