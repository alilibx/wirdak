import { describe, expect, it } from "vitest";
import { countries, countryName, defaultCountry } from "./countries";

describe("countries", () => {
  it("lists the Gulf first, then each other country once", () => {
    const codes = countries().map((c) => c.code);
    expect(codes.slice(0, 6)).toEqual(["AE", "SA", "KW", "QA", "BH", "OM"]);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of countries()) expect(c.dial).toMatch(/^[1-9]\d{0,2}$/);
  });

  it("names a country in Arabic", () => {
    expect(countryName("EG")).toBe("مصر");
  });

  it("starts where the phone's clock is, and on the UAE when it can't tell", () => {
    expect(defaultCountry("Asia/Riyadh")).toBe("SA");
    expect(defaultCountry("Africa/Cairo")).toBe("EG");
    expect(defaultCountry("America/Chicago")).toBe("US");
    expect(defaultCountry("America/Toronto")).toBe("CA");
    expect(defaultCountry("Australia/Sydney")).toBe("AU");
    expect(defaultCountry("Asia/Tokyo")).toBe("AE");
    expect(defaultCountry("UTC")).toBe("AE");
  });

  it("every country a time zone points to is in the list", () => {
    const codes = new Set(countries().map((c) => c.code));
    for (const zone of ["Asia/Dubai", "Asia/Hebron", "Europe/Stockholm"]) {
      expect(codes.has(defaultCountry(zone))).toBe(true);
    }
  });
});
