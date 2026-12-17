-- Cohérence du foyer sur les écritures visant un enfant : l'enfant ciblé (child_id, assigned_to_user_id)
-- et les objets référencés (règle, modèle de tâche, récompense) doivent appartenir au foyer de l'appelant.
-- Durcissement seul (politiques et fonctions) : aucune table, colonne ni donnée n'est modifiée ; compatible
-- avec la version précédente du code, car les parcours légitimes d'un même foyer restent autorisés.
-- Retour arrière : nouvelle migration rétablissant les définitions des migrations 20260308043251,
-- 20260308153901, 20260308095318, 20260308102441, 20260311084010 et 20260314040000.

-- 1. Ajustements manuels.
ALTER POLICY "Parents can insert adjustments for their family" ON public.manual_adjustments
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.user_id = ur.user_id
    WHERE ur.user_id = auth.uid()
    AND ur.role = 'parent'
    AND p.family_id = manual_adjustments.family_id
  )
  AND public.get_user_family_id(manual_adjustments.child_id) = public.get_user_family_id(auth.uid())
);

-- Défense en profondeur : le déclencheur s'exécute avec les droits du propriétaire et contourne la RLS.
CREATE OR REPLACE FUNCTION public.handle_manual_adjustment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _current_stats record;
  _new_points integer;
  _new_wallet numeric;
  _title text;
  _body text;
BEGIN
  IF public.get_user_family_id(NEW.child_id) IS DISTINCT FROM NEW.family_id THEN
    RAISE EXCEPTION 'cross_family_adjustment_forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT current_points, wallet_balance, total_points_earned
  INTO _current_stats
  FROM public.child_stats
  WHERE child_id = NEW.child_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Child stats not found';
  END IF;

  _new_points := _current_stats.current_points;
  _new_wallet := _current_stats.wallet_balance;

  CASE NEW.type
    WHEN 'add_points' THEN
      _new_points := _new_points + NEW.points_amount;
      _title := 'Bonus ! 🌟';
      _body := 'Tu as reçu un bonus de ' || NEW.points_amount || ' points. (' || NEW.reason || ')';
      UPDATE public.child_stats SET total_points_earned = _current_stats.total_points_earned + NEW.points_amount WHERE child_id = NEW.child_id;
    WHEN 'remove_points' THEN
      _new_points := GREATEST(0, _new_points - NEW.points_amount);
      _title := 'Ajustement 📉';
      _body := 'Tes points ont été ajustés : -' || NEW.points_amount || ' points. (' || NEW.reason || ')';
    WHEN 'add_money' THEN
      _new_wallet := _new_wallet + NEW.wallet_amount;
      _title := 'Argent de poche ! 💶';
      _body := 'Ton portefeuille a été crédité de ' || NEW.wallet_amount || '€. (' || NEW.reason || ')';
    WHEN 'remove_money' THEN
      _new_wallet := GREATEST(0, _new_wallet - NEW.wallet_amount);
      _title := 'Ajustement 📉';
      _body := 'Ton portefeuille a été débité de ' || NEW.wallet_amount || '€. (' || NEW.reason || ')';
  END CASE;

  UPDATE public.child_stats
  SET
    current_points = _new_points,
    wallet_balance = _new_wallet
  WHERE child_id = NEW.child_id;

  INSERT INTO public.notifications (user_id, type, title, body, metadata)
  VALUES (
    NEW.child_id,
    'bonus',
    _title,
    _body,
    jsonb_build_object('adjustment_id', NEW.id, 'reason', NEW.reason, 'type', NEW.type)
  );

  RETURN NEW;
END;
$$;

-- 2. Pénalités : la règle est facultative (pénalités personnalisées), mais si elle existe elle doit être du foyer.
ALTER POLICY "Parents can log penalties" ON public.penalties_log
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND (
    rule_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.house_rules hr
      WHERE hr.id = penalties_log.rule_id
        AND hr.family_id = public.get_user_family_id(auth.uid())
    )
  )
);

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

-- 3. Instances de tâche.
ALTER POLICY "Parents can insert task instances" ON public.task_instances
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
);

-- USING borne la ligne source au foyer de l'appelant ; WITH CHECK empêche d'en déplacer la cible.
ALTER POLICY "Assigned or parent can update task instances" ON public.task_instances
USING (
  family_id = public.get_user_family_id(auth.uid())
  AND (
    assigned_to_user_id = auth.uid()
    OR public.has_role(auth.uid(), 'parent')
  )
)
WITH CHECK (
  family_id = public.get_user_family_id(auth.uid())
  AND (
    assigned_to_user_id = auth.uid()
    OR (
      public.has_role(auth.uid(), 'parent')
      AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
);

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

    SELECT COALESCE(points_to_money_rate, 0.10) INTO _rate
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

-- 4. Demandes de récompense.
ALTER POLICY "Children or parents can request redemptions" ON public.reward_redemptions
WITH CHECK (
  (
    child_id = auth.uid()
    OR (
      public.has_role(auth.uid(), 'parent')
      AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
);

ALTER POLICY "Parents can update redemptions" ON public.reward_redemptions
USING (
  public.has_role(auth.uid(), 'parent')
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
)
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
);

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

    IF NOT FOUND OR _reward_family_id IS NULL
       OR public.get_user_family_id(NEW.child_id) IS DISTINCT FROM _reward_family_id THEN
      RAISE EXCEPTION 'cross_family_redemption_forbidden' USING ERRCODE = '42501';
    END IF;

    UPDATE public.child_stats
    SET current_points = current_points - COALESCE(_cost, 0),
        updated_at = now()
    WHERE child_id = NEW.child_id;
  END IF;
  RETURN NEW;
END;
$$;
