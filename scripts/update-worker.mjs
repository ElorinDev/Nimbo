import { executeUpdate } from "./update-engine.mjs";
const pending = new Map();
let sequence = 0;
let run;
const authorized = new Promise((resolve) => {
  run = resolve;
});
process.on("message", (message) => {
  if (message?.type === "RUN") {
    run();
    return;
  }
  const request = pending.get(message?.requestId);
  if (request) {
    pending.delete(message.requestId);
    message.error
      ? request.reject(new Error(message.error))
      : request.resolve();
  }
});
process.once("disconnect", () => {
  run();
  for (const request of pending.values())
    request.reject(new Error("O supervisor foi desconectado."));
  pending.clear();
});
function ask(type, directory, probe) {
  return new Promise((resolve, reject) => {
    const requestId = ++sequence;
    pending.set(requestId, { resolve, reject });
    if (!process.connected) {
      pending.delete(requestId);
      reject(new Error("Supervisor indisponível."));
      return;
    }
    process.send({ type, directory, probe, requestId });
  });
}
try {
  if (process.connected) process.send({ type: "WORKER_READY" });
  await authorized;
  if (!process.connected)
    throw new Error("Supervisor indisponível antes de iniciar a atualização.");
  await executeUpdate(process.env.NIMBO_HOME, process.argv[2], {
    connected: () => process.connected,
    stop: () => ask("STOP"),
    start: (directory, probe) => ask("START", directory, probe),
    verify: () => ask("VERIFY"),
    activate: () => ask("ACTIVATE"),
  });
} finally {
  if (process.connected) process.disconnect();
}
