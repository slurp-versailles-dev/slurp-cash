import { describe, expect, it } from "vitest";
import { parseAmount, toCents, formatEUR } from "@/lib/money";
import { addMonths, nextBusinessDay, parseFrenchDate, frenchHolidays, isoWeekday, addBusinessDays } from "@/lib/dates";

describe("montants", () => {
  it("lit les formats français et bancaires", () => {
    expect(parseAmount("1 234,56")).toBe(1234.56);
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1,234.56")).toBe(1234.56);
    expect(parseAmount("-12,5 €")).toBe(-12.5);
    expect(parseAmount("(45,00)")).toBe(-45);
    expect(parseAmount("12,30-")).toBe(-12.3);
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
  it("calcule en centimes sans erreur de flottant", () => {
    expect(toCents(0.1) + toCents(0.2)).toBe(30);
    expect(toCents("19,99")).toBe(1999);
  });
  it("formate en euros à la française", () => {
    expect(formatEUR(1234.5).replace(/\s/g, " ")).toBe("1 234,50 €");
  });
});

describe("dates", () => {
  it("borne les mois courts", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-15", 2)).toBe("2027-01-15");
  });
  it("lit les dates françaises et Excel", () => {
    expect(parseFrenchDate("31/12/2026")).toBe("2026-12-31");
    expect(parseFrenchDate("01.02.26")).toBe("2026-02-01");
    expect(parseFrenchDate("31/02/2026")).toBeNull();
    expect(parseFrenchDate(46387)).toBe("2026-12-31");
  });
  it("connaît les jours fériés et jours ouvrés", () => {
    expect(frenchHolidays(2027).has("2027-03-29")).toBe(true); // lundi de Pâques 2027
    expect(nextBusinessDay("2026-12-25")).toBe("2026-12-28"); // Noël vendredi → lundi
    expect(isoWeekday("2026-12-17")).toBe(4);
    expect(addBusinessDays("2026-12-18", 1)).toBe("2026-12-21"); // vendredi + 1 jour ouvré = lundi
  });
});
