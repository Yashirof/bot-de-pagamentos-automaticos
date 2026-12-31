const formato = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Valores ficam sempre em centavos inteiros, para não perder dinheiro no arredondamento. */
export const emReais = (centavos) => formato.format(centavos / 100);

export function lerReais(texto) {
  const limpo = String(texto).replace(/R\$|\s/g, '');
  if (!/^\d+([.,]\d{1,2})?$/.test(limpo)) throw new ErroDaLoja('Preço inválido. Use o formato 19,90.');
  return Math.round(Number(limpo.replace(',', '.')) * 100);
}

/** Erro com mensagem que pode ser mostrada para quem usa o bot. */
export class ErroDaLoja extends Error {}
