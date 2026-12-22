/**
 * N'affiche les actions d'un enfant qu'une fois le mode enfant confirmé par le serveur. Sans confirmation, le
 * profil enfant reste affiché (jamais le profil parent sans PIN) mais ses actions sont remplacées par un état
 * d'attente ou par une erreur avec un bouton « Réessayer ».
 */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";

export default function ChildModeGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { isImpersonating, childModeReady, childModeError, isSwitching, retryChildMode } = useProfileSwitch();

  if (!isImpersonating || childModeReady) return <>{children}</>;

  if (childModeError) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-center">
        <p role="alert" className="text-sm text-destructive dark:text-red-400">
          {t("accountSwitcher.childModeError")}
        </p>
        <Button type="button" onClick={() => void retryChildMode()} disabled={isSwitching}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div role="status" className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {t("accountSwitcher.childModePending")}
    </div>
  );
}
