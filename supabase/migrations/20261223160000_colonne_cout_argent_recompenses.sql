-- WORK-544 : la colonne rewards.cost_money (coût en argent optionnel d'une récompense) est utilisée par le front depuis
-- mars 2026 mais n'avait été créée que par le script manuel scripts/add_reward_money_cost.sql, hors migration : une base
-- reconstruite depuis supabase/migrations/ ne l'avait pas (PostgREST 400 sur la boutique et les demandes).
-- Migration de type expand, idempotente : sans effet si la colonne existe déjà (production), même définition que le
-- script (numeric(10,2), NULL par défaut). Aucune donnée réécrite, aucun verrou long (ajout de colonne nullable sans
-- valeur par défaut = changement de catalogue seulement).
ALTER TABLE public.rewards
  ADD COLUMN IF NOT EXISTS cost_money numeric(10, 2) DEFAULT NULL;

COMMENT ON COLUMN public.rewards.cost_money IS
  'Coût en argent de la récompense (optionnel), seul ou en complément de cost_points.';
