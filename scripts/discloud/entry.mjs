import { realpathSync } from "node:fs";
import { repairDependencies } from "./dependency-state.mjs";
import { diagnostic } from "./diagnostics.mjs";

try {
  repairDependencies(realpathSync(process.cwd()));
  const { main } = await import("./service.mjs");
  await main();
} catch (error) {
  console.error(
    "[Nimbo/Discloud] Inicialização interrompida. Preserve o volume e consulte o estado da atualização; o banco não será recriado.",
  );
  console.error("[Nimbo/Discloud] " + diagnostic(error));
  process.exitCode = 1;
}
