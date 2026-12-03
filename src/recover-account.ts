import "dotenv/config";
import { createDatabase } from "./database.js";
import { AdminAccounts } from "./portal/accounts.js";
import { SmtpMailer } from "./portal/mail.js";

const emailIndex = process.argv.indexOf("--email");
const email = emailIndex < 0 ? "" : process.argv[emailIndex + 1];
if (!email || email.startsWith("--")) {
  console.error(
    "Use npm.cmd run account:recover -- --email administrador@exemplo.com",
  );
  process.exitCode = 1;
} else {
  const database = createDatabase();
  try {
    const accounts = new AdminAccounts(
      database,
      process.env.PUBLIC_ORIGIN ?? "http://localhost:3000",
      new SmtpMailer(),
    );
    const link = await accounts.resetLink(email);
    if (!link) throw new Error("Conta administrativa ativa não encontrada.");
    console.info(
      "Link privado, válido por 30 minutos e de uso único. Abra no navegador para definir a senha.",
    );
    console.info(link.url);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Não foi possível gerar o link.",
    );
    process.exitCode = 1;
  } finally {
    await database.$disconnect();
  }
}
