import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTodayTasks, useFamilyChildren } from "@/hooks/useTasks";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useProfileSwitch } from "@/hooks/useProfileSwitch";
import { Plus, Clock, CheckCircle2, XCircle, Camera, Eye, Settings2, RotateCcw, Filter, Users, ArrowUpDown, ArrowUp, ArrowDown, AlertTriangle } from "lucide-react";
import CreateTaskDialog from "./CreateTaskDialog";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { getErrorMessage } from "@/lib/utils";

type StatusFilter = "all" | "pending" | "awaiting_validation" | "validated" | "rejected" | "not_done" | "skipped" | "late" | "done";

const STATUS_GROUPS: { key: StatusFilter; color: string }[] = [
  { key: "all", color: "" },
  { key: "awaiting_validation", color: "bg-warning" },
  { key: "pending", color: "bg-muted-foreground" },
  { key: "validated", color: "bg-success" },
  { key: "not_done", color: "bg-destructive" },
  { key: "rejected", color: "bg-destructive" },
  { key: "skipped", color: "bg-muted-foreground/50" },
  { key: "late", color: "bg-spark" },
  { key: "done", color: "bg-info" },
];

export default function ParentTaskList() {
  const { t } = useTranslation();
  const { tasks, isLoading, validateTask, resetTask, markNotDone, reorderDailyTasks } = useTodayTasks();
  const { data: children = [] } = useFamilyChildren();
  const childNameMap = Object.fromEntries(children.map((c) => [c.user_id, c.name]));
  const { toast } = useToast();
  const { role: realRole } = useAuth();
  const { isImpersonating } = useProfileSwitch();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [childFilter, setChildFilter] = useState<string>("all");

  const isReadOnly = isImpersonating && realRole === "child";

  const STATUS_MAP: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = useMemo(() => ({
    pending: { label: t("taskList.pending"), variant: "outline" },
    done: { label: t("taskList.done"), variant: "secondary" },
    awaiting_validation: { label: t("taskList.awaitingValidation"), variant: "default" },
    validated: { label: t("taskList.validated"), variant: "secondary" },
    rejected: { label: t("taskList.rejected"), variant: "destructive" },
    late: { label: t("taskList.late"), variant: "destructive" },
    skipped: { label: t("taskList.skipped"), variant: "outline" },
    not_done: { label: t("taskList.notDone"), variant: "destructive" },
  }), [t]);

  // Count tasks per status
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: tasks.length };
    for (const task of tasks) {
      const childMatch = childFilter === "all" || task.assigned_to_user_id === childFilter;
      if (childMatch) {
        counts[task.status] = (counts[task.status] || 0) + 1;
      }
    }
    if (childFilter !== "all") {
      counts.all = tasks.filter((t) => t.assigned_to_user_id === childFilter).length;
    }
    return counts;
  }, [tasks, childFilter]);

  // Filtered tasks
  const filteredTasks = useMemo(() => {
    return tasks.filter((task) => {
      const statusMatch = statusFilter === "all" || task.status === statusFilter;
      const childMatch = childFilter === "all" || task.assigned_to_user_id === childFilter;
      return statusMatch && childMatch;
    });
  }, [tasks, statusFilter, childFilter]);

  const handleValidate = async (instanceId: string, approved: boolean) => {
    try {
      await validateTask.mutateAsync({ instanceId, approved });
      toast({ title: approved ? t("taskList.taskValidated") : t("taskList.taskRejected") });
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    }
  };

  const handleReset = async (instanceId: string) => {
    try {
      await resetTask.mutateAsync(instanceId);
      toast({ title: t("taskList.taskReset") });
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    }
  };

  const handleMarkNotDone = async (instanceId: string) => {
    try {
      const penaliteCreee = await markNotDone.mutateAsync(instanceId);
      // false : la base avait déjà pénalisé cette instance (double clic, autre parent, remise « à faire »).
      toast({ title: penaliteCreee ? t("penalties.penaltyApplied") : t("taskList.notDoneAlreadyPenalized") });
    } catch (err) {
      const message = getErrorMessage(err);
      // Code technique de la RPC : la tâche a changé d'état entre l'affichage et le clic.
      const description = message.includes("task_not_pending") ? t("taskList.notDoneNotPending") : message;
      toast({ title: t("common.error"), description, variant: "destructive" });
    }
  };

  const viewPhoto = async (storageKey: string) => {
    const { data, error } = await supabase.storage.from("task-evidence").createSignedUrl(storageKey, 300);
    if (data?.signedUrl) setPreviewPhoto(data.signedUrl);
  };

  const handleMove = async (index: number, direction: 'up' | 'down') => {
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === filteredTasks.length - 1) return;

    const currentTask = filteredTasks[index];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    const targetTask = filteredTasks[targetIndex];

    try {
      // Échange les valeurs de display_order entre les deux éléments
      // S'ils valaient 0 (défaut), on prend les index globaux pour forcer l'ordre
      const currentOrder = currentTask.display_order || index;
      const targetOrder = targetTask.display_order || targetIndex;
      
      await reorderDailyTasks.mutateAsync([
        { id: currentTask.id, display_order: targetOrder },
        { id: targetTask.id, display_order: currentOrder }
      ]);
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    }
  };

  /** Trie toutes les tâches par heure limite (due_at) et persiste le nouvel ordre */
  const handleSortByTime = async () => {
    if (filteredTasks.length < 2) return;

    // Copie triée par due_at
    const sorted = [...filteredTasks].sort((a, b) => (a.due_at || "").localeCompare(b.due_at || ""));

    // Construire les mises à jour avec les nouveaux display_order séquentiels
    const updates = sorted.map((tk, idx) => ({
      id: tk.id,
      display_order: idx,
    }));

    try {
      await reorderDailyTasks.mutateAsync(updates);
      toast({ title: "✓", description: t("taskList.sortByTime") });
    } catch (err) {
      toast({ title: t("common.error"), description: getErrorMessage(err), variant: "destructive" });
    }
  };

  const getStatusFilterLabel = (key: StatusFilter): string => {
    if (key === "all") return t("common.all");
    return STATUS_MAP[key]?.label ?? key;
  };

  return (
    <>
      <Card id="section-tasks" className="shadow-card">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">{t("taskList.todayTasks")}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="sm" onClick={handleSortByTime} disabled={isReadOnly || filteredTasks.length < 2 || reorderDailyTasks.isPending} className="gap-1">
                    <ArrowUpDown className="h-4 w-4" />
                    <span className="text-xs">{t("taskList.btnReorder")}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("taskList.btnReorderTooltip")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="outline" onClick={() => navigate("/tasks")} className="gap-1" disabled={isReadOnly}>
                    <Settings2 className="h-4 w-4" />
                    <span className="text-xs">{t("taskList.btnManageTasks")}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("taskList.btnManageTasksTooltip")}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1" disabled={isReadOnly}>
                    <Plus className="h-4 w-4" />
                    <span className="text-xs">{t("taskList.newTask")}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("taskList.btnNewTaskTooltip")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Filters bar */}
          {tasks.length > 0 && (
            <div className="space-y-3">
              {/* Child filter */}
              {children.length > 1 && (
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                  <Select value={childFilter} onValueChange={setChildFilter}>
                    <SelectTrigger className="h-8 w-auto min-w-[140px] text-xs" aria-label={t("common.filterByChild")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("taskList.allChildren")}</SelectItem>
                      {children.map((child) => (
                        <SelectItem key={child.user_id} value={child.user_id}>
                          {child.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* Status filter chips */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <Filter className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                {STATUS_GROUPS.map(({ key }) => {
                  const count = statusCounts[key] || 0;
                  if (key !== "all" && count === 0) return null;
                  const isActive = statusFilter === key;
                  return (
                    <button
                      key={key}
                      onClick={() => setStatusFilter(key)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors border ${
                        isActive
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-muted/50 text-muted-foreground border-border hover:bg-muted"
                      }`}
                    >
                      {getStatusFilterLabel(key)}
                      <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full text-[10px] font-semibold ${
                        isActive ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted-foreground/10 text-muted-foreground"
                      }`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Task list */}
          {isLoading ? (
            <div className="flex justify-center py-4"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" /></div>
          ) : tasks.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground">
              <Clock className="h-8 w-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">{t("taskList.noTasks")}</p>
              <p className="text-xs">{t("taskList.noTasksHint")}</p>
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground">
              <Filter className="h-8 w-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">{t("taskList.noFilterResults")}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTasks.map((task, index) => {
                const status = STATUS_MAP[task.status] ?? STATUS_MAP.pending;
                const tmpl = task.task_template as any;
                const evidence = (task.evidence as any[]) ?? [];
                const bgColorClass = tmpl?.bg_color || "bg-card";

                return (
                  <div key={task.id} className={`flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg border ${bgColorClass}`}>
                    <div className="flex flex-col items-center gap-0 flex-shrink-0">
                      <Button variant="ghost" size="icon" className="h-8 w-8 sm:h-6 sm:w-6" aria-label={t("common.moveUp", { title: tmpl?.title ?? "" })} disabled={isReadOnly || index === 0 || reorderDailyTasks.isPending} onClick={() => handleMove(index, 'up')}>
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 sm:h-6 sm:w-6" aria-label={t("common.moveDown", { title: tmpl?.title ?? "" })} disabled={isReadOnly || index === filteredTasks.length - 1 || reorderDailyTasks.isPending} onClick={() => handleMove(index, 'down')}>
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                    
                    <div className="flex-1 min-w-0 w-full text-left">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm text-foreground break-words whitespace-normal">{tmpl?.title}</span>
                        {tmpl?.requires_photo && <Camera className="h-3 w-3 text-muted-foreground flex-shrink-0" />}
                      </div>
                      {childNameMap[task.assigned_to_user_id] && (
                        <p className="text-xs text-primary/70 classique:text-primary font-medium">{childNameMap[task.assigned_to_user_id]}</p>
                      )}
                      {tmpl?.description && <p className="text-xs text-muted-foreground break-words whitespace-normal mt-1 leading-tight">{tmpl.description}</p>}
                      <div className="flex items-center gap-2 mt-1">
                        <Badge variant={status.variant} className="text-xs">{status.label}</Badge>
                        <span className="text-xs text-muted-foreground">{tmpl?.is_obligatory ? t("createTask.obligatoryBadge") : `${tmpl?.points_reward} ${t("common.pts")}`}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0 w-full sm:w-auto sm:justify-end mt-2 sm:mt-0">
                      <TooltipProvider delayDuration={200}>
                        {evidence.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="outline" size="sm" className="h-8 gap-1" onClick={() => viewPhoto(evidence[0].storage_key)}>
                                <Eye className="h-4 w-4" />
                                <span className="text-xs">{t("taskList.btnViewPhoto")}</span>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("taskList.btnViewPhotoTooltip")}</TooltipContent>
                          </Tooltip>
                        )}
                        {task.status === "awaiting_validation" && !isReadOnly && (
                          <>
                            <Tooltip>
                              <TooltipTrigger asChild>
                              <Button variant="outline" size="sm" className="h-8 gap-1 border-success/40 text-success hover:bg-success/10 hover:text-success" onClick={() => handleValidate(task.id, true)}>
                                  <CheckCircle2 className="h-4 w-4" />
                                  <span className="text-xs">{t("taskList.btnApprove")}</span>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("taskList.btnApproveTooltip")}</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                              <Button variant="outline" size="sm" className="h-8 gap-1 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => handleValidate(task.id, false)}>
                                  <XCircle className="h-4 w-4" />
                                  <span className="text-xs">{t("taskList.btnReject")}</span>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("taskList.btnRejectTooltip")}</TooltipContent>
                            </Tooltip>
                          </>
                        )}
                        {task.status === "pending" && !isReadOnly && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => handleMarkNotDone(task.id)}
                              >
                                <AlertTriangle className="h-4 w-4" />
                                <span className="text-xs">{t("taskList.btnNotDone")}</span>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("taskList.btnNotDoneTooltip")}</TooltipContent>
                          </Tooltip>
                        )}
                        {["validated", "rejected", "awaiting_validation", "done", "late", "skipped", "not_done"].includes(task.status) && !isReadOnly && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 text-muted-foreground hover:text-primary"
                                onClick={() => handleReset(task.id)}
                              >
                                <RotateCcw className="h-4 w-4" />
                                <span className="text-xs">{t("taskList.btnReset")}</span>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("taskList.btnResetTooltip")}</TooltipContent>
                          </Tooltip>
                        )}
                      </TooltipProvider>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <CreateTaskDialog open={createOpen} onOpenChange={setCreateOpen} />
      <Dialog open={!!previewPhoto} onOpenChange={() => setPreviewPhoto(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{t("taskList.photoProof")}</DialogTitle></DialogHeader>
          {previewPhoto && <img src={previewPhoto} alt={t("taskList.photoProof")} className="w-full rounded-lg" />}
        </DialogContent>
      </Dialog>
    </>
  );
}
