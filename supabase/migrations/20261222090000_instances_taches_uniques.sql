-- Tâches du jour : une seule instance par modèle et par jour, quelle que soit la concurrence (WORK-458).
-- private.generate_daily_task_instances_impl testait l'existence d'une instance (IF EXISTS) puis l'insérait, sans
-- contrainte d'unicité : des appels simultanés (tableau de bord du parent et de l'enfant, tâche quotidienne)
-- créaient des doublons, affichés deux fois et crédités deux fois.
--
-- Cette migration :
--   1. crée private.dedoublonner_instances_taches(), qui supprime les doublons existants en gardant, par couple
--      (task_template_id, scheduled_for_date), l'instance la plus avancée : validated > awaiting_validation > done
--      > rejected > not_done = skipped > late > pending, puis updated_at le plus récent, created_at le plus
--      ancien et id. Les photos de preuve des doublons sont rattachées à l'instance gardée ; les pénalités
--      restent en historique (ON DELETE SET NULL). Les soldes (child_stats) ne sont pas recalculés ;
--   2. dans un seul bloc DO (atomique quel que soit l'outil d'application) : verrouille task_instances en
--      écriture, dédoublonne, puis crée l'index unique idx_task_instances_template_date_unique ;
--   3. redéfinit l'implémentation à l'identique de 20261217190000_timezone_foyer.sql, avec en plus
--      ON CONFLICT (task_template_id, scheduled_for_date) DO NOTHING.
--
-- Type : expand avec nettoyage de données (ajout d'un index et d'une fonction ; doublons supprimés, ce que le
-- ticket autorise).
-- Compatibilité N-1 : oui. La signature RPC ne change pas, ni le front ni les Edge Functions ne sont modifiés.
-- Un retour arrière du code laisse la nouvelle fonction en base, que l'ancien code appelle à l'identique.
-- Durée et verrouillage : SHARE ROW EXCLUSIVE sur task_instances pendant le dédoublonnage et la création de
-- l'index ; les écritures attendent, pas les lectures. Quelques secondes au plus : la table est bornée par la
-- purge de l'historique. Pas de CREATE INDEX CONCURRENTLY, incompatible avec une migration transactionnelle.
-- Rejouable : la seconde application supprime 0 instance et ne recrée pas l'index.
-- Retour arrière : nouvelle migration
--   drop index if exists public.idx_task_instances_template_date_unique;
-- puis réapplication de la définition de 20261217190000_timezone_foyer.sql:47-120. Les doublons supprimés ne
-- sont pas restaurables (irréversible par construction).

-- 1. Dédoublonnage des instances existantes. SECURITY INVOKER : appelée par la migration seulement, aucun rôle
-- client ne peut l'exécuter.
CREATE OR REPLACE FUNCTION private.dedoublonner_instances_taches()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  _supprimees integer;
BEGIN
  -- Photos de preuve : rattachées à l'instance gardée, sinon la suppression les effacerait en cascade et
  -- laisserait l'objet orphelin dans le stockage.
  WITH classement AS (
    SELECT id,
      first_value(id) OVER w AS id_garde,
      row_number() OVER w AS rang
    FROM public.task_instances
    WINDOW w AS (
      PARTITION BY task_template_id, scheduled_for_date
      ORDER BY CASE status
                 WHEN 'validated' THEN 7 WHEN 'awaiting_validation' THEN 6 WHEN 'done' THEN 5
                 WHEN 'rejected' THEN 4 WHEN 'not_done' THEN 3 WHEN 'skipped' THEN 3
                 WHEN 'late' THEN 2 ELSE 1 END DESC,
               updated_at DESC, created_at ASC, id ASC
    )
  )
  UPDATE public.task_evidence_photos p
  SET task_instance_id = c.id_garde
  FROM classement c
  WHERE c.rang > 1 AND p.task_instance_id = c.id;

  -- Doublons : même classement, déterministe grâce au départage final par id. Les pénalités rattachées passent
  -- à task_instance_id NULL (ON DELETE SET NULL) ; le déclencheur de série recalcule la série.
  WITH classement AS (
    SELECT id,
      row_number() OVER w AS rang
    FROM public.task_instances
    WINDOW w AS (
      PARTITION BY task_template_id, scheduled_for_date
      ORDER BY CASE status
                 WHEN 'validated' THEN 7 WHEN 'awaiting_validation' THEN 6 WHEN 'done' THEN 5
                 WHEN 'rejected' THEN 4 WHEN 'not_done' THEN 3 WHEN 'skipped' THEN 3
                 WHEN 'late' THEN 2 ELSE 1 END DESC,
               updated_at DESC, created_at ASC, id ASC
    )
  )
  DELETE FROM public.task_instances t
  USING classement c
  WHERE c.rang > 1 AND t.id = c.id;

  GET DIAGNOSTICS _supprimees = ROW_COUNT;
  RAISE NOTICE 'dedoublonner_instances_taches : % instance(s) supprimée(s)', _supprimees;
  RETURN _supprimees;
