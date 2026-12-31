import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conferirLinhas, lerData, lerNovoConvertido, createImportacaoService } from '../src/services/importacaoServices.js';

const hoje = new Date(2026, 11, 8);

test('datas: DD/MM/AAAA, AAAA-MM-DD, ano com 2 dígitos e datas impossíveis', () => {
  assert.deepEqual(lerData('07/03/1985', hoje), { data: '1985-03-07' });
  assert.deepEqual(lerData('1985-3-7', hoje), { data: '1985-03-07' });
  assert.deepEqual(lerData('7.3.85', hoje), { data: '1985-03-07' });
  assert.deepEqual(lerData('01/02/10', hoje), { data: '2010-02-01' });
  assert.ok(lerData('31/02/1990', hoje).erro);
  assert.ok(lerData('', hoje).erro);
  assert.ok(lerData('01/01/2030', hoje).erro); // no futuro
  assert.ok(lerData('ontem', hoje).erro);
});

test('novo convertido: Sim/Não com variações', () => {
  assert.equal(lerNovoConvertido('').valor, 'Não');
  assert.equal(lerNovoConvertido('SIM').valor, 'Sim');
  assert.equal(lerNovoConvertido('não').valor, 'Não');
  assert.ok(lerNovoConvertido('talvez').erro);
});

const contexto = () => ({
  departamentos: [{ id_departamento: 1, nome: 'Jovens' }, { id_departamento: 2, nome: 'Música e Louvor' }],
  existentes: new Set(['ana souza|1990-03-14']),
  codigos: new Set(['M-0001', 'M-0002']),
  proximoCodigo: 3,
  cabem: null,
});

test('conferência: cada problema com o motivo, prontas com código gerado', () => {
  const r = conferirLinhas([
    { linha: 2, nome: 'Priscila  Moura', celular: '(11) 99102-3344', nascimento: '10/05/1992', departamento: 'jovens', novo_convertido: 'sim' },
    { linha: 3, nome: '', celular: '', nascimento: '10/05/1992' },
    { linha: 4, nome: 'Mateus', celular: '(11) 9876', nascimento: '10/05/1992' },
    { linha: 5, nome: 'Ana Souza', nascimento: '14/03/1990' },
    { linha: 6, nome: 'Priscila Moura', nascimento: '1992-05-10' },
    { linha: 7, nome: 'Rafael', nascimento: '01/01/2000', departamento: 'Diáconos' },
    { linha: 8, nome: 'Davi', nascimento: '01/01/2000', departamento: 'musica e louvor', codigo: 'M-0002' },
    { linha: 9, nome: 'Davi Lima', nascimento: '01/01/2001', departamento: 'MÚSICA E LOUVOR' },
  ], contexto(), hoje);
  const motivo = l => r.find(x => x.linha === l).motivo;
  assert.equal(motivo(3), 'Nome em branco');
  assert.equal(motivo(4), 'Celular incompleto');
  assert.equal(motivo(5), 'Já cadastrado');
  assert.equal(motivo(6), 'Repetido na planilha (linha 2)');
  assert.equal(motivo(7), 'Departamento "Diáconos" não existe');
  assert.equal(motivo(8), 'Código M-0002 já usado');
  const priscila = r.find(x => x.linha === 2);
  assert.deepEqual(priscila.dados, { cod_membro: 'M-0003', nome: 'Priscila Moura', numero: '11991023344', birth: '1992-05-10', novo_convertido: 'Sim', id_departamento: 1, vinculo: 'membro', batismo: null, cargo: null, consagrado_em: null });
  assert.equal(r.find(x => x.linha === 9).dados.cod_membro, 'M-0004');
  assert.equal(r.find(x => x.linha === 9).dados.id_departamento, 2);
});

