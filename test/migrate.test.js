import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { migrate } from '../src/scripts/migrate.js';

// Banco falso: responde às consultas de schema conforme `schema` e grava o que foi executado.
function fakeDb({ hasTable = false, recorded = [], schema = {} } = {}) {
  const executed = [];
  const registered = [...recorded];
  let tableExists = hasTable;
  return {
    executed, registered,
    async query(sql, params = []) {
      if (sql.includes('information_schema.tables')) {
        const name = params[0];
        if (name === 'schema_migrations') return [tableExists ? [{}] : []];
        return [schema.tables?.includes(name) ? [{}] : []];
      }
      if (sql.includes('COLUMN_TYPE')) return [[{ COLUMN_TYPE: schema.cargoCeifeiro ? "enum('Pastor','Ceifeiro','Pastor Matriz','Ceifeiro Matriz')" : "enum('Pastor','Obreiro','Pastor Matriz','Obreiro Matriz')" }]];
      if (sql.includes('DATA_TYPE')) return [[{ DATA_TYPE: schema.phoneVarchar ? 'varchar' : 'int' }]];
      if (sql.includes('information_schema.columns')) {
        const key = `${params[0]}.${params[1]}`;
        return [key in (schema.columns || {}) ? [{ IS_NULLABLE: schema.columns[key] }] : []];
      }
      if (sql.includes('information_schema.statistics')) return [schema.uniqueSaldo ? [{}] : []];
      if (sql.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')) { tableExists = true; return [[]]; }
      if (sql.startsWith('SELECT name FROM schema_migrations')) return [registered.map(name => ({ name }))];
      if (sql.startsWith('INSERT INTO schema_migrations')) { registered.push(params[0]); return [{}]; }
      executed.push(sql);
      return [[]];
    },
  };
}

const quiet = { log: () => {} };

test('banco antigo sem registro: não reaplica o que o schema já tem', async () => {
  const db = fakeDb({ schema: {
    columns: { 'bug_reports.id_user': 'YES', 'user.session_version': 'NO', 'assinaturas.plano_pendente': 'YES', 'planos.max_membros': 'YES', 'financas.id_membro': 'YES', 'visita_participante.adicionado': 'NO', 'igreja.cnpj_chave': 'YES', 'membro.criado_em': 'YES', 'membro.situacao': 'NO' },
    tables: ['rate_limits', 'convites', 'password_resets', 'assinaturas', 'assinatura_eventos', 'informe_envio', 'auditoria', 'carta', 'visitante_contato', 'escala_item', 'visita_participante', 'membro_acesso', 'orcamento'], uniqueSaldo: true, phoneVarchar: true, cargoCeifeiro: true,
  } });
  const applied = await migrate(db, quiet);
  assert.deepEqual(applied, ['002_backfill_missing_balances.sql']); // só a idempotente roda
  assert.equal(db.registered.length, 26);
  assert.equal(db.executed.length, 1);
});

test('banco antigo parcialmente migrado: aplica só as que faltam', async () => {
  const db = fakeDb({ schema: { columns: { 'bug_reports.id_user': 'NO' } } });
  const applied = await migrate(db, quiet);
  assert.deepEqual(applied, ['001_nullable_report_owner.sql', '002_backfill_missing_balances.sql', '003_session_version.sql', '004_rate_limits.sql', '005_unique_balance_church.sql', '006_member_phone_text.sql', '007_convites.sql', '008_password_resets.sql', '009_cargo_ceifeiro.sql', '010_assinaturas.sql', '011_assinatura_eventos.sql', '012_plano_pendente.sql', '013_planos_lancamento.sql', '014_financas_contribuinte.sql', '015_informe_envio.sql', '016_lgpd.sql', '017_cartas.sql', '018_visitante_acompanhamento.sql', '019_escalas.sql', '020_visitas.sql', '021_visita_presenca.sql', '022_app_membro.sql', '023_orcamento.sql', '024_cnpj_unico.sql', '025_relatorio_rede.sql', '026_cadastro_membro.sql']);
});

test('banco com registro completo: nada a fazer', async () => {
  const all = ['001_nullable_report_owner.sql', '002_backfill_missing_balances.sql', '003_session_version.sql', '004_rate_limits.sql', '005_unique_balance_church.sql', '006_member_phone_text.sql', '007_convites.sql', '008_password_resets.sql', '009_cargo_ceifeiro.sql', '010_assinaturas.sql', '011_assinatura_eventos.sql', '012_plano_pendente.sql', '013_planos_lancamento.sql', '014_financas_contribuinte.sql', '015_informe_envio.sql', '016_lgpd.sql', '017_cartas.sql', '018_visitante_acompanhamento.sql', '019_escalas.sql', '020_visitas.sql', '021_visita_presenca.sql', '022_app_membro.sql', '023_orcamento.sql', '024_cnpj_unico.sql', '025_relatorio_rede.sql', '026_cadastro_membro.sql'];
  const db = fakeDb({ hasTable: true, recorded: all });
  assert.deepEqual(await migrate(db, quiet), []);
  assert.equal(db.executed.length, 0);
});

test('dry-run não altera o banco', async () => {
  const db = fakeDb({ schema: {} });
  const pending = await migrate(db, { ...quiet, dryRun: true });
  assert.equal(pending.length, 26);
  assert.equal(db.executed.length, 0);
  assert.equal(db.registered.length, 0);
});

// Instalação nova: o init.sql já traz o schema completo. Migration fora da lista rodaria de novo e quebraria.
test('init.sql registra todas as migrations', () => {
  const ler = caminho => new URL(caminho, import.meta.url);
  const sql = readFileSync(ler('../docker/mysql/init.sql'), 'utf8');
  const registradas = [...sql.slice(sql.indexOf('INSERT INTO schema_migrations')).matchAll(/'(\d{3}_\w+\.sql)'/g)].map(m => m[1]);
  assert.deepEqual(registradas, readdirSync(ler('../src/repository/migrations/')).filter(f => f.endsWith('.sql')).sort());
});
