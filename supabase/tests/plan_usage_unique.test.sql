-- Mises à niveau de plan à usage unique : rachat de code et validation de paiement atomiques, un droit = un foyer.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a), B (…0b) et C (…0c, déjà au plan payant, paiement pi_test_existant) ; parents PA (…a1), PB (…b1), PC (…f1) ; sans foyer : P3 (…d3).
begin;
select plan(32);

insert into public.families (id, name, invite_code, plan, stripe_payment_id) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free', null),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free', null),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333', 'family', 'pi_test_existant');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', 'parent')
from (values ('a1'), ('b1'), ('d3'), ('f1')) u(k);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
update public.profiles set family_id = 'c0000000-0000-4000-8000-00000000000c' where user_id = '00000000-0000-4000-8000-0000000000f1';
insert into public.activation_codes (code, plan) values
  ('CODE-VALIDE-1', 'family'), ('CODE-ATOMIQUE', 'family'), ('CODE-DEJA-PRIS', 'family');

-- CA-06 (structure) : l'index unique partiel existe et ne couvre que les valeurs non nulles.
select ok((select i.indisunique from pg_index i where i.indexrelid = 'public.idx_families_stripe_payment_id_unique'::regclass),
  'CA-06 : l''index sur stripe_payment_id est unique');
select matches((select pg_get_expr(i.indpred, i.indrelid) from pg_index i
  where i.indexrelid = 'public.idx_families_stripe_payment_id_unique'::regclass), 'stripe_payment_id IS NOT NULL',
  'CA-06 : l''index est partiel (valeurs non nulles)');
select lives_ok($$insert into public.families (id, name, invite_code) values
  ('d0000000-0000-4000-8000-00000000000d', 'Foyer D', 'dddd4444'), ('e0000000-0000-4000-8000-00000000000e', 'Foyer E', 'eeee5555')$$,
  'CA-06 : plusieurs foyers sans paiement (NULL) coexistent');
select throws_ok($$update public.families set stripe_payment_id = 'pi_test_existant' where id = 'b0000000-0000-4000-8000-00000000000b'$$,
  '23505', null, 'CA-06 : un même stripe_payment_id ne peut pas verrouiller deux foyers');

-- CA-01 : rachat valide par le parent du foyer A, appelé en service_role comme l'Edge Function.
set local role service_role;
select is(public.redeem_activation_code('CODE-VALIDE-1', '00000000-0000-4000-8000-0000000000a1'),
  '{"status": "ok", "plan": "family"}'::jsonb, 'CA-01 : rachat valide renvoie ok et le plan');
