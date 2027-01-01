/** Enregistre la langue affichée : la base écrit les notifications (cloche et push) dans celle du destinataire. */
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

const LocaleSync = () => {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const userId = user?.id;
  // Langue réellement affichée : « fr » ou « en », même pour un navigateur en « en-US » ou en allemand.
  const langue = i18n.resolvedLanguage;

  useEffect(() => {
    if (!userId || !langue) return;
    // « then » est obligatoire : le client Supabase n'envoie la requête qu'à ce moment. L'erreur est ignorée, car
    // l'interface peut être déployée avant la migration ; le prochain chargement de page refait l'appel.
    void supabase.rpc("set_my_locale", { _locale: langue }).then(
      () => undefined,
      () => undefined,
    );
  }, [userId, langue]);

  return null;
};

export default LocaleSync;
