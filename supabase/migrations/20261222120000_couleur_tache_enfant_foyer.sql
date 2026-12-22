-- WORK-459 : couleur de tâche choisie par l'enfant.
-- La version publiée de update_child_task_color (20260314050000_task_colors.sql) lit la table family_members, qui
-- n'existe dans aucune migration : tout appel échouait. Elle était aussi SECURITY DEFINER sans search_path figé.
-- Nouvelle version, même signature (aucun changement côté client) :
--  * ADR-1 : tout membre authentifié du foyer du modèle peut changer child_bg_color (l'incarnation d'un enfant par le
--    parent après PIN garde la session du parent, il faut donc l'autoriser aussi) ;
--  * ADR-2 : liste fermée des couleurs proposées par l'interface (src/utils/taskColors.ts), '' ou NULL = couleur par
--    défaut. Toute couleur ajoutée à l'interface doit aussi l'être ici ;
--  * appartenance via get_user_family_id(auth.uid()), search_path figé.
-- Migration de type expand : remplacement du corps de la fonction, ni table ni donnée touchées.
CREATE OR REPLACE FUNCTION public.update_child_task_color(p_task_template_id uuid, p_color text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_color text := NULLIF(p_color, '');
BEGIN
  -- Validation d'entrée d'abord : elle ne lit aucune donnée, donc ne révèle rien sur les modèles.
  IF v_color IS NOT NULL AND v_color NOT IN (
    'bg-red-100 dark:bg-red-900/40',
    'bg-orange-100 dark:bg-orange-900/40',
    'bg-amber-100 dark:bg-amber-900/40',
    'bg-green-100 dark:bg-green-900/40',
    'bg-emerald-100 dark:bg-emerald-900/40',
    'bg-blue-100 dark:bg-blue-900/40',
    'bg-indigo-100 dark:bg-indigo-900/40',
    'bg-purple-100 dark:bg-purple-900/40',
    'bg-pink-100 dark:bg-pink-900/40',
    'bg-slate-100 dark:bg-slate-800'
  ) THEN
    RAISE EXCEPTION 'invalid_color' USING ERRCODE = '22023';
  END IF;

  -- Contrôle d'appartenance et écriture en une seule instruction : pas de fenêtre entre vérification et mise à jour.
  -- Modèle inexistant, autre foyer, appelant sans foyer ou sans session : même refus, sans révéler l'existence du modèle.
  UPDATE public.task_templates
     SET child_bg_color = v_color
   WHERE id = p_task_template_id
     AND family_id = public.get_user_family_id(auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.update_child_task_color(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_child_task_color(uuid, text) TO authenticated, service_role;
