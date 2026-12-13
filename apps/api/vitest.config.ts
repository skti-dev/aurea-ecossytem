import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Env de teste: o env.ts valida na importação; aqui damos valores fake
    // (os testes não tocam banco real — o Prisma é stubado).
    env: {
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      JWT_SECRET: "test-secret-please-change",
      JWT_EXPIRES_IN: "7d",
      // Área administrativa (0008). ⚠️ `ADMIN_JWT_SECRET` **precisa ser diferente** do
      // `JWT_SECRET`: o `exigeConfiguracaoAdmin` recusa a superfície inteira com 503 quando os
      // dois coincidem (achado A3 do `invariantes-guard`), e é essa diferença que torna
      // verificável a promessa de que um token do painel não passa no `ensureAdmin`.
      ADMIN_JWT_SECRET: "test-admin-secret-diferente-do-assinante",
      // 32 bytes em base64, como a env real exige.
      ADMIN_TOTP_KEY: "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=",
      // CORS (core/0022) fixo aqui: sem isto o `dotenv` do `env.ts` leria o `.env` local, e os
      // testes de CORS passariam ou quebrariam conforme a máquina. Painel e agendar com
      // credenciais; o admin numa lista própria, sem credenciais e só em `/admin`.
      CORS_ORIGINS: "http://localhost:5173,http://localhost:5174",
      CORS_ORIGINS_ADMIN: "http://localhost:5175"
    }
  }
});
