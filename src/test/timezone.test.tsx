import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  role: "parent" as "parent" | "child",
  /** Réponses programmables de la base doublée. */
  timezone: "Europe/Paris",
  updateResult: { error: null as { message: string } | null },
  updateMock: vi.fn(),
  taskDateEq: vi.fn(),
  settingsDelay: { promise: null as Promise<void> | null },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  rpcMock: vi.fn(),
}));

// Base doublée : family_settings (lecture, mise à jour), task_instances (filtre sur la date) et profiles.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpcMock,
    from: (table: string) => {
      if (table === "family_settings") {
        return {
          select: (colonnes: string) => ({
            eq: () => {
              const ligne = {
                points_to_money_rate: 0.1,
                streak_bonus_percent: 10,
                penalty_threshold_per_day: 3,
                tts_delay_minutes: 5,
                parent_alert_delay_minutes: 15,
                photo_retention_days: 7,
                currency: "EUR",
                auto_validate_after_midnight: false,
                timezone: mocks.timezone,
              };
              const reponse = async () => {
                await mocks.settingsDelay.promise;
                return { data: ligne, error: null };
              };
              // Le hook lit uniquement la colonne timezone (maybeSingle) ; la page lit toute la ligne (single).
              return colonnes === "timezone"
                ? { maybeSingle: async () => ({ data: { timezone: mocks.timezone }, error: null }) }
                : { single: reponse };
            },
          }),
          update: (charge: unknown) => ({
            eq: async () => {
              mocks.updateMock(charge);
              return mocks.updateResult;
            },
          }),
        };
      }
      if (table === "task_instances") {
        return {
          select: () => ({
            eq: () => ({
              eq: async (colonne: string, valeur: string) => {
                mocks.taskDateEq(colonne, valeur);
                return { data: [], error: null };
              },
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: { pin_code_hash: null }, error: null }) }) }),
      };
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1" }, profile: { family_id: "fam-1" }, role: mocks.role }),
}));
vi.mock("@/hooks/useProfileSwitch", () => ({ useProfileSwitch: () => ({}) }));
vi.mock("@/hooks/useSkin", () => ({ useSkin: () => ({ skin: "maison", setSkin: vi.fn() }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/dashboard/SetPinDialog", () => ({ default: () => null }));
vi.mock("react-i18next", () => {
  const t = (cle: string) => cle;
  const i18n = { language: "fr", changeLanguage: vi.fn() };
  return { useTranslation: () => ({ t, i18n }) };
});

// Radix Select n'est pas pilotable sans souris réelle dans jsdom : une liste native la remplace ici.
// Le rendu réel est vérifié par le script Playwright (390 et 1440 px).
vi.mock("@/components/ui/select", () => {
  const Marqueur = ({ children }: { children?: ReactNode }) => <>{children}</>;
  type ItemProps = { value: string; children: ReactNode };
  const parcourir = (noeud: ReactNode, visite: (el: ReactElement) => void) =>
    Children.forEach(noeud, (enfant) => {
      if (!isValidElement(enfant)) return;
      visite(enfant);
      parcourir((enfant.props as { children?: ReactNode }).children, visite);
    });
  const SelectItem = ({ children }: ItemProps) => <>{children}</>;
  const SelectTrigger = ({ children }: { id?: string; children?: ReactNode }) => <>{children}</>;
  const Select = ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
  }) => {
    const options: ItemProps[] = [];
    let declencheur: { id?: string } = {};
    parcourir(children, (el) => {
      if (el.type === SelectItem) options.push(el.props as ItemProps);
      if (el.type === SelectTrigger) declencheur = el.props as { id?: string };
    });
    return (
      <select id={declencheur.id} value={value} onChange={(e) => onValueChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.children}</option>
        ))}
      </select>
    );
  };
  return { Select, SelectTrigger, SelectItem, SelectContent: Marqueur, SelectValue: Marqueur };
});

import { dateDHierDansFuseau, dateDuJourDansFuseau } from "../../supabase/functions/_shared/fuseau";
import {
  calculerHierParFoyer,
  conserverInstancesDHier,
  lireHierParFoyer,
  listerDatesDHierDistinctes,
} from "../../supabase/functions/daily-task-reset/logique";
import { DEFAULT_TIMEZONE, formatTimeInTimezone, getSupportedTimezones, getTodayInTimezone } from "@/lib/timezone";
import { useTodayTasks } from "@/hooks/useTasks";
import FamilySettingsPage from "@/pages/FamilySettings";

