import { ErroDaLoja } from './dinheiro.js';

export const VALIDADE_MS = 30 * 60_000;
// O Mercado Pago espera a data com o fuso escrito, como 2026-12-31T20:00:00.000-03:00.
const horarioDeBrasilia = (ms) => new Date(ms - 3 * 3_600_000).toISOString().replace('Z', '-03:00');
const ENCERRADOS = new Set(['cancelled', 'rejected']);

/** Liga a loja ao Mercado Pago: cobra, confere e só então libera a entrega. */
export class Caixa {
  constructor({ loja, pagamentos, aoPagar, aoCancelar = () => {}, agora = Date.now }) {
    Object.assign(this, { loja, pagamentos, aoPagar, aoCancelar, agora });
  }

  async cobrar(pedido, email) {
    let pagamento;
    try {
      pagamento = await this.pagamentos.create({
        body: {
          transaction_amount: pedido.total / 100,
          description: `${pedido.quantidade}x ${pedido.produto}`,
          payment_method_id: 'pix',
          external_reference: pedido.id,
          date_of_expiration: horarioDeBrasilia(pedido.criado_em + VALIDADE_MS + 60_000),
          payer: { email },
        },
        requestOptions: { idempotencyKey: pedido.id },
      });
    } catch (erro) {
      // O código Pix nunca chegou ao cliente, então é seguro devolver o estoque.
      this.loja.cancelar(pedido.id);
      console.error('Mercado Pago recusou a cobrança:', erro?.message ?? erro);
      throw new ErroDaLoja('Não consegui gerar o Pix. Confira o e-mail e tente de novo.');
    }
    this.loja.vincularPagamento(pedido.id, pagamento.id);
    const dados = pagamento.point_of_interaction?.transaction_data;
    if (!dados?.qr_code) throw new ErroDaLoja('O Mercado Pago não devolveu o código Pix. O pedido será cancelado sozinho.');
    return { codigo: dados.qr_code, imagem: dados.qr_code_base64 && Buffer.from(dados.qr_code_base64, 'base64') };
  }

  /** Olha o pagamento no Mercado Pago e atualiza o pedido. Devolve o status final do pedido. */
  async conferir(pedido) {
    if (!pedido.pagamento_id) {
      if (this.agora() - pedido.criado_em > VALIDADE_MS) this.loja.cancelar(pedido.id);
      return this.loja.pedido(pedido.id).status;
    }
    const pagamento = await this.pagamentos.get({ id: pedido.pagamento_id });
    if (pagamento.status === 'approved') {
      const pago = Math.round(pagamento.transaction_amount * 100);
      if (pagamento.external_reference !== pedido.id || pago !== pedido.total) {
        console.error(`Pagamento ${pagamento.id} não bate com o pedido ${pedido.id}. Confira manualmente.`);
        return 'pendente';
      }
      const itens = this.loja.marcarPago(pedido.id);
      if (itens) await this.aoPagar(this.loja.pedido(pedido.id), itens);
      return 'pago';
    }
    if (ENCERRADOS.has(pagamento.status)) {
      if (this.loja.cancelar(pedido.id)) await this.aoCancelar(this.loja.pedido(pedido.id));
      return 'cancelado';
    }
    return 'pendente';
  }

  /** Cancela primeiro no Mercado Pago. Se já tiver sido pago, entrega em vez de cancelar. */
  async cancelar(pedido) {
    if (pedido.pagamento_id) {
      try {
        await this.pagamentos.cancel({ id: pedido.pagamento_id });
      } catch (erro) {
        console.warn('Cancelamento recusado, conferindo o status:', erro?.message ?? erro);
      }
    }
    return this.conferir(this.loja.pedido(pedido.id));
  }

  async rodada() {
    for (const pedido of this.loja.pendentes()) {
      try {
        const vencido = this.agora() - pedido.criado_em > VALIDADE_MS;
        if (vencido && pedido.pagamento_id) await this.cancelar(pedido);
        else await this.conferir(pedido);
      } catch (erro) {
        console.error(`Não consegui conferir o pedido ${pedido.id}:`, erro?.message ?? erro);
      }
    }
  }

  iniciar(intervaloMs = 10_000) {
    const passo = async () => {
      await this.rodada();
      this.relogio = setTimeout(passo, intervaloMs);
    };
    passo();
  }

  parar() { clearTimeout(this.relogio); }
}
