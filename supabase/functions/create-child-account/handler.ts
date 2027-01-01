import type { SupabaseClient } from "@supabase/supabase-js";
import { erreurInterne, json } from "../_shared/http.ts";
import { journaliserErreur } from "../_shared/journalErreur.ts";

/** Supprime le compte qu'une inscription inachevée laisserait derrière elle. */
async function supprimerCompte(adminClient: SupabaseClient, userId: string): Promise<void> {
  const { error } = await adminClient.auth.admin.deleteUser(userId);
  if (error) journaliserErreur("create-child-account : compte orphelin non supprimé", error);
}

/** Inscrit un enfant dans le foyer désigné par le code famille (appelant anonyme). */
export async function handleCreateChildAccount(req: Request, adminClient: SupabaseClient): Promise<Response> {
  try {
    const corps = await req.json().catch(() => null);
    const { name, family_invite_code, password } = corps ?? {};

    if (
      typeof name !== "string" || typeof family_invite_code !== "string" || typeof password !== "string" ||
      !name.trim() || !family_invite_code || !password
    ) {
      return json({ error: "invalid_payload" }, 400);
    }

    if (password.length < 6) {
      return json({ error: "password_too_short" }, 400);
    }

    // ── Étape 1 : Valider le code famille (essais ratés comptés par appareil côté base) ──
    // L'adresse du client est transmise en paramètre : l'appel PostgREST ci-dessous porte les en-têtes de la fonction.
    const { data: families, error: familyError } = await adminClient.rpc("find_family_for_child_signup", {
      _invite_code: family_invite_code,
      _forwarded_for: req.headers.get("x-forwarded-for"),
    });

    if (familyError?.message?.includes("too_many_attempts")) {
      return json({ error: "too_many_attempts" }, 429);
    }
    if (familyError) {
      return json({ error: "invite_code_check_failed" }, 500);
    }

    const found = Array.isArray(families) ? families[0] : undefined;
    if (!found) {
      return json({ error: "invalid_invite_code" }, 404);
    }
    const family = {
      id: found.found_family_id as string,
      name: found.found_family_name as string,
      plan: found.found_family_plan as string,
    };

    // ── Étape 2 : Vérifier les limites du plan ──
    const { data: existingMembers, error: membersError } = await adminClient
      .from("profiles")
      .select("user_id, name")
      .eq("family_id", family.id);
    // Sans la liste des membres, ni le quota ni le prénom ne peuvent être contrôlés.
    if (membersError) return erreurInterne("create-child-account : lecture des membres", membersError);

    const memberIds = (existingMembers ?? []).map((m) => m.user_id);

    if (memberIds.length > 0) {
      const { data: roles, error: rolesError } = await adminClient
        .from("user_roles")
        .select("user_id, role")
        .in("user_id", memberIds);
      if (rolesError) return erreurInterne("create-child-account : lecture des rôles", rolesError);

      const childCount = (roles ?? []).filter((r) => r.role === "child").length;

      if (family.plan === "free" && childCount >= 1) {
        return json({ error: "plan_limit_reached" }, 403);
      }
    }

    // ── Étape 3 : Vérifier l'unicité du prénom dans la famille ──
    // Comparaison exacte, comme lower(trim(name)) de get_child_login_email : ilike prendrait % et _ pour des jokers.
    const prenom = name.trim().toLowerCase();
    if ((existingMembers ?? []).some((m) => (m.name ?? "").trim().toLowerCase() === prenom)) {
      return json({ error: "name_already_taken" }, 409);
    }

    // ── Étape 4 : Générer un email synthétique unique ──
    const syntheticEmail = `${crypto.randomUUID()}@child.stoprepeat.app`;

    // ── Étape 5 : Créer le compte auth (email confirmé d'office, pas d'email envoyé) ──
    const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
      email: syntheticEmail,
      password,
      email_confirm: true,
      user_metadata: { name: name.trim(), role: "child" },
    });

    if (createError || !newUser.user) {
      return erreurInterne("create-child-account : création du compte", createError, "user_creation_failed");
    }

    // ── Étape 6 : Associer l'enfant à la famille ──
    // On attend que le trigger handle_new_user() ait créé le profil (polling).
    let profileExists = false;
    let attempts = 0;
    while (!profileExists && attempts < 10) {
      await new Promise((r) => setTimeout(r, 200));
      const { data: p } = await adminClient
        .from("profiles")
        .select("user_id")
        .eq("user_id", newUser.user.id)
        .maybeSingle();
      profileExists = !!p;
      attempts++;
    }

    if (!profileExists) {
      await supprimerCompte(adminClient, newUser.user.id);
      return json({ error: "profile_not_created_by_trigger" }, 500);
    }

    // Mise à jour via RPC SECURITY DEFINER avec statement_timeout étendu (60s)
    // car le trigger de seed (20 task_templates + instances) peut être lent.
    const { error: profileError } = await adminClient.rpc("attach_child_to_family", {
      _user_id: newUser.user.id,
      _family_id: family.id,
    });

    if (profileError) {
      // Rollback : supprimer l'utilisateur créé pour éviter un compte orphelin
      await supprimerCompte(adminClient, newUser.user.id);
      return erreurInterne("create-child-account : rattachement au foyer", profileError, "profile_update_failed");
    }

    return json({ success: true, auth_email: syntheticEmail, family_name: family.name });
  } catch (err) {
    return erreurInterne("create-child-account : exception", err);
  }
}
