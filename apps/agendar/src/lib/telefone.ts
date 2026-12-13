/**
 * Países do campo de telefone da tela pública (0003) e a decomposição de um E.164 (0023).
 *
 * A lista saiu de `components/TelefoneInput.tsx` na 0023 para ser usada também por
 * `separarE164`, que o pré-preenchimento do telefone lembrado precisa, sem importar o componente.
 */

export interface Pais {
  iso: string;
  nome: string;
  ddi: string; // código do país sem "+"
  bandeira: string;
  // Dígitos nacionais esperados (para validação leve); ex.: BR = 10 ou 11.
  digitos: number[];
}

// Lista curada dos países mais comuns para o público brasileiro. Brasil em primeiro (default).
export const PAISES: Pais[] = [
  { iso: "BR", nome: "Brasil", ddi: "55", bandeira: "🇧🇷", digitos: [10, 11] },
  { iso: "PT", nome: "Portugal", ddi: "351", bandeira: "🇵🇹", digitos: [9] },
  { iso: "US", nome: "EUA/Canadá", ddi: "1", bandeira: "🇺🇸", digitos: [10] },
  { iso: "AR", nome: "Argentina", ddi: "54", bandeira: "🇦🇷", digitos: [10, 11] },
  { iso: "UY", nome: "Uruguai", ddi: "598", bandeira: "🇺🇾", digitos: [8, 9] },
  { iso: "PY", nome: "Paraguai", ddi: "595", bandeira: "🇵🇾", digitos: [9] },
  { iso: "CL", nome: "Chile", ddi: "56", bandeira: "🇨🇱", digitos: [9] },
  { iso: "ES", nome: "Espanha", ddi: "34", bandeira: "🇪🇸", digitos: [9] },
  { iso: "GB", nome: "Reino Unido", ddi: "44", bandeira: "🇬🇧", digitos: [10] },
  { iso: "FR", nome: "França", ddi: "33", bandeira: "🇫🇷", digitos: [9] },
  { iso: "DE", nome: "Alemanha", ddi: "49", bandeira: "🇩🇪", digitos: [10, 11] },
  { iso: "IT", nome: "Itália", ddi: "39", bandeira: "🇮🇹", digitos: [9, 10] }
];

/**
 * Decompõe um E.164 lembrado (`+5511987654321`) no país da lista e nos dígitos nacionais, para
 * pré-preencher o campo (0023, D12). Escolhe o DDI MAIS LONGO que casa (`+351…` é Portugal, não um
 * `+35…` qualquer) e confere a quantidade de dígitos do país; sem casar, devolve `null` e o campo
 * fica vazio em Brasil, como hoje — nunca um número atribuído ao país errado.
 */
export function separarE164(valor: string | null | undefined): { iso: string; nacional: string } | null {
  if (!valor || !/^\+\d+$/.test(valor)) return null;
  const digitos = valor.slice(1);
  const candidatos = PAISES.filter((p) => digitos.startsWith(p.ddi)).sort(
    (a, b) => b.ddi.length - a.ddi.length
  );
  for (const p of candidatos) {
    const nacional = digitos.slice(p.ddi.length);
    if (p.digitos.includes(nacional.length)) return { iso: p.iso, nacional };
  }
  return null;
}
