-- Données de test historiques : déjà appliquées en production, où l'utilisateur existe.
-- Insertion conditionnelle pour que la migration se rejoue sur une base vierge (WORK-35).
INSERT INTO public.profiles (user_id, name)
SELECT '297caf8a-2fff-40c8-a5a7-181ec4ccce60', 'Parent Test'
WHERE EXISTS (SELECT 1 FROM auth.users WHERE id = '297caf8a-2fff-40c8-a5a7-181ec4ccce60')
ON CONFLICT DO NOTHING;
INSERT INTO public.user_roles (user_id, role)
SELECT '297caf8a-2fff-40c8-a5a7-181ec4ccce60', 'parent'
WHERE EXISTS (SELECT 1 FROM auth.users WHERE id = '297caf8a-2fff-40c8-a5a7-181ec4ccce60')
ON CONFLICT DO NOTHING;
