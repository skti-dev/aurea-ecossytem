import { Router } from "express";
import { z } from "zod";
import {
  CancelarReservaPorTokenInput,
  ConfirmarReservaInput,
  ConsultarSlotsQuery,
  CriarHoldInput,
  EntrarConsumidorInput,
  ExcluirContaConsumidorInput,
  IniciarPagamentoInput,
  ListarMinhasReservasQuery,
  PagarNoLocalInput,
  SituacaoPagamentoInput,
  SolicitarCodigoInput,
  TokenOpaco,
  type SessaoConsumidorPublica
} from "@aurea/contracts";
import { container } from "../../container";
import { AppError } from "../../shared/errors/AppError";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { ensureEntitlement } from "../../shared/http/middlewares/ensureEntitlement";
import { ensureCarveOutOuEntitlement } from "../../shared/http/middlewares/ensureCarveOutOuEntitlement";
import {
  rateLimitConsumidorCodigo,
  rateLimitConsumidorCodigoAgregado,
  rateLimitConsumidorEntrar,
  rateLimitConsumidorEntrarAgregado,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  rateLimitPublicoLeitura,
  rateLimitPublicoLeituraAgregado,
  rateLimitSituacaoPagamento
} from "./http/rateLimitPublico";
import { exigeJson } from "./http/exigeJson";
import { hashIpAgrupado } from "../../shared/http/ipAnonimo";
import { semCache } from "./http/semCache";
import { comSessaoConsumidor, comSessaoConsumidorSemRenovar } from "./http/comSessaoConsumidor";
import { clearCookieConsumidor, setCookieConsumidor } from "./http/cookieConsumidor";
import { ListarServicosPublicoService } from "./services/publico/ListarServicosPublicoService";
import { ListarProfissionaisPublicoService } from "./services/publico/ListarProfissionaisPublicoService";
import { ObterPersonalizacaoPublicaService } from "./services/personalizacao/ObterPersonalizacaoPublicaService";
import { CalcularSlotsService } from "./services/slots/CalcularSlotsService";
import { AnotarPrecoNosSlotsService } from "./services/promocoes/AnotarPrecoNosSlotsService";
import { CriarHoldService } from "./services/reservas/CriarHoldService";
import { ConfirmarReservaService } from "./services/reservas/ConfirmarReservaService";
import { ConsultarReservaPorTokenService } from "./services/reservas/ConsultarReservaPorTokenService";
import { CancelarReservaPorTokenService } from "./services/reservas/CancelarReservaPorTokenService";
import { SolicitarCodigoConsumidorService } from "./services/consumidor/SolicitarCodigoConsumidorService";
import { EntrarConsumidorService } from "./services/consumidor/EntrarConsumidorService";
import { SairConsumidorService } from "./services/consumidor/SairConsumidorService";
import { ExcluirContaConsumidorService } from "./services/consumidor/ExcluirContaConsumidorService";
import { ListarMinhasReservasService } from "./services/consumidor/ListarMinhasReservasService";
import { AbrirMinhaReservaService } from "./services/consumidor/AbrirMinhaReservaService";
import { pedidosDeCodigoEmVoo } from "./services/consumidor/semaforo";
import { IniciarPagamentoService } from "./services/pagamentos/IniciarPagamentoService";
import { SituacaoPagamentoService } from "./services/pagamentos/SituacaoPagamentoService";
import { PagarNoLocalService } from "./services/pagamentos/PagarNoLocalService";

