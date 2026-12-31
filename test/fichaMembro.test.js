import test from 'node:test';
import assert from 'node:assert/strict';
import { CARGOS, FichaError, chave, codigoDe, lerFicha, proximoNumero, semCredencial } from '../src/helpers/fichaMembro.js';
import { lerCargo, lerVinculo } from '../src/services/importacaoServices.js';

const HOJE = '2026-12-31', NASC = '1980-05-10';
const ler = (body) => lerFicha(body, NASC, HOJE);

test('ficha: cliente antigo, sem os campos, não mexe em nada', () => {
  assert.equal(ler({ nome: 'Ana' }), undefined);
  assert.equal(ler(undefined), undefined);
});

test('ficha: membro com batismo, cargo e consagração', () => {
  assert.deepEqual(ler({ vinculo: 'membro', batismo: '1998-01-02', cargo: 'diacono', consagrado_em: '2010-03-04' }),
    { vinculo: 'membro', batismo: '1998-01-02', cargo: 'diacono', consagrado_em: '2010-03-04', situacao: 'ativo', situacao_em: null });
  // Sem cargo não há consagração; ativo não tem data de situação.
  assert.deepEqual(ler({ vinculo: 'membro', cargo: '', consagrado_em: '2010-03-04', situacao: 'ativo', situacao_em: '2020-01-01' }),
    { vinculo: 'membro', batismo: null, cargo: null, consagrado_em: null, situacao: 'ativo', situacao_em: null });
});

test('ficha: situação fora de ativo guarda desde quando (hoje, se não vier)', () => {
  assert.equal(ler({ vinculo: 'membro', situacao: 'transferido' }).situacao_em, HOJE);
  assert.equal(ler({ vinculo: 'membro', situacao: 'afastado', situacao_em: '2026-02-03' }).situacao_em, '2026-02-03');
});

test('ficha: recusa o que não faz sentido', () => {
  for (const [body, motivo] of [
    [{ vinculo: 'visitante' }, /membro ou congregado/], [{ vinculo: null }, /membro ou congregado/], [{ vinculo: 'membro', situacao: 'sumido' }, /Situação inválida/],
    [{ vinculo: 'membro', cargo: 'bispo' }, /Cargo inválido/], [{ vinculo: 'membro', cargo: 'toString' }, /Cargo inválido/],
    [{ vinculo: 'membro', batismo: '2027-01-01' }, /futuro/], [{ vinculo: 'membro', batismo: '1979-12-31' }, /anterior ao nascimento/], [{ vinculo: 'membro', batismo: '2020-02-30' }, /data inválida/],
    [{ vinculo: 'congregado', batismo: '2000-01-01' }, /não é batizado/], [{ vinculo: 'congregado', cargo: 'diacono' }, /não é batizado/],
  ]) assert.throws(() => ler(body), (e) => e instanceof FichaError && motivo.test(e.message), JSON.stringify(body));
});

test('credencial: só com cargo e ativo', () => {
  assert.equal(semCredencial({ cargo: 'presbitero', situacao: 'ativo' }), null);
  assert.match(semCredencial({ cargo: null, situacao: 'ativo' }), /cargo/);
  assert.match(semCredencial({ cargo: 'presbitero', situacao: 'afastado' }), /Ativo/);
});

test('código automático continua a sequência e ignora os digitados à mão', () => {
  assert.equal(codigoDe(proximoNumero(['M-0009', 'M-0012', 'ABC', null, 'M-7x'])), 'M-0013');
  assert.equal(codigoDe(proximoNumero([])), 'M-0001');
});

test('nome para comparar: sem acento, caixa ou espaço a mais', () => assert.equal(chave('  José  da SILVA '), chave('jose da silva')));

test('planilha: vínculo e cargo por extenso', () => {
  assert.deepEqual(['', 'Membro', 'CONGREGADA', 'não batizado'].map((v) => lerVinculo(v).valor), ['membro', 'membro', 'congregado', 'congregado']);
  assert.ok(lerVinculo('visitante').erro);
  assert.deepEqual(['', '-', 'Diácono', 'diaconisa', 'PRESBITERO', 'Pr.', 'Auxiliar de trabalho'].map((v) => lerCargo(v).valor), [null, null, 'diacono', 'diaconisa', 'presbitero', 'pastor', 'auxiliar']);
  assert.match(lerCargo('Bispo').erro, /"Bispo" não existe/);
  for (const [chaveCargo, nome] of Object.entries(CARGOS)) assert.equal(lerCargo(nome).valor, chaveCargo);
});
