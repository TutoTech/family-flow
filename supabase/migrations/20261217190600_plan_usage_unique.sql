-- Mises à niveau de plan à usage unique : un code d'activation ou un paiement ne profite qu'à un seul foyer.
-- Les Edge Functions redeem-activation-code et verify-payment passent par deux fonctions SECURITY DEFINER
-- réservées à service_role : PostgREST ne sait pas envelopper deux UPDATE dans une même transaction, alors qu'une
-- fonction s'exécute en une transaction unique avec verrouillage de ligne.
--
-- Type : expand (additif, rétrocompatible avec le code N-1 ; verrou SHARE bref sur families le temps de l'index).
-- Retour arrière : DROP FUNCTION IF EXISTS public.redeem_activation_code(text, uuid);
--   DROP FUNCTION IF EXISTS public.claim_stripe_payment(uuid, text);
--   DROP INDEX IF EXISTS public.idx_families_stripe_payment_id_unique;   (aucune perte de données)

-- 1. Précontrôle : l'index unique échouerait sur des doublons existants. On s'arrête proprement en les listant ;
-- aucun paiement n'est jamais réattribué automatiquement, la réconciliation est manuelle.
DO $$
DECLARE
  v_dups text;
BEGIN
  SELECT string_agg(stripe_payment_id || ' (' || cnt || ')', ', ' ORDER BY stripe_payment_id)
  INTO v_dups
  FROM (
    SELECT stripe_payment_id, count(*) AS cnt
    FROM public.families
    WHERE stripe_payment_id IS NOT NULL
    GROUP BY stripe_payment_id
    HAVING count(*) > 1
  ) d;

  IF v_dups IS NOT NULL THEN
    RAISE EXCEPTION 'duplicate_stripe_payment_id_detected: % — réconciliation manuelle requise avant création de l''index unique', v_dups;
  END IF;
END
$$;

-- 2. Un identifiant de paiement ne peut verrouiller qu'un seul foyer.
CREATE UNIQUE INDEX IF NOT EXISTS idx_families_stripe_payment_id_unique
  ON public.families (stripe_payment_id)
  WHERE stripe_payment_id IS NOT NULL;

-- 3. Rachat d'un code : marquage du code et mise à niveau du foyer dans la même transaction. Le UPDATE
-- conditionnel (is_used = false) pose un verrou de ligne : de deux appels concurrents, un seul obtient la ligne.
-- Si la mise à niveau du foyer échoue, l'exception annule aussi le marquage du code.
CREATE OR REPLACE FUNCTION public.redeem_activation_code(_code text, _user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_family_id uuid;
  v_plan text;
BEGIN
  SELECT family_id INTO v_family_id FROM public.profiles WHERE user_id = _user_id;
  IF v_family_id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_family');
  END IF;

  UPDATE public.activation_codes
  SET is_used = true, used_by_user_id = _user_id, used_at = now()
  WHERE code = _code AND is_used = false
  RETURNING plan INTO v_plan;

  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.activation_codes WHERE code = _code) THEN
      RETURN jsonb_build_object('status', 'code_already_used');
    END IF;
    RETURN jsonb_build_object('status', 'code_not_found');
  END IF;

  UPDATE public.families SET plan = COALESCE(v_plan, 'family') WHERE id = v_family_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'family_not_found';
  END IF;

  RETURN jsonb_build_object('status', 'ok', 'plan', COALESCE(v_plan, 'family'));
END;
$$;

-- 4. Validation d'un paiement Stripe : transition conditionnelle unique. Un foyer dont stripe_payment_id est
-- déjà fixé sur une autre valeur n'est pas modifié ; un identifiant détenu par un autre foyer lève 23505.
CREATE OR REPLACE FUNCTION public.claim_stripe_payment(_family_id uuid, _payment_intent_id text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF _payment_intent_id IS NULL OR btrim(_payment_intent_id) = '' THEN
    RAISE EXCEPTION 'invalid_payment_intent';
  END IF;

  UPDATE public.families
  SET plan = 'family', stripe_payment_id = _payment_intent_id
  WHERE id = _family_id
    AND (stripe_payment_id IS NULL OR stripe_payment_id = _payment_intent_id);

  IF FOUND THEN
    RETURN 'ok';
  END IF;

  IF EXISTS (SELECT 1 FROM public.families WHERE id = _family_id) THEN
    RETURN 'family_already_has_payment';
  END IF;
  RETURN 'family_not_found';
EXCEPTION
  WHEN unique_violation THEN
    RETURN 'payment_already_used';
END;
$$;

-- 5. Droits : service_role uniquement (liste blanche de supabase/tests/rls_activee.test.sql).
REVOKE ALL ON FUNCTION public.redeem_activation_code(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_activation_code(text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_stripe_payment(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stripe_payment(uuid, text) TO service_role;
