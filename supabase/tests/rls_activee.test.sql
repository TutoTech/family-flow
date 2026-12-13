-- Garde-fou : toute table du schéma public doit avoir la RLS activée (isolation par foyer).
begin;
select plan(2);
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
select * from finish();
rollback;
