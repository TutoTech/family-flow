import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { getErrorMessage } from "@/lib/utils";
import { classifyJoinFamilyError, readJoinedFamily, type JoinFamilyErrorKind } from "@/lib/joinFamilyError";

// Titre et description du toast pour chaque refus de la RPC ; sans description, le message brut est affiché.
const JOIN_ERROR_TOASTS: Record<JoinFamilyErrorKind, { title: string; desc?: string }> = {
  tooManyAttempts: { title: "family.tooManyAttempts", desc: "family.tooManyAttemptsDesc" },
  invalidCode: { title: "family.invalidCode", desc: "family.invalidCodeDesc" },
  alreadyInFamily: { title: "family.alreadyInFamily", desc: "family.alreadyInFamilyDesc" },
  limitReached: { title: "payment.limitReached", desc: "payment.limitReachedDesc" },
  generic: { title: "common.error" },
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJoined: () => void;
}

export default function JoinFamilyDialog({ open, onOpenChange, onJoined }: Props) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  // Verrou synchrone : l'état `loading` n'est visible qu'au rendu suivant, alors qu'un second Entrée peut arriver avant.
  const envoiEnCours = useRef(false);
  const { user } = useAuth();
  const { toast } = useToast();

  const handleJoin = async () => {
    if (!code.trim() || !user || envoiEnCours.current) return;
    envoiEnCours.current = true;
    setLoading(true);
    try {
      // L'adhésion (code, compte sans foyer, quotas du plan) est vérifiée côté serveur par la RPC.
      const { data, error } = await supabase.rpc("join_family_with_code", {
        _code: code.trim().toLowerCase(),
      });

      if (error) {
        const message = getErrorMessage(error);
        const keys = JOIN_ERROR_TOASTS[classifyJoinFamilyError(message)];
        toast({ title: t(keys.title), description: keys.desc ? t(keys.desc) : message, variant: "destructive" });
        return;
      }

      // Code inconnu : la RPC renvoie NULL (sans exception, pour que l'essai raté reste compté).
      // Le dialogue reste ouvert avec le code saisi, pour permettre de le corriger.
      const joined = readJoinedFamily(data);
      if (!joined) {
        toast({ title: t("family.invalidCode"), description: t("family.invalidCodeDesc"), variant: "destructive" });
        return;
      }

      toast({ title: t("family.welcomeJoined"), description: t("family.joinedDesc", { name: joined.name }) });
      setCode("");
      onOpenChange(false);
      onJoined();
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    } finally {
      envoiEnCours.current = false;
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("family.joinTitle")}</DialogTitle>
          <DialogDescription>{t("family.joinDesc")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="invite-code">{t("family.inviteCode")}</Label>
            <Input
              id="invite-code"
              placeholder={t("family.inviteCodePlaceholder")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleJoin()}
              className="font-mono tracking-widest text-center text-lg"
            />
          </div>
        </div>
        <DialogFooter>
          {/* min-h-11 : zones tactiles d'au moins 44 px sur mobile. */}
          <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button className="min-h-11" onClick={handleJoin} disabled={!code.trim() || loading}>
            {loading ? t("family.searching") : t("family.join")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
