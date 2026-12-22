/**
 * Définition ou changement du code PIN parental.
 * Le serveur (set_parent_pin) hache le PIN et exige l'ancien s'il en existe un ; un ancien PIN faux compte
 * comme un essai manqué et peut bloquer temporairement le PIN.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Shield, Lock } from "lucide-react";
import { toast } from "sonner";
import PinField from "./PinField";

interface Props {
  hasExistingPin?: boolean;
  onPinSet?: () => void;
}

type Step = "old" | "enter" | "confirm";

export default function SetPinDialog({ hasExistingPin, onPinSet }: Props) {
  const { t } = useTranslation();
  const firstStep: Step = hasExistingPin ? "old" : "enter";
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>(firstStep);
  const [oldPin, setOldPin] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const resetState = () => {
    setStep(firstStep);
    setOldPin("");
    setPin("");
    setConfirmPin("");
    setError(null);
  };

  const goTo = (next: Step) => {
    setError(null);
    setStep(next);
  };

  const handleSave = async () => {
    if (confirmPin.length !== 4) return;
    if (confirmPin !== pin) {
      setError(t("accountSwitcher.pinMismatch"));
      setConfirmPin("");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc("set_parent_pin", {
        _old: hasExistingPin ? oldPin : null,
        _new: pin,
      });
      if (rpcError) throw rpcError;

      if (data === "invalid_old_pin" || data === "locked") {
        // Retour à l'ancien PIN : le nouveau devra être confirmé de nouveau.
        setOldPin("");
        setPin("");
        setConfirmPin("");
        setStep("old");
        setError(t(data === "locked" ? "accountSwitcher.pinLockedShort" : "accountSwitcher.wrongOldPin"));
        return;
      }
      if (data !== "ok") throw new Error(String(data));

      toast.success(t("accountSwitcher.pinSet"));
      setOpen(false);
      resetState();
      onPinSet?.();
    } catch {
      setError(t("settings.deleteAccountErrors.generic"));
    } finally {
      setSaving(false);
    }
  };

  const description =
    step === "old"
      ? t("accountSwitcher.enterOldPin")
      : step === "enter"
        ? t("accountSwitcher.enterNewPin")
        : t("accountSwitcher.confirmNewPin");

  const field =
    step === "old" ? (
      <PinField
        key="old"
        label={t("accountSwitcher.oldPinInputLabel")}
        value={oldPin}
        onChange={setOldPin}
        onComplete={() => goTo("enter")}
        error={error}
        autoFocus
      />
    ) : step === "enter" ? (
      <PinField
        key="enter"
        label={t("accountSwitcher.pinInputLabel")}
        value={pin}
        onChange={setPin}
        onComplete={() => goTo("confirm")}
        error={error}
        autoFocus
      />
    ) : (
      <PinField
        key="confirm"
        label={t("accountSwitcher.pinConfirmInputLabel")}
        value={confirmPin}
        onChange={setConfirmPin}
        disabled={saving}
        error={error}
        autoFocus
      />
    );

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetState(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <Lock className="h-4 w-4" aria-hidden="true" />
          {hasExistingPin ? t("accountSwitcher.changePin") : t("accountSwitcher.setPin")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" aria-hidden="true" />
            {hasExistingPin ? t("accountSwitcher.changePin") : t("accountSwitcher.setPin")}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col items-center gap-6 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (step === "old" && oldPin.length === 4) goTo("enter");
            else if (step === "enter" && pin.length === 4) goTo("confirm");
            else if (step === "confirm") void handleSave();
          }}
        >
          {field}
          {step === "old" && (
            <Button type="submit" disabled={oldPin.length !== 4} className="w-full">
              {t("common.next")}
            </Button>
          )}
          {step === "enter" && (
            <div className="flex w-full gap-2">
              {hasExistingPin && (
                <Button type="button" variant="outline" onClick={() => { setPin(""); goTo("old"); }} className="flex-1">
                  {t("common.back")}
                </Button>
              )}
              <Button type="submit" disabled={pin.length !== 4} className="flex-1">
                {t("common.next")}
              </Button>
            </div>
          )}
          {step === "confirm" && (
            <div className="flex w-full gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => { setConfirmPin(""); goTo("enter"); }}
                className="flex-1"
              >
                {t("common.back")}
              </Button>
              <Button type="submit" disabled={confirmPin.length !== 4 || saving} className="flex-1">
                {saving ? t("common.saving") : t("common.save")}
              </Button>
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
