-- Durcissement des droits et du format du code d'invitation de foyer.
--
-- 1. lookup_family_by_invite_code n'a plus d'appelant côté client : elle est conservée, mais réservée à
--    service_role. Cette migration remplace donc la liste blanche décrite dans le commentaire de
--    20261217180000_droits_execution_fonctions_public.sql (migration publiée, laissée intacte) : seule
--    get_child_login_email reste appelable sans session, ce que vérifie supabase/tests/rls_activee.test.sql.
-- 2. Les nouveaux foyers reçoivent un code de 12 caractères hexadécimaux minuscules issu d'un générateur
--    cryptographique. Les codes existants (8 caractères) ne sont pas réécrits : ils servent aussi à la
--    connexion des enfants, et toutes les recherches normalisent déjà la saisie par lower(trim(...)).
--
-- Type : expand (droits et valeur par défaut seulement ; aucune table, colonne ni donnée modifiée).
-- Compatibilité N-1 : le code précédent n'appelle pas lookup_family_by_invite_code et accepte des codes de
-- 12 caractères (saisie limitée à 20 caractères, join_family_by_invite_code jusqu'à 64).
-- Durée et verrouillage : SET DEFAULT prend un verrou ACCESS EXCLUSIVE bref, sans réécriture de la table ;
-- REVOKE et GRANT sont instantanés. Chaque instruction peut être rejouée sans erreur.
-- Retour arrière : nouvelle migration rétablissant
--   alter table public.families alter column invite_code set default substr(md5(random()::text), 1, 8);
--   grant execute on function public.lookup_family_by_invite_code(text) to anon, authenticated;
-- Les codes de 12 caractères déjà émis restent valides.

create extension if not exists pgcrypto with schema extensions;

-- 1. Plus aucun appel par l'API : ni sans session, ni avec un compte connecté.
revoke all on function public.lookup_family_by_invite_code(text) from public, anon, authenticated;
grant execute on function public.lookup_family_by_invite_code(text) to service_role;

-- 2. 6 octets aléatoires cryptographiques = 12 caractères hexadécimaux minuscules. Le schéma est qualifié pour
-- ne pas dépendre du search_path des fonctions qui insèrent un foyer. Une collision (improbable) est refusée
-- par la contrainte UNIQUE existante : la création échoue franchement et peut être relancée.
alter table public.families
  alter column invite_code set default encode(extensions.gen_random_bytes(6), 'hex');
