import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TABELAS = `
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, descricao TEXT NOT NULL,
  preco INTEGER NOT NULL CHECK (preco > 0), ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS pedidos (
  id TEXT PRIMARY KEY, usuario TEXT NOT NULL, servidor TEXT, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  quantidade INTEGER NOT NULL CHECK (quantidade > 0), total INTEGER NOT NULL CHECK (total > 0),
  cupom TEXT, pagamento_id TEXT, status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'pago', 'cancelado')),
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS estoque (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  conteudo TEXT NOT NULL, pedido_id TEXT REFERENCES pedidos(id)
);
CREATE TABLE IF NOT EXISTS cupons (
  codigo TEXT PRIMARY KEY, percentual INTEGER NOT NULL CHECK (percentual BETWEEN 1 AND 99),
  usos INTEGER NOT NULL CHECK (usos >= 0), minimo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS estoque_livre ON estoque (produto_id, pedido_id);
`;

export function abrirBanco(caminho) {
  if (caminho !== ':memory:') mkdirSync(dirname(caminho), { recursive: true });
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(TABELAS);
  return db;
}

export function transacao(db, tarefa) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = tarefa();
    db.exec('COMMIT');
    return resultado;
  } catch (erro) {
    db.exec('ROLLBACK');
    throw erro;
  }
}
