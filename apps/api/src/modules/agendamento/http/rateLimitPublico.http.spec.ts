import { describe, it, expect } from "vitest";
import express, { type RequestHandler } from "express";
import request from "supertest";
import {
  FATOR_AGREGADO_56,
  rateLimitConsumidorCodigo,
  rateLimitConsumidorCodigoAgregado,
  rateLimitConsumidorEntrar,
  rateLimitConsumidorEntrarAgregado,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  rateLimitPublicoLeitura,
  rateLimitPublicoLeituraAgregado,
  rateLimitSituacaoPagamento
} from "./rateLimitPublico";

/**
 * Os limitadores REAIS da superfície pública contam pelo grupo do IP (agendamento/0036, #170, D1): a rede /64 com o
 * teto de sempre e o bloco /56 com teto `FATOR_AGREGADO_56`×. No IPv4 nada muda: cada endereço é o seu balde.
 *
 * `trust proxy` ligado: o IP vem do `X-Forwarded-For`, como atrás do túnel. Cada caso usa um /56 próprio (os limitadores
 * são singletons em memória e o arquivo roda isolado).
 */
function app(...limitadores: RequestHandler[]) {
  const a = express();
  a.set("trust proxy", true);
  a.get("/x/:reservaId", ...limitadores, (_req, res) => {
    res.sendStatus(200);
  });
  return a;
}

const UUID = "3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f";
const pedir = (a: express.Express, ip: string) => request(a).get(`/x/${UUID}`).set("X-Forwarded-For", ip);

const CASOS: [string, RequestHandler, RequestHandler, number, string][] = [
  ["leitura", rateLimitPublicoLeitura, rateLimitPublicoLeituraAgregado, 60, "2001:db8:1"],
  ["criação", rateLimitPublicoCriacao, rateLimitPublicoCriacaoAgregado, 10, "2001:db8:2"],
  ["código do consumidor", rateLimitConsumidorCodigo, rateLimitConsumidorCodigoAgregado, 5, "2001:db8:3"],
  ["entrar do consumidor", rateLimitConsumidorEntrar, rateLimitConsumidorEntrarAgregado, 10, "2001:db8:4"]
];

describe.each(CASOS)("limitador de %s (0036)", (_nome, porRede, porBloco, max, prefixo) => {
  const a = app(porRede, porBloco);

  it(`endereços da MESMA rede /64 dividem o balde (${max}); outra rede, não`, async () => {
    for (let i = 1; i <= max; i++) expect((await pedir(a, `${prefixo}:1100::${i.toString(16)}`)).status).toBe(200);
    const estourou = await pedir(a, `${prefixo}:1100:ffff::1`);
    expect(estourou.status).toBe(429);
    expect(estourou.body.code).toBe("RATE_LIMITED");
    expect((await pedir(a, `${prefixo}:1101::1`)).status).toBe(200);
  });

  it(`o bloco /56 inteiro esgota em ${FATOR_AGREGADO_56}× (redes /64 diferentes da mesma delegação)`, async () => {
    // O caso anterior gastou `max` + 1 neste bloco /56 (a recusa do /64 não chega ao agregado).
    let gastos = max + 1;
    let rede = 0x20;
    while (gastos < FATOR_AGREGADO_56 * max) {
      const r = await pedir(a, `${prefixo}:11${rede.toString(16)}::${(gastos % 250) + 1}`);
      expect(r.status).toBe(200);
      gastos += 1;
      if (gastos % max === 0) rede += 1;
    }
    const outraRede = await pedir(a, `${prefixo}:11ee::1`);
    expect(outraRede.status).toBe(429);
    // Outro bloco /56 segue livre.
    expect((await pedir(a, `${prefixo}:1200::1`)).status).toBe(200);
  });

  it("IPv4: cada endereço é o seu balde (nada muda para quem está atrás de NAT)", async () => {
    const ipv4 = `198.51.100.${CASOS.findIndex((c) => c[4] === prefixo) + 1}`;
    for (let i = 0; i < max; i++) expect((await pedir(a, ipv4)).status).toBe(200);
    expect((await pedir(a, ipv4)).status).toBe(429);
    expect((await pedir(a, "203.0.113.200")).status).toBe(200);
    expect((await pedir(a, `::ffff:${ipv4}`)).status).toBe(429);
  });
});

describe("situação do pagamento (0036): rede /64 + reserva", () => {
  const a = app(rateLimitSituacaoPagamento);

  it("endereços da mesma rede /64 dividem os 30 da reserva", async () => {
    for (let i = 1; i <= 30; i++) expect((await pedir(a, `2001:db8:5:1::${i.toString(16)}`)).status).toBe(200);
    expect((await pedir(a, "2001:db8:5:1:aaaa::1")).status).toBe(429);
    expect((await pedir(a, "2001:db8:5:2::1")).status).toBe(200);
  });
});