test('conferência: vínculo, batismo, cargo e consagração', () => {
  const [ok, congregado, cargo, batismo, vazio] = conferirLinhas([
    { linha: 2, nome: 'Paulo', nascimento: '01/01/1970', vinculo: 'Membro', batismo: '10/02/1990', cargo: 'Presbítero', consagrado_em: '2005-03-04' },
    { linha: 3, nome: 'Rute', nascimento: '01/01/1971', vinculo: 'Congregada', cargo: 'Diaconisa' },
    { linha: 4, nome: 'Silas', nascimento: '01/01/1972', cargo: 'Bispo' },
    { linha: 5, nome: 'Tito', nascimento: '01/01/1973', batismo: '31/02/1990' },
    { linha: 6, nome: 'Lia', nascimento: '01/01/1974', vinculo: 'congregado' },
  ], contexto(), hoje);
  assert.deepEqual([ok.dados.vinculo, ok.dados.batismo, ok.dados.cargo, ok.dados.consagrado_em], ['membro', '1990-02-10', 'presbitero', '2005-03-04']);
  assert.match(congregado.motivo, /^Congregado ainda não é batizado/);
  assert.equal(cargo.motivo, 'Cargo "Bispo" não existe');
  assert.equal(batismo.motivo, 'Batismo inválido (use DD/MM/AAAA)');
  assert.deepEqual([vazio.dados.vinculo, vazio.dados.batismo, vazio.dados.cargo], ['congregado', null, null]);
});

test('conferência: além do limite do plano, as linhas ficam de fora', () => {
  const linhas = [1, 2, 3].map(n => ({ linha: n + 1, nome: `Pessoa ${n}`, nascimento: `0${n}/01/2000` }));
  const r = conferirLinhas(linhas, { ...contexto(), cabem: 2 }, hoje);
  assert.deepEqual(r.map(l => l.ok), [true, true, false]);
  assert.equal(r[2].motivo, 'Acima do limite de membros do plano');
});

// Banco falso para o fluxo de importação.
function banco() {
  const inserts = [];
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, end: async () => {},
    query: async (sql, values) => {
      if (sql.includes('COALESCE(id_matriz, id_igreja)')) return [[{ id_matriz: 1 }]];
      if (sql.includes('FROM assinaturas a')) return [[{ status: 'ativa', plano: 'semente', plano_nome: 'Semeadura', p_max_filiais: 0, p_max_membros: 3 }]];
      if (sql.includes('AS filiais')) return [[{ filiais: 0 }]];
      if (sql.includes('AS membros')) return [[{ membros: 2 }]];
      if (sql.startsWith('SELECT id_departamento')) return [[]];
      if (sql.startsWith('SELECT nome')) return [[{ nome: 'Ana', birth: '1990-01-01', cod_membro: 'M-0007' }]];
      if (sql.startsWith('INSERT INTO membro')) { inserts.push(values[0]); return [{ affectedRows: values[0].length }]; }
      throw new Error(`SQL inesperado: ${sql}`);
    },
  };
  return { database: { connect: async () => conn }, inserts };
}

test('importar: grava só as prontas, dentro do limite, numa inserção só', async () => {
  const fake = banco();
  const servico = createImportacaoService(fake.database);
  const r = await servico.importar({ id_igreja: 5 }, [
    { linha: 2, nome: 'Bruno', nascimento: '02/02/2002' },
    { linha: 3, nome: 'Carla', nascimento: '03/03/2003' },
    { linha: 4, nome: '', nascimento: '03/03/2003' },
  ], '2026-12-10');
  assert.equal(r.importados, 1); // o plano tem lugar para mais 1 membro
  assert.equal(r.problemas, 2);
  assert.deepEqual(fake.inserts.length, 1);
  assert.equal(fake.inserts[0][0][0], 'M-0008');
  assert.equal(fake.inserts[0][0][6], 5);
  // consentimento declarado na importação fica em cada membro
  assert.deepEqual(fake.inserts[0][0].slice(7), ['membro', null, null, null, '2026-12-10', 'importacao']);
  await assert.rejects(servico.importar({ id_igreja: 5 }, []), /não tem linhas/);
  await assert.rejects(servico.importar({ id_igreja: 5 }, [{ linha: 2, nome: 'X', nascimento: '01/01/2000' }]), /consentimento/);
  await assert.rejects(servico.conferir({ id_igreja: 5 }, Array(2001).fill({})), /até 2\.000 linhas/);
});
