import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";

/**
 * As rotas anônimas REAIS do núcleo contam pelo grupo do IP (core/0026, #176, D2): a rede /64 com o teto de sempre e o
 * bloco /56 com teto `FATOR_AGREGADO_56`×. No IPv4 nada muda: cada endereço é o seu balde (o mapeado `::ffff:` é o mesmo).
 *
 * `TRUST_PROXY=true` antes do `createApp`: o IP vem do `X-Forwarded-For`, como atrás do túnel. Corpo vazio: o limitador
 * roda antes do `parse` e conta o `400` (nenhum tem `skipFailedRequests`), então nada chega ao banco. Cada caso usa um
 * bloco /56 próprio (os limitadores são singletons em memória e o arquivo roda isolado).
 */
vi.hoisted(() => {
  process.env.TRUST_PROXY = "true";
});

// Nenhum caso daqui chega a um serviço: o banco vazio faria qualquer acesso virar 500, que o teste não aceita.
vi.mock("../shared/infra/prisma/client", () => ({ prisma: {} }));

import { container } from "tsyringe";
import { HoldStoreMemoria } from "../shared/infra/contadores/HoldStoreMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());

import { createApp } from "../app";
import { FATOR_AGREGADO_56 } from "../shared/http/ipAnonimo";

const app = createApp();

const pedir = (rota: string, ip: string) => request(app).post(rota).set("X-Forwarded-For", ip).send({});

async function livre(rota: string, ip: string) {
  const r = await pedir(rota, ip);
  expect(r.status, `${rota} ${ip}: ${JSON.stringify(r.body)}`).not.toBe(429);
  expect(r.status).toBeLessThan(500);
}

async function barrada(rota: string, ip: string) {
  const r = await pedir(rota, ip);
  expect(r.status, `${rota} ${ip}`).toBe(429);
  expect(r.body.code).toBe("RATE_LIMITED");
}

/** [rota, teto da rede, prefixo IPv6 do caso (cada um num /56 próprio), IPv4 do caso]. */
const CASOS: [string, number, string, string][] = [
  ["/auth/login", 10, "2001:db8:a1", "198.51.100.1"],
  ["/auth/senha/esquecida", 5, "2001:db8:a2", "198.51.100.2"],
  ["/auth/senha/redefinir", 10, "2001:db8:a3", "198.51.100.3"],
  ["/onboarding", 5, "2001:db8:a4", "198.51.100.4"],
  ["/onboarding/confirmar", 10, "2001:db8:a5", "198.51.100.5"],
  ["/onboarding/reenviar", 5, "2001:db8:a6", "198.51.100.6"],
  // core/0027 (D8): o par é o da confirmação — o caso abaixo prova que o balde é compartilhado.
  ["/onboarding/descartar", 10, "2001:db8:aa", "198.51.100.10"],
  ["/admin/login", 5, "2001:db8:a7", "198.51.100.7"],
  ["/admin/login/totp", 10, "2001:db8:a8", "198.51.100.8"]
];

describe.each(CASOS)("POST %s (core/0026)", (rota, max, prefixo, ipv4) => {
  it(`endereços da MESMA rede /64 dividem o balde (${max}); outra rede, não`, async () => {
    for (let i = 1; i <= max; i++) await livre(rota, `${prefixo}:1100::${i.toString(16)}`);
    await barrada(rota, `${prefixo}:1100:ffff::1`);
    await livre(rota, `${prefixo}:1101::1`);
  });

  it(`o bloco /56 inteiro esgota em ${FATOR_AGREGADO_56}× (redes /64 diferentes da mesma delegação)`, async () => {
    // O caso anterior gastou `max` (rede 1100) + 1 (rede 1101) no agregado; a recusa da rede não chega a ele.
    let gastos = max + 1;
    let rede = 0x20;
    while (gastos < FATOR_AGREGADO_56 * max) {
      await livre(rota, `${prefixo}:11${rede.toString(16)}::${(gastos % 250) + 1}`);
      gastos += 1;
      if (gastos % max === 0) rede += 1;
    }
    await barrada(rota, `${prefixo}:11ee::1`);
    // Outro bloco /56 segue livre.
    await livre(rota, `${prefixo}:1200::1`);
  });

  it("IPv4: cada endereço é o seu balde, e o mapeado `::ffff:` é o mesmo cliente", async () => {
    for (let i = 0; i < max; i++) await livre(rota, ipv4);
    await barrada(rota, ipv4);
    await barrada(rota, `::ffff:${ipv4}`);
    await livre(rota, "203.0.113.200");
  });
});

describe("desafio do admin: as três rotas dividem o mesmo par (core/0026)", () => {
  it("o balde gasto em /login/totp vale para /totp/ativar e /login/recuperacao", async () => {
    const rede = "2001:db8:a9:1100";
    for (let i = 1; i <= 10; i++) await livre("/admin/login/totp", `${rede}::${i}`);
    await barrada("/admin/totp/ativar", `${rede}::ff`);
    await barrada("/admin/login/recuperacao", `${rede}::fe`);
  });
});

describe("confirmação e descarte dividem o mesmo par (core/0027, D8)", () => {
  it("o balde gasto em /onboarding/confirmar vale para /onboarding/descartar", async () => {
    const rede = "2001:db8:ab:1100";
    for (let i = 1; i <= 10; i++) await livre("/onboarding/confirmar", `${rede}::${i}`);
    await barrada("/onboarding/descartar", `${rede}::ff`);
  });
});
