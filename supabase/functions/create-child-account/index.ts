import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { name, family_invite_code, password } = await req.json();

    if (!name || !family_invite_code || !password) {
      return new Response(
        JSON.stringify({ error: "name, family_invite_code and password are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (password.length < 6) {
      return new Response(
        JSON.stringify({ error: "password_too_short" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client admin (service role) pour créer des utilisateurs et contourner les RLS
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // ── Étape 1 : Valider le code famille (essais ratés comptés par appareil côté base) ──
    // L'adresse du client est transmise en paramètre : l'appel PostgREST ci-dessous porte les en-têtes de la fonction.
    const { data: families, error: familyError } = await adminClient.rpc("find_family_for_child_signup", {
      _invite_code: family_invite_code,
      _forwarded_for: req.headers.get("x-forwarded-for"),
    });

    if (familyError?.message?.includes("too_many_attempts")) {
      return new Response(
        JSON.stringify({ error: "too_many_attempts" }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (familyError) {
      return new Response(
        JSON.stringify({ error: "invite_code_check_failed" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const found = Array.isArray(families) ? families[0] : undefined;
    if (!found) {
      return new Response(
        JSON.stringify({ error: "invalid_invite_code" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const family = {
      id: found.found_family_id as string,
      name: found.found_family_name as string,
      plan: found.found_family_plan as string,
    };

    // ── Étape 2 : Vérifier les limites du plan ──
    const { data: existingMembers } = await adminClient
      .from("profiles")
      .select("user_id")
      .eq("family_id", family.id);

    const memberIds = (existingMembers ?? []).map((m) => m.user_id);

    if (memberIds.length > 0) {
      const { data: roles } = await adminClient
        .from("user_roles")
        .select("user_id, role")
        .in("user_id", memberIds);

      const childCount = (roles ?? []).filter((r) => r.role === "child").length;

      if (family.plan === "free" && childCount >= 1) {
        return new Response(
          JSON.stringify({ error: "plan_limit_reached" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ── Étape 3 : Vérifier l'unicité du prénom dans la famille ──
    const { data: existingChild } = await adminClient
      .from("profiles")
      .select("user_id")
      .eq("family_id", family.id)
      .ilike("name", name.trim());

    if (existingChild && existingChild.length > 0) {
      return new Response(
        JSON.stringify({ error: "name_already_taken" }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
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
      return new Response(
        JSON.stringify({ error: createError?.message ?? "user_creation_failed" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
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
      await adminClient.auth.admin.deleteUser(newUser.user.id);
      return new Response(
        JSON.stringify({ error: "profile_not_created_by_trigger" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Mise à jour via RPC SECURITY DEFINER avec statement_timeout étendu (60s)
    // car le trigger de seed (20 task_templates + instances) peut être lent.
    const { error: profileError } = await adminClient.rpc("attach_child_to_family", {
      _user_id: newUser.user.id,
      _family_id: family.id,
    });

    if (profileError) {
      // Rollback : supprimer l'utilisateur créé pour éviter un compte orphelin
      await adminClient.auth.admin.deleteUser(newUser.user.id);
      return new Response(
        JSON.stringify({
          error: "profile_update_failed",
          details: profileError.message,
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, auth_email: syntheticEmail, family_name: family.name }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