END;
$$;

REVOKE ALL ON FUNCTION private.dedoublonner_instances_taches() FROM PUBLIC, anon, authenticated, service_role;

-- 2. Dédoublonnage puis index unique, sans fenêtre où un doublon pourrait se glisser : le verrou bloque les
-- écritures concurrentes (pas les lectures) jusqu'à la fin de la transaction.
DO $$
BEGIN
  LOCK TABLE public.task_instances IN SHARE ROW EXCLUSIVE MODE;
  PERFORM private.dedoublonner_instances_taches();
  CREATE UNIQUE INDEX IF NOT EXISTS idx_task_instances_template_date_unique
    ON public.task_instances (task_template_id, scheduled_for_date);
END;
$$;

-- 3. Génération quotidienne : définition de 20261217190000_timezone_foyer.sql:47-120, plus ON CONFLICT.
-- CREATE OR REPLACE conserve les droits (REVOKE FROM PUBLIC, anon ; GRANT EXECUTE TO authenticated, service_role).
CREATE OR REPLACE FUNCTION private.generate_daily_task_instances_impl(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _template RECORD;
  _tz text;
  _today date;
  _day_of_week int; -- 0=Sun, 6=Sat
  _is_weekday boolean;
  _is_weekend boolean;
  _should_create boolean;
BEGIN
  -- Fuseau du foyer (repli Europe/Paris si le foyer n'a pas de réglage), puis jour local.
  SELECT COALESCE(
    (SELECT fs.timezone FROM public.family_settings fs WHERE fs.family_id = _family_id),
    'Europe/Paris'
  ) INTO _tz;
  _today := (now() AT TIME ZONE _tz)::date;
  _day_of_week := EXTRACT(DOW FROM _today)::int;
  _is_weekday := _day_of_week BETWEEN 1 AND 5;
  _is_weekend := _day_of_week IN (0, 6);

  FOR _template IN
    SELECT * FROM public.task_templates
    WHERE family_id = _family_id AND is_active = true
      AND public.get_user_family_id(assigned_to_user_id) = _family_id
  LOOP
    -- Check if instance already exists for today
    IF EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE task_template_id = _template.id
        AND scheduled_for_date = _today
    ) THEN
      CONTINUE;
    END IF;

    -- Determine if we should create based on recurrence
    _should_create := false;
    CASE _template.recurrence_type
      WHEN 'daily' THEN _should_create := true;
      WHEN 'weekdays' THEN _should_create := _is_weekday;
      WHEN 'weekends' THEN _should_create := _is_weekend;
      WHEN 'weekly' THEN
        -- Check if today matches the configured day
        IF _template.recurrence_config IS NOT NULL AND _template.recurrence_config ? 'day_of_week' THEN
          _should_create := (_template.recurrence_config->>'day_of_week')::int = _day_of_week;
        ELSE
          _should_create := _day_of_week = 1; -- default Monday
        END IF;
      WHEN 'custom' THEN
        IF _template.recurrence_config IS NOT NULL AND _template.recurrence_config ? 'days' THEN
          _should_create := _day_of_week::text = ANY(
            SELECT jsonb_array_elements_text(_template.recurrence_config->'days')
          );
        END IF;
    END CASE;

    IF _should_create THEN
      -- L'heure limite est une heure murale du foyer : (date + heure) AT TIME ZONE donne l'instant UTC exact,
      -- été comme hiver (équivalent de make_timestamptz sur les mêmes composantes).
      INSERT INTO public.task_instances (
        task_template_id, family_id, assigned_to_user_id,
        scheduled_for_date, due_at, status
      ) VALUES (
        _template.id, _family_id, _template.assigned_to_user_id,
        _today, (_today + _template.due_time) AT TIME ZONE _tz, 'pending'
      )
      -- IF EXISTS ci-dessus n'est qu'un raccourci : deux transactions simultanées le franchissent toutes les deux.
      -- L'index unique idx_task_instances_template_date_unique tranche, et la perdante n'insère rien (WORK-458).
      ON CONFLICT (task_template_id, scheduled_for_date) DO NOTHING;
    END IF;
  END LOOP;
END;
$$;
