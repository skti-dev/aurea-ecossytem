#!/usr/bin/env node

/**
 * Alternador de ambiente — @aurea/agendar
 *
 * Copia `.env.<ambiente>` sobre `.env`, lido pelo Vite. Os comandos de dev
 * chamam `env:dev` automaticamente antes de subir o app.
 *
 * Uso:
 *   node scripts/env-switch.js dev
 *   node scripts/env-switch.js prod
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const envName = process.argv.slice(2)[0];

const envMap = {
  dev: ".env.dev",
  prod: ".env.prod",
};

if (!envName || !envMap[envName]) {
  console.error("\n❌ Uso: node scripts/env-switch.js [dev|prod]\n");
  process.exit(1);
}

const sourceFile = envMap[envName];
const projectRoot = path.join(__dirname, "..");
const sourcePath = path.join(projectRoot, sourceFile);
const targetPath = path.join(projectRoot, ".env");

try {
  if (!fs.existsSync(sourcePath)) {
    console.error(
      `\n❌ Arquivo não encontrado: ${sourceFile}\n` +
        `   Crie-o a partir de ${sourceFile}.example.\n`,
    );
    process.exit(1);
  }

  fs.writeFileSync(targetPath, fs.readFileSync(sourcePath, "utf-8"), "utf-8");

  const nomes = { dev: "📍 Desenvolvimento", prod: "🚀 Produção" };
  console.log(`\n✅ Ambiente ${nomes[envName]} ativado (.env)\n`);
} catch (error) {
  console.error("\n❌ Erro ao alternar o ambiente:\n", error.message, "\n");
  process.exit(1);
}
