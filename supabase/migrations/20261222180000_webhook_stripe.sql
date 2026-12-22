-- Webhook Stripe : le plan Famille est activé et révoqué côté serveur à partir des événements signés reçus par
-- l'Edge Function stripe-webhook, et non plus seulement au retour du navigateur sur /payment-success.
-- Chaque événement est traité une seule fois (journal public.stripe_events, clé = identifiant d'événement Stripe),
-- dans la même transaction que l'écriture du plan. Un paiement remboursé ne peut plus jamais réactiver un foyer.
--
-- Type : expand (une table, une fonction ajoutées ; claim_stripe_payment remplacée à signature identique).
-- Compatibilité N-1 : l'ancien verify-payment n'obtient le nouveau résultat 'payment_refunded' que si une ligne
--   'revoquer' existe dans le journal, ce qui suppose le nouveau webhook déployé. Journal vide = comportement inchangé.
-- Verrouillage : création d'une table et d'un index vides, remplacement de fonctions : instantané.
-- Retour arrière :
--   DROP FUNCTION IF EXISTS public.traiter_evenement_stripe(text, text, text, text, uuid);
--   puis rejouer la définition de claim_stripe_payment de 20261217190600_plan_usage_unique.sql.
--   Ne pas supprimer public.stripe_events : on perdrait les marques de remboursement, et un paiement remboursé
--   redeviendrait réclamable par verify-payment.

-- 1. Journal des événements Stripe qui agissent sur un plan. Aucune donnée personnelle (ni e-mail, ni id utilisateur).
-- RLS activée et aucune politique : seuls service_role et les fonctions SECURITY DEFINER y accèdent.
CREATE TABLE IF NOT EXISTS public.stripe_events (
  event_id text PRIMARY KEY CHECK (btrim(event_id) <> ''),
  event_type text NOT NULL,
  action text NOT NULL CHECK (action IN ('activer', 'revoquer')),
  payment_intent_id text NOT NULL CHECK (btrim(payment_intent_id) <> ''),
  resultat text,
  recu_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stripe_events_paiement ON public.stripe_events (payment_intent_id, action);
ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_events FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.stripe_events IS
  'Journal des événements Stripe traités par stripe-webhook. RLS sans politique : accès réservé à service_role '
  'et aux fonctions SECURITY DEFINER. Ne pas supprimer : les lignes revoquer bloquent la réutilisation d''un paiement remboursé.';

-- 2. Validation d'un paiement (verify-payment et webhook) : corps de 20261217190600_plan_usage_unique.sql, plus le
-- verrou par paiement (sérialise paiement et remboursement concurrents) et le refus d'un paiement remboursé.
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

  PERFORM pg_advisory_xact_lock(hashtextextended('stripe:' || _payment_intent_id, 0));
  IF EXISTS (SELECT 1 FROM public.stripe_events
             WHERE payment_intent_id = _payment_intent_id AND action = 'revoquer') THEN
    RETURN 'payment_refunded';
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

-- 3. Traitement d'un événement déjà vérifié (signature) et interprété par l'Edge Function. Toute exception annule
-- la transaction, ligne du journal comprise : Stripe renverra l'événement.
CREATE OR REPLACE FUNCTION public.traiter_evenement_stripe(
  _event_id text,
  _event_type text,
  _action text,
  _payment_intent_id text,
  _user_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_family_id uuid;
  v_resultat text;
BEGIN
  IF _event_id IS NULL OR btrim(_event_id) = ''
     OR _payment_intent_id IS NULL OR btrim(_payment_intent_id) = ''
     OR _action IS NULL OR _action NOT IN ('activer', 'revoquer')
     OR (_action = 'activer' AND _user_id IS NULL) THEN
    RAISE EXCEPTION 'invalid_stripe_event';
  END IF;

  -- Même verrou que claim_stripe_payment (réentrant dans la transaction) : un remboursement et un paiement du
  -- même payment_intent ne s'entrecroisent pas, quel que soit leur ordre d'arrivée.
  PERFORM pg_advisory_xact_lock(hashtextextended('stripe:' || _payment_intent_id, 0));

  INSERT INTO public.stripe_events (event_id, event_type, action, payment_intent_id)
  VALUES (_event_id, COALESCE(_event_type, ''), _action, _payment_intent_id)
  ON CONFLICT (event_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  IF _action = 'activer' THEN
    SELECT family_id INTO v_family_id FROM public.profiles WHERE user_id = _user_id;
    IF v_family_id IS NULL THEN
      v_resultat := 'no_family';
    ELSIF NOT public.has_role(_user_id, 'parent') THEN
      v_resultat := 'not_parent';
    ELSE
      v_resultat := public.claim_stripe_payment(v_family_id, _payment_intent_id);
    END IF;
  ELSE
    -- stripe_payment_id remis à NULL pour qu'un nouvel achat du foyer reste possible ; la réutilisation du paiement
    -- remboursé reste bloquée par la ligne 'revoquer' du journal (voir claim_stripe_payment).
    UPDATE public.families SET plan = 'free', stripe_payment_id = NULL
    WHERE stripe_payment_id = _payment_intent_id;
    v_resultat := CASE WHEN FOUND THEN 'revoked' ELSE 'no_family_for_payment' END;
  END IF;

  UPDATE public.stripe_events SET resultat = v_resultat WHERE event_id = _event_id;
  RETURN v_resultat;
END;
$$;

-- 4. Droits : service_role uniquement (CREATE OR REPLACE conserve les droits ; on les réaffirme quand même).
REVOKE ALL ON FUNCTION public.claim_stripe_payment(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stripe_payment(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.traiter_evenement_stripe(text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.traiter_evenement_stripe(text, text, text, text, uuid) TO service_role;