/**
 * SUPERFÍCIE PÚBLICA e anônima do agendamento (0003) — a tela `agendar`.
 *
 * INVARIANTES:
 * 1) Isolamento — o tenant vem SEMPRE do slug do link (`:tenantSlug`, resolvido por
 *    `withTenant`); `mergeParams: true` faz o param do path de montagem chegar ao middleware.
 * 2) Entitlement — DOIS grupos, e a diferença é deliberada (0004):
 *    - **grupo padrão** (`ensureEntitlement`): tudo que descobre ou CRIA ocupação —
 *      personalizacao, servicos, profissionais, slots, hold, confirmar. Vencido ⇒ 402.
 *    - **grupo carve-out** (`ensureCarveOutOuEntitlement`): as rotas de token, em que o
 *      consumidor-final só age sobre uma reserva que JÁ existe (consultar/cancelar).
 *      Seguem vivas por 90 dias após o vencimento, porque continuamos mandando lembrete
 *      dessas reservas e o link do e-mail não pode apontar para uma página morta.
 *      Justificativa completa em `ensureCarveOutOuEntitlement.ts`. Também o `sair` (0023) e o
 *      `excluir` (0041) do consumidor: só destroem dado da própria pessoa, não servem recurso de
 *      módulo, e o direito de sair/apagar não pode depender de o lojista pagar.
 *    Nenhum dos dois usa `ensureAuthenticated` (é anônima).
 *    ⚠️ Ao adicionar rota nova, escolha o grupo conscientemente — `publicRoutes.gate.spec.ts`
 *    confere o stack real do router contra uma allowlist e QUEBRA se algo entrar sem gate.
 * 3) Endurecimento — rate-limit por IP no router (apertado na criação), validação zod forte
 *    (inclusive params de path), honeypot + teto de holds por IP, exposição mínima.
 *
 * ⚠️ Este router é montado ANTES do privado (`shared/http/routes.ts`) para o prefixo privado
 *    `/modules/agendamento` não engolir `/public/*` no `ensureAuthenticated` (→ 401).
 */
const agendamentoPublicRoutes = Router({ mergeParams: true });

// Rate-limit e resolução de tenant valem para TODAS as rotas públicas, dos dois grupos —
// a carve-out mexe só no portão de assinatura, nunca no endurecimento (invariante 3) nem
// no isolamento (invariante 1). `withTenant` também barra tenant suspenso, antes de tudo.
agendamentoPublicRoutes.use(rateLimitPublicoLeitura, rateLimitPublicoLeituraAgregado, withTenant);

/** Portão padrão: exige assinatura valendo. Todo recurso que descobre ou cria ocupação. */
const comEntitlement = ensureEntitlement("agendamento");

/** Portão com carve-out: só para agir sobre reserva que já existe (ver o cabeçalho). */
const comCarveOut = ensureCarveOutOuEntitlement("agendamento");


/**
 * 0021: o formato EXATO do token (32 caracteres base64url, o que `gerarTokenOpaco` produz), e não
 * "qualquer coisa de 10 a 200". O `parse` roda no handler antes do `container.resolve`, então lixo
 * recebe `400` sem consultar a reserva.
 */
const TokenParam = TokenOpaco;
const UuidParam = z.string().uuid();

