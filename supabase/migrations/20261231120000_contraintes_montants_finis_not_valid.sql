-- Bloque les nouvelles valeurs non finies sans réparer les données historiques : les contraintes restent
-- NOT VALID jusqu'au précontrôle et à la validation de 20261231121000. Les montants historiques négatifs
-- restent légitimes ; seule leur propagation dans un calcul de pénalité est neutralisée par les gardes.
-- Expand, compatible N-1 : ajout de contraintes et remplacement de fonctions, aucun DML ni désindexation.
-- Verrous courts à l'ajout des contraintes ; retour arrière par nouvelle migration restaurant les fonctions
-- de 20261222170000 et 20261217150000 puis retirant les quatre contraintes.

set lock_timeout = '5s';

ALTER TABLE public.penalties_log DROP CONSTRAINT IF EXISTS penalties_log_wallet_amount_fini;
ALTER TABLE public.penalties_log
  ADD CONSTRAINT penalties_log_wallet_amount_fini
  CHECK (wallet_amount IS NULL OR wallet_amount NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)) NOT VALID;

ALTER TABLE public.house_rules DROP CONSTRAINT IF EXISTS house_rules_wallet_penalty_fini;
ALTER TABLE public.house_rules
  ADD CONSTRAINT house_rules_wallet_penalty_fini
  CHECK (wallet_penalty NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
    AND wallet_penalty >= 0) NOT VALID;

ALTER TABLE public.family_settings DROP CONSTRAINT IF EXISTS family_settings_points_to_money_rate_fini;
ALTER TABLE public.family_settings
  ADD CONSTRAINT family_settings_points_to_money_rate_fini
  CHECK (points_to_money_rate NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
    AND points_to_money_rate >= 0) NOT VALID;

ALTER TABLE public.manual_adjustments DROP CONSTRAINT IF EXISTS manual_adjustments_wallet_amount_fini;
ALTER TABLE public.manual_adjustments
  ADD CONSTRAINT manual_adjustments_wallet_amount_fini
  CHECK (wallet_amount IS NULL OR wallet_amount NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)) NOT VALID;

-- Copie de la définition de 20261222170000, avec neutralisation des valeurs héritées impossibles à utiliser.
-- PostgreSQL ne fournit isfinite() que pour date/interval/double precision, pas pour numeric : l'exclusion
-- explicite des trois valeurs spéciales conserve exactement le domaine fini sans conversion en double precision.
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

  -- Un montant absent, non fini ou négatif ne crédite jamais l'enfant et ne contamine pas son solde.
  _points_penalty := GREATEST(COALESCE(_points_penalty, 0), 0);
  _wallet_penalty := CASE
    WHEN _wallet_penalty IS NULL
      OR _wallet_penalty IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN 0
    ELSE GREATEST(_wallet_penalty, 0)
  END;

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

-- Copie de la définition de 20261217150000 : le repli nominal de 0,10 protège aussi les anciennes lignes
-- de configuration pendant la phase NOT VALID. Aucun autre comportement de validation n'est modifié.
CREATE OR REPLACE FUNCTION public.handle_task_validated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _points integer;
  _rate numeric;
  _family_id uuid;
  _is_obligatory boolean;
  _template_family_id uuid;
BEGIN
  IF NEW.status = 'validated' AND OLD.status != 'validated' THEN
    IF public.get_user_family_id(NEW.assigned_to_user_id) IS DISTINCT FROM NEW.family_id THEN
      RAISE EXCEPTION 'cross_family_task_forbidden' USING ERRCODE = '42501';
    END IF;

    SELECT points_reward, is_obligatory, family_id
    INTO _points, _is_obligatory, _template_family_id
    FROM public.task_templates
    WHERE id = NEW.task_template_id;

    IF NOT FOUND OR _template_family_id IS DISTINCT FROM NEW.family_id THEN
      RAISE EXCEPTION 'cross_family_task_template_forbidden' USING ERRCODE = '42501';
    END IF;

    IF _is_obligatory = true THEN
      RETURN NEW;
    END IF;

    _family_id := NEW.family_id;

    SELECT CASE
      WHEN points_to_money_rate IS NULL
        OR points_to_money_rate IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN 0.10
      ELSE points_to_money_rate
    END INTO _rate
    FROM public.family_settings
    WHERE family_id = _family_id;

    UPDATE public.child_stats
    SET current_points = current_points + COALESCE(_points, 0),
        total_points_earned = total_points_earned + COALESCE(_points, 0),
        wallet_balance = wallet_balance + (COALESCE(_points, 0) * COALESCE(_rate, 0.10)),
        updated_at = now()
    WHERE child_id = NEW.assigned_to_user_id;
  END IF;
  RETURN NEW;
END;
$$;
