import {
  ActionRowBuilder, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, EmbedBuilder, InteractionContextType,
  MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { emReais, lerReais } from './dinheiro.js';

const admin = (nome, descricao) => new SlashCommandBuilder().setName(nome).setDescription(descricao)
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setContexts(InteractionContextType.Guild);
const idDoProduto = (o) => o.setName('id').setDescription('Número do produto em /produto listar').setRequired(true).setMinValue(1);
const preco = (o) => o.setName('preco').setDescription('Exemplo: 19,90').setRequired(true);

export const definicoes = [
  admin('produto', 'Cuida dos produtos')
    .addSubcommand((s) => s.setName('criar').setDescription('Cria um produto')
      .addStringOption((o) => o.setName('nome').setDescription('Nome do produto').setRequired(true).setMaxLength(80))
      .addStringOption(preco)
      .addStringOption((o) => o.setName('descricao').setDescription('O que o cliente recebe').setRequired(true).setMaxLength(1000)))
    .addSubcommand((s) => s.setName('preco').setDescription('Muda o preço').addIntegerOption(idDoProduto).addStringOption(preco))
    .addSubcommand((s) => s.setName('remover').setDescription('Tira o produto de venda').addIntegerOption(idDoProduto))
    .addSubcommand((s) => s.setName('listar').setDescription('Mostra os produtos e o estoque')),
  admin('estoque', 'Adiciona unidades a um produto').addIntegerOption(idDoProduto),
  admin('vitrine', 'Publica o produto neste canal, com botão de compra').addIntegerOption(idDoProduto),
  admin('cupom', 'Cuida dos cupons')
    .addSubcommand((s) => s.setName('criar').setDescription('Cria ou altera um cupom')
      .addStringOption((o) => o.setName('codigo').setDescription('Exemplo: NATAL10').setRequired(true).setMaxLength(20))
      .addIntegerOption((o) => o.setName('desconto').setDescription('Desconto em %').setRequired(true).setMinValue(1).setMaxValue(99))
      .addIntegerOption((o) => o.setName('usos').setDescription('Quantas vezes pode ser usado').setRequired(true).setMinValue(1))
      .addStringOption((o) => o.setName('minimo').setDescription('Compra mínima, como 50,00')))
    .addSubcommand((s) => s.setName('remover').setDescription('Apaga um cupom')
      .addStringOption((o) => o.setName('codigo').setDescription('Código do cupom').setRequired(true))),
  admin('vendas', 'Mostra o total vendido'),
  new SlashCommandBuilder().setName('compras').setDescription('Mostra suas últimas compras e os itens recebidos'),
];

export function embedDoProduto(produto, config) {
  return new EmbedBuilder().setColor(config.cor).setTitle(produto.nome).setDescription(produto.descricao)
    .addFields({ name: 'Preço', value: emReais(produto.preco), inline: true }, { name: 'Pagamento', value: 'Pix', inline: true })
    .setFooter({ text: `${config.nome} · entrega automática` });
}

const campo = (id, rotulo, extra = (c) => c) => new ActionRowBuilder().addComponents(
  extra(new TextInputBuilder().setCustomId(id).setLabel(rotulo).setStyle(TextInputStyle.Short)));

export function formularioDeCompra(produto) {
  return new ModalBuilder().setCustomId(`pedido:${produto.id}`).setTitle(`Comprar ${produto.nome}`.slice(0, 45)).addComponents(
    campo('quantidade', `Quantidade (${produto.estoque} em estoque)`, (c) => c.setValue('1').setMaxLength(2)),
    campo('email', 'Seu e-mail, para o recibo do Mercado Pago', (c) => c.setMaxLength(100)),
    campo('cupom', 'Cupom', (c) => c.setRequired(false).setMaxLength(20)));
}

export function formularioDeEstoque(produto) {
  return new ModalBuilder().setCustomId(`estoque:${produto.id}`).setTitle(`Estoque: ${produto.nome}`.slice(0, 45)).addComponents(
    campo('itens', 'Um item por linha', (c) => c.setStyle(TextInputStyle.Paragraph).setMaxLength(4000)));
}

const privado = (content) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

export const acoes = {
  async produto(interacao, { loja }) {
    const o = interacao.options;
    const acao = o.getSubcommand();
    if (acao === 'criar') {
      const id = loja.criarProduto({ nome: o.getString('nome'), descricao: o.getString('descricao'), preco: lerReais(o.getString('preco')) });
      return interacao.reply(privado(`Produto **${id}** criado. Agora use \`/estoque id:${id}\` e depois \`/vitrine id:${id}\`.`));
    }
    if (acao === 'preco') {
      loja.mudarPreco(o.getInteger('id'), lerReais(o.getString('preco')));
      return interacao.reply(privado('Preço atualizado. Publique a vitrine de novo para mostrar o valor certo.'));
    }
    if (acao === 'remover') {
      loja.removerProduto(o.getInteger('id'));
      return interacao.reply(privado('Produto fora de venda.'));
    }
    const lista = loja.produtos().map((p) => `**${p.id}** · ${p.nome} · ${emReais(p.preco)} · ${p.estoque} em estoque`);
    return interacao.reply(privado(lista.join('\n').slice(0, 1900) || 'Nenhum produto ainda. Comece com `/produto criar`.'));
  },

  estoque: (interacao, { loja }) => interacao.showModal(formularioDeEstoque(loja.produto(interacao.options.getInteger('id')))),

  async vitrine(interacao, { loja, config }) {
    const produto = loja.produto(interacao.options.getInteger('id'));
    const botao = new ButtonBuilder().setCustomId(`comprar:${produto.id}`).setLabel('Comprar com Pix').setStyle(ButtonStyle.Success);
    await interacao.channel.send({ embeds: [embedDoProduto(produto, config)], components: [new ActionRowBuilder().addComponents(botao)] });
    return interacao.reply(privado('Vitrine publicada.'));
  },

  async cupom(interacao, { loja }) {
    const o = interacao.options;
    if (o.getSubcommand() === 'remover') {
      loja.removerCupom(o.getString('codigo'));
      return interacao.reply(privado('Cupom apagado.'));
    }
    const minimo = o.getString('minimo');
    const codigo = loja.criarCupom({
      codigo: o.getString('codigo'), percentual: o.getInteger('desconto'), usos: o.getInteger('usos'), minimo: minimo ? lerReais(minimo) : 0,
    });
    return interacao.reply(privado(`Cupom **${codigo}** pronto.`));
  },

  async vendas(interacao, { loja }) {
    const linhas = [['Hoje (24 h)', 1], ['7 dias', 7], ['30 dias', 30]].map(([nome, dias]) => {
      const { pedidos, total } = loja.resumo(dias);
      return `**${nome}:** ${pedidos} venda(s), ${emReais(total)}`;
    });
    return interacao.reply(privado(linhas.join('\n')));
  },

  async compras(interacao, { loja }) {
    const compras = loja.comprasDe(interacao.user.id);
    if (!compras.length) return interacao.reply(privado('Você ainda não tem compras.'));
    const texto = compras.map((p) => `${p.quantidade}x ${p.produto} (${emReais(p.total)})\n${loja.itens(p.id).join('\n')}`).join('\n\n');
    return interacao.reply({ ...privado('Suas últimas compras:'), files: [{ attachment: Buffer.from(texto), name: 'compras.txt' }] });
  },
};
