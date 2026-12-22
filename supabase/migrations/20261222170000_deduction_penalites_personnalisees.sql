-- WORK-461 : toute pénalité, par règle ou personnalisée, est déduite par la base dans la transaction de son
-- insertion ; « Pas fait » devient une seule RPC atomique et idempotente par instance de tâche.
--
-- Avant : handle_penalty_logged ne déduisait que les pénalités par règle ou rattachées à une instance. Pour une
-- pénalité personnalisée, l'application lisait puis réécrivait child_stats : déduction perdue si l'onglet se
-- fermait, écrasement en cas d'écriture concurrente, idempotence approximative (même titre dans la minute).
--
-- Type : expand. Une fonction remplacée, une politique retirée, une fonction ajoutée ; aucun DML, aucune donnée
-- existante modifiée (le déclencheur ne s'exécute qu'à l'INSERT : les pénalités historiques ne sont pas re-déduites).
-- Compatibilité N-1 : l'ancien client insère la pénalité (désormais déduite ici) puis réécrit child_stats ; sans
-- la politique « Parents can update child stats », cette réécriture touche 0 ligne sans erreur : une seule déduction.
-- Verrouillage : négligeable (remplacement de fonctions, retrait d'une politique ; aucune réécriture de table).
-- Retour arrière :
--   1. DROP FUNCTION public.marquer_tache_non_faite(uuid);
--   2. CREATE POLICY "Parents can update child stats" ON public.child_stats FOR UPDATE USING (public.has_role(auth.uid(),
--      'parent') AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())); (20260308043251)
--   3. restaurer le corps de handle_penalty_logged de 20261217180100_securiser_taches_planifiees_et_penalites.sql.

-- 1. Déduction de toute pénalité. Mêmes gardes, dans le même ordre, que la version de 20261217180100.
CREATE OR REPLACE FUNCTION public.handle_penalty_logged()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _points_penalty integer;
  _wallet_penalty numeric;
  _rule_points integer;
  _rule_wallet numeric;
  _rule_family_id uuid;
BEGIN
  IF public.get_user_family_id(NEW.child_id) IS DISTINCT FROM NEW.family_id THEN
    RAISE EXCEPTION 'cross_family_penalty_forbidden' USING ERRCODE = '42501';
  END IF;

  IF NEW.rule_id IS NOT NULL THEN
    SELECT points_penalty, wallet_penalty, family_id
    INTO _rule_points, _rule_wallet, _rule_family_id
    FROM public.house_rules
    WHERE id = NEW.rule_id;

    IF NOT FOUND OR _rule_family_id IS DISTINCT FROM NEW.family_id THEN
      RAISE EXCEPTION 'cross_family_rule_forbidden' USING ERRCODE = '42501';
    END IF;

    -- Un montant explicite prime sur celui de la règle.
    _points_penalty := COALESCE(NEW.points_amount, _rule_points);
    _wallet_penalty := COALESCE(NEW.wallet_amount, _rule_wallet);
  ELSE
    IF NEW.task_instance_id IS NOT NULL THEN
      -- Défense en profondeur (la politique d'insertion refuse déjà cette colonne aux clients) : l'instance
      -- doit être celle de l'enfant et du foyer de la ligne.
      IF NOT EXISTS (
        SELECT 1 FROM public.task_instances
        WHERE id = NEW.task_instance_id
          AND family_id = NEW.family_id
          AND assigned_to_user_id = NEW.child_id
      ) THEN
        RAISE EXCEPTION 'task_instance_mismatch' USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Pénalité personnalisée, rattachée ou non à une instance : c'est le correctif de WORK-461.
    _points_penalty := NEW.points_amount;
    _wallet_penalty := NEW.wallet_amount;
  END IF;

  -- Un montant absent ou négatif ne crédite jamais l'enfant.
  _points_penalty := GREATEST(COALESCE(_points_penalty, 0), 0);
  _wallet_penalty := GREATEST(COALESCE(_wallet_penalty, 0), 0);

  -- Une seule instruction sous verrou de ligne : pas de lecture puis écriture, donc pas d'écrasement concurrent.
  UPDATE public.child_stats
  SET current_points = GREATEST(current_points - _points_penalty, 0),
      wallet_balance = GREATEST(wallet_balance - _wallet_penalty, 0),
      daily_penalties = daily_penalties + 1,
      updated_at = now()
  WHERE child_id = NEW.child_id;

  RETURN NEW;
END;
$$;

-- 2. Plus aucune écriture directe de child_stats par un parent. Compatibilité N-1 : l'ancien client réécrivait les
-- soldes après sa pénalité ; il déduirait deux fois avec le déclencheur ci-dessus. Durcissement : un parent ne
-- peut plus fixer arbitrairement les points. Aucun code client ni Edge Function n'en dépend ; les fonctions
-- SECURITY DEFINER (déclencheurs, RPC) ne sont pas soumises à la RLS de cette table.
DROP POLICY IF EXISTS "Parents can update child stats" ON public.child_stats;

-- 3. « Pas fait » : statut et pénalité dans une seule transaction, montant calculé côté serveur, une pénalité
-- par instance (index unique partiel idx_penalties_log_task_instance_id_unique). Renvoie true si la pénalité vient
-- d'être créée (et déduite par le déclencheur), false si l'instance était déjà pénalisée.
CREATE OR REPLACE FUNCTION public.marquer_tache_non_faite(_task_instance_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _inst record;
  _tpl record;
  _points integer;
  _rate numeric;
  _wallet numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'parent') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Instance du foyer de l'appelant uniquement, verrouillée contre un double clic ou un second parent.
  -- Même erreur qu'une instance inexistante : aucun oracle sur les identifiants des autres foyers.
  SELECT id, family_id, assigned_to_user_id, status, task_template_id
  INTO _inst
  FROM public.task_instances
  WHERE id = _task_instance_id
    AND family_id = public.get_user_family_id(auth.uid())
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Rejeu (double clic, second parent) : rien à faire.
  IF _inst.status = 'not_done' THEN
    RETURN false;
  END IF;

  IF _inst.status <> 'pending' THEN
    RAISE EXCEPTION 'task_not_pending' USING ERRCODE = '55000';
  END IF;

  IF _inst.assigned_to_user_id IS NULL THEN
    RAISE EXCEPTION 'task_unassigned' USING ERRCODE = '55000';
  END IF;

  -- Même règle que l'ancien client : pénalité de retard si elle est activée, sinon les points de la tâche (au
  -- moins 1), pour que « Pas fait » ait toujours un effet.
  SELECT title, points_reward, overdue_penalty_enabled, overdue_penalty_points
  INTO _tpl
  FROM public.task_templates
  WHERE id = _inst.task_template_id;

  _points := CASE
    WHEN COALESCE(_tpl.overdue_penalty_enabled, false) AND COALESCE(_tpl.overdue_penalty_points, 0) > 0
      THEN _tpl.overdue_penalty_points
    ELSE GREATEST(1, COALESCE(_tpl.points_reward, 1))
  END;

  SELECT points_to_money_rate INTO _rate FROM public.family_settings WHERE family_id = _inst.family_id;
  _wallet := round(_points * COALESCE(_rate, 0.1), 2);

  -- La garde aa_guard_task_instances_update laisse passer le propriétaire de la fonction.
  UPDATE public.task_instances
  SET status = 'not_done',
      completed_at = now()
  WHERE id = _inst.id;

  -- Toute exception du déclencheur (foyer incohérent…) annule aussi le changement de statut ci-dessus.
  INSERT INTO public.penalties_log (
    task_instance_id, child_id, family_id, logged_by_parent_id, points_amount, wallet_amount, custom_title
  )
  VALUES (
    _inst.id, _inst.assigned_to_user_id, _inst.family_id, auth.uid(), _points, _wallet, _tpl.title
  )
  ON CONFLICT (task_instance_id) WHERE task_instance_id IS NOT NULL DO NOTHING;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.marquer_tache_non_faite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marquer_tache_non_faite(uuid) TO authenticated, service_role;
