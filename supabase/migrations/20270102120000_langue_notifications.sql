-- WORK-467 : chaque nouvelle notification est écrite dans la langue de son destinataire (fr ou en). La traduction se
-- fait à l'insertion dans notifications : les fonctions qui créent les notifications (et celle qui modifie les soldes)
-- restent inchangées, et le push reprend le texte déjà traduit.
--
-- Type : expand. Une colonne nullable, trois fonctions et un déclencheur ; aucune donnée existante n'est modifiée.
-- Compatibilité N-1 : oui, l'ancien code ne lit ni n'écrit locale ; les langues déjà enregistrées continuent de servir.
-- Durée et verrouillage : bref verrou exclusif sur profiles et notifications, sans réécriture de table.
-- Retour arrière : nouvelle migration qui supprime le déclencheur (la colonne reste : la retirer serait destructif).

-- 1. Langue du profil. NULL = encore inconnue. Aucun droit de colonne pour authenticated ni anon : l'écriture passe
-- par set_my_locale, ce qui survit à private.disable_pin_legacy_compat() (liste fixe de colonnes accordées).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS locale text
  CONSTRAINT profiles_locale_check CHECK (locale IN ('fr', 'en'));

-- 2. Enregistrement de sa propre langue.
CREATE OR REPLACE FUNCTION public.set_my_locale(_locale text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  -- Le test de NULL est explicite : « NULL NOT IN (…) » ne vaut pas vrai et effacerait la langue.
  IF _locale IS NULL OR _locale NOT IN ('fr', 'en') THEN
    RAISE EXCEPTION 'invalid locale' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles SET locale = _locale
  WHERE user_id = auth.uid() AND locale IS DISTINCT FROM _locale;
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_locale(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_locale(text) TO authenticated;

-- 3. Langue d'un destinataire : la sienne, sinon celle du plus ancien parent du foyer qui en a une (un enfant jamais
-- connecté), sinon le français.
CREATE OR REPLACE FUNCTION private.notification_locale(_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT locale FROM public.profiles WHERE user_id = _user_id),
    (SELECT p.locale FROM public.profiles p
      WHERE p.family_id = public.get_user_family_id(_user_id)
        AND p.locale IS NOT NULL
        AND public.has_role(p.user_id, 'parent')
      ORDER BY p.created_at, p.user_id
      LIMIT 1),
    'fr'
  )
$$;

REVOKE ALL ON FUNCTION private.notification_locale(uuid) FROM PUBLIC, anon, authenticated;

-- 4. Traduction à l'insertion. Les textes français des fonctions appelantes ne sont jamais réécrits.
CREATE OR REPLACE FUNCTION public.localize_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _family_id uuid;
  _title text;
  _body text;
  _task text;
  _name text;
  _label text;
  _points integer;
  _due_at timestamptz;
  _timezone text;
  _parent_id uuid;
  _adjustment public.manual_adjustments%ROWTYPE;