// 2026-12-14 23:30 UTC = 2026-12-15 00:30 à Paris (UTC+1 l'hiver).
const MINUIT_PARIS_PLUS_30 = new Date("2026-12-14T23:30:00Z");

describe("CA-06 : getTodayInTimezone", () => {
  it("retourne le jour du foyer, pas celui de l'UTC", () => {
    expect(getTodayInTimezone("Europe/Paris", new Date("2026-12-15T00:30:00+01:00"))).toBe("2026-12-15");
    expect(getTodayInTimezone("UTC", new Date("2026-12-15T00:30:00+01:00"))).toBe("2026-12-14");
    // L'ancien calcul, qui échoue pour un foyer parisien entre 00:00 et 01:00/02:00.
    expect(MINUIT_PARIS_PLUS_30.toISOString().split("T")[0]).toBe("2026-12-14");
  });

  it("prend l'heure d'été en compte (UTC+2)", () => {
    expect(getTodayInTimezone("Europe/Paris", new Date("2026-07-14T22:30:00Z"))).toBe("2026-07-15");
  });

  it("se replie sur Europe/Paris sans lever d'exception si le fuseau est nul, vide ou invalide", () => {
    for (const fuseau of [null, undefined, "", "Mars/Olympus"]) {
      expect(() => getTodayInTimezone(fuseau, MINUIT_PARIS_PLUS_30)).not.toThrow();
      expect(getTodayInTimezone(fuseau, MINUIT_PARIS_PLUS_30)).toBe("2026-12-15");
    }
    expect(DEFAULT_TIMEZONE).toBe("Europe/Paris");
  });
});

describe("formatTimeInTimezone et getSupportedTimezones", () => {
  it("affiche l'heure limite dans le fuseau du foyer, hiver comme été", () => {
    expect(formatTimeInTimezone("2026-01-15T19:00:00Z", "Europe/Paris", "fr-FR")).toBe("20:00");
    expect(formatTimeInTimezone("2026-07-15T18:00:00Z", "Europe/Paris", "fr-FR")).toBe("20:00");
    expect(formatTimeInTimezone("2026-01-15T19:00:00Z", "America/New_York", "fr-FR")).toBe("14:00");
  });

  it("n'affiche jamais « 24:00 » à minuit et se replie sur Europe/Paris si le fuseau est invalide", () => {
    expect(formatTimeInTimezone("2026-01-14T23:00:00Z", "Europe/Paris", "fr-FR")).toBe("00:00");
    expect(formatTimeInTimezone("2026-01-15T19:00:00Z", "Mars/Olympus", "fr-FR")).toBe("20:00");
  });

  it("propose Europe/Paris en tête, sans doublon", () => {
    const fuseaux = getSupportedTimezones();
    expect(fuseaux[0]).toBe("Europe/Paris");
    expect(new Set(fuseaux).size).toBe(fuseaux.length);
    expect(fuseaux).toContain("America/Montreal");
  });
});

