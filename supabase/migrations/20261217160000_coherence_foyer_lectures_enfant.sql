-- Cohérence du foyer en lecture : une ligne n'est lisible que si l'enfant ciblé et les objets référencés
-- (règle, modèle de tâche, récompense) appartiennent au foyer de l'appelant. Complète la migration
-- 20261217150000 (écritures) pour les lignes incohérentes déjà présentes.
-- Durcissement seul : aucune table, colonne ni donnée n'est modifiée ; les lignes d'un même foyer restent
-- lisibles comme avant. Retour arrière : nouvelle migration rétablissant les expressions de
-- 20260314040000 (manual_adjustments) et 20260308043251 (autres tables).

ALTER POLICY "Users can view adjustments for their family" ON public.manual_adjustments
USING (
  EXISTS (
    SELECT 1 FROM public.profiles
    WHERE profiles.user_id = auth.uid()
    AND profiles.family_id = manual_adjustments.family_id
  )
  AND public.get_user_family_id(manual_adjustments.child_id) = public.get_user_family_id(auth.uid())
);

ALTER POLICY "Family can view penalties" ON public.penalties_log
USING (
  family_id = public.get_user_family_id(auth.uid())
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

ALTER POLICY "Family can view task instances" ON public.task_instances
USING (
  family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
);

ALTER POLICY "Users can view own redemptions" ON public.reward_redemptions
USING (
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
