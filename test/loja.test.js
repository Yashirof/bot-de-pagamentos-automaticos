import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrirBanco } from '../src/banco.js';
import { Caixa, VALIDADE_MS } from '../src/caixa.js';
import { definicoes, embedDoProduto, formularioDeCompra, formularioDeEstoque } from '../src/comandos.js';
import { lerReais } from '../src/dinheiro.js';
import { Loja } from '../src/loja.js';

function montar() {
  const t = { hora: 1_000_000, mp: new Map(), entregas: [] };
  const agora = () => t.hora;
  t.loja = new Loja(abrirBanco(':memory:'), agora);
  t.produto = t.loja.criarProduto({ nome: 'Curso', descricao: 'd', preco: 1990 });
  t.loja.adicionarEstoque(t.produto, 'chave-1\n\n chave-2 \nchave-3');
  t.pagamentos = {
    async create({ body }) {
      const p = { id: t.mp.size + 1, status: 'pending', ...body, point_of_interaction: { transaction_data: { qr_code: 'pix', qr_code_base64: 'eA==' } } };
      t.mp.set(String(p.id), p);
      return p;
    },
    async get({ id }) { return t.mp.get(String(id)); },
    async cancel({ id }) {
      const p = t.mp.get(String(id));
      if (p.status !== 'pending') throw new Error('não pode cancelar');
      p.status = 'cancelled';
    },
  };
  t.caixa = new Caixa({ loja: t.loja, pagamentos: t.pagamentos, agora, aoPagar: async (p, itens) => t.entregas.push(itens) });
  t.pedir = (extra) => t.loja.criarPedido({ usuario: 'u1', produtoId: t.produto, quantidade: 2, ...extra });
  return t;
}

test('preços', () => {
  assert.equal(lerReais('R$ 19,90'), 1990);
  assert.equal(lerReais('0.29'), 29);
  for (const ruim of ['-1', 'abc', '1.000,00', '1,999', '']) assert.throws(() => lerReais(ruim));
});

test('pedido pago entrega uma única vez', async () => {
  const t = montar();
  const pedido = t.pedir();
  assert.equal(pedido.total, 3980);
  assert.equal((await t.caixa.cobrar(pedido, 'a@b.c')).codigo, 'pix');
  assert.equal(t.mp.get('1').transaction_amount, 39.8);
  await t.caixa.rodada();
  assert.equal(t.entregas.length, 0);
  t.mp.get('1').status = 'approved';
  const atual = t.loja.pedido(pedido.id);
  await Promise.all([t.caixa.conferir(atual), t.caixa.conferir(atual), t.caixa.rodada()]);
  assert.deepEqual(t.entregas, [['chave-1', 'chave-2']]);
  assert.equal(t.loja.contarEstoque(t.produto), 1);
  assert.deepEqual({ ...t.loja.resumo(1) }, { pedidos: 1, total: 3980 });
  assert.equal(t.loja.comprasDe('u1').length, 1);
});

test('estoque reservado não é vendido duas vezes', () => {
  const t = montar();
  t.pedir();
  assert.throws(() => t.pedir({ usuario: 'u2' }), /Só temos 1/);
  assert.throws(() => t.pedir({ quantidade: 1 }), /já tem um Pix/);
  for (const quantidade of [0, -1, 1.5, NaN, 21]) assert.throws(() => t.pedir({ usuario: 'u3', quantidade }), /quantidade/);
});

test('pedido vencido devolve estoque e cupom', async () => {
  const t = montar();
  t.loja.criarCupom({ codigo: 'natal10', percentual: 10, usos: 1 });
  const pedido = t.pedir({ cupom: 'Natal10' });
  assert.equal(pedido.total, 3582);
  await t.caixa.cobrar(pedido, 'a@b.c');
  assert.throws(() => t.pedir({ usuario: 'u2', quantidade: 1, cupom: 'NATAL10' }), /acabou/);
  t.hora += VALIDADE_MS + 1;
  await t.caixa.rodada();
  assert.equal(t.loja.pedido(pedido.id).status, 'cancelado');
  assert.equal(t.mp.get('1').status, 'cancelled');
  assert.equal(t.loja.contarEstoque(t.produto), 3);
  assert.ok(t.pedir({ cupom: 'NATAL10' }));
});

test('cancelar depois de pagar entrega em vez de cancelar', async () => {
  const t = montar();
  const pedido = t.pedir();
  await t.caixa.cobrar(pedido, 'a@b.c');
  t.mp.get('1').status = 'approved';
  assert.equal(await t.caixa.cancelar(t.loja.pedido(pedido.id)), 'pago');
  assert.equal(t.entregas.length, 1);
});

test('valor diferente não libera o produto', async () => {
  const t = montar();
  const pedido = t.pedir();
  await t.caixa.cobrar(pedido, 'a@b.c');
  Object.assign(t.mp.get('1'), { status: 'approved', transaction_amount: 0.01 });
  assert.equal(await t.caixa.conferir(t.loja.pedido(pedido.id)), 'pendente');
  assert.equal(t.entregas.length, 0);
});

test('erro ao gerar o Pix devolve o estoque', async () => {
  const t = montar();
  t.pagamentos.create = async () => { throw new Error('x'); };
  await assert.rejects(t.caixa.cobrar(t.pedir(), 'a@b.c'), /Não consegui gerar/);
  assert.equal(t.loja.contarEstoque(t.produto), 3);
});

test('comandos e formulários são aceitos pelo discord.js', () => {
  const t = montar();
  assert.equal(definicoes.map((d) => d.toJSON()).length, 6);
  const produto = { ...t.loja.produto(t.produto), nome: 'x'.repeat(80) };
  for (const parte of [embedDoProduto(produto, { cor: '#000000', nome: 'L' }), formularioDeCompra(produto), formularioDeEstoque(produto)]) parte.toJSON();
});
