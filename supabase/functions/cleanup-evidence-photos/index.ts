/**
 * Purge des photos de preuve expirées (issue #56).
 *
 * Appelée chaque heure par la tâche pg_cron « cleanup-evidence-photos » via private.invoke_edge_function().
 * Supabase Storage interdit DELETE FROM storage.objects : les fichiers se suppriment par l'API Storage,
 * puis on efface les lignes de task_evidence_photos correspondantes.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { enLots, estAppelServiceRole, photosSupprimables } from "./selection.ts";

const BUCKET = "task-evidence";
const PHOTOS_PAR_APPEL = 1000;
const TAILLE_LOT = 100;

const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  const cleServiceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  // Fonction d'administration : refusée à tout porteur de la clé anonyme ou d'une session utilisateur.
  if (!estAppelServiceRole(req.headers.get("Authorization"), cleServiceRole)) {
    return json({ error: "Accès refusé" }, 401);
  }

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, cleServiceRole!);

    const { data: expirees, error: erreurLecture } = await supabase
      .from("task_evidence_photos")
      .select("id, storage_key")
      .not("expires_at", "is", null)
      .lt("expires_at", new Date().toISOString())
      .is("deleted_at", null)
      .limit(PHOTOS_PAR_APPEL);
    if (erreurLecture) throw erreurLecture;

    const photos = photosSupprimables(expirees ?? []);
    let supprimees = 0;

    for (const lot of enLots(photos, TAILLE_LOT)) {
      // Un fichier déjà absent n'est pas une erreur pour l'API Storage : la ligne sera quand même effacée.
      const { error: erreurStorage } = await supabase.storage
        .from(BUCKET)
        .remove(lot.map((p) => p.storage_key));
      if (erreurStorage) throw erreurStorage;

      const { error: erreurBase } = await supabase
        .from("task_evidence_photos")
        .delete()
        .in("id", lot.map((p) => p.id));
      if (erreurBase) throw erreurBase;

      supprimees += lot.length;
    }

    return json({ supprimees, ignorees: (expirees?.length ?? 0) - photos.length });
  } catch (err) {
    console.error("cleanup-evidence-photos :", err);
    return json({ error: "La purge des photos a échoué." }, 500);
  }
});
