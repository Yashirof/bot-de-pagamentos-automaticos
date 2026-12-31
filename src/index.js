import { existsSync } from 'node:fs';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder, Events, GatewayIntentBits, MessageFlags,
} from 'discord.js';
import { MercadoPagoConfig, Payment } from 'mercadopago';
import { abrirBanco } from './banco.js';
import { Caixa } from './caixa.js';
import { acoes, definicoes, formularioDeCompra } from './comandos.js';
import { ErroDaLoja, emReais } from './dinheiro.js';
import { Loja } from './loja.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
if (!env.DISCORD_TOKEN || !env.MERCADOPAGO_ACCESS_TOKEN) {
  console.error('Preencha DISCORD_TOKEN e MERCADOPAGO_ACCESS_TOKEN no arquivo .env.');
  process.exit(1);
}
const config = { nome: env.NOME_DA_LOJA || 'Minha Loja', cor: /^#[0-9a-f]{6}$/i.test(env.COR ?? '') ? env.COR : '#000000' };

const cliente = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });
const loja = new Loja(abrirBanco('dados/loja.db'));
const caixa = new Caixa({
  loja, aoPagar: entregar,
  pagamentos: new Payment(new MercadoPagoConfig({ accessToken: env.MERCADOPAGO_ACCESS_TOKEN, options: { timeout: 10_000 } })),
});
const contexto = { loja, config };
const privado = { flags: MessageFlags.Ephemeral };

/** Cada etapa pode falhar sem perder a venda: os itens continuam disponíveis em /compras. */
async function entregar(pedido, itens) {
  const tentar = (tarefa, aviso) => tarefa().catch((erro) => console.warn(`${aviso}: ${erro.message}`));
  await tentar(async () => {
    const usuario = await cliente.users.fetch(pedido.usuario);
    await usuario.send({
      embeds: [new EmbedBuilder().setColor(config.cor).setTitle('Pagamento aprovado')
        .setDescription(`Seu pedido de **${pedido.quantidade}x ${pedido.produto}** está no arquivo. Obrigado pela compra!`)
        .setFooter({ text: `${config.nome} · pedido ${pedido.id}` })],
      files: [{ attachment: Buffer.from(itens.join('\n')), name: 'seu-pedido.txt' }],
    });
  }, 'DM fechada, o cliente pode usar /compras');
  if (env.CARGO_CLIENTE_ID && pedido.servidor) {
    await tentar(async () => {
      const servidor = await cliente.guilds.fetch(pedido.servidor);
      await (await servidor.members.fetch(pedido.usuario)).roles.add(env.CARGO_CLIENTE_ID);
    }, 'Não consegui dar o cargo');
  }
  if (env.CANAL_LOGS_ID) {
    await tentar(async () => {
      const canal = await cliente.channels.fetch(env.CANAL_LOGS_ID);
      await canal.send(`Venda: ${pedido.quantidade}x ${pedido.produto}, ${emReais(pedido.total)}, <@${pedido.usuario}>`);
    }, 'Não consegui registrar no canal de logs');
  }
}

async function fazerPedido(interacao, produtoId) {
  const texto = (id) => interacao.fields.getTextInputValue(id).trim();
  await interacao.deferReply(privado);
  const email = texto('email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroDaLoja('Esse e-mail não parece válido.');
  const pedido = loja.criarPedido({
    usuario: interacao.user.id, servidor: interacao.guildId, produtoId, quantidade: Number(texto('quantidade')), cupom: texto('cupom'),
  });
  const pix = await caixa.cobrar(pedido, email);
  const embed = new EmbedBuilder().setColor(config.cor).setTitle(`Pague ${emReais(pedido.total)} com Pix`)
    .setDescription(`**${pedido.quantidade}x ${pedido.produto}**\nAponte a câmera do banco para o QR Code ou use o código abaixo. Vale por 30 minutos.\n\n\`\`\`${pix.codigo}\`\`\``)
    .setFooter({ text: 'Assim que o pagamento cair, o pedido chega na sua DM.' });
  if (pix.imagem) embed.setImage('attachment://pix.png');
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`conferir:${pedido.id}`).setLabel('Já paguei').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`cancelar:${pedido.id}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary));
  await interacao.editReply({ embeds: [embed], components: [botoes], files: pix.imagem ? [{ attachment: pix.imagem, name: 'pix.png' }] : [] });
}

async function tratarBotao(interacao, acao, id) {
  if (acao === 'comprar') {
    const produto = loja.produto(Number(id));
    if (!produto.estoque) throw new ErroDaLoja('Estamos sem estoque no momento.');
    return interacao.showModal(formularioDeCompra(produto));
  }
  if (acao !== 'conferir' && acao !== 'cancelar') return undefined;
  const pedido = loja.pedido(id);
  if (!pedido || pedido.usuario !== interacao.user.id) throw new ErroDaLoja('Esse pedido não é seu.');
  await interacao.deferReply(privado);
  const status = pedido.status !== 'pendente' ? pedido.status : await (acao === 'cancelar' ? caixa.cancelar(pedido) : caixa.conferir(pedido));
  return interacao.editReply({
    pago: 'Pagamento confirmado! O pedido foi para a sua DM. Se não chegou, use `/compras`.',
    cancelado: 'Pedido cancelado. Não pague mais esse código.',
    pendente: acao === 'cancelar' ? 'Não consegui cancelar agora. Tente de novo em instantes.' : 'O pagamento ainda não caiu. Eu continuo conferindo sozinho.',
  }[status]);
}

cliente.on(Events.InteractionCreate, async (interacao) => {
  try {
    if (interacao.isChatInputCommand()) return await acoes[interacao.commandName]?.(interacao, contexto);
    const [acao, id] = (interacao.customId ?? '').split(':');
    if (interacao.isButton()) return await tratarBotao(interacao, acao, id);
    if (interacao.isModalSubmit() && acao === 'pedido') return await fazerPedido(interacao, Number(id));
    if (interacao.isModalSubmit() && acao === 'estoque') {
      const total = loja.adicionarEstoque(Number(id), interacao.fields.getTextInputValue('itens'));
      return await interacao.reply({ content: `${total} item(ns) no estoque.`, ...privado });
    }
  } catch (erro) {
    if (!(erro instanceof ErroDaLoja)) console.error(erro);
    const content = erro instanceof ErroDaLoja ? erro.message : 'Algo deu errado. Tente de novo.';
    if (interacao.isRepliable()) {
      await (interacao.deferred ? interacao.editReply({ content }) : interacao.reply({ content, ...privado })).catch(() => {});
    }
  }
});

cliente.once(Events.ClientReady, async () => {
  await cliente.application.commands.set(definicoes);
  caixa.iniciar();
  console.log(`${config.nome} no ar como ${cliente.user.tag}.`);
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.once(sinal, async () => { caixa.parar(); await cliente.destroy(); process.exit(0); });
}

await cliente.login(env.DISCORD_TOKEN);
