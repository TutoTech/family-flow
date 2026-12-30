/**
 * Purge des photos de preuve expirées (issue #56).
 *
 * Appelée chaque heure par la tâche pg_cron « cleanup-evidence-photos » via private.invoke_edge_function().
 * Supabase Storage interdit DELETE FROM storage.objects : les fichiers se suppriment par l'API Storage,
 * puis on efface les lignes de task_evidence_photos correspondantes.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { enLots, estAppelServiceRole, trierOrphelins, trierPhotos } from "./selection.ts";

const BUCKET = "task-evidence";
const PHOTOS_PAR_APPEL = 1000;
const ORPHELINS_PAR_APPEL = 500;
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
      .select("id, storage_key, task_instance_id, task_instances(family_id)")
      .not("expires_at", "is", null)
      .lt("expires_at", new Date().toISOString())
      .is("deleted_at", null)
      .limit(PHOTOS_PAR_APPEL);
    if (erreurLecture) throw erreurLecture;

    const { fichiers, lignesSeules } = trierPhotos(
      (expirees ?? []).map((p) => {
        // PostgREST renvoie la tâche liée comme objet (relation plusieurs-à-un).
        const tache = p.task_instances as { family_id: string | null } | null;
        return {
          id: p.id,
          storage_key: p.storage_key,
          task_instance_id: p.task_instance_id,
          family_id: tache?.family_id ?? null,
        };
      })
    );

    const effacerLignes = async (ids: string[]) => {
      const { error } = await supabase.from("task_evidence_photos").delete().in("id", ids);
      if (error) throw error;
    };

    let supprimees = 0;
    for (const lot of enLots(fichiers, TAILLE_LOT)) {
      // Un fichier déjà absent n'est pas une erreur pour l'API Storage : la ligne sera quand même effacée.
      const { error: erreurStorage } = await supabase.storage
        .from(BUCKET)
        .remove(lot.map((p) => p.cle));
      if (erreurStorage) throw erreurStorage;

      await effacerLignes(lot.map((p) => p.id));
      supprimees += lot.length;
    }

    // Lignes suspectes : on les efface pour qu'elles ne bloquent pas les passages suivants,
    // sans jamais supprimer le fichier qu'elles désignent.
    for (const lot of enLots(lignesSeules, TAILLE_LOT)) {
      await effacerLignes(lot);
    }
    if (lignesSeules.length > 0) {
      console.warn(`cleanup-evidence-photos : ${lignesSeules.length} ligne(s) à clé invalide effacée(s) sans toucher au stockage`);
    }

    // Passe orphelins : objets du gabarit <foyer>/<tâche>/<fichier> créés il y a plus de 24 h et sans aucune
    // ligne task_evidence_photos (téléversements abandonnés). On ne touche à aucune ligne : il n'y en a pas.
    const { data: candidats, error: erreurOrphelins } = await supabase.rpc("list_orphan_evidence_objects", {
      _limit: ORPHELINS_PAR_APPEL,
    });
    if (erreurOrphelins) throw erreurOrphelins;

    const orphelins = trierOrphelins((candidats ?? []).map((o: { name: string }) => o.name));
    let orphelinsSupprimes = 0;
    for (const lot of enLots(orphelins, TAILLE_LOT)) {
      const { error } = await supabase.storage.from(BUCKET).remove(lot);
      if (error) throw error;
      orphelinsSupprimes += lot.length;
    }

    return json({ supprimees, lignes_seules: lignesSeules.length, orphelins_supprimes: orphelinsSupprimes });
  } catch (err) {
    console.error("cleanup-evidence-photos :", err);
    return json({ error: "La purge des photos a échoué." }, 500);
  }
});
