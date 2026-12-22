import { describe, expect, it } from "vitest";
import { classifyJoinFamilyError, readJoinedFamily } from "@/lib/joinFamilyError";

describe("classifyJoinFamilyError", () => {
  it.each([
    ["invalid_invite_code", "invalidCode"],
    ["already_in_family", "alreadyInFamily"],
    ["Family member limit reached: maximum 1 child(ren) for free plan", "limitReached"],
    ["boom", "generic"],
  ])("classe « %s » en %s", (message, kind) => {
    expect(classifyJoinFamilyError(message)).toBe(kind);
  });

  it("reconnaît le blocage après trop de tentatives", () => {
    expect(classifyJoinFamilyError("too_many_attempts")).toBe("tooManyAttempts");
  });
});

describe("readJoinedFamily", () => {
  it("lit le foyer rejoint", () => {
    expect(readJoinedFamily({ joined_family_id: "b-id", joined_family_name: "Foyer B" })).toEqual({ id: "b-id", name: "Foyer B" });
  });

  it.each([[null], [[]], ["texte"], [{ joined_family_id: "b-id" }], [[{ joined_family_id: "b-id", joined_family_name: "Foyer B" }]]])(
    "traite %j comme un code refusé",
    (data) => {
      expect(readJoinedFamily(data)).toBeNull();
    },
  );
});
