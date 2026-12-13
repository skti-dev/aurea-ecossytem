import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

/**
 * Bootstrap e quebra-vidro das contas de super-admin da plataforma (0008).
 *
 * ## Por que este script existe, dito sem enfeite
 *
 * A spec 0008 abole o `psql` da **operação** — suspender um estabelecimento, ver quantos
 * clientes existem, consultar a trilha. Ela **não** abole o `psql` do **provisionamento**: a
 * primeira conta de admin tem que nascer de algum lugar, e não existe um admin anterior para
 * criá-la. Este script é esse lugar, e é estritamente melhor que um `INSERT` à mão porque
 * carimba a senha com o relógio da aplicação, cifra o que precisa ser cifrado e **deixa rastro
 * na trilha**.
 *
 * Desde a core/0044, criar, redefinir senha, desativar e reativar admins também se faz pela INTERFACE (tela
 * "Administradores", com reautenticação por TOTP). Este script continua sendo o bootstrap (a primeira conta) e o
 * quebra-vidro (sem nenhum admin ativo, ou desligar a última conta comprometida — a interface não deixa). O gerador
 * de senha fica aqui, e não importado de `src/` (ver `shared/infra/cripto/senha.ts`): o script roda fora do app.
 *
 * ## ⚠️ Sobre a alavanca de suspensão, para quem for operar por `curl`
 *
 * `POST /admin/tenants/:id/suspender` serve a abuso, fraude e ao pedido do próprio lojista (core/0035):
 * corta o acesso, **pausa a cobrança no Stripe** e manda ao dono um e-mail com a categoria pública. O
 * corpo exige `categoria` (`a_pedido` | `pendencia` | `termos`) além do `motivo`, que fica só na trilha:
 *
 *   curl -X POST "$API/admin/tenants/$ID/suspender" -H "authorization: Bearer $TOKEN" \
 *     -H "content-type: application/json" \
 *     -d '{"motivo":"pediu para pausar em dezembro","categoria":"a_pedido"}'
 *
 * `POST /admin/tenants/:id/reativar` (só `motivo`) retoma a cobrança e avisa a volta.
 *
 * Uso:
 *   pnpm --filter @aurea/api admin listar
 *   pnpm --filter @aurea/api admin criar <email> "<nome>"
 *   pnpm --filter @aurea/api admin senha <email>
 *   pnpm --filter @aurea/api admin desativar <email>
 */

const prisma = new PrismaClient();

/** Mesmo custo do `User` (0001). */
const BCRYPT_CUSTO = 10;

/**
 * Senha gerada, não escolhida.
 *
 * 24 bytes em base64url — muito acima do piso de 10 caracteres da 0006, e sem a chance de
 * alguém digitar `Senha@123` no provisionamento da conta mais poderosa do sistema. Ela é
 * impressa **uma vez** e não fica em lugar nenhum.
 */
function gerarSenha(): string {
  return randomBytes(24).toString("base64url");
}

async function listar() {
  const admins = await prisma.platformAdmin.findMany({
    select: {
      email: true,
      nome: true,
      ativo: true,
      totpAtivadoEm: true,
      bloqueadoAte: true,
      criadoEm: true
    },
    orderBy: { criadoEm: "asc" }
  });

  if (admins.length === 0) {
    console.log("Nenhum super-admin cadastrado. Crie o primeiro com:");
    console.log('  pnpm --filter @aurea/api admin criar <email> "<nome>"');
    return;
  }

  console.table(
    admins.map((a) => ({
      email: a.email,
      nome: a.nome,
      ativo: a.ativo ? "sim" : "NÃO",
      totp: a.totpAtivadoEm ? "ativo" : "PENDENTE",
      bloqueado: a.bloqueadoAte && a.bloqueadoAte > new Date() ? "sim" : "não",
      criadoEm: a.criadoEm.toISOString().slice(0, 10)
    }))
  );
}

