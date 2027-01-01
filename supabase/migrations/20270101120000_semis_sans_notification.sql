-- WORK-470 : le semis des 20 tâches d'exemple, à l'arrivée du premier enfant d'un foyer, n'envoie plus de
-- notification (ni donc de push). Un modèle créé par un parent notifie toujours l'enfant.
--
-- Type : expand. Deux fonctions sont remplacées ; aucune table, colonne, politique ni donnée n'est touchée, et les
-- notifications déjà reçues restent en place. Les déclencheurs et les droits d'exécution sont conservés par
-- CREATE OR REPLACE.
-- Compatibilité N-1 : oui, signatures et déclencheurs inchangés, aucun code client ne dépend de ces notifications.
-- Durée et verrouillage : quasi instantané, aucun verrou sur les tables.
-- Retour arrière : nouvelle migration rétablissant les définitions de 20260308215922
-- (handle_seed_example_tasks) et de 20261217170000 (handle_task_created_notification).

CREATE OR REPLACE FUNCTION public.handle_task_created_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _parent_name text;
BEGIN
  -- Les exemples semés à l'arrivée d'un enfant ne sont pas des tâches assignées par un parent.
  IF current_setting('app.seeding', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF public.get_user_family_id(NEW.assigned_to_user_id) IS DISTINCT FROM NEW.family_id THEN
    RETURN NEW;
  END IF;

  -- Only notify if the assigned user is a child
  IF public.has_role(NEW.assigned_to_user_id, 'child') THEN
    SELECT name INTO _parent_name FROM public.profiles WHERE user_id = NEW.created_by_user_id;

    INSERT INTO public.notifications (user_id, title, body, type, metadata)
    VALUES (
      NEW.assigned_to_user_id,
      'Nouvelle tâche assignée',
      COALESCE(_parent_name, 'Un parent') || ' t''a assigné la tâche "' || COALESCE(NEW.title, '?') || '"',
      'task_assigned',
      jsonb_build_object('task_template_id', NEW.id, 'parent_id', NEW.created_by_user_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_seed_example_tasks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  _parent_id uuid;
  _family_id uuid;
BEGIN
  IF NEW.family_id IS NOT NULL AND (OLD.family_id IS NULL OR OLD.family_id != NEW.family_id) THEN
    IF NOT public.has_role(NEW.user_id, 'child') THEN
      RETURN NEW;
    END IF;

    _family_id := NEW.family_id;

    IF EXISTS (SELECT 1 FROM public.task_templates WHERE family_id = _family_id LIMIT 1) THEN
      PERFORM public.generate_daily_task_instances(_family_id);
      RETURN NEW;
    END IF;

    SELECT p.user_id INTO _parent_id
    FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.user_id
    WHERE p.family_id = _family_id AND ur.role = 'parent'
    LIMIT 1;

    IF _parent_id IS NULL THEN
      RETURN NEW;
    END IF;

    -- 20 task templates
    -- Portée limitée à la transaction ; remis à 'off' aussitôt pour que les créations suivantes notifient.
    PERFORM set_config('app.seeding', 'on', true);
    INSERT INTO public.task_templates (family_id, created_by_user_id, assigned_to_user_id, title, description, icon, due_time, points_reward, recurrence_type, requires_photo) VALUES
      (_family_id, _parent_id, NEW.user_id, 'Faire son lit', 'Bien tirer la couette et replacer les oreillers', '🛏️', '08:00', 3, 'weekdays', false),
      (_family_id, _parent_id, NEW.user_id, 'Ranger sa chambre', 'Ranger les jouets, les vêtements et organiser le bureau', '🧹', '19:00', 5, 'daily', true),
      (_family_id, _parent_id, NEW.user_id, 'Brosser les dents', 'Se brosser les dents après le petit-déjeuner', '🦷', '08:30', 2, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Mettre la table', 'Mettre les couverts et les assiettes pour le dîner', '🍽️', '19:00', 3, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Faire ses devoirs', 'Terminer les devoirs du jour avant l''heure du dîner', '📚', '18:00', 5, 'weekdays', true),
      (_family_id, _parent_id, NEW.user_id, 'Préparer son cartable', 'Vérifier le cahier de texte et préparer les affaires pour le lendemain', '🎒', '20:00', 2, 'weekdays', false),
      (_family_id, _parent_id, NEW.user_id, 'Débarrasser la table', 'Débarrasser son assiette et aider à ranger après le repas', '🍽️', '20:00', 3, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Sortir les poubelles', 'Sortir le sac poubelle et mettre un nouveau sac', '🗑️', '19:30', 4, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Nourrir l''animal', 'Donner à manger et à boire à l''animal de compagnie', '🐾', '07:30', 3, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Lire 20 minutes', 'Lire un livre ou une BD pendant au moins 20 minutes', '📖', '20:30', 4, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Plier son linge', 'Plier et ranger ses vêtements propres', '👕', '18:30', 4, 'weekends', true),
      (_family_id, _parent_id, NEW.user_id, 'Passer l''aspirateur', 'Aspirer sa chambre ou une pièce de la maison', '🧹', '17:00', 5, 'weekends', true),
      (_family_id, _parent_id, NEW.user_id, 'Ranger ses chaussures', 'Ranger ses chaussures dans le placard en rentrant', '👟', '17:30', 2, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Arroser les plantes', 'Arroser les plantes de la maison ou du jardin', '🌱', '09:00', 3, 'weekends', false),
      (_family_id, _parent_id, NEW.user_id, 'Trier le linge sale', 'Mettre le linge sale dans le panier à linge', '🧺', '19:00', 2, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Préparer son goûter', 'Préparer son goûter et nettoyer après', '🥪', '16:30', 2, 'weekdays', false),
      (_family_id, _parent_id, NEW.user_id, 'Vider le lave-vaisselle', 'Ranger la vaisselle propre du lave-vaisselle', '🫧', '08:00', 4, 'daily', false),
      (_family_id, _parent_id, NEW.user_id, 'Réviser une leçon', 'Relire et réviser une leçon du jour', '✏️', '17:30', 4, 'weekdays', false),
      (_family_id, _parent_id, NEW.user_id, 'Faire une activité sportive', 'Pratiquer un sport ou faire de l''exercice pendant 30 min', '⚽', '16:00', 5, 'weekends', false),
      (_family_id, _parent_id, NEW.user_id, 'Écrire dans son journal', 'Écrire quelques lignes dans son journal ou cahier personnel', '📝', '20:00', 3, 'daily', false);
    PERFORM set_config('app.seeding', 'off', true);

    PERFORM public.generate_daily_task_instances(_family_id);
  END IF;
  RETURN NEW;
END;
$function$;
