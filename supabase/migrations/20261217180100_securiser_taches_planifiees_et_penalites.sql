-- Tâches planifiées : pénalités de retard idempotentes, déduction atomique en base et planification versionnée.
--
-- Avant : daily-task-reset cherchait une pénalité existante sur la journée d'hier alors qu'il l'insérait
-- aujourd'hui (la recherche ne retrouvait jamais rien), puis déduisait points et tirelire par lecture puis
-- écriture depuis la fonction. Les deux tâches n'étaient pas planifiées par une migration.
--
-- Après : une pénalité automatique est rattachée à son instance de tâche (index unique partiel) et la
-- déduction se fait dans le déclencheur existant. Migration « expand » : la colonne est nullable et la
-- version précédente du code (pénalités saisies à la main, sans task_instance_id) fonctionne à l'identique.

ALTER TABLE public.penalties_log
  ADD COLUMN IF NOT EXISTS task_instance_id uuid REFERENCES public.task_instances(id) ON DELETE SET NULL;

-- Partiel : les pénalités manuelles (task_instance_id NULL) restent illimitées.
CREATE UNIQUE INDEX IF NOT EXISTS idx_penalties_log_task_instance_id_unique
  ON public.penalties_log (task_instance_id)
  WHERE task_instance_id IS NOT NULL;

-- Même corps que 20261217150000, plus la déduction des pénalités automatiques. Les pénalités sans règle
-- et sans instance (saisie manuelle de l'application) ne sont pas déduites ici : l'application les déduit
-- elle-même, les compter ici ferait une double déduction pendant le déploiement.
CREATE OR REPLACE FUNCTION public.handle_penalty_logged()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _points_penalty integer;
  _wallet_penalty numeric;
  _rule_family_id uuid;
BEGIN
  IF public.get_user_family_id(NEW.child_id) IS DISTINCT FROM NEW.family_id THEN
    RAISE EXCEPTION 'cross_family_penalty_forbidden' USING ERRCODE = '42501';
  END IF;

  IF NEW.rule_id IS NOT NULL THEN
    SELECT points_penalty, wallet_penalty, family_id
    INTO _points_penalty, _wallet_penalty, _rule_family_id
    FROM public.house_rules
    WHERE id = NEW.rule_id;

    IF NOT FOUND OR _rule_family_id IS DISTINCT FROM NEW.family_id THEN
      RAISE EXCEPTION 'cross_family_rule_forbidden' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.task_instance_id IS NOT NULL THEN
    -- Défense en profondeur (la politique d'insertion refuse déjà cette colonne aux clients) : l'instance
    -- doit être celle de l'enfant et du foyer de la ligne, comme la règle ci-dessus.
    IF NOT EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE id = NEW.task_instance_id
        AND family_id = NEW.family_id
        AND assigned_to_user_id = NEW.child_id
    ) THEN
      RAISE EXCEPTION 'task_instance_mismatch' USING ERRCODE = '42501';
    END IF;

    _points_penalty := GREATEST(COALESCE(NEW.points_amount, 0), 0);
    _wallet_penalty := GREATEST(COALESCE(NEW.wallet_amount, 0), 0);
  END IF;

  UPDATE public.child_stats
  SET current_points = GREATEST(current_points - COALESCE(_points_penalty, 0), 0),
      wallet_balance = GREATEST(wallet_balance - COALESCE(_wallet_penalty, 0), 0),
      daily_penalties = daily_penalties + 1,
      updated_at = now()
  WHERE child_id = NEW.child_id;

  RETURN NEW;
END;
$$;

-- Seule la RPC (qui contourne la RLS) renseigne task_instance_id : la version précédente de l'application ne
-- l'envoie jamais. Sans cette condition, un parent pourrait viser par PostgREST l'instance d'un autre foyer,
-- la verrouiller par l'index unique (sa pénalité ne serait jamais appliquée) et, selon l'erreur reçue,
-- savoir si un identifiant existe ailleurs. Le refus par la politique précède le contrôle de clé étrangère.
ALTER POLICY "Parents can log penalties" ON public.penalties_log
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND task_instance_id IS NULL
  AND (
    rule_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.house_rules hr
      WHERE hr.id = penalties_log.rule_id
        AND hr.family_id = public.get_user_family_id(auth.uid())
    )
  )
);

-- Point d'entrée de daily-task-reset. PostgREST ne sait pas cibler un index unique partiel avec upsert :
-- l'INSERT ... ON CONFLICT se fait donc ici. Renvoie true si la pénalité vient d'être créée, false si
-- l'instance avait déjà été pénalisée (le déclencheur ne s'exécute alors pas : aucune seconde déduction).
CREATE OR REPLACE FUNCTION public.enregistrer_penalite_retard(
  _task_instance_id uuid,
  _child_id uuid,
  _family_id uuid,
  _logged_by_parent_id uuid,
  _points_amount integer,
  _wallet_amount numeric,
  _custom_title text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF _task_instance_id IS NULL THEN
    RAISE EXCEPTION 'task_instance_id_required' USING ERRCODE = '22004';
  END IF;

  -- L'instance doit appartenir à l'enfant et au foyer passés : sans ce contrôle, un appel pourrait
  -- rattacher (et donc verrouiller par l'index unique) la pénalité d'une instance qui n'est pas la sienne.
  IF NOT EXISTS (
    SELECT 1 FROM public.task_instances
    WHERE id = _task_instance_id
      AND family_id = _family_id
      AND assigned_to_user_id = _child_id
  ) THEN
    RAISE EXCEPTION 'task_instance_mismatch' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.penalties_log (
    task_instance_id, child_id, family_id, logged_by_parent_id, points_amount, wallet_amount, custom_title
  )
  VALUES (
    _task_instance_id, _child_id, _family_id, _logged_by_parent_id, _points_amount, _wallet_amount, _custom_title
  )
  ON CONFLICT (task_instance_id) WHERE task_instance_id IS NOT NULL DO NOTHING;

  RETURN FOUND;
END;
$$;

-- Réservée à l'Edge Function (clé service_role) : jamais appelable par un client.
REVOKE ALL ON FUNCTION public.enregistrer_penalite_retard(uuid, uuid, uuid, uuid, integer, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enregistrer_penalite_retard(uuid, uuid, uuid, uuid, integer, numeric, text)
  TO service_role;

-- Planification des deux tâches par private.invoke_edge_function() (clé service_role lue dans Vault, voir
-- 20261213120000). On retire d'abord toute tâche du même nom, quel que soit son créateur ; l'ancienne
-- « daily-task-generation » appelait generate_daily_task_instances seule : daily-task-reset la remplace
-- (il génère les instances du jour, applique les pénalités, met à jour les séries).
SELECT cron.unschedule(jobid) FROM cron.job
WHERE jobname IN ('daily-task-reset', 'daily-task-generation', 'task-reminders');

SELECT cron.schedule(
  'daily-task-reset',
  '0 5 * * *',
  $cron$SELECT private.invoke_edge_function('daily-task-reset')$cron$
);

SELECT cron.schedule(
  'task-reminders',
  '*/15 * * * *',
  $cron$SELECT private.invoke_edge_function('task-reminders')$cron$
);
