/**
 * O nome do cliente gravado no pagamento, para MOSTRAR (agendamento/0046, M4 da crítica). A eliminação dos dados do
 * cliente grava `""` nas colunas obrigatórias do `PagamentoReserva`; na tela, vazio é "sem nome" (`null`), e o painel
 * cai no rótulo genérico — nunca mostra um nome em branco.
 */
export function nomeOuNulo(nome: string | null | undefined): string | null {
  return nome && nome.trim() ? nome : null;
}
