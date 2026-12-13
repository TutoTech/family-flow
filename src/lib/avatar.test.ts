import { describe, it, expect } from "vitest";
import { avatarStoragePath, parseAvatar } from "./avatar";

describe("parseAvatar", () => {
  it("reconnaît l'absence d'avatar", () => {
    expect(parseAvatar(null)).toEqual({ kind: "none" });
    expect(parseAvatar("  ")).toEqual({ kind: "none" });
  });

  it("reconnaît un emoji", () => {
    expect(parseAvatar("🦊")).toEqual({ kind: "emoji", emoji: "🦊" });
  });

  it("reconnaît un chemin du bucket avatars, à signer à l'affichage", () => {
    const chemin = avatarStoragePath("8f0c-uuid");
    expect(chemin).toBe("8f0c-uuid/avatar");
    expect(parseAvatar(chemin)).toEqual({ kind: "storage", path: "8f0c-uuid/avatar" });
  });

  it("garde une ancienne URL telle quelle", () => {
    const url = "https://supabase.example.org/storage/v1/object/sign/task-evidence/avatars/u.png?token=x";
    expect(parseAvatar(url)).toEqual({ kind: "url", url });
  });
});
