import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { env } from "../../../env";
import { HoldStoreMemoria } from "../contadores/HoldStoreMemoria";
import {
  EnviarEmailService,
  ORCAMENTO_AVISO_SENHA,
  ORCAMENTO_CODIGO_CONSUMIDOR
} from "./EnviarEmailService";
import type { CanalNotificacao, ConteudoNotificacao } from "./CanalNotificacao";

const CONTEUDO: ConteudoNotificacao = {
  assunto: "Confirme seu cadastro",
  texto: "clique aqui",
  html: "<p>clique aqui</p>"
};

function canalFake() {
  const enviados: string[] = [];
  const canal: CanalNotificacao = {
    tipo: "email",
    enviar: vi.fn(async (destino: string) => {
      enviados.push(destino);
    })
  };
  return { canal, enviados };
}

/**
 * INVARIANTE 3 — estes testes travam o **ajuste A1** do `invariantes-guard.md`.
 *
 * O cenário que o guard construiu: o teto de envios morava numa coluna do cadastro pendente,
 * e `POST /onboarding` recria essa linha a cada chamada, zerando a contagem. Bastava repetir
 * o cadastro em laço para bombardear qualquer caixa de entrada.
 *
 * A prova de que a correção funciona é justamente esta: o teto tem que segurar **mesmo que
 * tudo do lado do atacante seja recriado**. Por isso o teste abaixo instancia um serviço novo
 * a cada volta — é o análogo de "linha recriada / IP trocado / processo diferente".
 */
describe("EnviarEmailService — teto por destino (ajuste A1)", () => {
  it("envia normalmente enquanto está dentro do limite", async () => {
    const { canal, enviados } = canalFake();
    const servico = new EnviarEmailService(canal, new HoldStoreMemoria());

    const r = await servico.execute("dono@barbearia.com", CONTEUDO);

    expect(r).toBe("enviada");
    expect(enviados).toEqual(["dono@barbearia.com"]);
  });

  it("corta no limite e NÃO envia depois dele", async () => {
    const { canal, enviados } = canalFake();
    const servico = new EnviarEmailService(canal, new HoldStoreMemoria());

    const desfechos: string[] = [];
    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 3; i++) {
      desfechos.push(await servico.execute("vitima@empresa.com", CONTEUDO));
    }

    // Exatamente o limite sai; o resto é barrado — e barrado significa NÃO CHAMAR o canal,
    // não "chamar e ignorar o resultado".
    expect(enviados).toHaveLength(env.NOTIF_DESTINO_LIMITE);
    expect(desfechos.slice(env.NOTIF_DESTINO_LIMITE)).toEqual(["throttle", "throttle", "throttle"]);
  });

  it("o teto sobrevive a instâncias novas do serviço (linha recriada / IP trocado)", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal, enviados } = canalFake();

    // Cada volta é um "POST /onboarding" novo: serviço novo, cadastro pendente novo, IP novo.
    // Só o contador — que vive no Redis, fora do alcance de quem ataca — persiste.
    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 5; i++) {
      await new EnviarEmailService(canal, contadores).execute("vitima@empresa.com", CONTEUDO);
    }

    expect(enviados).toHaveLength(env.NOTIF_DESTINO_LIMITE);
  });

  it("o teto é por destino: uma vítima esgotada não bloqueia outro endereço", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal, enviados } = canalFake();

    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 2; i++) {
      await new EnviarEmailService(canal, contadores).execute("vitima@empresa.com", CONTEUDO);
    }
    const outro = await new EnviarEmailService(canal, contadores).execute(
      "outro@empresa.com",
      CONTEUDO
    );

    expect(outro).toBe("enviada");
    expect(enviados.filter((d) => d === "outro@empresa.com")).toHaveLength(1);
  });

  it("normaliza o destino: trocar a caixa das letras não dá envios extras", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal, enviados } = canalFake();

    // O contorno mais barato que existe seria variar maiúsculas/minúsculas para ganhar um
    // orçamento novo de envios. A chave normalizada fecha isso.
    const variacoes = ["Vitima@Empresa.com", "VITIMA@EMPRESA.COM", " vitima@empresa.com "];
    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 3; i++) {
      const destino = variacoes[i % variacoes.length]!;
      await new EnviarEmailService(canal, contadores).execute(destino, CONTEUDO);
    }

    expect(enviados).toHaveLength(env.NOTIF_DESTINO_LIMITE);
  });

  it("propaga falha de entrega — quem chama decide o que dizer", async () => {
    const canal: CanalNotificacao = {
      tipo: "email",
      enviar: vi.fn(async () => {
        throw new Error("SMTP fora do ar");
      })
    };

    await expect(
      new EnviarEmailService(canal, new HoldStoreMemoria()).execute("a@b.com", CONTEUDO)
    ).rejects.toThrow("SMTP fora do ar");
  });
});

