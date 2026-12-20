-- Purge planifiée des notifications lues et de l'historique d'activité (WORK-505).
--
-- Migration « expand » uniquement, compatible avec la version N-1 du code :
--   * ajoute family_settings.notifications_retention_days (défaut 30, bornes 7..90)
--     et family_settings.history_retention_days (défaut 365, bornes 90..730) ;
--   * protège public.trigger_update_streak() contre le recalcul destructeur de streak_days
--     uniquement lors de la purge serveur (GUC app.skip_streak_recalc + rôle non client) ;
--   * crée public.purge_expired_family_history() (SECURITY DEFINER, réservée à service_role) ;
--   * planifie son exécution quotidienne à 03h30 UTC via pg_cron.
--
-- Verrouillage : ADD COLUMN avec DEFAULT constant ne réécrit pas la table en PostgreSQL 15 ;
-- lock_timeout à 5 s évite de bloquer l'application en cas de contention.
-- Retour arrière : une migration ultérieure déplanifie purge-expired-family-history, supprime
-- public.purge_expired_family_history() et rétablit public.trigger_update_streak() de
-- 20260401200000_realtime_streaks.sql ; les deux colonnes peuvent rester sans impact N-1.

SET LOCAL lock_timeout = '5s';

-- 1. Colonnes de conservation et bornes CHECK sur family_settings.
ALTER TABLE public.family_settings
  ADD COLUMN IF NOT EXISTS notifications_retention_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS history_retention_days integer NOT NULL DEFAULT 365;

ALTER TABLE public.family_settings
  DROP CONSTRAINT IF EXISTS family_settings_notifications_retention_days_check,
  ADD CONSTRAINT family_settings_notifications_retention_days_check
    CHECK (notifications_retention_days BETWEEN 7 AND 90);

ALTER TABLE public.family_settings
  DROP CONSTRAINT IF EXISTS family_settings_history_retention_days_check,
  ADD CONSTRAINT family_settings_history_retention_days_check
    CHECK (history_retention_days BETWEEN 90 AND 730);

