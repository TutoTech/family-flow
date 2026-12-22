import "@testing-library/jest-dom";
import { afterAll } from "vitest";

// input-otp resynchronise son champ par setTimeout (0, 10 et 50 ms) sans jamais annuler ces minuteurs. Si un fichier
// de test se termine juste après une saisie, ils se déclenchent après le démontage de jsdom (« window is not
// defined »). On les laisse s'écouler avant la fin de chaque fichier.
afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
