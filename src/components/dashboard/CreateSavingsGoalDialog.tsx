import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSavingsGoals } from "@/hooks/useSavingsGoals";
import { useCurrency } from "@/hooks/useCurrency";
import { useToast } from "@/hooks/use-toast";
import { getErrorMessage } from "@/lib/utils";

const ICON_OPTIONS = [
  "🎮", "📱", "🎧", "👟", "🎨", "📚", "🚲", "🎯", "🧸", "🎁", "💎", "🏖️",
  "🎸", "🎹", "🎻", "🎬", "🎤", "🏀", "⚽", "🎾", "🏊", "🛹", "🎿", "🧩",
  "🤖", "🦄", "🐶", "🐱", "🎂", "🍕", "🍦", "🧁", "👑", "💄", "👗", "🕹️",
  "📷", "🔭", "🧪", "✈️", "🚀", "🏠", "💻", "⌚", "🛍️", "💰",
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function CreateSavingsGoalDialog({ open, onOpenChange }: Props) {
  const { t } = useTranslation();
  const { createGoal } = useSavingsGoals();
  const { symbol } = useCurrency();
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("🎯");
  const [targetAmount, setTargetAmount] = useState("");
  const [loading, setLoading] = useState(false);

  const handleCreate = async () => {
    if (!title.trim() || !targetAmount) return;
    setLoading(true);
    try {
      await createGoal.mutateAsync({ title: title.trim(), icon, targetAmount: parseFloat(targetAmount) });
      toast({ title: "✅", description: t("savingsGoals.created") });
      setTitle("");
      setIcon("🎯");
      setTargetAmount("");
      onOpenChange(false);
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("savingsGoals.createTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label htmlFor="savings-goal-title">{t("savingsGoals.goalName")}</Label>
            <Input
              id="savings-goal-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("savingsGoals.goalNamePlaceholder")}
            />
          </div>

          <div>
            <Label id="savings-goal-icon-label">{t("savingsGoals.chooseIcon")}</Label>
            <div className="flex flex-wrap gap-2 mt-1.5" role="group" aria-labelledby="savings-goal-icon-label">
              {ICON_OPTIONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  aria-pressed={icon === ic}
                  onClick={() => setIcon(ic)}
                  className={`text-xl w-9 h-9 rounded-lg flex items-center justify-center border transition-colors ${
                    icon === ic ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted"
                  }`}
                >
                  {ic}
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label htmlFor="savings-goal-amount">{t("savingsGoals.targetAmount")} ({symbol})</Label>
            <Input
              id="savings-goal-amount"
              type="number"
              min="0.01"
              step="0.01"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              placeholder="10.00"
            />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button onClick={handleCreate} disabled={loading || !title.trim() || !targetAmount}>
            {loading ? t("common.creating") : t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