/**
 * INVARIANTE 3 — ajuste S2 do `invariantes-guard` da agendamento/0023.
 *
 * O cenário: sem conta nenhuma, alguém pede códigos de acesso para `dono@loja.com` em vários
 * estabelecimentos. Com o orçamento compartilhado, isso esgotava o teto do destino e a redefinição
 * de senha do dono passava a sair como `throttle` por uma hora, indefinidamente. Os dois orçamentos
 * têm de ser independentes nas duas direções.
 */
describe("EnviarEmailService — orçamento próprio do código do consumidor (0023, S2)", () => {
  it("o código do consumidor tem teto próprio (CONSUMIDOR_CODIGO_DESTINO_LIMITE)", async () => {
    const { canal, enviados } = canalFake();
    const servico = new EnviarEmailService(canal, new HoldStoreMemoria());

    const desfechos: string[] = [];
    for (let i = 0; i < env.CONSUMIDOR_CODIGO_DESTINO_LIMITE + 2; i++) {
      desfechos.push(
        await servico.execute("dono@loja.com", CONTEUDO, ORCAMENTO_CODIGO_CONSUMIDOR)
      );
    }

    expect(enviados).toHaveLength(env.CONSUMIDOR_CODIGO_DESTINO_LIMITE);
    expect(desfechos.slice(env.CONSUMIDOR_CODIGO_DESTINO_LIMITE)).toEqual(["throttle", "throttle"]);
  });

  it("esgotar o orçamento do código NÃO cala o e-mail do core (redefinição de senha)", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal } = canalFake();
    const servico = new EnviarEmailService(canal, contadores);

    for (let i = 0; i < env.CONSUMIDOR_CODIGO_DESTINO_LIMITE + 5; i++) {
      await servico.execute("Dono@Loja.com", CONTEUDO, ORCAMENTO_CODIGO_CONSUMIDOR);
    }

    expect(await servico.execute("dono@loja.com", CONTEUDO)).toBe("enviada");
  });

  it("e o inverso: esgotar o orçamento do core não cala o código", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal } = canalFake();
    const servico = new EnviarEmailService(canal, contadores);

    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 5; i++) {
      await servico.execute("dono@loja.com", CONTEUDO);
    }

    expect(await servico.execute("dono@loja.com", CONTEUDO, ORCAMENTO_CODIGO_CONSUMIDOR)).toBe(
      "enviada"
    );
  });
});

/**
 * INVARIANTE 3 — o aviso de senha alterada (core/0021, D6) não pode ser calado por quem esgota o
 * orçamento do core com pedidos de redefinição para o endereço da vítima.
 */
describe("EnviarEmailService — orçamento próprio do aviso de senha (0021, D6)", () => {
  it("esgotar o orçamento do core NÃO cala o aviso", async () => {
    const contadores = new HoldStoreMemoria();
    const { canal, enviados } = canalFake();
    const servico = new EnviarEmailService(canal, contadores);

    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 2; i++) {
      await servico.execute("dono@loja.com", CONTEUDO);
    }
    const aviso = await servico.execute("dono@loja.com", CONTEUDO, ORCAMENTO_AVISO_SENHA);

    expect(aviso).toBe("enviada");
    expect(enviados).toHaveLength(env.NOTIF_DESTINO_LIMITE + 1);
  });

  it("o aviso tem teto próprio e chave distinta dos outros dois", async () => {
    const { canal, enviados } = canalFake();
    const servico = new EnviarEmailService(canal, new HoldStoreMemoria());

    for (let i = 0; i < env.NOTIF_DESTINO_LIMITE + 2; i++) {
      await servico.execute("dono@loja.com", CONTEUDO, ORCAMENTO_AVISO_SENHA);
    }

    expect(enviados).toHaveLength(env.NOTIF_DESTINO_LIMITE);
    expect(ORCAMENTO_AVISO_SENHA.prefixo).not.toBe(ORCAMENTO_CODIGO_CONSUMIDOR.prefixo);
    expect(ORCAMENTO_AVISO_SENHA.prefixo).not.toBe("email:core:destino:");
  });
});
