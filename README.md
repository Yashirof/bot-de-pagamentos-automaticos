# Bot de Pagamentos Automáticos

[![Testes](https://github.com/Yashirof/bot-de-pagamentos-automaticos/actions/workflows/testes.yml/badge.svg)](https://github.com/Yashirof/bot-de-pagamentos-automaticos/actions/workflows/testes.yml)

Loja para Discord com pagamento por Pix, pelo Mercado Pago, e entrega automática do produto.

## Como funciona

1. O cliente clica em **Comprar com Pix** e informa quantidade, e-mail e cupom
2. O bot reserva o estoque e mostra o QR Code só para ele
3. Quando o Mercado Pago confirma o valor, o produto chega na DM
4. Sem pagamento em 30 minutos, o Pix é cancelado e o estoque volta

| Comando | Quem usa | O que faz |
|---|---|---|
| `/produto` | Admin | Cria, lista, muda o preço e remove produtos |
| `/estoque` | Admin | Adiciona itens, um por linha |
| `/vitrine` | Admin | Publica o produto no canal com o botão de compra |
| `/cupom` | Admin | Cria e remove cupons |
| `/vendas` | Admin | Mostra o total vendido em 1, 7 e 30 dias |
| `/compras` | Todos | Mostra as últimas compras e os itens de quem pediu |

## Como rodar

Precisa do Node.js 22.13 ou mais novo.

```bash
git clone https://github.com/Yashirof/bot-de-pagamentos-automaticos
cd bot-de-pagamentos-automaticos
npm install
cp .env.example .env   # preencha o arquivo .env
npm start
```

Ao convidar o bot, marque os escopos `bot` e `applications.commands`. Se usar `CARGO_CLIENTE_ID`, o cargo do bot precisa ficar acima do cargo de cliente.

## Antes de vender de verdade

- Comece com as credenciais de **teste** do Mercado Pago e faça uma compra completa.
- Os dados ficam em `dados/loja.db`, sem criptografia. Faça backup e não compartilhe esse arquivo.
- Reembolsos são feitos no painel do Mercado Pago.

## Cuidados com o dinheiro

- Valores em centavos inteiros, calculados no servidor
- A entrega só sai se o valor e o número do pedido baterem com o pagamento
- Cada pedido é entregue uma vez, mesmo com conferências repetidas
- Se o cliente cancelar depois de pagar, o bot entrega em vez de cancelar

## Testes

```bash
npm test
```

## Créditos

A primeira versão trazia "six" como autor no `package.json`. A versão 3 foi reescrita do zero.
