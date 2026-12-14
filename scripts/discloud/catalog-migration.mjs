import { readFileSync } from "node:fs";

// Project only the exact catalog rows added after the snapshot's schema.
const communityCode = (code) =>
  !["CUSTOM_PREFIX", "ACTIVITY_EXPORT", "ACTIVITY_CSV"].includes(code);
const additions = {
  features: (row) => row.code === "ACTIVITY_CSV",
  plans: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.id),
  plan_prices: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.plan_id),
  plan_features: (row) => ["nimbo-plus", "nimbo-pro"].includes(row.plan_id),
};

export function previousCatalog(expected, table) {
  if (
    !expected?.plan_prices ||
    expected.community_sets ||
    !Object.hasOwn(additions, table)
  )
    return null;
  const old = !expected.plan_prices.columns.includes("is_current");
  const catalog = JSON.parse(
    readFileSync(
      new URL("../../prisma/mysql/initial-catalog.json", import.meta.url),
      "utf8",
    ),
  )[table];
  const community = (row) =>
    (table === "features" && communityCode(row.code)) ||
    (table === "plan_features" && communityCode(row.feature_code));
  const previous = old
    ? catalog.filter((row) => !community(row) && additions[table](row))
    : [];
  const added = catalog.filter(community);
  return (rows) => {
    if (rows.length === expected[table].count) return rows;
    const count = rows.length - expected[table].count;
    const pending =
      count === previous.length ? [...previous] : [...previous, ...added];
    if (pending.length !== count)
      throw new Error("Quantidade de registros do catálogo divergente.");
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
