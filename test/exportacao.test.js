import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { CONSULTAS, createExportacao } from '../src/services/exportacaoServices.js';
import { hashPassword } from '../src/helpers/password.js';

const repo = new URL('../src/repository/', import.meta.url);

// Tabelas que não entram na exportação da igreja, e por quê.
const FORA = {
  rate_limits: 'controle interno, sem dado da igreja',
  planos: 'catálogo do Ceifeiro',
  assinaturas: 'contrato com o Ceifeiro; as faturas ficam na tela Assinatura',
  assinatura_eventos: 'avisos do provedor de cobrança',
  convites: 'código de acesso',
  app_convite: 'código de acesso',
  password_resets: 'código de acesso',
  bug_reports: 'relato enviado ao Ceifeiro',
  hino_liberacao: 'catálogo do Ceifeiro',
  membro_favorito: 'uso pessoal do membro: sai na exportação dele',
  membro_recente: 'uso pessoal do membro: sai na exportação dele',
  membro_playlist: 'uso pessoal do membro: sai na exportação dele',
  membro_playlist_hino: 'uso pessoal do membro: sai na exportação dele',
  app_notificacao: 'cópia de avisos já exportados, por pessoa',
};
const POR_FORA_DAS_CONSULTAS = ['igreja', 'saldo', 'auditoria'];

test('exportação: toda tabela do banco está nela ou tem um motivo para ficar fora', () => {
  const arquivos = [new URL('script.sql', repo), ...readdirSync(new URL('migrations/', repo)).map(f => new URL(`migrations/${f}`, repo))];
  const tabelas = new Set(arquivos.flatMap(a => [...readFileSync(a, 'utf8').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/gi)].map(m => m[1])));
  assert.ok(tabelas.size > 30);
  const sql = Object.values(CONSULTAS).join('\n');
  const lidas = new Set([...sql.matchAll(/\b(?:FROM|JOIN) (\w+)/g)].map(m => m[1]));
  const esquecidas = [...tabelas].filter(t => !lidas.has(t) && !FORA[t] && !POR_FORA_DAS_CONSULTAS.includes(t));
  assert.deepEqual(esquecidas, []);
});

test('exportação: cada consulta filtra pela igreja da sessão e não leva senha nem código', () => {
  for (const [parte, sql] of Object.entries(CONSULTAS)) {
    assert.match(sql, /WHERE \w+(\.\w+)? = :igreja/, parte);
    assert.doesNotMatch(sql, /\*(?!\))|senha|token|hash|codigo|session_version/i, parte);
  }
});

function banco({ senha = null, igreja = { nome: 'Sede' }, falha = null } = {}) {
  const chamadas = [];
  let abertas = 0;
  const conn = {
    query: async (sql, valores) => {
      const texto = typeof sql === 'string' ? sql : sql.sql;
      chamadas.push([texto, valores]);
      if (falha && texto === falha) throw new Error('caiu');
      if (/SELECT senha FROM user/.test(texto)) return [senha ? [{ senha }] : []];
      if (/FROM igreja i LEFT JOIN igreja m/.test(texto)) return [igreja ? [igreja] : []];
      if (/FROM auditoria/.test(texto)) return [[{ id_auditoria: 2, acao: 'membro.excluir', alvo_id: 9, detalhe: null, criado_em: 'b', usuario: 'Ana' }, { id_auditoria: 1, acao: 'igreja.exportar', alvo_id: null, detalhe: '3 membros', criado_em: 'a', usuario: null }]];
      return [[]];
    },
    end: async () => { abertas -= 1; },
  };
  return { chamadas, abertas: () => abertas, connect: async () => { abertas += 1; return conn; } };
}

test('exportação: confere a senha de quem está logado', async () => {
  const db = banco({ senha: await hashPassword('senha-certa-123') });
  const { confirmarSenha } = createExportacao(db);
  assert.equal(await confirmarSenha(1, 'senha-certa-123'), true);
  for (const errada of ['outra', '', undefined, null, { a: 1 }]) assert.equal(await confirmarSenha(1, errada), false);
  assert.equal(await createExportacao(banco()).confirmarSenha(1, 'senha-certa-123'), false);
  assert.equal(db.abertas(), 0);
});

test('exportação: lê tudo numa foto só do banco, com a igreja da sessão', async () => {
  const db = banco();
  const dados = await createExportacao(db).exportar(10);
  assert.deepEqual(Object.keys(dados), ['igreja', ...Object.keys(CONSULTAS), 'atividades']);
  assert.match(db.chamadas[0][0], /CONSISTENT SNAPSHOT, READ ONLY/);
  for (const [sql, valores] of db.chamadas) if (/:igreja/.test(sql)) assert.deepEqual(valores, { igreja: 10 });
  assert.deepEqual(dados.atividades.map(a => a.descricao), ['Exportou todos os dados da igreja', 'Excluiu um membro']);
  assert.equal(db.abertas(), 0);
});

test('exportação: igreja inexistente devolve null; erro encerra a transação e devolve a conexão', async () => {
  assert.equal(await createExportacao(banco({ igreja: null })).exportar(10), null);
  const db = banco({ falha: CONSULTAS.financas });
  await assert.rejects(createExportacao(db).exportar(10), /caiu/);
  assert.equal(db.chamadas.at(-1)[0], 'ROLLBACK');
  assert.equal(db.abertas(), 0);
});
