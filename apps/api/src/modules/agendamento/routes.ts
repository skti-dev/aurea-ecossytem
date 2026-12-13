import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import {
  AgendamentoConfigInput,
  AlternarAtivoInput,
  AlternarModoExpedienteInput,
  BloqueioInput,
  ConsultarSlotsQuery,
  DataISO,
  DefinirDisponibilidadeInput,
  DefinirServicosInput,
  ImpactoExpedienteInput,
  ListarReservasPainelQuery,
  PersonalizacaoInput,
  ProfissionalInput,
  ReagendarItemInput,
  ServicoInput,
  TipoImagemPersonalizacao,
  TipoInput,
  DefinirTiposDoServicoInput,
  DefinirPagamentoOnlineInput,
  ListarPagamentosQuery,
  ListarClientesQuery,
  ConsultarClienteInput,
  EliminacaoBloqueada,
  EliminarClienteInput,
  JuntarClientesInput,
  SepararContatoInput,
  BuscarClientesInput,
  ExportarClientesInput,
  ListarAnotacoesInput,
  CriarAnotacaoInput,
  EditarAnotacaoInput,
  MarcarFaltaInput,
  PromocaoInput,
  DevolverCortesiaInput
} from "@aurea/contracts";
import { z } from "zod";
import { container } from "../../container";
import { AppError } from "../../shared/errors/AppError";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { ensureEntitlement } from "../../shared/http/middlewares/ensureEntitlement";
import { ensurePapel } from "../../shared/http/middlewares/ensurePapel";
import { ensureRecurso } from "../../shared/http/middlewares/ensureRecurso";
import { DefinirPagamentoOnlineService } from "./services/pagamentos/DefinirPagamentoOnlineService";
import { PendenciasPagamentoService } from "./services/pagamentos/PendenciasPagamentoService";
import { ListarPagamentosService } from "./services/pagamentos/ListarPagamentosService";
import { HistoricoPagamentoService } from "./services/pagamentos/HistoricoPagamentoService";
import { ReembolsoManualService } from "./services/pagamentos/ReembolsoManualService";
import { DevolverCortesiaService } from "./services/pagamentos/DevolverCortesiaService";
import { CriarServicoService } from "./services/servicos/CriarServicoService";
import { ListarServicosService } from "./services/servicos/ListarServicosService";
import { AtualizarServicoService } from "./services/servicos/AtualizarServicoService";
import { AlternarAtivoServicoService } from "./services/servicos/AlternarAtivoServicoService";
import { CriarProfissionalService } from "./services/profissionais/CriarProfissionalService";
import { ListarProfissionaisService } from "./services/profissionais/ListarProfissionaisService";
import { AtualizarProfissionalService } from "./services/profissionais/AtualizarProfissionalService";
import { DefinirServicosDoProfissionalService } from "./services/profissionais/DefinirServicosDoProfissionalService";
import { DefinirDisponibilidadeService } from "./services/disponibilidade/DefinirDisponibilidadeService";
import { ListarDisponibilidadeService } from "./services/disponibilidade/ListarDisponibilidadeService";
import { ObterExpedienteGeralService } from "./services/disponibilidade/ObterExpedienteGeralService";
import { DefinirExpedienteGeralService } from "./services/disponibilidade/DefinirExpedienteGeralService";
import { ListarImpactoExpedienteService } from "./services/disponibilidade/ListarImpactoExpedienteService";
import { AlternarModoExpedienteService } from "./services/profissionais/AlternarModoExpedienteService";
import { CriarBloqueioService } from "./services/disponibilidade/CriarBloqueioService";
import { ListarBloqueiosService } from "./services/disponibilidade/ListarBloqueiosService";
import { RemoverBloqueioService } from "./services/disponibilidade/RemoverBloqueioService";
import { ObterConfigService } from "./services/config/ObterConfigService";
import { AtualizarConfigService } from "./services/config/AtualizarConfigService";
import { ObterPersonalizacaoService } from "./services/personalizacao/ObterPersonalizacaoService";
import { AtualizarPersonalizacaoService } from "./services/personalizacao/AtualizarPersonalizacaoService";
import { SubirImagemPersonalizacaoService } from "./services/personalizacao/SubirImagemPersonalizacaoService";
import { RemoverImagemPersonalizacaoService } from "./services/personalizacao/RemoverImagemPersonalizacaoService";
import { CalcularSlotsService } from "./services/slots/CalcularSlotsService";
import { ListarReservasPainelService } from "./services/reservas/ListarReservasPainelService";
import { CancelarReservaPainelService } from "./services/reservas/CancelarReservaPainelService";
import { ReagendarItemService } from "./services/reservas/ReagendarItemService";
import { HorariosReagendamentoService } from "./services/reservas/HorariosReagendamentoService";
import { ListarTiposService } from "./services/tipos/ListarTiposService";
import { CriarTipoService } from "./services/tipos/CriarTipoService";
import { AtualizarTipoService } from "./services/tipos/AtualizarTipoService";
import { ExcluirTipoService } from "./services/tipos/ExcluirTipoService";
import { DefinirTiposDoServicoService } from "./services/tipos/DefinirTiposDoServicoService";
import { ListarClientesService } from "./services/clientes/ListarClientesService";
import { ConsultarClienteService } from "./services/clientes/ConsultarClienteService";
import { ClienteDaReservaService } from "./services/clientes/ClienteDaReservaService";
import { ExportarClientesService } from "./services/clientes/ExportarClientesService";
import { rateLimitExportacao } from "./http/rateLimitExportacao";
import { ListarAnotacoesClienteService } from "./services/anotacoes/ListarAnotacoesClienteService";
import { CriarAnotacaoClienteService } from "./services/anotacoes/CriarAnotacaoClienteService";
import { EditarAnotacaoClienteService } from "./services/anotacoes/EditarAnotacaoClienteService";
import { ExcluirAnotacaoClienteService } from "./services/anotacoes/ExcluirAnotacaoClienteService";
import { ResumoAnotacoesReservaService } from "./services/anotacoes/ResumoAnotacoesReservaService";
import { ListarAnotacoesDaReservaService } from "./services/anotacoes/ListarAnotacoesDaReservaService";
import { MarcarFaltaService } from "./services/reservas/MarcarFaltaService";
import { EliminarClienteService } from "./services/eliminacao/EliminarClienteService";
import { JuntarClientesService } from "./services/juncao/JuntarClientesService";
import { SepararContatoService } from "./services/juncao/SepararContatoService";
import { ListarPromocoesService } from "./services/promocoes/ListarPromocoesService";
import { CriarPromocaoService } from "./services/promocoes/CriarPromocaoService";
import { AtualizarPromocaoService } from "./services/promocoes/AtualizarPromocaoService";
import { AlternarPromocaoService } from "./services/promocoes/AlternarPromocaoService";
import { ExcluirPromocaoService } from "./services/promocoes/ExcluirPromocaoService";

