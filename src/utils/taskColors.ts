// Toute valeur non vide ajoutée ici doit aussi être autorisée dans public.update_child_task_color (dernière définition : migration 20261222200000), sinon la base la refuse.
export const TASK_COLORS = [
  { id: "default", value: "", name: "Défaut" },
  { id: "red", value: "bg-red-100 dark:bg-red-900/40", name: "Rouge" },
  { id: "orange", value: "bg-orange-100 dark:bg-orange-900/40", name: "Orange" },
  { id: "amber", value: "bg-amber-100 dark:bg-amber-900/40", name: "Jaune" },
  { id: "green", value: "bg-green-100 dark:bg-green-900/40", name: "Vert" },
  { id: "emerald", value: "bg-emerald-100 dark:bg-emerald-900/40", name: "Émeraude" },
  { id: "blue", value: "bg-blue-100 dark:bg-blue-900/40", name: "Bleu" },
  { id: "indigo", value: "bg-indigo-100 dark:bg-indigo-900/40", name: "Indigo" },
  { id: "purple", value: "bg-purple-100 dark:bg-purple-900/40", name: "Violet" },
  { id: "pink", value: "bg-pink-100 dark:bg-pink-900/40", name: "Rose" },
  { id: "slate", value: "bg-slate-100 dark:bg-slate-800", name: "Gris" },
];
