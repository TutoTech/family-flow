-- WORK-460 : une demande de récompense ne peut être approuvée que si le solde de points de l'enfant couvre son coût.
-- La version publiée de handle_redemption_approved (20261217150000_coherence_foyer_ecritures_enfant.sql) débitait
-- sans condition : approuver une récompense à 500 points pour un enfant à 10 points laissait un solde de -490.
-- Nouvelle version, même signature et même déclencheur AFTER UPDATE (aucun changement côté client) :
--  * la garde inter-foyers cross_family_redemption_forbidden est conservée et évaluée avant le solde ;
--  * la vérification et le débit se font dans une seule instruction (UPDATE … WHERE current_points >= _cost) ;
--    si aucune ligne n'est débitée, l'exception insufficient_points (P0001) annule toute l'instruction et la demande
--    reste « requested » ;
--  * une récompense sans coût positif (0 ou négatif) ne débite ni ne crédite rien.
-- Migration de type expand : remplacement du corps de la fonction, ni table, ni politique, ni donnée touchées.
-- Compatible N-1 : l'ancien front fait le même UPDATE et affiche l'erreur générique en cas de refus.
-- Durée : instantanée, aucun verrou de table. Retour arrière : nouvelle migration qui rétablit le corps de
-- 20261217150000_coherence_foyer_ecritures_enfant.sql (CREATE OR REPLACE, idempotent).
CREATE OR REPLACE FUNCTION public.handle_redemption_approved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _cost integer;
  _reward_family_id uuid;
BEGIN
  IF NEW.status = 'approved' AND OLD.status = 'requested' THEN
    SELECT cost_points, family_id INTO _cost, _reward_family_id
    FROM public.rewards
    WHERE id = NEW.reward_id;

    -- Garde inter-foyers conservée telle quelle et évaluée AVANT le solde
    -- (supabase/tests/ecritures_inter_foyers.test.sql attend cette erreur-là).
    IF NOT FOUND OR _reward_family_id IS NULL
       OR public.get_user_family_id(NEW.child_id) IS DISTINCT FROM _reward_family_id THEN
      RAISE EXCEPTION 'cross_family_redemption_forbidden' USING ERRCODE = '42501';
    END IF;

    -- Récompense sans coût en points : rien à débiter ni à vérifier
    -- (un solde négatif hérité ne doit pas bloquer une récompense gratuite).
    IF COALESCE(_cost, 0) <= 0 THEN
      RETURN NEW;
    END IF;

    -- Vérification et débit dans la même instruction : sous READ COMMITTED, deux
    -- approbations simultanées pour le même enfant se sérialisent sur le verrou de
    -- ligne et la seconde réévalue la condition sur le solde déjà débité.
    UPDATE public.child_stats
    SET current_points = current_points - _cost,
        updated_at = now()
    WHERE child_id = NEW.child_id
      AND current_points >= _cost;

    -- Aucune ligne débitée (solde insuffisant ou ligne child_stats absente) :
    -- l'exception annule l'UPDATE de la demande, qui reste « requested ».
    IF NOT FOUND THEN
      RAISE EXCEPTION 'insufficient_points' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
