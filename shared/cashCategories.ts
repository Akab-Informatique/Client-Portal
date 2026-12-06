/** Categories of the real transactions (Suivi du cash flow › Dépenses réelles), one list for the server and the screen. */
export const CASH_CATEGORIES = ["income", "payroll", "payroll_candidate", "taxes", "loan", "insurance", "rent", "vehicle", "owner_draw", "refund", "software", "vendors", "telecom", "meals", "bank_fees", "other"] as const;
export type CashCategory = (typeof CASH_CATEGORIES)[number];
export const CASH_FLAGS = ["transfer", "card_payment"] as const;
export type CashFlag = (typeof CASH_FLAGS)[number];
export const CASH_KINDS = ["bank", "card", "credit_line"] as const;

export const CASH_CATEGORY_LABELS: Record<CashCategory, { fr: string; en: string }> = {
  income: { fr: "Revenus", en: "Income" },
  payroll: { fr: "Paie", en: "Payroll" },
  payroll_candidate: { fr: "Paie (à confirmer)", en: "Payroll (to confirm)" },
  taxes: { fr: "Taxes et gouvernements", en: "Taxes and government" },
  loan: { fr: "Prêts et financement", en: "Loans and financing" },
  insurance: { fr: "Assurances", en: "Insurance" },
  rent: { fr: "Loyer", en: "Rent" },
  vehicle: { fr: "Véhicules", en: "Vehicles" },
  owner_draw: { fr: "Retraits du propriétaire", en: "Owner draws" },
  refund: { fr: "Remboursements", en: "Refunds" },
  software: { fr: "Logiciels", en: "Software" },
  vendors: { fr: "Fournisseurs", en: "Vendors" },
  telecom: { fr: "Télécom", en: "Telecom" },
  meals: { fr: "Restaurants", en: "Meals" },
  bank_fees: { fr: "Intérêts et frais", en: "Interest and fees" },
  other: { fr: "Autre", en: "Other" },
};
