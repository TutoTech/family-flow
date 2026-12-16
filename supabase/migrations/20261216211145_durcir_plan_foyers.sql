-- Seuls les chemins serveur de confiance fixent families.plan et families.stripe_payment_id : service_role
-- (Edge Functions verify-payment, redeem-activation-code) et les fonctions SECURITY DEFINER (create_family_and_join,
-- qui insère au plan par défaut). L'INSERT direct d'un foyer par un client n'est plus possible.
-- Migration additive et idempotente : aucune donnée modifiée.

-- 1. Garde. SECURITY INVOKER volontaire, sur le modèle de guard_profiles_family_id : current_user vaut 'anon' /
-- 'authenticated' pour une requête PostgREST directe, et le propriétaire (postgres) à l'intérieur d'une fonction
-- SECURITY DEFINER ; ces fonctions, les triggers et service_role restent donc autorisés. auth.role() ne convient
-- pas : le claim JWT ne change pas à l'intérieur d'une fonction SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.guard_families_plan()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND ((TG_OP = 'INSERT' AND (NEW.plan IS DISTINCT FROM 'free' OR NEW.stripe_payment_id IS NOT NULL))
       OR (TG_OP = 'UPDATE' AND (NEW.plan IS DISTINCT FROM OLD.plan
         OR NEW.stripe_payment_id IS DISTINCT FROM OLD.stripe_payment_id))) THEN
    RAISE EXCEPTION 'family_plan_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- Trigger BEFORE, limité aux colonnes sensibles : une écriture légitime (nom, etc.) n'est pas ralentie.
DROP TRIGGER IF EXISTS aa_guard_families_plan ON public.families;
CREATE TRIGGER aa_guard_families_plan
  BEFORE INSERT OR UPDATE OF plan, stripe_payment_id ON public.families
  FOR EACH ROW EXECUTE FUNCTION public.guard_families_plan();

-- 2. WITH CHECK explicite sur la politique UPDATE existante (ALTER POLICY : idempotent, sans DROP).
ALTER POLICY "Parents can update their family" ON public.families
  USING (id = public.get_user_family_id(auth.uid()) AND public.has_role(auth.uid(), 'parent'))
  WITH CHECK (id = public.get_user_family_id(auth.uid()) AND public.has_role(auth.uid(), 'parent'));

-- 3. Suppression de la politique INSERT directe : la création de foyer passe par create_family_and_join
-- (SECURITY DEFINER, hors RLS), unique chemin supporté. Ne jamais rétablir cette politique telle quelle : un
-- besoin futur d'insertion directe passerait par une politique strictement bornée, avec aa_guard_families_plan
-- toujours actif.
DROP POLICY IF EXISTS "Authenticated can create a family" ON public.families;
