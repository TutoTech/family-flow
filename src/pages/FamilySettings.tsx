import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, Navigate } from "react-router-dom";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { Save, ArrowLeft, DollarSign, Flame, AlertTriangle, Clock, Camera, Globe, Coins, Shield, Trash2, KeyRound, CheckCircle2, Palette, Download, History } from "lucide-react";
import SetPinDialog from "@/components/dashboard/SetPinDialog";
import { getEffectiveRole } from "@/lib/effectiveRole";
import DeleteFamilyDialog from "@/components/dashboard/DeleteFamilyDialog";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { CURRENCIES, CurrencyCode } from "@/hooks/useCurrency";
import { useSkin, type Skin } from "@/hooks/useSkin";
import { useTheme } from "next-themes";
import { getErrorMessage } from "@/lib/utils";
import { classifyDeleteAccountError, type DeleteAccountErrorKind } from "@/lib/deleteAccountError";
import { classifyExportFamilyError, type ExportFamilyErrorKind } from "@/lib/exportFamilyError";
import { DEFAULT_TIMEZONE, getSupportedTimezones } from "@/lib/timezone";
import { isServerFunctionMissing } from "@/lib/serverUpdate";

interface FamilySettings {
  points_to_money_rate: number;
  streak_bonus_percent: number;
  penalty_threshold_per_day: number;
  tts_delay_minutes: number;
  parent_alert_delay_minutes: number;
  photo_retention_days: number;
  notifications_retention_days: number;
  history_retention_days: number;
  currency: string;
  auto_validate_after_midnight: boolean;
  timezone: string;
}

