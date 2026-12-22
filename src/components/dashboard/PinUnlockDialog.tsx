/**
 * Re-saisie du PIN parental : quand le serveur refuse une action parent faute de preuve PIN récente (5 minutes),
 * ce dialogue propose de saisir le PIN, puis invite à relancer l'action. Il ne s'ouvre jamais en mode enfant :
 * la seule sortie de ce mode est le sélecteur de profil.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Shield } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { onPinProofRequired } from "@/lib/pinProof";
import { pinRefusalMessage, readPinCheck } from "@/lib/pinCheck";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import PinField from "./PinField";

type Mode = "closed" | "verify" | "setup";

export default function PinUnlockDialog() {
  const { t } = useTranslation();
  const { isImpersonating } = useProfileSwitch();
  const [mode, setMode] = useState<Mode>("closed");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const impersonationRef = useRef(isImpersonating);
  impersonationRef.current = isImpersonating;
  const checkingRef = useRef(false);

  useEffect(() => {
    return onPinProofRequired(() => {
      if (impersonationRef.current || checkingRef.current) return;
      checkingRef.current = true;
      void (async () => {
        try {
          // Un refus 42501 peut avoir une autre cause : le dialogue ne s'ouvre que si la preuve manque vraiment.
          const { data: recent } = await supabase.rpc("has_recent_parent_pin");
          if (recent === true || impersonationRef.current) return;
          const { data: hasPin } = await supabase.rpc("has_parent_pin");
          setPin("");
          setError(null);
          setMode(hasPin === true ? "verify" : "setup");
        } catch {
          // Sans réponse du serveur, l'erreur de l'action reste affichée par l'écran concerné.
        } finally {
          checkingRef.current = false;
        }
      })();
    });
  }, []);

  const verify = async (value: string) => {
    if (value.length !== 4 || verifying) return;
    setVerifying(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc("verify_parent_pin", { _pin: value });
      if (rpcError) throw rpcError;
      const check = readPinCheck(data);
      if (!check?.valid) {
        setError(pinRefusalMessage(t, check));
        setPin("");
        return;
      }
      setMode("closed");
      toast.success(t("accountSwitcher.unlocked"));
    } catch {
      setError(t("settings.deleteAccountErrors.generic"));
      setPin("");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Dialog open={mode !== "closed"} onOpenChange={(open) => { if (!open) setMode("closed"); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" aria-hidden="true" />
            {t("accountSwitcher.unlockTitle")}
          </DialogTitle>
          <DialogDescription>
            {mode === "setup" ? t("accountSwitcher.pinSetupRequired") : t("accountSwitcher.pinProofRequired")}
          </DialogDescription>
        </DialogHeader>
        {mode === "verify" ? (
          <div className="flex flex-col items-center gap-6 py-4">
            <PinField
              label={t("accountSwitcher.pinInputLabel")}
              value={pin}
              onChange={(v) => { setPin(v); if (v) setError(null); }}
              onComplete={(v) => void verify(v)}
              disabled={verifying}
              error={error}
              autoFocus
            />
            <Button onClick={() => void verify(pin)} disabled={pin.length !== 4 || verifying} className="w-full">
              {verifying ? t("common.loading") : t("accountSwitcher.unlock")}
            </Button>
          </div>
        ) : (
          <div className="flex justify-end pt-2">
            <Button type="button" onClick={() => setMode("closed")}>{t("common.close")}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
