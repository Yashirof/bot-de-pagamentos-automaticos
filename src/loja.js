import { randomUUID } from 'node:crypto';
import { transacao } from './banco.js';
import { ErroDaLoja, emReais } from './dinheiro.js';

/** Regras da loja: produtos, estoque, cupons e pedidos. Não conhece Discord nem Mercado Pago. */
export class Loja {
  constructor(db, agora = Date.now) {
    this.db = db;
    this.agora = agora;
  }

  um(sql, ...valores) { return this.db.prepare(sql).get(...valores); }
  todos(sql, ...valores) { return this.db.prepare(sql).all(...valores); }
  rodar(sql, ...valores) { return this.db.prepare(sql).run(...valores); }

  criarProduto({ nome, descricao, preco }) {
    if (preco <= 0) throw new ErroDaLoja('O preço precisa ser maior que zero.');
    return Number(this.rodar('INSERT INTO produtos (nome, descricao, preco) VALUES (?, ?, ?)', nome, descricao, preco).lastInsertRowid);
  }

  produto(id) {
    const produto = this.um('SELECT * FROM produtos WHERE id = ? AND ativo = 1', id);
    if (!produto) throw new ErroDaLoja('Esse produto não existe mais.');
    return { ...produto, estoque: this.contarEstoque(id) };
  }

  produtos() {
    return this.todos('SELECT * FROM produtos WHERE ativo = 1 ORDER BY id')
      .map((p) => ({ ...p, estoque: this.contarEstoque(p.id) }));
  }

  mudarPreco(id, preco) {
    this.produto(id);
    if (preco <= 0) throw new ErroDaLoja('O preço precisa ser maior que zero.');
    this.rodar('UPDATE produtos SET preco = ? WHERE id = ?', preco, id);
  }

  removerProduto(id) {
    this.produto(id);
    this.rodar('UPDATE produtos SET ativo = 0 WHERE id = ?', id);
  }

  contarEstoque(produtoId) {
    return this.um('SELECT COUNT(*) AS n FROM estoque WHERE produto_id = ? AND pedido_id IS NULL', produtoId).n;
  }

  /** Cada linha do texto vira uma unidade no estoque. */
  adicionarEstoque(produtoId, texto) {
    this.produto(produtoId);
    const linhas = texto.split('\n').map((l) => l.trim()).filter(Boolean);
    transacao(this.db, () => {
      for (const linha of linhas) this.rodar('INSERT INTO estoque (produto_id, conteudo) VALUES (?, ?)', produtoId, linha);
    });
    return linhas.length;
  }

  criarCupom({ codigo, percentual, usos, minimo = 0 }) {
    const limpo = codigo.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,20}$/.test(limpo)) throw new ErroDaLoja('Use só letras e números no cupom (2 a 20).');
    this.rodar(`INSERT INTO cupons VALUES (?, ?, ?, ?) ON CONFLICT (codigo)
      DO UPDATE SET percentual = excluded.percentual, usos = excluded.usos, minimo = excluded.minimo`, limpo, percentual, usos, minimo);
    return limpo;
  }

  removerCupom(codigo) {
    if (!this.rodar('DELETE FROM cupons WHERE codigo = ?', codigo.trim().toUpperCase()).changes) {
      throw new ErroDaLoja('Esse cupom não existe.');
    }
  }

  /** Cria o pedido e já reserva o estoque, para dois clientes não levarem o mesmo item. */
  criarPedido({ usuario, servidor = null, produtoId, quantidade, cupom = '' }) {
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 20) {
      throw new ErroDaLoja('Escolha uma quantidade de 1 a 20.');
    }
    return transacao(this.db, () => {
      if (this.um("SELECT 1 FROM pedidos WHERE usuario = ? AND status = 'pendente'", usuario)) {
        throw new ErroDaLoja('Você já tem um Pix em aberto. Pague ou cancele antes de abrir outro.');
      }
      const produto = this.produto(produtoId);
      const itens = this.todos('SELECT id FROM estoque WHERE produto_id = ? AND pedido_id IS NULL ORDER BY id LIMIT ?', produtoId, quantidade);
      if (itens.length < quantidade) {
        throw new ErroDaLoja(itens.length ? `Só temos ${itens.length} em estoque.` : 'Estamos sem estoque no momento.');
      }

      let total = produto.preco * quantidade;
      const codigo = cupom.trim().toUpperCase() || null;
      if (codigo) {
        const regra = this.um('SELECT * FROM cupons WHERE codigo = ?', codigo);
        if (!regra) throw new ErroDaLoja('Esse cupom não existe.');
        if (regra.usos < 1) throw new ErroDaLoja('Esse cupom já acabou.');
        if (total < regra.minimo) throw new ErroDaLoja(`Esse cupom vale a partir de ${emReais(regra.minimo)}.`);
        total = Math.max(1, total - Math.floor((total * regra.percentual) / 100));
        this.rodar('UPDATE cupons SET usos = usos - 1 WHERE codigo = ?', codigo);
      }

      const id = randomUUID();
      this.rodar(`INSERT INTO pedidos (id, usuario, servidor, produto_id, quantidade, total, cupom, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, usuario, servidor, produtoId, quantidade, total, codigo, this.agora());
      for (const item of itens) this.rodar('UPDATE estoque SET pedido_id = ? WHERE id = ?', id, item.id);
      return this.pedido(id);
    });
  }

  pedido(id) {
    return this.um('SELECT pedidos.*, produtos.nome AS produto FROM pedidos JOIN produtos ON produtos.id = produto_id WHERE pedidos.id = ?', id);
  }

  pendentes() { return this.todos("SELECT * FROM pedidos WHERE status = 'pendente' ORDER BY criado_em"); }

  vincularPagamento(id, pagamentoId) {
    this.rodar('UPDATE pedidos SET pagamento_id = ? WHERE id = ?', String(pagamentoId), id);
  }

  /** Devolve os itens só na primeira vez; repetir a chamada não entrega de novo. */
  marcarPago(id) {
    const mudou = this.rodar("UPDATE pedidos SET status = 'pago' WHERE id = ? AND status = 'pendente'", id).changes;
    return mudou ? this.itens(id) : null;
  }

  itens(pedidoId) {
    return this.todos('SELECT conteudo FROM estoque WHERE pedido_id = ? ORDER BY id', pedidoId).map((i) => i.conteudo);
  }

  cancelar(id) {
    return transacao(this.db, () => {
      const pedido = this.pedido(id);
      if (!this.rodar("UPDATE pedidos SET status = 'cancelado' WHERE id = ? AND status = 'pendente'", id).changes) return false;
      this.rodar('UPDATE estoque SET pedido_id = NULL WHERE pedido_id = ?', id);
      if (pedido.cupom) this.rodar('UPDATE cupons SET usos = usos + 1 WHERE codigo = ?', pedido.cupom);
      return true;
    });
  }

  comprasDe(usuario) {
    return this.todos(`SELECT pedidos.*, produtos.nome AS produto FROM pedidos JOIN produtos ON produtos.id = produto_id
      WHERE usuario = ? AND status = 'pago' ORDER BY criado_em DESC LIMIT 5`, usuario);
  }

  resumo(dias) {
    return this.um("SELECT COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS total FROM pedidos WHERE status = 'pago' AND criado_em >= ?",
      this.agora() - dias * 86_400_000);
  }
}