export default function FamilySettingsPage() {
  const { t, i18n } = useTranslation();
  const { skin, setSkin } = useSkin();
  const { theme, setTheme } = useTheme();
  const { profile, role, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState<FamilySettings | null>(null);
  const [notificationsRetentionInput, setNotificationsRetentionInput] = useState("30");
  const [historyRetentionInput, setHistoryRetentionInput] = useState("365");
  const [retentionErrors, setRetentionErrors] = useState<{ notifications?: string; history?: string }>({});
  const notificationsRetentionRef = useRef<HTMLInputElement>(null);
  const historyRetentionRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  // has_parent_pin absente : la base n'est pas encore à jour (déploiement en cours).
  const [pinCheckPending, setPinCheckPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const { isImpersonating, activeProfile } = useProfileSwitch();
  const effectiveRole = getEffectiveRole(role, isImpersonating, activeProfile);
  const [familyOpen, setFamilyOpen] = useState(false);
  // Refus 409 « dernier parent » : le dialogue du foyer s'ouvre avec l'explication, sans rien envoyer avant confirmation.
  const [lastParentNotice, setLastParentNotice] = useState(false);
  const [familyDeletionStarted, setFamilyDeletionStarted] = useState(false);
  const familyTriggerRef = useRef<HTMLButtonElement>(null);
  // La suppression du foyer n'est jamais proposée à un enfant ni à un parent qui agit au nom d'un enfant.
  const canDeleteFamily = role === "parent" && !isImpersonating;
  // L'export est en lecture seule et sans PIN : il reste donc masqué sur l'appareil d'un enfant (impersonation).
  const canExportFamily = role === "parent" && !isImpersonating;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<ExportFamilyErrorKind | null>(null);
  // Garde synchrone : l'état React n'est pas encore à jour lors d'un double clic.
  const exportingRef = useRef(false);

  const handleExport = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setExportError("unauthorized");
        return;
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/export-family-data`, {
        method: "GET",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        // Le corps peut ne pas être du JSON (proxy, panne) : on retombe sur le statut HTTP.
        const data: { code?: string } = await res.json().catch(() => ({}));
        setExportError(classifyExportFamilyError(res.status, data.code));
        return;
      }
      const blob = await res.blob();
      // Nom issu d'un en-tête réseau : accepté uniquement s'il ne contient que des caractères sûrs.
      const proposed = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
      const filename = proposed && /^[a-zA-Z0-9._-]+$/.test(proposed)
        ? proposed
        : `stop-repeat-export-${new Date().toISOString().slice(0, 10)}.json`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(url);
      }
      toast.success(t("settings.exportDataSuccess"));
    } catch {
      setExportError(classifyExportFamilyError());
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  // Message traduit et explicite : jamais le texte brut renvoyé par le serveur.
  const showDeleteAccountError = (kind: DeleteAccountErrorKind) => {
    toast.error(t("settings.deleteAccountError"), { description: t(`settings.deleteAccountErrors.${kind}`) });
    setDeleting(false);
  };
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    // Seule la présence du PIN est lisible, jamais son hash.
    supabase.rpc("has_parent_pin").then(({ data, error }) => {
      setPinCheckPending(isServerFunctionMissing(error));
      setHasPin(data === true);
    });
  }, [user?.id]);

  useEffect(() => {
    if (!profile?.family_id) return;
    const fetchSettings = async () => {
      const { data, error } = await supabase
        .from("family_settings")
        .select("*")
        .eq("family_id", profile.family_id!)
        .single();
      if (data) {
        const notificationsRetention = data.notifications_retention_days ?? 30;
        const historyRetention = data.history_retention_days ?? 365;
        setSettings({
          points_to_money_rate: data.points_to_money_rate,
          streak_bonus_percent: data.streak_bonus_percent,
          penalty_threshold_per_day: data.penalty_threshold_per_day,
          tts_delay_minutes: data.tts_delay_minutes,
          parent_alert_delay_minutes: data.parent_alert_delay_minutes,
          photo_retention_days: data.photo_retention_days,
          notifications_retention_days: notificationsRetention,
          history_retention_days: historyRetention,
          currency: data.currency ?? "EUR",
          auto_validate_after_midnight: data.auto_validate_after_midnight ?? false,
          timezone: data.timezone ?? DEFAULT_TIMEZONE,
        });
        setNotificationsRetentionInput(String(notificationsRetention));
        setHistoryRetentionInput(String(historyRetention));
      }
      if (error) toast.error(t("settings.loadError"));
      setLoading(false);
    };
    fetchSettings();
  }, [profile?.family_id, t]);

  const handleSave = async () => {
    if (!profile?.family_id || !settings) return;
    setSaving(true);

    if (settings.points_to_money_rate < 0 || settings.points_to_money_rate > 100) {
      toast.error(t("settings.validationRate")); setSaving(false); return;
    }
    if (settings.streak_bonus_percent < 0 || settings.streak_bonus_percent > 100) {
      toast.error(t("settings.validationStreak")); setSaving(false); return;
    }
    if (settings.penalty_threshold_per_day < 1 || settings.penalty_threshold_per_day > 50) {
      toast.error(t("settings.validationPenalty")); setSaving(false); return;
    }

    const nextRetentionErrors: { notifications?: string; history?: string } = {};
    const trimmedNotifications = notificationsRetentionInput.trim();
    const notificationsRetention = /^\d+$/.test(trimmedNotifications) ? Number.parseInt(trimmedNotifications, 10) : Number.NaN;
    if (!Number.isInteger(notificationsRetention) || notificationsRetention < 7 || notificationsRetention > 90) {
      nextRetentionErrors.notifications = t("settings.validationNotificationsRetention");
    }

    const trimmedHistory = historyRetentionInput.trim();
    const historyRetention = /^\d+$/.test(trimmedHistory) ? Number.parseInt(trimmedHistory, 10) : Number.NaN;
    if (!Number.isInteger(historyRetention) || historyRetention < 90 || historyRetention > 730) {
      nextRetentionErrors.history = t("settings.validationHistoryRetention");
    }

    if (nextRetentionErrors.notifications || nextRetentionErrors.history) {
      setRetentionErrors(nextRetentionErrors);
      toast.error(nextRetentionErrors.notifications ?? nextRetentionErrors.history!);
      if (nextRetentionErrors.notifications) {
        notificationsRetentionRef.current?.focus();
      } else {
        historyRetentionRef.current?.focus();
      }
      setSaving(false);
      return;
    }

    setRetentionErrors({});
    const updatedSettings: FamilySettings = {
      ...settings,
      notifications_retention_days: notificationsRetention,
      history_retention_days: historyRetention,
    };
    setSettings(updatedSettings);

    const { error } = await supabase
      .from("family_settings")
      .update(updatedSettings)
      .eq("family_id", profile.family_id!);

    if (error) {
      toast.error(t("settings.saveError"));
    } else {
      toast.success(t("settings.saved"));
      queryClient.invalidateQueries({ queryKey: ["family-currency"] });
      // Le fuseau décide du jour courant : lecture du fuseau et liste des tâches du jour à recharger.
      queryClient.invalidateQueries({ queryKey: ["family-timezone"] });
      queryClient.invalidateQueries({ queryKey: ["today-tasks"] });
    }
    setSaving(false);
  };

  const updateField = (field: keyof FamilySettings, value: number | string | boolean) => {
    setSettings((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const handleLanguageChange = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const handleCurrencyChange = (code: string) => {
    setSettings((prev) => (prev ? { ...prev, currency: code } : prev));
  };

  // Fuseaux courants en tête (voir getSupportedTimezones), puis le reste ; la valeur enregistrée est toujours présente, même hors liste du navigateur.
  const timezones = useMemo(() => {
    const liste = getSupportedTimezones();
    const courant = settings?.timezone;
    return courant && !liste.includes(courant) ? [courant, ...liste] : liste;
  }, [settings?.timezone]);

  const currencySymbol = CURRENCIES.find((c) => c.code === settings?.currency)?.symbol ?? "€";

  if (effectiveRole !== "parent") {
    return <Navigate to="/dashboard" replace />;
  }

  if (loading || !settings) {
    return (
      <DashboardLayout title={t("settings.pageTitle")}>
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title={t("settings.pageTitle")}>
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" aria-label={t("common.back")} onClick={() => navigate("/dashboard")}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <div>
            <h2 className="text-2xl font-bold text-foreground" style={{ fontFamily: "var(--font-display)" }}>
              {t("settings.pageTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("settings.subtitle")}</p>
          </div>
        </div>

        {/* Apparence : skin (Maison/Classique) + mode d'affichage — préférences locales à l'appareil */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Palette className="h-5 w-5 text-primary" />
              {t("settings.appearance")}
            </CardTitle>
            <CardDescription>{t("settings.appearanceDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="settings-skin">{t("settings.skinLabel")}</Label>
              <Select value={skin} onValueChange={(value) => setSkin(value as Skin)}>
                <SelectTrigger id="settings-skin" className="max-w-64" aria-describedby="skin-hint">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="maison">{t("settings.skinMaison")}</SelectItem>
                  <SelectItem value="classique">{t("settings.skinClassique")}</SelectItem>
                </SelectContent>
              </Select>
              {/* Description affichée sous le select : un SelectItem ne doit contenir
                  que son libellé, sans quoi ce contenu réapparaît dans le champ fermé
                  (Radix affiche le contenu de l'item sélectionné dans SelectValue).
                  aria-describedby relie ce texte au select pour les lecteurs d'écran. */}
              <p id="skin-hint" className="text-xs text-muted-foreground">
                {skin === "maison" ? t("settings.skinMaisonHint") : t("settings.skinClassiqueHint")}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-mode">{t("settings.modeLabel")}</Label>
              <Select value={theme ?? "system"} onValueChange={setTheme}>
                <SelectTrigger id="settings-mode" className="max-w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="light">{t("theme.light")}</SelectItem>
                  <SelectItem value="dark">{t("theme.dark")}</SelectItem>
                  <SelectItem value="system">{t("theme.system")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Language */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Globe className="h-5 w-5 text-primary" />
              {t("settings.language")}
            </CardTitle>
            <CardDescription>{t("settings.languageDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Select value={i18n.language} onValueChange={handleLanguageChange}>
              <SelectTrigger aria-label={t("settings.language")} className="max-w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fr">{t("settings.french")}</SelectItem>
                <SelectItem value="en">{t("settings.english")}</SelectItem>
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        {/* Fuseau horaire : jours, heures limites, séries et rappels */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Globe className="h-5 w-5 text-primary" />
              {t("settings.timezoneTitle")}
            </CardTitle>
            <CardDescription>{t("settings.timezoneDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="family-timezone">{t("settings.timezoneLabel")}</Label>
            <Select value={settings.timezone} onValueChange={(value) => updateField("timezone", value)}>
              <SelectTrigger id="family-timezone" className="w-full max-w-xs" aria-describedby="family-timezone-hint">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {timezones.map((zone) => (
                  <SelectItem key={zone} value={zone}>{zone.replace(/_/g, " ")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="family-timezone-hint" className="text-xs text-muted-foreground">{t("settings.timezoneHint")}</p>
          </CardContent>
        </Card>

        {/* Currency */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Coins className="h-5 w-5 text-primary" />
              {t("settings.currency")}
            </CardTitle>
            <CardDescription>{t("settings.currencyDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Select value={settings.currency} onValueChange={handleCurrencyChange}>
              <SelectTrigger aria-label={t("settings.currency")} className="max-w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        {/* Points & Argent */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <DollarSign className="h-5 w-5 text-primary" />
              {t("settings.pointsMoney")}
            </CardTitle>
            <CardDescription>{t("settings.pointsMoneyDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="points_to_money_rate">{t("settings.conversionRate", { symbol: currencySymbol })}</Label>
              <div className="flex items-center gap-2">
                <Input id="points_to_money_rate" type="number" step="0.01" min="0" max="100" value={settings.points_to_money_rate} onChange={(e) => updateField("points_to_money_rate", parseFloat(e.target.value) || 0)} className="max-w-32" />
                <span className="text-sm text-muted-foreground">{currencySymbol} / {t("common.pts")}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("settings.conversionExample", { symbol: currencySymbol })}</p>
            </div>
          </CardContent>
        </Card>

        {/* Séries & Bonus */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Flame className="h-5 w-5 text-spark" />
              {t("settings.streaksBonus")}
            </CardTitle>
            <CardDescription>{t("settings.streaksBonusDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="streak_bonus_percent">{t("settings.streakPercent")}</Label>
              <div className="flex items-center gap-2">
                <Input id="streak_bonus_percent" type="number" min="0" max="100" value={settings.streak_bonus_percent} onChange={(e) => updateField("streak_bonus_percent", parseInt(e.target.value) || 0)} className="max-w-32" />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("settings.streakHint")}</p>
            </div>
          </CardContent>
        </Card>

        {/* Pénalités */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t("settings.penaltiesTitle")}
            </CardTitle>
            <CardDescription>{t("settings.penaltiesDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="penalty_threshold_per_day">{t("settings.penaltyThreshold")}</Label>
              <div className="flex items-center gap-2">
                <Input id="penalty_threshold_per_day" type="number" min="1" max="50" value={settings.penalty_threshold_per_day} onChange={(e) => updateField("penalty_threshold_per_day", parseInt(e.target.value) || 1)} className="max-w-32" />
                <span className="text-sm text-muted-foreground">{t("settings.penaltiesPerDay")}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Délais & Alertes */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Clock className="h-5 w-5 text-info" />
              {t("settings.delaysTitle")}
            </CardTitle>
            <CardDescription>{t("settings.delaysDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tts_delay_minutes">{t("settings.reminderDelay")}</Label>
              <div className="flex items-center gap-2">
                <Input id="tts_delay_minutes" type="number" min="1" max="120" value={settings.tts_delay_minutes} onChange={(e) => updateField("tts_delay_minutes", parseInt(e.target.value) || 5)} className="max-w-32" />
                <span className="text-sm text-muted-foreground">{t("common.min")}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("settings.reminderHint")}</p>
            </div>
            <Separator />
            <div className="space-y-2">
              <Label htmlFor="parent_alert_delay_minutes">{t("settings.parentAlertDelay")}</Label>
              <div className="flex items-center gap-2">
                <Input id="parent_alert_delay_minutes" type="number" min="1" max="120" value={settings.parent_alert_delay_minutes} onChange={(e) => updateField("parent_alert_delay_minutes", parseInt(e.target.value) || 15)} className="max-w-32" />
                <span className="text-sm text-muted-foreground">{t("common.min")}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("settings.parentAlertHint")}</p>
            </div>
          </CardContent>
        </Card>

        {/* Auto-validation après minuit (réglage global, surchargeable par tâche) */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CheckCircle2 className="h-5 w-5 text-success" />
              {t("settings.autoValidateTitle")}
            </CardTitle>
            <CardDescription>{t("settings.autoValidateDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="auto_validate_after_midnight">{t("settings.autoValidateLabel")}</Label>
                <p className="text-xs text-muted-foreground">{t("settings.autoValidateHint")}</p>
              </div>
              <Switch
                id="auto_validate_after_midnight"
                aria-label={t("settings.autoValidateLabel")}
                checked={settings.auto_validate_after_midnight}
                onCheckedChange={(checked) => updateField("auto_validate_after_midnight", checked)}
              />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Camera className="h-5 w-5 text-violet-500" />
              {t("settings.photosTitle")}
            </CardTitle>
            <CardDescription>{t("settings.photosDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <Label htmlFor="photo_retention_days">{t("settings.retentionDays")}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="photo_retention_days"
                  type="number"
                  min="1"
                  max="30"
                  value={settings.photo_retention_days}
                  onChange={(e) => {
                    const v = parseInt(e.target.value) || 7;
                    updateField("photo_retention_days", Math.min(30, Math.max(1, v)));
                  }}
                  className="max-w-32"
                />
                <span className="text-sm text-muted-foreground">{t("common.days")}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("settings.retentionDaysHint", "Entre 1 et 30 jours. Les photos sont supprimées automatiquement après expiration.")}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Conservation des données : notifications lues et historique d'activité */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <History className="h-5 w-5 text-primary" aria-hidden="true" />
              {t("settings.dataRetentionTitle")}
            </CardTitle>
            <CardDescription>{t("settings.dataRetentionDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="notifications_retention_days">{t("settings.notificationsRetentionLabel")}</Label>
              <div className="flex items-center gap-2">
                <Input
                  ref={notificationsRetentionRef}
                  id="notifications_retention_days"
                  type="number"
                  inputMode="numeric"
                  min={7}
                  max={90}
                  step={1}
                  value={notificationsRetentionInput}
                  onChange={(e) => {
                    setNotificationsRetentionInput(e.target.value);
                    setRetentionErrors((prev) => (prev.notifications ? { ...prev, notifications: undefined } : prev));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !saving) {
                      e.preventDefault();
                      void handleSave();
                    }
                  }}
                  className="max-w-32"
                  aria-invalid={Boolean(retentionErrors.notifications)}
                  aria-describedby={
                    retentionErrors.notifications
                      ? "notifications-retention-error notifications-retention-hint"
                      : "notifications-retention-hint"
                  }
                />
                <span className="text-sm text-muted-foreground">{t("common.days")}</span>
              </div>
              <p id="notifications-retention-hint" className="text-xs text-muted-foreground">
                {t("settings.notificationsRetentionHint")}
              </p>
              {retentionErrors.notifications && (
                <p
                  id="notifications-retention-error"
                  role="alert"
                  className="text-sm text-destructive dark:text-red-400"
                >
                  {retentionErrors.notifications}
                </p>
              )}
            </div>
            <Separator />
            <div className="space-y-2">
              <Label htmlFor="history_retention_days">{t("settings.historyRetentionLabel")}</Label>
              <div className="flex items-center gap-2">
                <Input
                  ref={historyRetentionRef}
                  id="history_retention_days"
                  type="number"
                  inputMode="numeric"
                  min={90}
                  max={730}
                  step={1}
                  value={historyRetentionInput}
                  onChange={(e) => {
                    setHistoryRetentionInput(e.target.value);
                    setRetentionErrors((prev) => (prev.history ? { ...prev, history: undefined } : prev));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !saving) {
                      e.preventDefault();
                      void handleSave();
                    }
                  }}
                  className="max-w-32"
                  aria-invalid={Boolean(retentionErrors.history)}
                  aria-describedby={
                    retentionErrors.history
                      ? "history-retention-error history-retention-hint"
                      : "history-retention-hint"
                  }
                />
                <span className="text-sm text-muted-foreground">{t("common.days")}</span>
              </div>
              <p id="history-retention-hint" className="text-xs text-muted-foreground">
                {t("settings.historyRetentionHint")}
              </p>
              {retentionErrors.history && (
                <p
                  id="history-retention-error"
                  role="alert"
                  className="text-sm text-destructive dark:text-red-400"
                >
                  {retentionErrors.history}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* PIN Code Security */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Shield className="h-5 w-5 text-primary" />
              {t("settings.pinTitle")}
            </CardTitle>
            <CardDescription>{t("settings.pinDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pinCheckPending ? (
              <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
                {t("common.serverUpdating")}
              </p>
            ) : !hasPin && (
              <p className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
                {t("accountSwitcher.pinSetupRequired")}
              </p>
            )}
            {!pinCheckPending && (
              <SetPinDialog
                hasExistingPin={hasPin}
                onPinSet={() => {
                  setHasPin(true);
                  queryClient.invalidateQueries({ queryKey: ["family-members"] });
                }}
              />
            )}
          </CardContent>
        </Card>

        {/* Change Password */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="h-5 w-5 text-primary" />
              {t("settings.changePasswordTitle")}
            </CardTitle>
            <CardDescription>{t("settings.changePasswordDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-pwd">{t("auth.newPassword")}</Label>
              <Input id="new-pwd" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="••••••••" minLength={6} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-new-pwd">{t("auth.confirmPassword")}</Label>
              <Input id="confirm-new-pwd" type="password" value={confirmNewPassword} onChange={(e) => setConfirmNewPassword(e.target.value)} placeholder="••••••••" minLength={6} />
            </div>
            <Button
              disabled={changingPassword || !newPassword || newPassword.length < 6}
              onClick={async () => {
                if (newPassword !== confirmNewPassword) {
                  toast.error(t("auth.passwordMismatch"));
                  return;
                }
                setChangingPassword(true);
                try {
                  const { error } = await supabase.auth.updateUser({ password: newPassword });
                  if (error) throw error;
                  toast.success(t("auth.passwordUpdated"));
                  setNewPassword("");
                  setConfirmNewPassword("");
                } catch (err) {
                  toast.error(getErrorMessage(err) || t("common.error"));
                } finally {
                  setChangingPassword(false);
                }
              }}
              className="gap-2"
            >
              <KeyRound className="h-4 w-4" />
              {changingPassword ? t("auth.updating") : t("settings.changePasswordButton")}
            </Button>
          </CardContent>
        </Card>

        {canExportFamily && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Download className="h-5 w-5 text-primary" aria-hidden="true" />
                {t("settings.exportDataTitle")}
              </CardTitle>
              <CardDescription>{t("settings.exportDataDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">{t("settings.exportDataHint")}</p>
              <Button
                variant="outline"
                onClick={handleExport}
                disabled={exporting}
                aria-busy={exporting}
                className="h-auto min-h-11 gap-2 whitespace-normal text-left"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                {exporting ? t("settings.exportDataLoading") : t("settings.exportDataButton")}
              </Button>
              {exportError && (
                <p role="alert" className="text-sm text-destructive dark:text-red-400">{t(`settings.exportDataErrors.${exportError}`)}</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Danger Zone */}
        <Card className="border-destructive/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg text-destructive dark:text-red-400">
              <Trash2 className="h-5 w-5" aria-hidden="true" />
              {t("settings.dangerZone")}
            </CardTitle>
            <CardDescription>{t("settings.dangerZoneDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("settings.deleteAccountDesc")}</p>
            <Button variant="destructive" onClick={() => setDeleteOpen(true)} className="gap-2">
              <Trash2 className="h-4 w-4" />
              {t("settings.deleteAccount")}
            </Button>
            {canDeleteFamily && (
              <>
                <Separator />
                <p className="text-sm text-muted-foreground">{t("settings.deleteFamilyDesc")}</p>
                <Button
                  ref={familyTriggerRef}
                  variant="destructive"
                  onClick={() => { setLastParentNotice(false); setFamilyOpen(true); }}
                  className="h-auto min-h-10 gap-2 whitespace-normal text-left"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  {familyDeletionStarted ? t("settings.deleteFamilyResume") : t("settings.deleteFamily")}
                </Button>
              </>
            )}
          </CardContent>
        </Card>

        {/* Save Button */}
        <div className="flex justify-end pb-8">
          <Button onClick={handleSave} disabled={saving} className="gap-2">
            <Save className="h-4 w-4" />
            {saving ? t("common.saving") : t("settings.saveButton")}
          </Button>
        </div>
      </div>

      {/* Delete Account Confirmation */}
      <AlertDialog open={deleteOpen} onOpenChange={(open) => { if (!open) { setDeleteOpen(false); setDeleteConfirmText(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive dark:text-red-400">{t("settings.deleteAccountConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("settings.deleteAccountConfirmDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-2">
            <Label htmlFor="delete-account-confirm" className="text-sm">{t("settings.typeConfirm")}</Label>
            <Input
              id="delete-account-confirm"
              autoComplete="off"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={t("settings.confirmWord")}
              className="mt-2"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteConfirmText !== t("settings.confirmWord") || deleting}
              onClick={async (e) => {
                e.preventDefault();
                setDeleting(true);
                try {
                  const { data: { session } } = await supabase.auth.getSession();
                  if (!session?.access_token) {
                    showDeleteAccountError("unauthorized");
                    return;
                  }
                  const res = await fetch(
                    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/delete-account`,
                    {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${session.access_token}`,
                      },
                    }
                  );
                  if (!res.ok) {
                    // Le corps peut ne pas être du JSON (proxy, panne) : on retombe sur le statut HTTP.
                    const data: { code?: string } = await res.json().catch(() => ({}));
                    const kind = classifyDeleteAccountError(res.status, data.code);
                    if (kind === "lastParentWithChildren" && canDeleteFamily) {
                      // Rien n'a été supprimé : on propose directement la suppression du foyer, à confirmer séparément.
                      setDeleting(false);
                      setDeleteOpen(false);
                      setDeleteConfirmText("");
                      setLastParentNotice(true);
                      setFamilyOpen(true);
                      return;
                    }
                    showDeleteAccountError(kind);
                    return;
                  }
                  toast.success(t("settings.deleteAccountSuccess"));
                  await supabase.auth.signOut();
                  navigate("/");
                } catch {
                  showDeleteAccountError(classifyDeleteAccountError());
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? t("common.loading") : t("settings.deleteAccountConfirmButton")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {canDeleteFamily && (
        <DeleteFamilyDialog
          open={familyOpen}
          onOpenChange={setFamilyOpen}
          pinRequired={hasPin}
          lastParentNotice={lastParentNotice}
          returnFocusRef={familyTriggerRef}
          resuming={familyDeletionStarted}
          onStarted={() => setFamilyDeletionStarted(true)}
          onDeleted={async () => {
            await supabase.auth.signOut();
            navigate("/");
          }}
        />
      )}
    </DashboardLayout>
  );
}