/**
 * Upload de imagem de marca (0008): em memória (o buffer vai direto pro R2, nunca ao
 * disco), 1 arquivo, teto de 5 MB como BACKSTOP — o limite real (2 MB) + validação pelos
 * bytes ficam no service. Erros do multer viram 400 claro.
 */
const uploadImagem = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }
});
function receberImagem(req: Request, res: Response, next: NextFunction): void {
  uploadImagem.single("arquivo")(req, res, (err) => {
    if (err) {
      next(new AppError("Falha no envio do arquivo.", 400, "UPLOAD_INVALIDO"));
      return;
    }
    next();
  });
}

/**
 * MÓDULO: agendamento — feature 0001 (fundação/config). Superfície SÓ privada.
 * INVARIANTES: toda rota passa por `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento")`; o `tenantId` vem sempre de `req.tenant`
 * (derivado do usuário autenticado), nunca de param/header.
 */
const agendamentoRoutes = Router();

agendamentoRoutes.use(
  ensureAuthenticated,
  withTenant,
  ensureEntitlement("agendamento")
);

// --- Serviços ---
agendamentoRoutes.get("/servicos", async (req, res) => {
  const out = await container
    .resolve(ListarServicosService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.post("/servicos", async (req, res) => {
  const input = ServicoInput.parse(req.body);
  const out = await container
    .resolve(CriarServicoService)
    .execute({ tenantId: req.tenant!.id, input });
  res.status(201).json(out);
});

agendamentoRoutes.put("/servicos/:id", async (req, res) => {
  const input = ServicoInput.parse(req.body);
  const out = await container
    .resolve(AtualizarServicoService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id, input });
  res.json(out);
});

agendamentoRoutes.patch("/servicos/:id/ativo", async (req, res) => {
  const { ativo } = AlternarAtivoInput.parse(req.body);
  const out = await container
    .resolve(AlternarAtivoServicoService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id, ativo });
  res.json(out);
});

// Tipos vinculados a um serviço, com o obrigatório de cada vínculo (0025).
agendamentoRoutes.put("/servicos/:id/tipos", async (req, res) => {
  const { tipos } = DefinirTiposDoServicoInput.parse(req.body);
  const out = await container
    .resolve(DefinirTiposDoServicoService)
    .execute({ tenantId: req.tenant!.id, servicoId: req.params.id, tipos });
  res.json(out);
});

// --- Tipos que complementam o serviço (0025) ---
// No router privado: `ensureAuthenticated → withTenant → ensureEntitlement` valem para todas.
agendamentoRoutes.get("/tipos", async (req, res) => {
  const out = await container.resolve(ListarTiposService).execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.post("/tipos", async (req, res) => {
  const input = TipoInput.parse(req.body);
  const out = await container
    .resolve(CriarTipoService)
    .execute({ tenantId: req.tenant!.id, input });
  res.status(201).json(out);
});

agendamentoRoutes.put("/tipos/:id", async (req, res) => {
  const input = TipoInput.parse(req.body);
  const out = await container
    .resolve(AtualizarTipoService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id, input });
  res.json(out);
});

agendamentoRoutes.delete("/tipos/:id", async (req, res) => {
  await container
    .resolve(ExcluirTipoService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id });
  res.status(204).end();
});

// --- Profissionais ---
agendamentoRoutes.get("/profissionais", async (req, res) => {
  const out = await container
    .resolve(ListarProfissionaisService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.post("/profissionais", async (req, res) => {
  const input = ProfissionalInput.parse(req.body);
  const out = await container
    .resolve(CriarProfissionalService)
    .execute({ tenantId: req.tenant!.id, input });
  res.status(201).json(out);
});

agendamentoRoutes.put("/profissionais/:id", async (req, res) => {
  const input = ProfissionalInput.parse(req.body);
  const out = await container
    .resolve(AtualizarProfissionalService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id, input });
  res.json(out);
});

agendamentoRoutes.put("/profissionais/:id/servicos", async (req, res) => {
  const { servicoIds } = DefinirServicosInput.parse(req.body);
  const out = await container
    .resolve(DefinirServicosDoProfissionalService)
    .execute({ tenantId: req.tenant!.id, profissionalId: req.params.id, servicoIds });
  res.json(out);
});

// Alterna o modo de expediente: seguir o geral (descarta específico) ou específico
// (semeado com cópia do geral). (0007)
agendamentoRoutes.put("/profissionais/:id/expediente-modo", async (req, res) => {
  const { segueGeral } = AlternarModoExpedienteInput.parse(req.body);
  const out = await container
    .resolve(AlternarModoExpedienteService)
    .execute({ tenantId: req.tenant!.id, profissionalId: req.params.id, segueGeral });
  res.json(out);
});

// --- Disponibilidade (expediente) ---
agendamentoRoutes.get("/profissionais/:id/disponibilidade", async (req, res) => {
  const out = await container
    .resolve(ListarDisponibilidadeService)
    .execute({ tenantId: req.tenant!.id, profissionalId: req.params.id });
  res.json(out);
});

agendamentoRoutes.put("/profissionais/:id/disponibilidade", async (req, res) => {
  const { faixas } = DefinirDisponibilidadeInput.parse(req.body);
  const out = await container
    .resolve(DefinirDisponibilidadeService)
    .execute({ tenantId: req.tenant!.id, profissionalId: req.params.id, faixas });
  res.json(out);
});

// --- Expediente geral do estabelecimento (faixas com profissionalId = null) --- (0007)
agendamentoRoutes.get("/disponibilidade-geral", async (req, res) => {
  const out = await container
    .resolve(ObterExpedienteGeralService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.put("/disponibilidade-geral", async (req, res) => {
  const { faixas } = DefinirDisponibilidadeInput.parse(req.body);
  const out = await container
    .resolve(DefinirExpedienteGeralService)
    .execute({ tenantId: req.tenant!.id, faixas });
  res.json(out);
});

// Prévia do 409: quais agendamentos o expediente PROPOSTO invalidaria. (0017)
// É POST porque a entrada é um corpo estruturado (o expediente inteiro), mas NÃO GRAVA NADA —
// só consulta o mesmo guard que barra a gravação, enumerando em vez de lançar.
agendamentoRoutes.post("/expediente/impacto", async (req, res) => {
  const { profissionalId, faixas } = ImpactoExpedienteInput.parse(req.body);
  const out = await container
    .resolve(ListarImpactoExpedienteService)
    .execute({ tenantId: req.tenant!.id, profissionalId, faixas });
  res.json(out);
});

// --- Motor de slots: prévia privada de horários livres --- (0002)
// A leitura PÚBLICA (tela agendar) nasce na 0003, endurecida, reusando este serviço.
agendamentoRoutes.get("/slots", async (req, res) => {
  const q = ConsultarSlotsQuery.parse(req.query);
  const out = await container
    .resolve(CalcularSlotsService)
    // 0025 (guard A-S2): campo a campo, nunca `...q` — o motor tem entradas internas
    // (`duracaoMin`) que não podem vir de uma query.
    .execute({
      tenantId: req.tenant!.id,
      profissionalId: q.profissionalId,
      servicoId: q.servicoId,
      de: q.de,
      ate: q.ate,
      opcoes: q.opcoes
    });
  res.json(out);
});

// --- Bloqueios ---
agendamentoRoutes.get("/bloqueios", async (req, res) => {
  const out = await container
    .resolve(ListarBloqueiosService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.post("/bloqueios", async (req, res) => {
  const input = BloqueioInput.parse(req.body);
  const out = await container
    .resolve(CriarBloqueioService)
    .execute({ tenantId: req.tenant!.id, input });
  res.status(201).json(out);
});

agendamentoRoutes.delete("/bloqueios/:id", async (req, res) => {
  await container
    .resolve(RemoverBloqueioService)
    .execute({ tenantId: req.tenant!.id, id: req.params.id });
  res.status(204).end();
});

// --- Config do módulo ---
agendamentoRoutes.get("/config", async (req, res) => {
  const out = await container
    .resolve(ObterConfigService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.put("/config", async (req, res) => {
  const input = AgendamentoConfigInput.parse(req.body);
  const out = await container
    .resolve(AtualizarConfigService)
    .execute({ tenantId: req.tenant!.id, input });
  res.json(out);
});

// --- Pagamento online na reserva (0029) ---
// O MODO de cobrança: só o DONO (dinheiro é decisão do dono, E6), atrás do portão do módulo (o
// `router.use` acima). Ligar exige `podeCobrar`, conferido no serviço. O `PUT /config` geral NÃO mexe
// neste campo (o contrato de entrada o descarta).
agendamentoRoutes.put("/config/pagamento-online", ensurePapel("owner"), async (req, res) => {
  const { modo, prazoReembolsoHoras } = DefinirPagamentoOnlineInput.parse(req.body);
  const out = await container
    .resolve(DefinirPagamentoOnlineService)
    .execute({ tenantId: req.tenant!.id, modo, prazoReembolsoHoras });
  res.json(out);
});

// Reembolsos que o Stripe não conseguiu fazer: a contagem para todos; os itens, só para o dono.
agendamentoRoutes.get("/pagamentos/pendencias", async (req, res) => {
  const out = await container
    .resolve(PendenciasPagamentoService)
    .execute({ tenantId: req.tenant!.id, dono: req.user!.role === "owner" });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// 0030 (T9): lista de pagamentos online e histórico de uma reserva — só o DONO (como os itens das pendências).
// Nenhum id do Stripe; `no-store` (dado de cliente e de dinheiro).
agendamentoRoutes.get("/pagamentos", ensurePapel("owner"), async (req, res) => {
  const query = ListarPagamentosQuery.parse(req.query);
  const out = await container
    .resolve(ListarPagamentosService)
    .execute({ tenantId: req.tenant!.id, filtro: query.filtro, pagina: query.pagina });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

agendamentoRoutes.get("/reservas/:reservaId/pagamento/historico", ensurePapel("owner"), async (req, res) => {
  const reservaId = z.string().uuid().parse(req.params.reservaId);
  const out = await container
    .resolve(HistoricoPagamentoService)
    .execute({ tenantId: req.tenant!.id, reservaId });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// "Já devolvi pelo Stripe": só o dono; confere no Stripe quando a conta está acessível.
agendamentoRoutes.post(
  "/pagamentos/sessoes/:sessaoId/reembolso-manual",
  ensurePapel("owner"),
  async (req, res) => {
    z.object({}).strict().parse(req.body ?? {});
    const sessaoId = z.string().uuid().parse(req.params.sessaoId);
    const out = await container.resolve(ReembolsoManualService).execute({
      tenantId: req.tenant!.id,
      sessaoId,
      userId: req.user!.id
    });
    res.json(out);
  }
);

// 0050 — devolução de cortesia (reserva cancelada sem devolução): só o dono; alcança o Stripe (`cobranca.gate`).
agendamentoRoutes.post("/reservas/:reservaId/pagamento/devolver", ensurePapel("owner"), async (req, res) => {
  const reservaId = z.string().uuid().parse(req.params.reservaId);
  const { valorCentavos } = DevolverCortesiaInput.parse(req.body ?? {});
  const out = await container
    .resolve(DevolverCortesiaService)
    .execute({ tenantId: req.tenant!.id, reservaId, valorCentavos });
  res.json(out);
});

// --- Personalização white-label (0008) ---
agendamentoRoutes.get("/personalizacao", async (req, res) => {
  const out = await container
    .resolve(ObterPersonalizacaoService)
    .execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.put("/personalizacao", async (req, res) => {
  const input = PersonalizacaoInput.parse(req.body);
  const out = await container
    .resolve(AtualizarPersonalizacaoService)
    .execute({ tenantId: req.tenant!.id, input });
  res.json(out);
});

// Upload de logo/ícone de fundo → R2 (0008, passo final). `tipo` (campo do form) e o
// `:tipo` do DELETE são validados pelo enum; o arquivo é validado pelos BYTES no service.
agendamentoRoutes.post("/personalizacao/imagem", receberImagem, async (req, res) => {
  const tipo = TipoImagemPersonalizacao.parse(req.body?.tipo);
  if (!req.file) {
    throw new AppError("Nenhum arquivo enviado.", 400, "ARQUIVO_AUSENTE");
  }
  const out = await container
    .resolve(SubirImagemPersonalizacaoService)
    .execute({ tenantId: req.tenant!.id, tipo, buffer: req.file.buffer });
  res.json(out);
});

agendamentoRoutes.delete("/personalizacao/imagem/:tipo", async (req, res) => {
  const tipo = TipoImagemPersonalizacao.parse(req.params.tipo);
  const out = await container
    .resolve(RemoverImagemPersonalizacaoService)
    .execute({ tenantId: req.tenant!.id, tipo });
  res.json(out);
});

// --- Gestão da agenda: reservas do assinante (0004) ---
// `de`/`ate` aqui são INSTANTES (janela comparada contra inicio/fim dos itens).
agendamentoRoutes.get("/reservas", async (req, res) => {
  const q = ListarReservasPainelQuery.parse(req.query);
  const out = await container.resolve(ListarReservasPainelService).execute({
    tenantId: req.tenant!.id,
    de: new Date(q.de),
    ate: new Date(q.ate),
    profissionalId: q.profissionalId,
    status: q.status
  });
  res.json(out);
});

agendamentoRoutes.post("/reservas/:reservaId/cancelar", async (req, res) => {
  const out = await container.resolve(CancelarReservaPainelService).execute({
    tenantId: req.tenant!.id,
    reservaId: req.params.reservaId
  });
  res.json(out);
});

// Falta (0043): o cliente não veio. Toda a equipe (P2), como cancelar e reagendar. Só grava `faltaEm` — não ocupa nem
// libera horário e não avisa o cliente (P4). `{ falta: false }` desfaz.
agendamentoRoutes.put("/reservas/:reservaId/falta", async (req, res) => {
  const { falta } = MarcarFaltaInput.parse(req.body);
  const out = await container.resolve(MarcarFaltaService).execute({
    tenantId: req.tenant!.id,
    reservaId: req.params.reservaId,
    falta
  });
  res.json(out);
});

agendamentoRoutes.post(
  "/reservas/:reservaId/itens/:itemId/reagendar",
  async (req, res) => {
    const input = ReagendarItemInput.parse(req.body);
    const out = await container.resolve(ReagendarItemService).execute({
      tenantId: req.tenant!.id,
      reservaId: req.params.reservaId,
      itemId: req.params.itemId,
      novoInicio: input.novoInicio
    });
    res.json(out);
  }
);

// Horários livres para reagendar um item. `de`/`ate` são DATAS CIVIS (YYYY-MM-DD).
agendamentoRoutes.get(
  "/reservas/:reservaId/itens/:itemId/horarios",
  async (req, res) => {
    const de = DataISO.parse(req.query.de);
    const ate = DataISO.parse(req.query.ate);
    const out = await container.resolve(HorariosReagendamentoService).execute({
      tenantId: req.tenant!.id,
      reservaId: req.params.reservaId,
      itemId: req.params.itemId,
      de,
      ate
    });
    res.json(out);
  }
);

// --- Área de clientes (0042, 1ª fatia do #155) ---
// Toda a equipe (P2, como a agenda) — sem `ensurePapel`; o portão do módulo vem do `router.use` acima. O tenant é o
// do usuário; a lista e o detalhe saem SÓ das reservas (nunca do cadastro do consumidor, D1). `no-store`: dado de
// cliente.
agendamentoRoutes.get("/clientes", async (req, res) => {
  const { pagina } = ListarClientesQuery.parse(req.query);
  const out = await container
    .resolve(ListarClientesService)
    .execute({ tenantId: req.tenant!.id, pagina });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// CONSULTA (não grava). `POST` para a chave do cliente (e-mail/telefone) não ir para a URL nem para os logs (D2).
// Precedente: `POST /expediente/impacto`.
agendamentoRoutes.post("/clientes/consultar", async (req, res) => {
  const { chave, pagina } = ConsultarClienteInput.parse(req.body);
  const out = await container
    .resolve(ConsultarClienteService)
    .execute({ tenantId: req.tenant!.id, chave, pagina });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// BUSCA (0043): `POST` para o termo (nome, e-mail, telefone) não ir para a URL nem para os logs (D4). A mesma consulta
// da lista, só os clientes que casam — dentro do tenant do usuário.
agendamentoRoutes.post("/clientes/buscar", async (req, res) => {
  const { busca, pagina } = BuscarClientesInput.parse(req.body);
  const out = await container
    .resolve(ListarClientesService)
    .execute({ tenantId: req.tenant!.id, pagina, busca });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// --- Exportar a lista de clientes (0047, 5ª fatia do #155) ---
// Só o DONO (P4): `ensurePapel("owner")` ANTES do teto e do parse (não-dono ⇒ 403 sem gastar cota nem ler o corpo); o
// teto é por estabelecimento (10/h). `POST` para passar pelo filtro de CSRF da core/0034; o corpo é `{}` estrito. O
// `clientes.gate.spec.ts` trava esta declaração.
agendamentoRoutes.post("/clientes/exportar", ensurePapel("owner"), rateLimitExportacao, async (req, res) => {
  ExportarClientesInput.parse(req.body);
  const out = await container
    .resolve(ExportarClientesService)
    .execute({ tenantId: req.tenant!.id, autorId: req.user!.id });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${out.nomeArquivo}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(out.csv);
});

// --- Eliminar os dados do cliente (0046, 4ª fatia do #155; R1 da 0041) ---
// Só o DONO (P3): `ensurePapel("owner")` ANTES do parse (não-dono ⇒ 403 sem ler o corpo). O portão do módulo vem do
// `router.use` acima. A chave no corpo (nunca na URL nem nos logs), a confirmação digitada no contrato. `204` sem corpo;
// `409` com os motivos da pendência (nada da pessoa). O `eliminacao.gate.spec.ts` trava esta declaração.
agendamentoRoutes.post("/clientes/eliminar", ensurePapel("owner"), async (req, res) => {
  const { chave, contatos } = EliminarClienteInput.parse(req.body);
  const out = await container
    .resolve(EliminarClienteService)
    .execute({ tenantId: req.tenant!.id, autorId: req.user!.id, chave, contatos });
  if (out.resultado === "bloqueado") {
    res.status(409).json(
      EliminacaoBloqueada.parse({
        status: "error",
        message: "Este cliente tem pendências. Resolva-as antes de eliminar os dados.",
        code: "ELIMINACAO_COM_PENDENCIAS",
        motivos: out.motivos
      })
    );
    return;
  }
  res.status(204).end();
});

// --- Juntar e separar clientes (0048, 6ª fatia do #155) ---
// Só o DONO (P4): `ensurePapel("owner")` ANTES do parse. O portão do módulo vem do `router.use` acima. As chaves no
// corpo (nunca na URL nem nos logs); `204` sem corpo. O `juncao.gate.spec.ts` trava estas declarações.
agendamentoRoutes.post("/clientes/juntar", ensurePapel("owner"), async (req, res) => {
  const { chave, outra } = JuntarClientesInput.parse(req.body);
  await container
    .resolve(JuntarClientesService)
    .execute({ tenantId: req.tenant!.id, autorId: req.user!.id, chave, outra });
  res.status(204).end();
});

agendamentoRoutes.post("/clientes/separar", ensurePapel("owner"), async (req, res) => {
  const { chave, contato } = SepararContatoInput.parse(req.body);
  await container.resolve(SepararContatoService).execute({ tenantId: req.tenant!.id, chave, contato });
  res.status(204).end();
});

// --- Anotações do cliente (0045, 3ª fatia do #155) ---
// Toda a equipe (P2) — sem `ensurePapel`; o portão do módulo vem do `router.use` acima. Só no painel: o
// `anotacoes.gate.spec.ts` trava que só este roteador privado importa estes serviços. `no-store` nas leituras.
const idAnotacao = (req: Request) => z.string().uuid().parse(req.params.id);

// LEITURA por `POST` para a chave do cliente não ir para a URL nem para os logs (D6, como o `/clientes/consultar`).
agendamentoRoutes.post("/clientes/anotacoes/listar", async (req, res) => {
  const { chave } = ListarAnotacoesInput.parse(req.body);
  const out = await container.resolve(ListarAnotacoesClienteService).execute({ tenantId: req.tenant!.id, chave });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

agendamentoRoutes.post("/clientes/anotacoes", async (req, res) => {
  const { chave, texto } = CriarAnotacaoInput.parse(req.body);
  const out = await container
    .resolve(CriarAnotacaoClienteService)
    .execute({ tenantId: req.tenant!.id, autorId: req.user!.id, chave, texto });
  res.status(201).json(out);
});

agendamentoRoutes.put("/clientes/anotacoes/:id", async (req, res) => {
  const id = idAnotacao(req);
  const { texto } = EditarAnotacaoInput.parse(req.body);
  const out = await container.resolve(EditarAnotacaoClienteService).execute({ tenantId: req.tenant!.id, id, texto });
  res.json(out);
});

agendamentoRoutes.delete("/clientes/anotacoes/:id", async (req, res) => {
  await container.resolve(ExcluirAnotacaoClienteService).execute({ tenantId: req.tenant!.id, id: idAnotacao(req) });
  res.status(204).end();
});

// O quadro do detalhe da reserva na agenda (D5): a chave sai da própria reserva, no servidor.
agendamentoRoutes.get("/reservas/:reservaId/anotacoes", async (req, res) => {
  const reservaId = z.string().uuid().parse(req.params.reservaId);
  const out = await container
    .resolve(ResumoAnotacoesReservaService)
    .execute({ tenantId: req.tenant!.id, reservaId });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// "Ver cliente" no detalhe da reserva (0047, P3): o cabeçalho do cliente da reserva. A chave sai da própria reserva,
// no servidor (D2) — o painel nunca a deriva. Toda a equipe. `no-store`: dado de cliente.
agendamentoRoutes.get("/reservas/:reservaId/cliente", async (req, res) => {
  const reservaId = z.string().uuid().parse(req.params.reservaId);
  const out = await container.resolve(ClienteDaReservaService).execute({ tenantId: req.tenant!.id, reservaId });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// O "Ver todas" do quadro (ajuste do teste do Augusto): todas as notas do cliente da reserva, só leitura.
agendamentoRoutes.get("/reservas/:reservaId/anotacoes/todas", async (req, res) => {
  const reservaId = z.string().uuid().parse(req.params.reservaId);
  const out = await container
    .resolve(ListarAnotacoesDaReservaService)
    .execute({ tenantId: req.tenant!.id, reservaId });
  res.setHeader("Cache-Control", "no-store");
  res.json(out);
});

// --- Promoções (0044, #212) — o primeiro recurso Premium ---
// Listar: só o portão do MÓDULO (D5 da core/0039: sem o Premium o dono vê o que tem, travado). Criar, editar,
// pausar/retomar e excluir: `ensureRecurso("promocoes")` POR ROTA (`recursos.gate.spec.ts` e `promocoes.gate.spec.ts`
// travam). Toda a equipe, como as outras telas de configuração.
const idPromocao = (req: Request) => z.string().uuid().parse(req.params.id);

agendamentoRoutes.get("/promocoes", async (req, res) => {
  const out = await container.resolve(ListarPromocoesService).execute({ tenantId: req.tenant!.id });
  res.json(out);
});

agendamentoRoutes.post("/promocoes", ensureRecurso("promocoes"), async (req, res) => {
  const input = PromocaoInput.parse(req.body);
  const out = await container.resolve(CriarPromocaoService).execute({ tenantId: req.tenant!.id, input });
  res.status(201).json(out);
});

agendamentoRoutes.put("/promocoes/:id", ensureRecurso("promocoes"), async (req, res) => {
  const id = idPromocao(req);
  const input = PromocaoInput.parse(req.body);
  const out = await container.resolve(AtualizarPromocaoService).execute({ tenantId: req.tenant!.id, id, input });
  res.json(out);
});

agendamentoRoutes.post("/promocoes/:id/pausar", ensureRecurso("promocoes"), async (req, res) => {
  const out = await container
    .resolve(AlternarPromocaoService)
    .execute({ tenantId: req.tenant!.id, id: idPromocao(req), ativa: false });
  res.json(out);
});

agendamentoRoutes.post("/promocoes/:id/retomar", ensureRecurso("promocoes"), async (req, res) => {
  const out = await container
    .resolve(AlternarPromocaoService)
    .execute({ tenantId: req.tenant!.id, id: idPromocao(req), ativa: true });
  res.json(out);
});

agendamentoRoutes.delete("/promocoes/:id", ensureRecurso("promocoes"), async (req, res) => {
  await container.resolve(ExcluirPromocaoService).execute({ tenantId: req.tenant!.id, id: idPromocao(req) });
  res.status(204).end();
});

export { agendamentoRoutes };