BEGIN
  -- Une traduction ratée ne doit jamais annuler une validation de tâche ou un bonus : tout est dans ce bloc, et
  -- NEW n'est modifié qu'à la fin.
  BEGIN
    IF private.notification_locale(NEW.user_id) <> 'en' THEN
      RETURN NEW;
    END IF;

    -- Chaque objet relu doit appartenir au foyer du destinataire : ce déclencheur contourne la RLS.
    _family_id := public.get_user_family_id(NEW.user_id);

    CASE NEW.type
      WHEN 'task_completed' THEN
        SELECT tt.title, COALESCE(NULLIF(p.name, ''), 'A child') INTO _task, _name
        FROM public.task_instances ti
        JOIN public.task_templates tt ON tt.id = ti.task_template_id AND tt.family_id = ti.family_id
        LEFT JOIN public.profiles p ON p.user_id = ti.assigned_to_user_id AND p.family_id = ti.family_id
        WHERE ti.id = (NEW.metadata ->> 'task_instance_id')::uuid AND ti.family_id = _family_id;
        IF FOUND THEN
          _title := 'Task completed';
          _body := COALESCE(_name, 'A child') || ' completed the task "' || _task || '"';
        END IF;

      WHEN 'redemption_requested' THEN
        SELECT r.title, r.cost_points, COALESCE(NULLIF(p.name, ''), 'A child') INTO _label, _points, _name
        FROM public.rewards r
        JOIN public.profiles p ON p.user_id = (NEW.metadata ->> 'child_id')::uuid AND p.family_id = r.family_id
        WHERE r.id = (NEW.metadata ->> 'reward_id')::uuid AND r.family_id = _family_id;
        IF FOUND THEN
          _title := 'Reward request';
          _body := _name || ' would like to redeem ' || COALESCE(_points, 0) || ' pts for "' || _label || '"';
        END IF;

      WHEN 'reward_approved' THEN
        SELECT r.title INTO _label
        FROM public.rewards r
        WHERE r.id = (NEW.metadata ->> 'reward_id')::uuid AND r.family_id = _family_id;
        IF FOUND THEN
          _title := 'Reward approved!';
          _body := 'Your reward "' || _label || '" has been approved!';
        END IF;

      WHEN 'penalty' THEN
        SELECT h.label, h.points_penalty INTO _label, _points
        FROM public.house_rules h
        WHERE h.id = (NEW.metadata ->> 'rule_id')::uuid AND h.family_id = _family_id;
        IF FOUND THEN
          _title := 'Penalty received';
          _body := 'You received a penalty "' || _label || '" (-' || COALESCE(_points, 0) || ' pts)';
        END IF;

      WHEN 'overdue_penalty' THEN
        SELECT COALESCE(l.custom_title, 'Task not done'), l.points_amount INTO _label, _points
        FROM public.penalties_log l
        WHERE l.id = (NEW.metadata ->> 'penalty_id')::uuid AND l.family_id = _family_id;
        IF FOUND THEN
          _title := '⚠️ Automatic penalty';
          _body := 'You lost ' || COALESCE(_points, 0) || ' points because "' || _label || '" was marked as not done.';
        END IF;

      WHEN 'task_assigned' THEN
        _parent_id := (NEW.metadata ->> 'parent_id')::uuid;
        SELECT tt.title INTO _task
        FROM public.task_templates tt
        WHERE tt.id = (NEW.metadata ->> 'task_template_id')::uuid AND tt.family_id = _family_id;
        IF FOUND THEN
          SELECT p.name INTO _name FROM public.profiles p WHERE p.user_id = _parent_id AND p.family_id = _family_id;
          -- Sans identifiant, le parent est seulement anonyme ; un identifiant hors du foyer laisse le texte tel quel.
          IF FOUND OR _parent_id IS NULL THEN
            _title := 'New task assigned';
            _body := COALESCE(NULLIF(_name, ''), 'A parent') || ' assigned you the task "' || _task || '"';
          END IF;
        END IF;

      WHEN 'bonus' THEN
        SELECT * INTO _adjustment
        FROM public.manual_adjustments a
        WHERE a.id = (NEW.metadata ->> 'adjustment_id')::uuid AND a.family_id = _family_id;
        IF FOUND THEN
          CASE _adjustment.type
            WHEN 'add_points' THEN
              _title := 'Bonus! 🌟';
              _body := 'You received a bonus of ' || _adjustment.points_amount || ' points. (' || _adjustment.reason || ')';
            WHEN 'remove_points' THEN
              _title := 'Adjustment 📉';
              _body := 'Your points have been adjusted: -' || _adjustment.points_amount || ' points. (' || _adjustment.reason || ')';
            WHEN 'add_money' THEN
              _title := 'Pocket money! 💶';
              _body := 'Your wallet has been credited with €' || _adjustment.wallet_amount || '. (' || _adjustment.reason || ')';
            WHEN 'remove_money' THEN
              _title := 'Adjustment 📉';
              _body := 'Your wallet has been debited by €' || _adjustment.wallet_amount || '. (' || _adjustment.reason || ')';
          END CASE;
        END IF;

      WHEN 'task_reminder' THEN
        SELECT tt.title, ti.due_at, fs.timezone INTO _task, _due_at, _timezone
        FROM public.task_instances ti
        JOIN public.task_templates tt ON tt.id = ti.task_template_id AND tt.family_id = ti.family_id
        JOIN public.family_settings fs ON fs.family_id = ti.family_id
        WHERE ti.id = (NEW.metadata ->> 'task_instance_id')::uuid AND ti.family_id = _family_id;
        IF FOUND THEN
          _title := '⏰ Task reminder';
          _body := 'Don''t forget: "' || _task || '" is due before ' || to_char(_due_at AT TIME ZONE _timezone, 'HH24:MI') || '!';
        END IF;

      ELSE
        NULL;
    END CASE;

    IF _title IS NOT NULL AND _body IS NOT NULL THEN
      NEW.title := _title;
      NEW.body := _body;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'localize_notification : %', SQLERRM;
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.localize_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS localize_notification_before_insert ON public.notifications;
CREATE TRIGGER localize_notification_before_insert
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.localize_notification();
