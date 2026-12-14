import { readFileSync } from "node:fs";

// Only when upgrading a pre-0.11 snapshot, project out the exact seed rows
// of this migration. All original columns, row counts and hashes still match.
const additions = {
  features: (row) => row.code === "ACTIVITY_CSV",
  plans: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.id),
  plan_prices: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.plan_id),
  plan_features: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.plan_id),
};

export function previousCatalog(expected, table) {
  if (
    !expected?.plan_prices ||
    expected.plan_prices.columns.includes("is_current") ||
    !Object.hasOwn(additions, table)
  )
    return null;
  const seed = JSON.parse(
    readFileSync(
      new URL("../../prisma/mysql/initial-catalog.json", import.meta.url),
      "utf8",
    ),
  )[table].filter(additions[table]);
  return (rows) => {
    if (rows.length === expected[table].count) return rows;
    const pending = [...seed];
    const original = rows.filter((row) => {
      const i = pending.findIndex((entry) =>
        Object.entries(entry).every(([key, value]) =>
          typeof value === "number"
            ? row[key] != null && Number(row[key]) === value
            : row[key] === value,
        ),
      );
      if (i < 0) return true;
      pending.splice(i, 1);
      return false;
    });
    if (pending.length)
      throw new Error("Catálogo inicial divergente após a migração.");
    return original;
  };
}
