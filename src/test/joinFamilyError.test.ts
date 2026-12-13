import { describe, expect, it } from "vitest";
import { classifyJoinFamilyError } from "@/lib/joinFamilyError";

describe("classifyJoinFamilyError", () => {
  it.each([
    ["invalid_invite_code", "invalidCode"],
    ["already_in_family", "alreadyInFamily"],
    ["Family member limit reached: maximum 1 child(ren) for free plan", "limitReached"],
    ["boom", "generic"],
  ])("classe « %s » en %s", (message, kind) => {
    expect(classifyJoinFamilyError(message)).toBe(kind);
  });
});
