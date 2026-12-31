-- Contract après nettoyage manuel explicite : aucune valeur existante n'est modifiée ou rejetée silencieusement.
-- Chaque contrôle est en lecture seule ; une ligne violente fait échouer cette seule migration avant tout VALIDATE.
-- La phase NOT VALID déjà appliquée continue alors de protéger les nouvelles écritures.

set lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.penalties_log
    WHERE wallet_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) THEN
    RAISE EXCEPTION 'données non finies dans penalties_log.wallet_amount : nettoyage manuel requis';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.house_rules
    WHERE wallet_penalty IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR wallet_penalty < 0
  ) THEN
    RAISE EXCEPTION 'données non finies dans house_rules.wallet_penalty : nettoyage manuel requis';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.family_settings
    WHERE points_to_money_rate IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR points_to_money_rate < 0
  ) THEN
    RAISE EXCEPTION 'données non finies dans family_settings.points_to_money_rate : nettoyage manuel requis';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.manual_adjustments
    WHERE wallet_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) THEN
    RAISE EXCEPTION 'données non finies dans manual_adjustments.wallet_amount : nettoyage manuel requis';
  END IF;
END;
$$;

ALTER TABLE public.penalties_log VALIDATE CONSTRAINT penalties_log_wallet_amount_fini;
ALTER TABLE public.house_rules VALIDATE CONSTRAINT house_rules_wallet_penalty_fini;
ALTER TABLE public.family_settings VALIDATE CONSTRAINT family_settings_points_to_money_rate_fini;
ALTER TABLE public.manual_adjustments VALIDATE CONSTRAINT manual_adjustments_wallet_amount_fini;
