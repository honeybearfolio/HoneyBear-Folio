import { describe, expect, it } from "vitest";
import {
  exportOfx,
  exportQif,
  parseOfxText,
  parseQifText,
} from "../../utils/financial-formats";

describe("financial formats", () => {
  it("parses OFX statement transactions and account metadata", () => {
    const ofx = [
      "<OFX>",
      "<CURDEF>USD",
      "<BANKACCTFROM><ACCTID>12345",
      "<BANKTRANLIST>",
      "<STMTTRN>",
      "<TRNTYPE>DEBIT",
      "<DTPOSTED>20240507120000[-5:EST]",
      "<TRNAMT>-12.50",
      "<NAME>Joe&apos;s Cafe",
      "<MEMO>Lunch &amp; coffee",
      "<CHECKNUM>123",
      "</STMTTRN>",
      "</BANKTRANLIST>",
      "</OFX>",
    ].join("\n");

    expect(parseOfxText(ofx)).toEqual([
      {
        date: "2024-05-07",
        account: "12345",
        payee: "Joe's Cafe",
        amount: -12.5,
        category: "",
        notes: "Lunch & coffee Check 123",
        currency: "USD",
      },
    ]);
  });

  it("parses QIF transactions, account sections and legacy dates", () => {
    const qif = [
      "!Account",
      "NChecking",
      "TBank",
      "^",
      "!Type:Bank",
      "D5/7'24",
      "T-12.50",
      "PJoe's Cafe",
      "LCoffee",
      "MLunch",
      "^",
    ].join("\n");

    expect(parseQifText(qif, "statement")).toEqual([
      {
        date: "2024-05-07",
        account: "Checking",
        payee: "Joe's Cafe",
        amount: -12.5,
        category: "Coffee",
        notes: "Lunch",
      },
    ]);
  });

  it("exports QIF account sections and transaction fields", () => {
    const content = exportQif(
      [
        {
          id: 1,
          date: "2024-05-07",
          amount: -12.5,
          payee: "Joe's Cafe",
          category: "Coffee",
          notes: "Lunch",
          account_id: 2,
        },
      ],
      [{ id: 2, name: "Checking" }],
    );

    expect(content).toContain("!Account\nNChecking\nTBank\n^\n!Type:Bank");
    expect(content).toContain(
      "D05/07/2024\nT-12.5\nPJoe's Cafe\nLCoffee\nMLunch\n^",
    );
  });

  it("exports separate OFX statements for accounts with encoded text", () => {
    const content = exportOfx(
      [
        {
          id: 1,
          date: "2024-05-07",
          amount: -12.5,
          payee: "Joe & Co",
          category: "Coffee",
          notes: "Lunch",
          account_id: 2,
        },
      ],
      [{ id: 2, name: "Checking", currency: "USD" }],
      "EUR",
      "2024-06-01",
    );

    expect(content).toContain("<CURDEF>USD");
    expect(content).toContain("<ACCTID>Checking");
    expect(content).toContain("<TRNAMT>-12.5");
    expect(content).toContain("<NAME>Joe &amp; Co");
    expect(content).toContain("<MEMO>Coffee; Lunch");
    expect(content).toContain("<LEDGERBAL><BALAMT>0</BALAMT><DTASOF>20240601");
  });

  it("keeps account identities distinct in multi-account OFX files", () => {
    const content = exportOfx(
      [
        {
          id: 1,
          date: "2024-05-07",
          amount: -12.5,
          payee: "Cafe",
          account_id: 1,
        },
        {
          id: 2,
          date: "2024-05-08",
          amount: 20,
          payee: "Salary",
          account_id: 2,
        },
      ],
      [
        { id: 1, name: "Checking", balance: 40 },
        { id: 2, name: "Savings", balance: 120 },
      ],
      "USD",
      "2024-06-01",
    );

    expect(parseOfxText(content).map((row) => row.account)).toEqual([
      "Checking",
      "Savings",
    ]);
    expect(content).toContain("<BALAMT>40</BALAMT>");
    expect(content).toContain("<BALAMT>120</BALAMT>");
  });
});
