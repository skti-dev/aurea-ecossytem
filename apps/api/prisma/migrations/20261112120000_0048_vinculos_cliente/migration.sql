-- agendamento/0048 — juntar e separar clientes: o vínculo de um contato juntado a um cliente (chave → principal).
-- As reservas NÃO são reescritas; a área de clientes agrupa por este vínculo.

-- CreateTable
CREATE TABLE "agendamento_vinculos_cliente" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chaveTipo" "TipoChaveCliente" NOT NULL,
    "chaveValor" TEXT NOT NULL,
    "principalTipo" "TipoChaveCliente" NOT NULL,
    "principalValor" TEXT NOT NULL,
    "autorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_vinculos_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agendamento_vinculos_cliente_tenantId_principalTipo_principalValor_idx" ON "agendamento_vinculos_cliente"("tenantId", "principalTipo", "principalValor");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_vinculos_cliente_tenantId_chaveTipo_chaveValor_key" ON "agendamento_vinculos_cliente"("tenantId", "chaveTipo", "chaveValor");

-- Uma chave nunca é vinculada a ela mesma (o serviço já recusa antes; o banco é a última linha). Valores vazios também
-- não entram (G1 do invariantes-guard: o serviço lança antes, o banco recusa se algo escapar).
ALTER TABLE "agendamento_vinculos_cliente"
  ADD CONSTRAINT "agendamento_vinculos_cliente_nao_ele_mesmo"
  CHECK (NOT ("chaveTipo" = "principalTipo" AND "chaveValor" = "principalValor")),
  ADD CONSTRAINT "agendamento_vinculos_cliente_valores_preenchidos"
  CHECK ("tenantId" <> '' AND "chaveValor" <> '' AND "principalValor" <> '');
