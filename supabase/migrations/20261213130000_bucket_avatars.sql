-- Avatars dans un bucket privé dédié, référencés par leur chemin (issue #57).
--
-- Avant : la photo allait dans le bucket des photos de preuve (task-evidence, préfixe avatars/) et
-- profiles.avatar_url recevait une URL signée valable 7 jours, jamais renouvelée : l'avatar disparaissait.
-- Après : la photo va dans le bucket « avatars » sous <user_id>/avatar ; avatar_url garde ce chemin et
-- l'application signe une URL courte à chaque affichage. Les photos des enfants restent privées.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  false,
  2097152, -- 2 Mio, la limite déjà appliquée par l'interface
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO NOTHING;

-- Lecture : son propre avatar et ceux des membres de son foyer (sélecteur de profil, carte famille).
DROP POLICY IF EXISTS "Avatars lisibles par le foyer" ON storage.objects;
CREATE POLICY "Avatars lisibles par le foyer"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'avatars'
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      -- « objects.name » et non « name » : dans cette sous-requête, « name » désignerait profiles.name.
      WHERE p.user_id::text = (storage.foldername(objects.name))[1]
        AND p.family_id IS NOT NULL
        AND p.family_id = public.get_user_family_id(auth.uid())
    )
  )
);

-- Écriture : chacun ne gère que son propre dossier <user_id>/.
DROP POLICY IF EXISTS "Avatars : envoi dans son dossier" ON storage.objects;
CREATE POLICY "Avatars : envoi dans son dossier"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Avatars : remplacement dans son dossier" ON storage.objects;
CREATE POLICY "Avatars : remplacement dans son dossier"
ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text)
WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Avatars : suppression dans son dossier" ON storage.objects;
CREATE POLICY "Avatars : suppression dans son dossier"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Reprise des anciennes valeurs : une URL signée vers task-evidence/avatars/<user_id>.<ext> devient le
-- chemin <user_id>/avatar du nouveau bucket. Les fichiers eux-mêmes se copient par l'API Storage (SQL ne
-- peut pas déplacer un fichier) ; tant qu'un fichier manque, l'application affiche les initiales.
UPDATE public.profiles
SET avatar_url = user_id::text || '/avatar'
WHERE avatar_url ~ '/storage/v1/object/sign/task-evidence/avatars/';
