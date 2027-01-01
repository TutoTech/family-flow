import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import i18next from "i18next";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";
import FaqSection from "@/components/landing/FaqSection";

const NUMEROS = Array.from({ length: 12 }, (_, i) => i + 1);

async function verifierFaq(lng: "fr" | "en") {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng,
    // Comme en production : une clé absente en anglais retombe sur le français, le test doit le voir.
    fallbackLng: "fr",
    resources: { fr: { translation: fr }, en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  const attendu: Record<string, string> = (lng === "fr" ? fr : en).faq;
  const utilisateur = userEvent.setup();

  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <FaqSection />
    </I18nextProvider>,
  );

  expect(screen.getByText(attendu.badge, { selector: "span" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: attendu.title })).toBeInTheDocument();
  expect(screen.getByText(attendu.subtitle)).toBeInTheDocument();
  expect(screen.getAllByRole("button")).toHaveLength(NUMEROS.length);

  for (const n of NUMEROS) {
    await utilisateur.click(screen.getByRole("button", { name: attendu[`q${n}`] }));
    expect(screen.getByRole("region")).toHaveTextContent(attendu[`a${n}`]);
    expect(container.textContent).not.toContain("faq.");
  }
}

describe("FaqSection : traductions", () => {
  it("FAQ en anglais", async () => {
    // Sans cette garde, un texte français recopié dans en.json passerait inaperçu.
    const identiques = Object.keys(en.faq).filter((cle) => en.faq[cle as keyof typeof en.faq] === fr.faq[cle as keyof typeof fr.faq]);
    expect(identiques).toEqual(["badge"]);

    await verifierFaq("en");
  });

  it("FAQ en français", async () => {
    await verifierFaq("fr");
  });
});
