import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { COR_PRIMARIA_PADRAO, type TipoEventoNotificacao } from "@aurea/contracts";
import { RenderizarNotificacaoService } from "./services/notificacoes/RenderizarNotificacaoService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * CARACTERIZAÇÃO do e-mail ao CLIENTE (agendamento/0032, ajuste A4 da crítica).
 *
 * A 0032 extrai o layout (faixa 0015, botão 0031, link em texto) para `layoutEmail.ts`, reaproveitado pelo aviso
 * ao estabelecimento. Os testes da 0015/0031 só casam FRAGMENTOS do HTML: reordenar a faixa, o `<div>` ou os
 * parágrafos passaria verde. Este arquivo grava o assunto, o texto e o HTML EXATOS de cada tipo, nas três cores
 * que mudam o desenho (padrão, branco neutro e quase branco), e precisa seguir verde sem regravar o snapshot.
 *
 * ⚠️ Regravar o snapshot (`-u`) aqui é mudar o e-mail que o cliente recebe — só de propósito, com spec.
 */
function prismaFixo() {
  const reserva = {
    id: "r1",
    tenantId: "t1",
    status: "confirmada",
    consumidorNome: "João",
    consumidorTelefone: "+5511999998888",
    consumidorEmail: "joao@x.com",
    token: "tok123",
    itens: [
      {
        id: "i1",
        tenantId: "t1",
        reservaId: "r1",
        servicoId: "s1",
        profissionalId: "p1",
        inicio: new Date("2026-07-10T18:00:00.000Z"),
        fim: new Date("2026-07-10T19:00:00.000Z"),
        duracaoMin: 60,
        valorCentavos: 5000,
        ordem: 0
      }
    ]
  };
  return {
    reserva: { findFirst: vi.fn().mockResolvedValue(reserva) },
    tenant: { findUnique: vi.fn().mockResolvedValue({ nome: "Salão X", slug: "salao-x" }) },
    servico: { findFirst: vi.fn().mockResolvedValue({ nome: "Corte" }) },
    profissional: { findFirst: vi.fn().mockResolvedValue({ nome: "Ana" }) },
    pagamentoReserva: {
      findFirst: vi.fn().mockResolvedValue({ id: "p1", consumidorEmail: "pagante@x.com" })
    },
    sessaoPagamento: {
      findFirst: vi.fn().mockResolvedValue({
        meio: "cartao",
        totalCentavos: 10561,
        reembolsoValorCentavos: 10000,
        motivoReembolso: "cancelada_pelo_cliente"
      })
    }
  };
}

async function renderizar(tipo: TipoEventoNotificacao, corPrimaria: string) {
  const service = new RenderizarNotificacaoService(
    prismaFixo() as Any,
    { execute: vi.fn().mockResolvedValue({ timezone: "America/Sao_Paulo" }) } as Any,
    { execute: vi.fn().mockResolvedValue({ corPrimaria, logoUrl: null }) } as Any
  );
  return service.execute({
    tenantId: "t1",
    reservaId: "r1",
    tipo,
    ...(tipo === "reembolso" ? { sessaoId: "s1" } : {})
  });
}

const TIPOS: TipoEventoNotificacao[] = ["confirmacao", "lembrete", "cancelamento", "reagendamento", "reembolso"];
const CORES: [string, string][] = [
  ["padrão", COR_PRIMARIA_PADRAO],
  ["branco neutro", "#FFFFFF"],
  ["quase branco", "#FFD700"]
];

/**
 * Compara só `{ destino, conteudo }`: o `atendimento` (0038) é dado para o worker decidir o descarte, não layout — a
 * intenção "o layout não muda" fica intacta e o `.snap` não precisa ser regravado (CR1 da 0038).
 */
describe("caracterização do e-mail ao cliente (0032 — a extração do layout não muda nada)", () => {
  for (const tipo of TIPOS) {
    for (const [rotulo, cor] of CORES) {
      it(`${tipo} · ${rotulo}`, async () => {
        const out = await renderizar(tipo, cor);
        expect(out ? { destino: out.destino, conteudo: out.conteudo } : out).toMatchSnapshot();
      });
    }
  }
});
