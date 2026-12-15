import { describe, expect, it } from "vitest";
import { missingDocuments, resolveRestriction } from "./restriction";

describe("resolveRestriction", () => {
  it("leaves common categories without friction", () => {
    expect(
      resolveRestriction(
        { restrictionLevel: "NONE", requiredBuyerDocTypes: [] },
        { restricted: false, requiredBuyerDocTypes: [] },
      ),
    ).toEqual({ restricted: false, requiredDocs: [] });
  });

  it("inherits the category restriction and merges product docs", () => {
    const info = resolveRestriction(
      {
        restrictionLevel: "RESTRICTED",
        requiredBuyerDocTypes: ["CRMV", "ALVARA"],
      },
      { requiredBuyerDocTypes: ["MAPA", "CRMV"] },
    );
    expect(info.restricted).toBe(true);
    expect(info.requiredDocs).toEqual(["CRMV", "ALVARA", "MAPA"]);
  });

  it("restricts a single flagged product inside a common category", () => {
    const info = resolveRestriction(
      { restrictionLevel: "NONE", requiredBuyerDocTypes: [] },
      { restricted: true, requiredBuyerDocTypes: ["CRMV"] },
    );
    expect(info).toEqual({ restricted: true, requiredDocs: ["CRMV"] });
  });
});

describe("missingDocuments", () => {
  it("lists required docs the buyer has not got approved", () => {
    expect(
      missingDocuments({ restricted: true, requiredDocs: ["CRMV", "ALVARA"] }, [
        "CRMV",
      ]),
    ).toEqual(["ALVARA"]);
  });
});