async function criar(emailBruto: string, nome: string) {
  const email = emailBruto.trim().toLowerCase();
  const senha = gerarSenha();

  // ⚠️ Relógio da APLICAÇÃO, nunca `now()` do banco. `senhaAlteradaEm` é comparado com o `iat`
  // do JWT (carimbado pelo Node) dentro do `ensureAdmin`; dois relógios na comparação truncada
  // ao segundo fariam a sessão recém-emitida ser recusada. É a lição C1 da 0007, e é por isso
  // que a coluna nasceu SEM `@default(now())`.
  const agora = new Date();

  const admin = await prisma.platformAdmin.create({
    data: {
      email,
      nome,
      senhaHash: await bcrypt.hash(senha, BCRYPT_CUSTO),
      senhaAlteradaEm: agora
      // `totpSecretCifrado` fica null: o PRIMEIRO LOGIN obriga a ativar o segundo fator, e
      // enquanto ele não for ativado nenhuma sessão é emitida.
    }
  });

  await prisma.auditoriaAdmin.create({
    data: {
      adminId: admin.id,
      adminEmail: email,
      acao: "admin.criado",
      resultado: "aplicado",
      // core/0044: o alvo também em `alvoAdminEmail`, como a interface grava. Sem ator: quem age é quem tem o banco.
      alvoAdminEmail: email,
      motivo: "pelo CLI"
    }
  });

  console.log(`\nSuper-admin criado: ${email}`);
  console.log(`\n  SENHA: ${senha}\n`);
  console.log("⚠️  Ela aparece UMA vez — o banco guarda só o hash.");
  console.log("⚠️  No primeiro login será obrigatório ativar o segundo fator (TOTP).");
  console.log("⚠️  Guarde os códigos de recuperação que a ativação mostrar: acima do");
  console.log("    super-admin não há ninguém para destrancar a conta.\n");
}

async function trocarSenha(emailBruto: string) {
  const email = emailBruto.trim().toLowerCase();
  const senha = gerarSenha();
  const agora = new Date();

  const admin = await prisma.platformAdmin.update({
    where: { email },
    // ⚠️ Carimbar `senhaAlteradaEm` DERRUBA as sessões abertas daquele admin: o `ensureAdmin`
    // compara com o `iat` do token. É o que torna este comando útil quando a suspeita é de
    // conta comprometida, e não só quando alguém esqueceu a senha.
    data: { senhaHash: await bcrypt.hash(senha, BCRYPT_CUSTO), senhaAlteradaEm: agora }
  });

  await prisma.auditoriaAdmin.create({
    data: {
      adminId: admin.id,
      adminEmail: email,
      acao: "admin.senha_redefinida",
      resultado: "aplicado",
      alvoAdminEmail: email,
      motivo: "pelo CLI"
    }
  });

  console.log(`\nSenha redefinida para ${email}`);
  console.log(`\n  SENHA: ${senha}\n`);
  console.log("⚠️  As sessões abertas desta conta foram derrubadas.");
  console.log("⚠️  O segundo fator NÃO foi alterado — o app autenticador continua o mesmo.\n");
}

async function desativar(emailBruto: string) {
  const email = emailBruto.trim().toLowerCase();
  const admin = await prisma.platformAdmin.update({
    where: { email },
    data: { ativo: false }
  });

  await prisma.auditoriaAdmin.create({
    data: {
      adminId: admin.id,
      adminEmail: email,
      acao: "admin.desativado",
      resultado: "aplicado",
      motivo: "desativado pelo CLI",
      alvoAdminEmail: email
    }
  });

  // Desativar não apaga: a trilha do que a conta fez continua de pé, e o `ensureAdmin` confere
  // `ativo` a cada requisição — então o acesso morre na requisição seguinte.
  console.log(`\n${email} desativado. As sessões abertas param de valer na próxima requisição.\n`);
}

function ajuda() {
  console.log(`
Contas de super-admin da plataforma (0008)

  admin listar                          lista as contas
  admin criar <email> "<nome>"          cria e imprime a senha UMA vez
  admin senha <email>                   gera senha nova e DERRUBA as sessões abertas
  admin desativar <email>               tira o acesso sem apagar a trilha

⚠️  Sobre a alavanca de suspensão (POST /admin/tenants/:id/suspender):
    serve a abuso, fraude e ao pedido do próprio lojista (core/0035). Corta o acesso,
    PAUSA a cobrança no Stripe e avisa o dono por e-mail. O corpo exige "motivo" (só
    na trilha) e "categoria": a_pedido | pendencia | termos (a frase que o lojista lê).
    Reativar (POST .../reativar, só "motivo") retoma a cobrança.
`);
}

async function main() {
  const [comando, ...args] = process.argv.slice(2);

  switch (comando) {
    case "listar":
      return listar();
    case "criar": {
      const [email, nome] = args;
      if (!email || !nome) return ajuda();
      return criar(email, nome);
    }
    case "senha": {
      const [email] = args;
      if (!email) return ajuda();
      return trocarSenha(email);
    }
    case "desativar": {
      const [email] = args;
      if (!email) return ajuda();
      return desativar(email);
    }
    default:
      return ajuda();
  }
}

main()
  .catch((erro) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
