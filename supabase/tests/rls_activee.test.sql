-- Garde-fou : toute table du schéma public doit avoir la RLS activée (isolation par foyer).
-- Les vues sont aussi contrôlées : une vue sans security_invoker = true s'exécute avec
-- les droits de son propriétaire et contourne la RLS des tables sous-jacentes. Une vue
-- matérialisée ne supporte pas la RLS : elle est refusée dans public.
-- Les fonctions SECURITY DEFINER de public (hors déclencheurs, jamais appelables directement) ne doivent pas être
-- exécutables par anon, sauf la liste blanche des deux parcours sans session : le droit EXECUTE accordé par
-- défaut à PUBLIC doit être révoqué explicitement, ce que ce contrôle rend impossible à oublier.
begin;
select plan(9);

-- Liste triée des vues de public dont security_invoker n'est pas vrai (option absente,
-- false ou off). Le cast ::boolean accepte toutes les formes valides (true, on, yes…).
create function pg_temp.vues_sans_security_invoker() returns text
language sql stable as $$
  select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'v'
    and not coalesce(
      (select o.option_value::boolean
         from pg_options_to_table(c.reloptions) o
        where o.option_name = 'security_invoker'),
      false)
$$;

create function pg_temp.vues_materialisees_public() returns text
language sql stable as $$
  select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'm'
$$;

-- Liste triée des fonctions SECURITY DEFINER non-déclencheurs de public exécutables par anon, hors liste blanche.
create function pg_temp.fonctions_definer_ouvertes_a_anon() returns text
language sql stable as $$
  select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text), '')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prosecdef
    and p.prorettype <> 'pg_catalog.trigger'::regtype
    and p.proname not in ('lookup_family_by_invite_code', 'get_child_login_email')
    and has_function_privilege('anon', p.oid, 'execute')
$$;

select ok(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')) > 0,
  'le schéma public contient des tables');
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  '',
  'RLS activée sur toutes les tables de public (sinon : liste des tables fautives)');
select is(pg_temp.vues_sans_security_invoker(), '',
  'security_invoker = true sur toutes les vues de public (sinon : liste des vues fautives)');
select is(pg_temp.vues_materialisees_public(), '',
  'aucune vue matérialisée dans public, car elles ne supportent pas la RLS (sinon : liste des vues fautives)');

select is(pg_temp.fonctions_definer_ouvertes_a_anon(), '',
  'aucune fonction SECURITY DEFINER de public (hors déclencheurs et liste blanche) n''est exécutable par anon (sinon : liste des fonctions fautives)');

-- Auto-contrôle : des témoins créés après le contrôle de l'état réel prouvent que la
-- détection n'est ni aveugle ni trop zélée. Le rollback final les supprime.
create view public.zz_garde_fou_vue_sans_invoker as select 1 as x;
create view public.zz_garde_fou_vue_avec_invoker with (security_invoker = on) as select 1 as x;
create materialized view public.zz_garde_fou_vue_materialisee as select 1 as x;
select ok('zz_garde_fou_vue_sans_invoker' = any(string_to_array(pg_temp.vues_sans_security_invoker(), ', ')),
  'auto-contrôle : une vue sans security_invoker est détectée');
select ok(not ('zz_garde_fou_vue_avec_invoker' = any(string_to_array(pg_temp.vues_sans_security_invoker(), ', '))),
  'auto-contrôle : une vue avec security_invoker = on est acceptée');
select ok('zz_garde_fou_vue_materialisee' = any(string_to_array(pg_temp.vues_materialisees_public(), ', ')),
  'auto-contrôle : une vue matérialisée est détectée');

create function public.zz_garde_fou_fonction_definer() returns integer
language sql security definer set search_path = public, pg_temp as $$ select 1 $$;
select ok('zz_garde_fou_fonction_definer()' = any(string_to_array(pg_temp.fonctions_definer_ouvertes_a_anon(), ', ')),
  'auto-contrôle : une fonction SECURITY DEFINER exécutable par anon est détectée');

select * from finish();
rollback;