// --- Personalização (branding da tela; exposição mínima) --- (0008)
agendamentoPublicRoutes.get("/personalizacao", comEntitlement, async (req, res) => {
  const out = await container
    .resolve(ObterPersonalizacaoPublicaService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

// --- Catálogo mínimo ---
agendamentoPublicRoutes.get("/servicos", comEntitlement, async (req, res) => {
  const out = await container
    .resolve(ListarServicosPublicoService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoPublicRoutes.get("/profissionais", comEntitlement, async (req, res) => {
  const { servicoId } = z
    .object({ servicoId: z.string().uuid().optional() })
    .parse(req.query);
  const out = await container
    .resolve(ListarProfissionaisPublicoService)
    .execute({ tenantId: req.tenant!.id, servicoId });
  res.json(out);
});

// --- Horários livres (reusa o motor da 0002; nunca reimplementa o cálculo) ---
agendamentoPublicRoutes.get("/slots", comEntitlement, async (req, res) => {
  const q = ConsultarSlotsQuery.parse(req.query);
  const out = await container
    .resolve(CalcularSlotsService)
    // 0025 (guard A-S2): campo a campo, nunca `...q` — o motor tem entradas internas
    // (`duracaoMin`) que um anônimo não pode escolher. `opcoes` é validado pelo contrato (ids,
    // teto) e, no motor, contra os tipos do serviço.
    .execute({
      tenantId: req.tenant!.id,
      profissionalId: q.profissionalId,
      servicoId: q.servicoId,
      de: q.de,
      ate: q.ate,
      opcoes: q.opcoes
    });
  // 0044: o preço promocional por horário, só aqui (o motor segue sem preço). Sem o Premium ou sem promoção, a resposta
  // sai igual — sem `402`, sem revelar promoção guardada.
  const anotada = await container.resolve(AnotarPrecoNosSlotsService).execute({
    tenantId: req.tenant!.id,
    servicoId: q.servicoId,
    opcoes: q.opcoes,
    resposta: out
  });
  res.json(anotada);
});

// --- Reserva: hold → confirmar ---
agendamentoPublicRoutes.post(
  "/reservas/hold",
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comEntitlement,
  async (req, res) => {
    const input = CriarHoldInput.parse(req.body); // honeypot `website` (max 0) rejeita bots
    const out = await container.resolve(CriarHoldService).execute({
      tenantId: req.tenant!.id,
      itens: input.itens,
      // 0036 (D1): a rede /64 e o bloco /56 (IPv4: o endereço nos dois).
      ipHash: hashIpAgrupado(req.ip),
      ipHash56: hashIpAgrupado(req.ip, 56)
    });
    res.status(201).json(out);
  }
);

agendamentoPublicRoutes.post(
  "/reservas/:reservaId/confirmar",
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comEntitlement,
  comSessaoConsumidor, // 0023: opcional — com sessão, o e-mail gravado é o provado
  async (req, res) => {
    const reservaId = UuidParam.parse(req.params.reservaId);
    const input = ConfirmarReservaInput.parse(req.body);
    const out = await container.resolve(ConfirmarReservaService).execute({
      tenantId: req.tenant!.id,
      reservaId,
      nome: input.nome,
      telefone: input.telefone,
      email: input.email,
      segredoHold: input.segredoHold,
      sessao: req.consumidor
        ? { consumidorId: req.consumidor.id, email: req.consumidor.email }
        : undefined
    });
    res.json(out);
  }
);

// --- Pagamento online na reserva (0029) ---
//
// Todas no portão PADRÃO (nunca no carve-out): criam ou consultam cobrança, e o herdado "a" da core/0020
// exige `ensureEntitlement` — `podeCobrar` é o SEGUNDO portão, conferido no serviço (a oferta). Nenhum
// valor entra pelo corpo: só ids, o meio, os dados de contato e o segredo do hold. A lista exata destas
// rotas é travada por `publicRoutes.gate.spec.ts` e `cobranca.gate.spec.ts`.
agendamentoPublicRoutes.post(
  "/reservas/:reservaId/pagamento",
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comEntitlement,
  comSessaoConsumidor, // com sessão, o e-mail gravado é o provado (0023, D8)
  async (req, res) => {
    const reservaId = UuidParam.parse(req.params.reservaId);
    const input = IniciarPagamentoInput.parse(req.body);
    const out = await container.resolve(IniciarPagamentoService).execute({
      tenantId: req.tenant!.id,
      tenantSlug: req.tenant!.slug,
      reservaId,
      segredoHold: input.segredoHold,
      meio: input.meio,
      dados: input.dados,
      ipHash: hashIpAgrupado(req.ip),
      sessao: req.consumidor
        ? { consumidorId: req.consumidor.id, email: req.consumidor.email }
        : undefined
    });
    res.status(201).json(out);
  }
);

// POST (e não GET) para o segredo não ir para a URL nem para o log. `semCache`: pode levar o token.
agendamentoPublicRoutes.post(
  "/reservas/:reservaId/pagamento/situacao",
  semCache,
  rateLimitSituacaoPagamento,
  comEntitlement,
  async (req, res) => {
    const reservaId = UuidParam.parse(req.params.reservaId);
    const input = SituacaoPagamentoInput.parse(req.body);
    const out = await container.resolve(SituacaoPagamentoService).execute({
      tenantId: req.tenant!.id,
      reservaId,
      segredoHold: input.segredoHold
    });
    res.json(out);
  }
);

// "Pagar no local" depois de ter tentado pagar. Só estado do servidor dispensa o obrigatório.
agendamentoPublicRoutes.post(
  "/reservas/:reservaId/pagamento/no-local",
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comEntitlement,
  async (req, res) => {
    const reservaId = UuidParam.parse(req.params.reservaId);
    const input = PagarNoLocalInput.parse(req.body);
    const out = await container.resolve(PagarNoLocalService).execute({
      tenantId: req.tenant!.id,
      reservaId,
      segredoHold: input.segredoHold
    });
    res.json(out);
  }
);

// --- Self-service por token ---
agendamentoPublicRoutes.get("/reservas/token/:token", semCache, comCarveOut, async (req, res) => {
  const token = TokenParam.parse(req.params.token);
  const out = await container
    .resolve(ConsultarReservaPorTokenService)
    .execute({ tenantId: req.tenant!.id, token });
  res.json(out);
});

agendamentoPublicRoutes.post(
  "/reservas/token/:token/cancelar",
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comCarveOut,
  async (req, res) => {
    const token = TokenParam.parse(req.params.token);
    // 0030: corpo estrito com o valor confirmado (só comparado). Sem `exigeJson`, um <form> de outro site chega
    // com `{}` — numa reserva paga isso é o 409 seguro, e de qualquer forma exige o token (guard 6).
    const input = CancelarReservaPorTokenInput.parse(req.body ?? {});
    const out = await container.resolve(CancelarReservaPorTokenService).execute({
      tenantId: req.tenant!.id,
      token,
      reembolsoEsperadoCentavos: input.reembolsoEsperadoCentavos
    });
    res.json(out);
  }
);

// --- Acesso do consumidor por código (0023) ---
//
// Portão PADRÃO em pedir código, entrar e ler a sessão: entrar é passo de uma reserva nova.
// `sair` fica na CARVE-OUT: só destrói a própria sessão, não serve recurso de módulo, e um "Sair"
// que respondesse 402 deixaria a pessoa sem como encerrar a sessão (allowlist do gate).

/** O consumidor visto por ele mesmo — nunca o token, nunca o id. */
function consumidorPublico(c: { email: string; nome: string | null; telefone: string | null }) {
  return { email: c.email, nome: c.nome, telefone: c.telefone };
}

agendamentoPublicRoutes.post(
  "/consumidor/codigo",
  exigeJson,
  rateLimitConsumidorCodigo,
  rateLimitConsumidorCodigoAgregado,
  comEntitlement,
  async (req, res) => {
    const input = SolicitarCodigoInput.parse(req.body); // honeypot `website` (max 0)
    const tenantId = req.tenant!.id;

    // ⚠️ DISPARADO, não aguardado (D2): a resposta sai antes de qualquer trabalho que dependa do
    // endereço. Um `await` aqui reabre três oráculos — tempo, Redis fora do ar e erro de corrida —
    // com a suíte verde (o teste que pega: serviço preso numa promessa pendente). Sob o limite em
    // voo: cheio, descarta em silêncio, sem tocar no banco.
    pedidosDeCodigoEmVoo.disparar(
      () =>
        container.resolve(SolicitarCodigoConsumidorService).execute({ tenantId, email: input.email }),
      // Sem o destino no log: é dado pessoal.
      (e) => console.warn("[consumidor:codigo] falha", (e as Error).message)
    );
    res.status(202).json({});
  }
);

agendamentoPublicRoutes.post(
  "/consumidor/entrar",
  exigeJson,
  rateLimitConsumidorEntrar,
  rateLimitConsumidorEntrarAgregado,
  comEntitlement,
  async (req, res) => {
    const input = EntrarConsumidorInput.parse(req.body);
    const { token, consumidor } = await container
      .resolve(EntrarConsumidorService)
      .execute({ tenantId: req.tenant!.id, email: input.email, codigo: input.codigo });
    // O token vai SÓ no cookie httpOnly; o corpo é exatamente `{ consumidor }`.
    setCookieConsumidor(res, req.tenant!.slug, token);
    const corpo: SessaoConsumidorPublica = { consumidor: consumidorPublico(consumidor) };
    res.json(corpo);
  }
);

agendamentoPublicRoutes.get(
  "/consumidor/sessao",
  semCache, // 0024 (N1): e-mail, nome e telefone de uma pessoa
  comEntitlement,
  comSessaoConsumidor,
  async (req, res) => {
    // Nunca 401: sem sessão (ou com sessão de outro estabelecimento) a resposta é `null`.
    const corpo: SessaoConsumidorPublica = {
      consumidor: req.consumidor ? consumidorPublico(req.consumidor) : null
    };
    res.json(corpo);
  }
);

agendamentoPublicRoutes.post(
  "/consumidor/sair",
  exigeJson,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comCarveOut,
  comSessaoConsumidorSemRenovar,
  async (req, res) => {
    if (req.consumidor) {
      await container
        .resolve(SairConsumidorService)
        // 0024 (C14): todas as sessões deste consumidor neste estabelecimento (todos os aparelhos).
        .execute({ tenantId: req.tenant!.id, consumidorId: req.consumidor.id });
    }
    // Sempre: idempotente, e sem dizer se havia sessão.
    clearCookieConsumidor(res, req.tenant!.slug);
    res.status(204).end();
  }
);

// --- Excluir a conta (0041, #109 — LGPD) ---
//
// Mesma pilha do `sair`: JSON, limitador de criação, CARVE-OUT (C8: o direito de apagar não morre com
// o vencimento) e a sessão lida SEM renovar, depois do portão (o gate trava a ordem). Quem apagar sai SÓ
// de `req.consumidor`; o corpo é a confirmação estrita `{ confirmacao: true }`, sem identidade (C7). A
// sessão antes do parse: sem ela, sempre o mesmo 401, sem apagar nada (C6). Apaga a conta, nunca as
// reservas (P1).
agendamentoPublicRoutes.post(
  "/consumidor/excluir",
  exigeJson,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comCarveOut,
  comSessaoConsumidorSemRenovar,
  async (req, res) => {
    if (!req.consumidor) {
      // O cookie (se houver) não vale aqui: some do navegador, como no `sair`.
      clearCookieConsumidor(res, req.tenant!.slug);
      throw semSessaoConsumidor();
    }
    ExcluirContaConsumidorInput.parse(req.body);
    await container.resolve(ExcluirContaConsumidorService).execute({
      tenantId: req.tenant!.id,
      consumidorId: req.consumidor.id,
      email: req.consumidor.email
    });
    clearCookieConsumidor(res, req.tenant!.slug);
    res.status(204).end();
  }
);

// --- Minhas reservas (0024) ---
//
// Portão PADRÃO (decisão Q4): com a assinatura vencida, a lista some (402); a reserva continua
// cancelável pelo link do e-mail, que está na carve-out. `semCache` primeiro (o 402 também sai com
// `no-store`), o portão ANTES do leitor de sessão (nenhuma sessão é renovada antes de um 402 — o
// gate trava a ordem). O e-mail do dono vem SÓ de `req.consumidor`: a query é estrita e não tem
// campo de e-mail.

/** Sem sessão válida DESTE estabelecimento (nunca entrou, saiu, venceu, é de outro slug). */
function semSessaoConsumidor(): AppError {
  return new AppError("Entre para ver suas reservas.", 401, "CONSUMIDOR_SEM_SESSAO");
}

agendamentoPublicRoutes.get(
  "/consumidor/reservas",
  semCache,
  comEntitlement,
  comSessaoConsumidor,
  async (req, res) => {
    // A sessão antes do parse: quem não está logado recebe sempre o mesmo 401.
    if (!req.consumidor) throw semSessaoConsumidor();
    const query = ListarMinhasReservasQuery.parse(req.query);
    const out = await container.resolve(ListarMinhasReservasService).execute({
      tenantId: req.tenant!.id,
      email: req.consumidor.email,
      secao: query.secao,
      pagina: query.pagina,
      porPagina: query.porPagina
    });
    res.json(out);
  }
);

agendamentoPublicRoutes.get(
  "/consumidor/reservas/:reservaId",
  semCache,
  comEntitlement,
  comSessaoConsumidor,
  async (req, res) => {
    if (!req.consumidor) throw semSessaoConsumidor();
    const reservaId = UuidParam.parse(req.params.reservaId);
    const out = await container.resolve(AbrirMinhaReservaService).execute({
      tenantId: req.tenant!.id,
      email: req.consumidor.email,
      reservaId
    });
    res.json(out);
  }
);

export { agendamentoPublicRoutes };
