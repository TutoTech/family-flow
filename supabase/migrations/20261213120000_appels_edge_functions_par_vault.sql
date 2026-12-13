-- Appels de la base vers les Edge Functions sans dépendre de l'ancien backend Lovable (issues #55 et #56).
--
-- Avant :
--   * send_push_on_notification() postait vers https://fzstjebbxbejypgwamqx.supabase.co (backend disparu) :
--     aucune notification push ne partait ;
--   * cleanup_expired_evidence_photos() faisait DELETE FROM storage.objects, que Supabase Storage refuse
--     (« Direct deletion from storage tables is not allowed ») : la tâche cron échouait toutes les heures et
--     la durée de conservation des photos n'était jamais appliquée.
--
-- Après : un seul point d'appel, private.invoke_edge_function(), qui lit dans Vault la clé service_role et
-- l'adresse des Edge Functions. Aucune clé n'est écrite dans une migration. À faire une fois par environnement :
--
--   SELECT vault.create_secret('<clé service_role>', 'service_role_key', 'Appels pg_net vers les Edge Functions');
--   -- Facultatif si Kong n'est pas joignable sous le nom « kong » depuis le conteneur de la base :
--   SELECT vault.create_secret('https://supabase.example.org/functions/v1', 'edge_functions_url');
--
-- Sans le secret service_role_key, les appels sont ignorés avec un avertissement (jamais d'erreur bloquante).

-- Schéma non exposé par PostgREST : rien ici n'est appelable par anon ou authenticated.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon, authenticated;

CREATE OR REPLACE FUNCTION private.invoke_edge_function(_function text, _body jsonb DEFAULT '{}'::jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  _service_key text;
  _base_url text;
BEGIN
  SELECT decrypted_secret INTO _service_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key';

  IF _service_key IS NULL OR _service_key = '' THEN
    RAISE WARNING 'invoke_edge_function(%) : secret Vault « service_role_key » absent, appel ignoré', _function;
    RETURN NULL;
  END IF;

  SELECT decrypted_secret INTO _base_url
  FROM vault.decrypted_secrets
  WHERE name = 'edge_functions_url';

  -- Adresse interne de la passerelle Kong dans le docker compose de Supabase auto-hébergé.
  _base_url := rtrim(COALESCE(NULLIF(_base_url, ''), 'http://kong:8000/functions/v1'), '/');

  -- pg_net est asynchrone : l'appel ne retarde pas la transaction qui le déclenche.
  RETURN net.http_post(
    url := _base_url || '/' || _function,
    body := COALESCE(_body, '{}'::jsonb),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || _service_key
    ),
    timeout_milliseconds := 10000
  );
END;
$$;

REVOKE ALL ON FUNCTION private.invoke_edge_function(text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.invoke_edge_function(text, jsonb) FROM anon, authenticated;

-- #55 : le déclencheur existant (quel que soit son nom) appelle cette fonction ; on ne recrée pas de
-- déclencheur, sinon chaque notification partirait deux fois.
CREATE OR REPLACE FUNCTION public.send_push_on_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  PERFORM private.invoke_edge_function(
    'send-push',
    jsonb_build_object(
      'user_id', NEW.user_id,
      'title', NEW.title,
      'body', NEW.body,
      'type', NEW.type,
      'metadata', NEW.metadata
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Un push en échec ne doit jamais empêcher l'enregistrement de la notification.
  RAISE WARNING 'send_push_on_notification : %', SQLERRM;
  RETURN NEW;
END;
$$;

-- #56 : les fichiers se suppriment par l'API Storage, donc par l'Edge Function cleanup-evidence-photos.
-- cron.schedule remplace la tâche du même nom si elle existe déjà.
SELECT cron.schedule(
  'cleanup-evidence-photos',
  '0 * * * *',
  $cron$SELECT private.invoke_edge_function('cleanup-evidence-photos')$cron$
);

-- L'ancienne fonction ne peut pas fonctionner (suppression directe dans storage.objects refusée).
DROP FUNCTION IF EXISTS public.cleanup_expired_evidence_photos();
