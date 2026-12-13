import { randomBytes } from "node:crypto";
import { PoolBcrypt, TAMANHO_POOL_SENHA, type Prioridade } from "./poolBcrypt";

/**
 * Custo de todo hash de senha do sistema — a fonte única em `src/` (core/0028, D1).
 *
 * ⚠️ **Mudar este número pede uma spec própria, com rehash no login.** Os logins comparam a senha de quem não tem conta
 * contra o {@link hashFicticio}, que nasce com ESTE custo. Se o número subir e os hashes gravados continuarem com o
 * custo antigo, o caminho sem conta passa a demorar MAIS que o com conta — o mesmo oráculo de tempo, ao contrário.
 *
 * `scripts/admin.ts` e `prisma/seed.ts` não importam de `src/` e repetem o literal; o
 * `core/auth/senhaSemOraculo.gate.spec.ts` prova que o literal é este.
 */
export const BCRYPT_CUSTO = 10;

const pool = new PoolBcrypt({ tamanho: TAMANHO_POOL_SENHA, custo: BCRYPT_CUSTO });

/**
 * O ponto único de hash e conferência de senha de `src/` (core/0033, E1). Roda o bcrypt num pool fixo de
 * `worker_threads` ({@link PoolBcrypt}): a thread principal fica livre durante uma rajada de logins ou cadastros.
 *
 * Objeto mutável de propósito (não `Object.freeze`): os testes espiam `vi.spyOn(senhas, "conferir")`.
 */
export const senhas = {
  /** Hash de custo {@link BCRYPT_CUSTO}. `"fundo"` só para trabalho de depois da resposta (o cadastro). */
  gerarHash: (senha: string, prioridade: Prioridade = "interativa"): Promise<string> =>
    pool.executar("hash", [senha], prioridade),
  /** Sempre interativa: quem confere uma senha está esperando a resposta. */
  conferir: (senha: string, hash: string): Promise<boolean> => pool.executar("conferir", [senha, hash], "interativa")
};

/** Só para testes: os workers do pool deste módulo. */
export function encerrarPoolDeSenhaParaTestes(): Promise<void> {
  return pool.encerrarParaTestes();
}

let emVoo: Promise<string> | undefined;

/**
 * Hash bcrypt **válido**, de custo {@link BCRYPT_CUSTO}, de uma senha aleatória que ninguém conhece — nem quem lê o
 * código. Gerado uma vez por processo e memorizado: o login paga só a conferência, como paga com uma conta de verdade.
 *
 * Existe para os logins (core/0028): quem não tem conta precisa custar a mesma conferência de quem tem, senão o
 * relógio diz se o e-mail é cadastrado. O resultado da conferência contra ele é sempre descartado pelo chamador — sem
 * conta, a resposta é o 401, acerte-se ou não a senha fictícia.
 *
 * Por que não um hash literal no código: um literal válido traz junto a pergunta "de que senha?"; o aleatório não tem
 * resposta. Se a geração falhar (não deveria), a falha não fica memorizada para as próximas chamadas.
 */
export function hashFicticio(): Promise<string> {
  // Pela propriedade (nunca uma referência capturada): os testes espiam `senhas.gerarHash`. O custo é o do pool.
  emVoo ??= senhas.gerarHash(randomBytes(32).toString("base64url")).catch((erro: unknown) => {
    emVoo = undefined;
    throw erro;
  });
  return emVoo;
}

/**
 * Gera o {@link hashFicticio} no boot (`server.ts`). Não é isto que fecha o oráculo — quem fecha é o login aguardar o
 * hash ANTES de ler a conta, em todo ramo (gate da core/0028); isto só poupa da geração a primeira pessoa que entrar.
 */
export function preaquecerHashFicticio(): void {
  hashFicticio().catch((erro: unknown) =>
    console.warn("[senha] falha ao preaquecer o hash fictício", erro)
  );
}
