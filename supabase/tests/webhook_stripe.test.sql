-- Webhook Stripe : activation et révocation du plan Famille par événement, une seule fois par événement ; un paiement
-- remboursé ne réactive plus jamais un foyer. Données fictives, annulées en fin de transaction.
-- Foyers A (…0a, free), B (…0b, free) et C (…0c, déjà payant avant la migration, paiement pi_test_existant).
-- PA (…a1) parent de A ; PB (…b1) parent de B ; EB (…c2) enfant de B ; PC (…f1) parent de C ; P3 (…d3) parent sans foyer.
begin;
select plan(35);

insert into public.families (id, name, invite_code, plan, stripe_payment_id) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free', null),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free', null),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333', 'family', 'pi_test_existant');
-- handle_new_user crée le profil et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('b1', 'parent'), ('c2', 'child'), ('d3', 'parent'), ('f1', 'parent')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c2');
update public.profiles set family_id = 'c0000000-0000-4000-8000-00000000000c' where user_id = '00000000-0000-4000-8000-0000000000f1';

-- (plan, stripe_payment_id) d'un foyer, sous forme comparable.
create function pg_temp.foyer(_id uuid) returns text language sql as $f$
  select row(plan, stripe_payment_id)::text from public.families where id = _id
$f$;
grant execute on function pg_temp.foyer(uuid) to service_role;

select ok((select relrowsecurity from pg_class where oid = 'public.stripe_events'::regclass),
  'CA-17 : RLS activée sur stripe_events');

-- Appels en service_role, comme l'Edge Function.
set local role service_role;

-- CA-09 : paiement réussi du parent de A.
select is(public.traiter_evenement_stripe('evt_1', 'checkout.session.completed', 'activer', 'pi_1', '00000000-0000-4000-8000-0000000000a1'),
  'ok', 'CA-09 : l''activation renvoie ok');
select is(pg_temp.foyer('a0000000-0000-4000-8000-00000000000a'), row('family', 'pi_1')::text,
  'CA-09 : le foyer A passe au plan family avec pi_1');
select is((select row(event_type, action, payment_intent_id, resultat)::text from public.stripe_events where event_id = 'evt_1'),
  row('checkout.session.completed', 'activer', 'pi_1', 'ok')::text, 'CA-09 : l''événement est journalisé avec son résultat');

-- CA-10 : rejeu à l'identique.
select is(public.traiter_evenement_stripe('evt_1', 'checkout.session.completed', 'activer', 'pi_1', '00000000-0000-4000-8000-0000000000a1'),
  'duplicate', 'CA-10 : le rejeu renvoie duplicate');
select is((select count(*)::int from public.stripe_events where event_id = 'evt_1'), 1, 'CA-10 : une seule ligne evt_1');
select is(pg_temp.foyer('a0000000-0000-4000-8000-00000000000a'), row('family', 'pi_1')::text, 'CA-10 : le foyer A est inchangé');

-- CA-11 : enfant, puis parent sans foyer.
select is(public.traiter_evenement_stripe('evt_enfant', 'checkout.session.completed', 'activer', 'pi_enfant', '00000000-0000-4000-8000-0000000000c2'),
  'not_parent', 'CA-11 : un enfant n''active rien');
select is(public.traiter_evenement_stripe('evt_sans_foyer', 'checkout.session.completed', 'activer', 'pi_sans_foyer', '00000000-0000-4000-8000-0000000000d3'),
  'no_family', 'CA-11 : un parent sans foyer n''active rien');
select is(pg_temp.foyer('b0000000-0000-4000-8000-00000000000b'), row('free', null::text)::text, 'CA-11 : le foyer B reste free');

-- CA-12 : paiement déjà détenu par le foyer C.
select is(public.traiter_evenement_stripe('evt_b_existant', 'checkout.session.completed', 'activer', 'pi_test_existant', '00000000-0000-4000-8000-0000000000b1'),
  'payment_already_used', 'CA-12 : un paiement d''un autre foyer n''est pas réattribué');
select is(pg_temp.foyer('b0000000-0000-4000-8000-00000000000b'), row('free', null::text)::text, 'CA-12 : le foyer B reste free');
select is(pg_temp.foyer('c0000000-0000-4000-8000-00000000000c'), row('family', 'pi_test_existant')::text, 'CA-12 : le foyer C est inchangé');

-- CA-13 : remboursement total du paiement de A.
select is(public.traiter_evenement_stripe('evt_r1', 'charge.refunded', 'revoquer', 'pi_1'), 'revoked',
  'CA-13 : le remboursement renvoie revoked');
select is(pg_temp.foyer('a0000000-0000-4000-8000-00000000000a'), row('free', null::text)::text,
  'CA-13 : le foyer A repasse free, stripe_payment_id remis à NULL');