-- 2. Garde sur public.trigger_update_streak() (ADR-04) :
--    la purge supprime d'anciennes task_instances et penalties_log sans devoir tronquer
--    child_stats.streak_days. Contrairement à current_user (qui devient le propriétaire
--    dans une fonction SECURITY DEFINER), le GUC role conserve l'identité active de la
--    requête ('anon'/'authenticated' côté client vs 'service_role'/'none'/'postgres' côté
--    serveur et pg_cron). Un client ne peut donc pas contourner le recalcul normal.
CREATE OR REPLACE FUNCTION public.trigger_update_streak()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _child_id uuid;
BEGIN
  IF TG_OP = 'DELETE'
     AND current_setting('app.skip_streak_recalc', true) = 'on'
     AND COALESCE(current_setting('role', true), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'task_instances' THEN
    IF TG_OP = 'DELETE' THEN
      _child_id := OLD.assigned_to_user_id;
    ELSE
      _child_id := NEW.assigned_to_user_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'penalties_log' THEN
    IF TG_OP = 'DELETE' THEN
      _child_id := OLD.child_id;
    ELSE
      _child_id := NEW.child_id;
    END IF;
  END IF;

  IF _child_id IS NOT NULL THEN
    UPDATE public.child_stats
    SET streak_days = public.calculate_child_streak(_child_id)
    WHERE child_id = _child_id;
  END IF;

  RETURN NULL; -- AFTER trigger
END;
$$;

-- Fonction de déclencheur : jamais appelable directement par un rôle client.
REVOKE ALL ON FUNCTION public.trigger_update_streak() FROM PUBLIC, anon, authenticated;

-- 3. Fonction de purge sélective par foyer, atomique, préservant child_stats et child_badges.
CREATE OR REPLACE FUNCTION public.purge_expired_family_history()
RETURNS TABLE (
  notifications_deleted bigint,
  task_instances_deleted bigint,
  penalties_deleted bigint,
  adjustments_deleted bigint,
  redemptions_deleted bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM set_config('app.skip_streak_recalc', 'on', true);

  -- Notifications lues expirées ; les notifications non lues ne sont jamais purgées.
  -- LEFT JOIN sur profiles : les notifications orphelines historiques (FK NOT VALID sans
  -- profil associé) suivent aussi la rétention par défaut de 30 jours au lieu de rester indéfiniment.
  WITH expired_notifications AS (
    SELECT n.id
    FROM public.notifications n
    LEFT JOIN public.profiles p ON p.user_id = n.user_id
    LEFT JOIN public.family_settings fs ON fs.family_id = p.family_id
    WHERE n.is_read = true
      AND n.created_at < now() - make_interval(days => COALESCE(fs.notifications_retention_days, 30))
  )
  DELETE FROM public.notifications n
  USING expired_notifications e
  WHERE n.id = e.id;
  GET DIAGNOSTICS notifications_deleted = ROW_COUNT;

  -- Pénalités expirées (avant task_instances pour éviter des SET NULL inutiles sur des lignes expirées).
  WITH expired_penalties AS (
    SELECT pl.id
    FROM public.penalties_log pl
    LEFT JOIN public.family_settings fs ON fs.family_id = pl.family_id
    WHERE pl.created_at < now() - make_interval(days => COALESCE(fs.history_retention_days, 365))
  )
  DELETE FROM public.penalties_log pl
  USING expired_penalties e
  WHERE pl.id = e.id;
  GET DIAGNOSTICS penalties_deleted = ROW_COUNT;

  -- Instances de tâches expirées dans le fuseau du foyer ; les tâches portant encore une
  -- photo de preuve active sont épargnées pour ne pas créer d'objet Storage orphelin.
  WITH expired_tasks AS (
    SELECT ti.id
    FROM public.task_instances ti
    LEFT JOIN public.family_settings fs ON fs.family_id = ti.family_id
    WHERE ti.scheduled_for_date < (
      (now() AT TIME ZONE COALESCE(fs.timezone, 'Europe/Paris'))::date
      - COALESCE(fs.history_retention_days, 365)
    )
      AND NOT EXISTS (
        SELECT 1
        FROM public.task_evidence_photos tep
        WHERE tep.task_instance_id = ti.id
          AND tep.deleted_at IS NULL
      )
  )
  DELETE FROM public.task_instances ti
  USING expired_tasks e
  WHERE ti.id = e.id;
  GET DIAGNOSTICS task_instances_deleted = ROW_COUNT;

  -- Ajustements manuels expirés.
  WITH expired_adjustments AS (
    SELECT ma.id
    FROM public.manual_adjustments ma
    LEFT JOIN public.family_settings fs ON fs.family_id = ma.family_id
    WHERE ma.created_at < now() - make_interval(days => COALESCE(fs.history_retention_days, 365))
  )
  DELETE FROM public.manual_adjustments ma
  USING expired_adjustments e
  WHERE ma.id = e.id;
  GET DIAGNOSTICS adjustments_deleted = ROW_COUNT;

  -- Demandes de récompenses terminées (delivered ou rejected) expirées ;
  -- les demandes requested et approved restent conservées.
  WITH expired_redemptions AS (
    SELECT rr.id
    FROM public.reward_redemptions rr
    LEFT JOIN public.rewards r ON r.id = rr.reward_id
    LEFT JOIN public.family_settings fs ON fs.family_id = r.family_id
    WHERE rr.status IN ('delivered', 'rejected')
      AND rr.updated_at < now() - make_interval(days => COALESCE(fs.history_retention_days, 365))
  )
  DELETE FROM public.reward_redemptions rr
  USING expired_redemptions e
  WHERE rr.id = e.id;
  GET DIAGNOSTICS redemptions_deleted = ROW_COUNT;

  PERFORM set_config('app.skip_streak_recalc', 'off', true);
  RETURN NEXT;
EXCEPTION
  WHEN OTHERS THEN
    PERFORM set_config('app.skip_streak_recalc', 'off', true);
    RAISE;
END;
$$;

-- Exécution réservée à service_role (et pg_cron en tant que superutilisateur).
REVOKE ALL ON FUNCTION public.purge_expired_family_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_family_history() TO service_role;

-- 4. Planification quotidienne pg_cron à 03h30 UTC (idempotente).
SELECT cron.unschedule(jobid) FROM cron.job
WHERE jobname = 'purge-expired-family-history';

SELECT cron.schedule(
  'purge-expired-family-history',
  '30 3 * * *',
  $cron$SELECT public.purge_expired_family_history()$cron$
);