reset role;
select is((select plan from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 'family',
  'CA-01 : le foyer A passe au plan family');
select is((select row(is_used, used_by_user_id, used_at is not null)::text from public.activation_codes where code = 'CODE-VALIDE-1'),
  row(true, '00000000-0000-4000-8000-0000000000a1'::uuid, true)::text, 'CA-01 : le code est marqué utilisé, avec utilisateur et date');

-- CA-02 : rejeu du même code par le foyer B ; code inconnu ; utilisateur sans foyer.
select is(public.redeem_activation_code('CODE-VALIDE-1', '00000000-0000-4000-8000-0000000000b1'),
  '{"status": "code_already_used"}'::jsonb, 'CA-02 : rejeu du code refusé');
select is((select plan from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 'free',
  'CA-02 : le foyer B reste au plan free');
select is((select used_by_user_id from public.activation_codes where code = 'CODE-VALIDE-1'),
  '00000000-0000-4000-8000-0000000000a1'::uuid, 'CA-02 : le premier utilisateur reste enregistré sur le code');
select is(public.redeem_activation_code('CODE-INCONNU', '00000000-0000-4000-8000-0000000000b1'),
  '{"status": "code_not_found"}'::jsonb, 'CA-02 : code inconnu');
select is(public.redeem_activation_code('CODE-ATOMIQUE', '00000000-0000-4000-8000-0000000000d3'),
  '{"status": "no_family"}'::jsonb, 'CA-02 : utilisateur sans foyer refusé');
select is((select is_used from public.activation_codes where code = 'CODE-ATOMIQUE'), false,
  'CA-02 : le code n''est pas consommé quand l''utilisateur n''a pas de foyer');

-- CA-03 : si la mise à niveau du foyer échoue, le marquage du code est annulé avec elle.
create function pg_temp.zz_fail_families_update() returns trigger language plpgsql as $f$
begin
  raise exception 'simulated_family_update_failure';
end $f$;
create trigger zz_fail_families_update before update on public.families
  for each row when (new.id = 'b0000000-0000-4000-8000-00000000000b') execute function pg_temp.zz_fail_families_update();
select throws_ok($$select public.redeem_activation_code('CODE-ATOMIQUE', '00000000-0000-4000-8000-0000000000b1')$$,
  'P0001', 'simulated_family_update_failure', 'CA-03 : l''échec de mise à jour du foyer remonte en erreur');
select is((select row(is_used, used_by_user_id, used_at)::text from public.activation_codes where code = 'CODE-ATOMIQUE'),
  row(false, null::uuid, null::timestamptz)::text, 'CA-03 : le code reste intact (annulation transactionnelle)');
select is((select plan from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 'free',
  'CA-03 : le foyer B reste au plan free');
drop trigger zz_fail_families_update on public.families;
select is(public.redeem_activation_code('CODE-ATOMIQUE', '00000000-0000-4000-8000-0000000000b1'),
  '{"status": "ok", "plan": "family"}'::jsonb, 'CA-03 : le code reste utilisable une fois la panne levée');

-- CA-06 / CA-07 / CA-10 : validation d'un paiement.
select is(public.claim_stripe_payment('a0000000-0000-4000-8000-00000000000a', 'pi_test_a'), 'ok',
  'CA-07 : première validation du paiement du foyer A');
select is(public.claim_stripe_payment('a0000000-0000-4000-8000-00000000000a', 'pi_test_a'), 'ok',
  'CA-07 : même paiement, même foyer : idempotent');
select is((select stripe_payment_id from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 'pi_test_a',
  'CA-07 : stripe_payment_id conservé');
select is(public.claim_stripe_payment('d0000000-0000-4000-8000-00000000000d', 'pi_test_a'), 'payment_already_used',
  'CA-06 : le paiement du foyer A ne profite pas à un autre foyer');
select is((select row(plan, stripe_payment_id)::text from public.families where id = 'd0000000-0000-4000-8000-00000000000d'),
  row('free', null::text)::text, 'CA-06 : le foyer D reste free sans stripe_payment_id');
select is(public.claim_stripe_payment('c0000000-0000-4000-8000-00000000000c', 'pi_test_nouveau'), 'family_already_has_payment',
  'CA-10 : un foyer au paiement déjà verrouillé refuse un autre paiement');
select is((select stripe_payment_id from public.families where id = 'c0000000-0000-4000-8000-00000000000c'), 'pi_test_existant',
  'CA-10 : l''ancien identifiant reste verrouillé');
select is(public.claim_stripe_payment('f0000000-0000-4000-8000-00000000000f', 'pi_test_f'), 'family_not_found',
  'foyer inexistant');
select throws_ok($$select public.claim_stripe_payment('a0000000-0000-4000-8000-00000000000a', '  ')$$,
  'P0001', 'invalid_payment_intent', 'identifiant de paiement vide refusé');

-- CA-08 : droits d'exécution réservés à service_role.
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.redeem_activation_code(text, uuid)', 'execute')),
  array['service_role'], 'CA-08 : redeem_activation_code exécutable par service_role seul');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.claim_stripe_payment(uuid, text)', 'execute')),
  array['service_role'], 'CA-08 : claim_stripe_payment exécutable par service_role seul');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
    from pg_proc where oid = 'public.redeem_activation_code(text, uuid)'::regprocedure),
  'CA-08 : redeem_activation_code SECURITY DEFINER avec search_path figé');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
    from pg_proc where oid = 'public.claim_stripe_payment(uuid, text)'::regprocedure),
  'CA-08 : claim_stripe_payment SECURITY DEFINER avec search_path figé');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1"}', true);
select throws_ok($$select public.redeem_activation_code('CODE-DEJA-PRIS', '00000000-0000-4000-8000-0000000000b1')$$,
  '42501', null, 'CA-08 : un parent connecté ne peut pas appeler redeem_activation_code');
select throws_ok($$select public.claim_stripe_payment('b0000000-0000-4000-8000-00000000000b', 'pi_test_b')$$,
  '42501', null, 'CA-08 : un parent connecté ne peut pas appeler claim_stripe_payment');
reset role;

select * from finish();
rollback;