describe("CA-09 : calculs de dates des Edge Functions, foyers multi-fuseaux", () => {
  it("à 23:30 UTC, aujourd'hui et hier diffèrent entre Paris et New York", () => {
    expect(dateDuJourDansFuseau("Europe/Paris", MINUIT_PARIS_PLUS_30)).toBe("2026-12-15");
    expect(dateDHierDansFuseau("Europe/Paris", MINUIT_PARIS_PLUS_30)).toBe("2026-12-14");
    expect(dateDuJourDansFuseau("America/New_York", MINUIT_PARIS_PLUS_30)).toBe("2026-12-14");
    expect(dateDHierDansFuseau("America/New_York", MINUIT_PARIS_PLUS_30)).toBe("2026-12-13");
  });

  it("calcule la veille sur le calendrier, y compris aux changements de mois et d'année", () => {
    expect(dateDHierDansFuseau("Europe/Paris", new Date("2027-01-01T10:00:00Z"))).toBe("2026-12-31");
    expect(dateDHierDansFuseau("Europe/Paris", new Date("2026-03-01T10:00:00Z"))).toBe("2026-02-28");
  });

  it("daily-task-reset : une instance n'est en retard que pour la veille locale de son foyer", () => {
    const hier = calculerHierParFoyer(
      [
        { family_id: "paris", timezone: "Europe/Paris" },
        { family_id: "ny", timezone: "America/New_York" },
        { family_id: "invalide", timezone: "Mars/Olympus" },
      ],
      MINUIT_PARIS_PLUS_30,
    );
    expect(hier.get("paris")).toBe("2026-12-14");
    expect(hier.get("ny")).toBe("2026-12-13");
    expect(hier.get("invalide")).toBe("2026-12-14");
    expect(listerDatesDHierDistinctes(hier, MINUIT_PARIS_PLUS_30).sort()).toEqual(["2026-12-13", "2026-12-14"]);

    const instances = [
      { id: "p-hier", family_id: "paris", scheduled_for_date: "2026-12-14" },
      { id: "p-avant", family_id: "paris", scheduled_for_date: "2026-12-13" },
      { id: "ny-hier", family_id: "ny", scheduled_for_date: "2026-12-13" },
      { id: "ny-aujourdhui", family_id: "ny", scheduled_for_date: "2026-12-14" },
      { id: "sans-reglage", family_id: "inconnu", scheduled_for_date: "2026-12-14" },
    ];
    expect(conserverInstancesDHier(instances, hier, MINUIT_PARIS_PLUS_30).map((i) => i.id)).toEqual([
      "p-hier",
      "ny-hier",
      "sans-reglage",
    ]);
  });
});

describe("daily-task-reset : lecture des fuseaux (B-reset-fuseau-query)", () => {
  const source = (reponse: { data: unknown; error: { message: string } | null }) => {
    const select = vi.fn(async () => reponse);
    return { select, from: vi.fn(() => ({ select })) };
  };

  it("lève si la lecture de family_settings échoue, sans repli silencieux sur Europe/Paris", async () => {
    const double = source({ data: null, error: { message: "panne" } });
    await expect(lireHierParFoyer(double, MINUIT_PARIS_PLUS_30)).rejects.toThrow("panne");
    expect(double.from).toHaveBeenCalledWith("family_settings");
  });

  it("lève si la réponse n'est pas une liste", async () => {
    await expect(lireHierParFoyer(source({ data: null, error: null }), MINUIT_PARIS_PLUS_30)).rejects.toThrow();
  });

  it("retourne la veille locale de chaque foyer et ignore les lignes mal formées", async () => {
    const hier = await lireHierParFoyer(
      source({
        data: [{ family_id: "ny", timezone: "America/New_York" }, { family_id: "p", timezone: null }, null, { timezone: "UTC" }],
        error: null,
      }),
      MINUIT_PARIS_PLUS_30,
    );
    expect(Object.fromEntries(hier)).toEqual({ ny: "2026-12-13", p: "2026-12-14" });
  });
});

function envelopper(enfant: ReactNode, client: QueryClient, chemin = "/settings") {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[chemin]}>{enfant}</MemoryRouter>
    </QueryClientProvider>
  );
}

function nouveauClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}

describe("CA-07 : useTodayTasks dans le fuseau du foyer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MINUIT_PARIS_PLUS_30);
    mocks.taskDateEq.mockReset();
    mocks.rpcMock.mockReset();
    mocks.rpcMock.mockResolvedValue({ data: null, error: null });
    mocks.timezone = "Europe/Paris";
  });
  afterEach(() => vi.useRealTimers());

  it("filtre sur le jour de Paris à 23:30 UTC et place le fuseau dans la clé de requête", async () => {
    const client = nouveauClient();
    renderHook(() => useTodayTasks(), { wrapper: ({ children }) => envelopper(children, client) });

    await waitFor(() => expect(mocks.taskDateEq).toHaveBeenCalledWith("scheduled_for_date", "2026-12-15"));
    const cles = client.getQueryCache().findAll({ queryKey: ["today-tasks"] }).map((q) => q.queryKey);
    expect(cles).toContainEqual(["today-tasks", "fam-1", "Europe/Paris", "2026-12-15"]);
  });

  it("recharge les tâches quand le fuseau du foyer change, même à date locale identique", async () => {
    const client = nouveauClient();
    const { result } = renderHook(() => useTodayTasks(), { wrapper: ({ children }) => envelopper(children, client) });
    await waitFor(() => expect(mocks.taskDateEq).toHaveBeenCalledTimes(1));
    expect(result.current.timezone).toBe("Europe/Paris");

    // Autre fuseau, même jour local à 23:30 UTC ? Non : à Londres (UTC+0) c'est encore le 14. On vérifie donc
    // d'abord un changement à date locale identique (Berlin, 15), puis un changement de date (Londres, 14).
    client.setQueryData(["family-timezone", "fam-1"], "Europe/Berlin");
    await waitFor(() => expect(mocks.taskDateEq).toHaveBeenCalledTimes(2));
    expect(mocks.taskDateEq).toHaveBeenLastCalledWith("scheduled_for_date", "2026-12-15");

    client.setQueryData(["family-timezone", "fam-1"], "Europe/London");
    await waitFor(() => expect(mocks.taskDateEq).toHaveBeenCalledTimes(3));
    expect(mocks.taskDateEq).toHaveBeenLastCalledWith("scheduled_for_date", "2026-12-14");
  });
});

