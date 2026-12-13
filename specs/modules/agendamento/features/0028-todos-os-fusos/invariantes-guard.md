# invariantes-guard — [0028] Todos os fusos no seletor da configuração

- Data: 2026-09-25 · Alvo: plano (antes de implementar)
- **Veredito: GO** nas três.

## 1. Isolamento por tenant — GO

Nenhuma rota, consulta ou modelo novo. A config segue lida/gravada pela rota privada
(`ensureAuthenticated → withTenant → ensureEntitlement`), com o tenant da sessão. A lista de fusos
é dado do runtime, não de tenant.

## 2. Entitlement — GO

Rotas de config inalteradas, sob `ensureEntitlement("agendamento")`.

## 3. Superfície — GO (com ganho)

O `timezone` gravado pelo lojista alimenta o motor da rota **pública**
(`CalcularSlotsService.ts:127`). Hoje qualquer texto é aceito ao salvar, sem teto de tamanho, e o
link público só descobre o problema ao servir (`422 FUSO_INVALIDO`) — um lojista (autor
identificado) derrubava o próprio link, e um texto de tamanho livre ia parar na mensagem do 422.

- Com a mudança, o `PUT` recusa fuso desconhecido e maior que 64 caracteres, pela mesma regra que o
  motor aplica (Luxon → `Intl`). Tentativa de falsificar: um valor que passe no `fusoValido` e falhe
  no `isValidZone` — não há, as duas chamam `Intl.DateTimeFormat` com `timeZone`, no mesmo runtime.
- A lista do navegador é conveniência; um cliente adulterado que mande qualquer fuso cai no `400`.

## Resíduos

Nenhum de invariante.
