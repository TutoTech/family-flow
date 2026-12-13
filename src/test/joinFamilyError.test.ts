import { describe, expect, it } from "vitest";
import { classifyJoinFamilyError } from "@/lib/joinFamilyError";

describe("classifyJoinFamilyError", () => {
  it("reconnaît un code d'invitation invalide", () => {
    expect(classifyJoinFamilyError("invalid_invite_code")).toBe("invalidCode");
  });

  it("reconnaît un compte déjà rattaché à un foyer", () => {
    expect(classifyJoinFamilyError("already_in_family")).toBe("alreadyInFamily");
  });

  it("reconnaît un quota de membres atteint", () => {
    expect(classifyJoinFamilyError("Family member limit reached: maximum 1 child(ren) for free plan")).toBe(
      "limitReached",
    );
  });

  it("renvoie generic pour toute autre erreur", () => {
    expect(classifyJoinFamilyError("boom")).toBe("generic");
    expect(classifyJoinFamilyError("")).toBe("generic");
  });
});
