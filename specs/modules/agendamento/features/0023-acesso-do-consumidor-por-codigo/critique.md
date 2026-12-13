# Crítica — [0023] Acesso do consumidor por código

- Data: 2026-09-24
- Leitores: api + contracts, agendar + produto (independentes, mandato de falsificar)
- **Veredito: GO com ajustes** · confiança **média-alta**. Nenhum bloqueante nas duas leituras.
  Os ajustes abaixo já foram aplicados ao plano e às tasks, exceto o **A8**, que é decisão de
  produto e vai para o gate.

## Leitor da api + contracts

| # | Achado | Tratamento |
|---|---|---|
| A1 | C10 caía sob palpites simultâneos: todos liam `tentativas=0`, e a comparação não era limitada | D4: a tentativa é **reservada** antes de comparar (`updateMany … lt MAX`, `count 0` = esgotado); T-A6 com teste de corrida |
| A2 | Redis fora do ar: `incrementarPorIp` lança, e só quem passava do intervalo de 60 s via `500` (oráculo) | D2: a rota responde `202` antes do serviço; D4 declarado fail-closed uniforme |
| A3 | T-A10 inviável como escrito: limiters e `HoldStoreMemoria` são singletons com estado | T-A11: `resetKey` em todos os limiters + `HoldStoreMemoria` novo ou e-mails distintos |
| A4 | Upsert concorrente no D2 pode dar `P2002` → `500` esporádico | Absorvido pelo D2 (serviço fora da resposta; só loga) |
| A5 | C2 dizia "nenhum `429`", mas o rate-limit por IP responde `429` | C2 reescrito (exceções que não dependem do endereço) |
| A6 | Faltava travar que o token não vai no corpo | T-A11: corpo **exatamente** `{ consumidor }` |
| A7 | `hkdfSync` devolve `ArrayBuffer`; `timingSafeEqual` lança com tamanhos diferentes | D3 e T-A2 |
| N1 | Sem colisão de nomes no barril (só `SEGUNDOS_ENTRE_ENVIOS` existe) | Premissa confirmada |
| N2 | O gate lê `m.name`: middleware precisa ser função nomeada | D6/D7 |
| N3 | `Path` do cookie casa com o mount; um proxy com prefixo quebraria | D5 + checklist de deploy (roadmap) |
| N4 | `sair` renovava e limpava o cookie (dois `Set-Cookie`) | D6: variante `SemRenovar` no `sair` |
| N5 | Limpezas globais e updates por `id` sem `tenantId` | D2/D4/D6 com `tenantId` (também I-1 do guard) |
| N6 | Diferença de tempo no D2/D4 revelava código vivo | D2 fechado; D4: não revela cadastro (C11), risco baixo, registrado |
| N7 | Orçamento de envio compartilhado com o core; teto do tenant esgotável | D2b e isenção no D2 (também S1/S2 do guard) |
| N8 | `sair` divide o balde de criação; CGNAT com 5/15 min | Anotado no D7 |
| N9 | Entrar de novo não revoga a sessão anterior (fica órfã por 30 d) | Resíduo no roadmap |
| N10 | `ConfirmarReservaInput.email` não é normalizado; reservas antigas têm a caixa original | Resíduo para a 0024 (comparar sem caixa) |
| N11 | Cookie tossing a partir de subdomínio irmão | Registrado junto do R1 |

## Leitor do agendar + produto

| # | Achado | Tratamento |
|---|---|---|
| A1 | `defaultValue` + `readOnly` num form não controlado: sessão que chega depois deixa o e-mail vazio e travado (beco sem saída) | D10: `key` pela sessão + `readOnly`, nunca `disabled`; aceite na T-G5 |
| A2 | "Entrar" no passo de dados arrisca hold (5 min) e carrinho (só em `useState`) | D10: convite só nos passos `servico`/`carrinho` |
| A3 | Colar "123 456" falhava (`maxLength` + regex estrito) | `lib/codigoAcesso.ts` (`limparCodigo`) + spec |
| A4 | Decidir a mensagem pelo status confunde `VALIDATION_ERROR` com `CODIGO_INVALIDO` | `mensagemDeErro` + `CODIGO_INVALIDO` no mapa |
| A5 | O teto de 10/24 h contava entradas certas: quem entra em vários lugares ficava travado com "código inválido" | D4: a entrada certa devolve a tentativa; C10 reescrito |
| A6 | O G2 não trava os schemas das funções novas | T-G1: `it.each` inclui as três escritas |
| A7 | Faixa no `TemaTenant` pediria `/sessao` na `ReservaTokenPage` (402 na carve-out) | D10: no `header` do `AgendarPage` |
| **A8** | **Produto: a fatia 1 entrega pouco valor visível.** "Já agendou aqui? Entrar" promete histórico (só na 0024); depois de entrar, nome e telefone continuam a ser digitados (0025), e o e-mail fica travado | **Gate: o Augusto trouxe o pré-preenchimento (antiga 0025) para a 0023** (D12, C18–C20). O texto do convite também não promete histórico |
| A9 | Docs incompletos: `agendar/CLAUDE.md:3,8-10`, `context-map.md:15-16`, `CLAUDE.md` da raiz | T-G6 e T-D1 |
| N1 | `withCredentials` sem efeito de CORS (já há preflight por `x-tenant-slug`) | Premissa confirmada |
| N2 | `apiDoTenant` é código morto | T-G1 remove |
| N4/N5 | Reusar `BottomSheet`; acessibilidade do campo de código | D10/T-G4 |
| N7 | Dev misto (`localhost` + api no túnel) não leva o cookie | Aviso no `.env.dev.example` |
| N8 | `ReservaTokenPage` não mostra a sessão | Aceito na fatia 1 |

## Resíduos para o roadmap (a partir do #105)

Viram a seção Z do `specs/system/roadmap.md` na T-D2 (nenhuma branch aberta além desta):

- **#105** Domínio próprio do `agendar` × cookie `SameSite=Lax` e `Path` (R1, N3, N11 cookie tossing);
  checklist de deploy: origem do `agendar` em `CORS_ORIGINS`, api servida na raiz do host.
- **#106** Teto absoluto da sessão do consumidor (R3).
- **#107** "Sair de todos os aparelhos" e sessão anterior órfã ao entrar de novo (R4, N9).
- **#108** Apagar as sessões do consumidor na suspensão do estabelecimento (R6).
- **#109** Excluir a conta do consumidor (LGPD).
- **#110** Teto global de e-mail transacional no onboarding (a brecha do S1 do guard já existia lá).
- **#111** `LogCanal` imprime código/link em claro: travar `EMAIL_TRANSPORTE=log` em produção.
- **#112** Para a 0024: comparar e-mail sem caixa (ou normalizar o `ConfirmarReservaInput.email`) e
  reavaliar a força bruta, que passa a dar acesso ao histórico (R8).
- **#113** O semáforo em voo é por processo: com mais de uma instância da api, o limite multiplica.
  E, se o log de descarte aparecer na prática, reservar vagas do semáforo para conhecidos.