describe("FamilySettings : fuseau horaire", () => {
  const lire = () => screen.getByLabelText("settings.timezoneLabel") as HTMLSelectElement;

  beforeEach(() => {
    mocks.role = "parent";
    mocks.timezone = "Europe/Paris";
    mocks.updateResult = { error: null };
    mocks.settingsDelay.promise = null;
    [mocks.updateMock, mocks.toastSuccess, mocks.toastError].forEach((m) => m.mockReset());
  });

  it("CA-08 : charge, enregistre le fuseau choisi, invalide les caches et confirme", async () => {
    let liberer: () => void = () => {};
    mocks.settingsDelay.promise = new Promise<void>((resolve) => { liberer = resolve; });
    const client = nouveauClient();
    const invalider = vi.spyOn(client, "invalidateQueries");
    const { container } = render(envelopper(<FamilySettingsPage />, client));

    // État de chargement : indicateur visible, aucun sélecteur.
    expect(container.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.queryByLabelText("settings.timezoneLabel")).toBeNull();
    liberer();

    await waitFor(() => expect(lire().value).toBe("Europe/Paris"));
    const utilisateur = userEvent.setup();
    await utilisateur.selectOptions(lire(), "America/Montreal");
    await utilisateur.click(screen.getByRole("button", { name: "settings.saveButton" }));

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("settings.saved"));
    expect(mocks.updateMock).toHaveBeenCalledWith(expect.objectContaining({ timezone: "America/Montreal" }));
    expect(invalider).toHaveBeenCalledWith({ queryKey: ["family-timezone"] });
    expect(invalider).toHaveBeenCalledWith({ queryKey: ["today-tasks"] });
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("CA-08 : un enfant est redirigé vers /dashboard et ne voit pas les réglages", async () => {
    mocks.role = "child";
    render(
      envelopper(
        <Routes>
          <Route path="/settings" element={<FamilySettingsPage />} />
          <Route path="/dashboard" element={<p>tableau de bord</p>} />
        </Routes>,
        nouveauClient(),
      ),
    );
    expect(await screen.findByText("tableau de bord")).toBeInTheDocument();
    expect(screen.queryByLabelText("settings.timezoneLabel")).toBeNull();
  });

  it("ca11_erreur_sauvegarde_timezone : toast d'erreur, valeur conservée, aucun cache invalidé", async () => {
    mocks.updateResult = { error: { message: "boom" } };
    const client = nouveauClient();
    const invalider = vi.spyOn(client, "invalidateQueries");
    render(envelopper(<FamilySettingsPage />, client));

    await waitFor(() => expect(lire().value).toBe("Europe/Paris"));
    const utilisateur = userEvent.setup();
    await utilisateur.selectOptions(lire(), "America/Montreal");
    await utilisateur.click(screen.getByRole("button", { name: "settings.saveButton" }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("settings.saveError"));
    expect(lire().value).toBe("America/Montreal");
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(invalider).not.toHaveBeenCalledWith({ queryKey: ["family-timezone"] });
    expect(invalider).not.toHaveBeenCalledWith({ queryKey: ["today-tasks"] });
  });

  it("conserve dans la liste un fuseau enregistré que le navigateur ne propose pas", async () => {
    mocks.timezone = "Europe/Kyiv-inconnu";
    render(envelopper(<FamilySettingsPage />, nouveauClient()));
    await waitFor(() => expect(lire().value).toBe("Europe/Kyiv-inconnu"));
  });
});