-- CA-14 : le paiement remboursé ne réactive rien, ni par verify-payment ni par le webhook.
select is(public.claim_stripe_payment('a0000000-0000-4000-8000-00000000000a', 'pi_1'), 'payment_refunded',
  'CA-14 : claim_stripe_payment refuse un paiement remboursé');
select is(public.traiter_evenement_stripe('evt_2', 'checkout.session.completed', 'activer', 'pi_1', '00000000-0000-4000-8000-0000000000a1'),
  'payment_refunded', 'CA-14 : le webhook refuse un paiement remboursé');
select is(pg_temp.foyer('a0000000-0000-4000-8000-00000000000a'), row('free', null::text)::text, 'CA-14 : le foyer A reste free');

-- CA-15 : remboursement reçu avant le paiement.
select is(public.traiter_evenement_stripe('evt_r2', 'charge.refunded', 'revoquer', 'pi_2'), 'no_family_for_payment',
  'CA-15 : remboursement sans foyer lié');
select is(public.traiter_evenement_stripe('evt_3', 'checkout.session.completed', 'activer', 'pi_2', '00000000-0000-4000-8000-0000000000b1'),
  'payment_refunded', 'CA-15 : le paiement arrivé après son remboursement est refusé');
select is(pg_temp.foyer('b0000000-0000-4000-8000-00000000000b'), row('free', null::text)::text, 'CA-15 : le foyer B reste free');

-- CA-16 : nouvel achat du foyer A après remboursement.
select is(public.traiter_evenement_stripe('evt_4', 'checkout.session.completed', 'activer', 'pi_3', '00000000-0000-4000-8000-0000000000a1'),
  'ok', 'CA-16 : un nouveau paiement réactive le foyer remboursé');
select is(pg_temp.foyer('a0000000-0000-4000-8000-00000000000a'), row('family', 'pi_3')::text, 'CA-16 : le foyer A a pi_3');

-- CA-18 : foyer payé avant la migration (aucune ligne de journal), puis remboursé.
select is(public.traiter_evenement_stripe('evt_r3', 'charge.refunded', 'revoquer', 'pi_test_existant'), 'revoked',
  'CA-18 : le remboursement d''un paiement antérieur renvoie revoked');
select is(pg_temp.foyer('c0000000-0000-4000-8000-00000000000c'), row('free', null::text)::text, 'CA-18 : le foyer C repasse free');

-- Entrées invalides : exception, et rien n'est journalisé (la transaction de l'appel est annulée).
select throws_ok($$select public.traiter_evenement_stripe('evt_sans_user', 'checkout.session.completed', 'activer', 'pi_x', null)$$,
  'P0001', 'invalid_stripe_event', 'activer sans utilisateur refusé');
select throws_ok($$select public.traiter_evenement_stripe('  ', 'charge.refunded', 'revoquer', 'pi_x')$$,
  'P0001', 'invalid_stripe_event', 'identifiant d''événement vide refusé');
select throws_ok($$select public.traiter_evenement_stripe('evt_action', 'charge.refunded', 'supprimer', 'pi_x')$$,
  'P0001', 'invalid_stripe_event', 'action inconnue refusée');
select is((select count(*)::int from public.stripe_events where payment_intent_id = 'pi_x'), 0,
  'aucune ligne journalisée pour les entrées invalides');

reset role;

-- CA-17 : journal et fonction inaccessibles aux clients.
select ok(not has_table_privilege('authenticated', 'public.stripe_events', 'select')
  and not has_table_privilege('anon', 'public.stripe_events', 'select'),
  'CA-17 : ni anon ni authenticated ne lisent stripe_events');
select ok(not has_table_privilege('authenticated', 'public.stripe_events', 'insert,update,delete')
  and not has_table_privilege('anon', 'public.stripe_events', 'insert,update,delete'),
  'CA-17 : ni anon ni authenticated n''écrivent dans stripe_events');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.traiter_evenement_stripe(text, text, text, text, uuid)', 'execute')),
  array['service_role'], 'CA-17 : traiter_evenement_stripe exécutable par service_role seul');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
    from pg_proc where oid = 'public.traiter_evenement_stripe(text, text, text, text, uuid)'::regprocedure),
  'CA-17 : traiter_evenement_stripe SECURITY DEFINER avec search_path figé');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select count(*) from public.stripe_events$$, '42501', null,
  'CA-17 : un parent connecté ne lit pas le journal');
select throws_ok($$select public.traiter_evenement_stripe('evt_client', 'checkout.session.completed', 'activer', 'pi_client', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-17 : un parent connecté ne peut pas appeler traiter_evenement_stripe');
reset role;

select * from finish();
rollback;
