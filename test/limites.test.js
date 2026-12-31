import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cabe, garantirLimite, limitesVigentes, LimiteError } from '../src/services/limitesServices.js';

const PLANOS = [
  { nome: 'Semeadura', max_filiais: 0, max_membros: 150 },
  { nome: 'Lavoura', max_filiais: 3, max_membros: 300 },
  { nome: 'Colheita', max_filiais: 10, max_membros: null },
  { nome: 'Seara', max_filiais: null, max_membros: null },
];
const linha = (pago, pendente, status = 'ativa') => ({
  status, plano: pago?.nome ?? null, plano_nome: pago?.nome, p_max_filiais: pago?.max_filiais, p_max_membros: pago?.max_membros,
  plano_pendente: pendente?.nome ?? null, pendente_nome: pendente?.nome, pp_max_filiais: pendente?.max_filiais, pp_max_membros: pendente?.max_membros,
});
const [semente, essencial, crescer, rede] = PLANOS;

test('limites: vale o mais restritivo entre o plano pago e o escolhido', () => {
  assert.equal(limitesVigentes(linha(null, null, 'teste')), null); // teste sem plano escolhido
  assert.equal(limitesVigentes(linha(semente, null, 'cortesia')), null);
  assert.deepEqual(limitesVigentes(linha(essencial, null)), { max_filiais: 3, max_membros: 300, plano_filiais: 'Lavoura', plano_membros: 'Lavoura' });
  // Pediu um maior: o limite novo só vem depois de pagar.
  assert.equal(limitesVigentes(linha(essencial, rede)).max_filiais, 3);
  // Pediu um menor: já não cresce além dele.
  assert.deepEqual(limitesVigentes(linha(rede, semente)), { max_filiais: 0, max_membros: 150, plano_filiais: 'Semeadura', plano_membros: 'Semeadura' });
  // No teste, o plano escolhido já limita.
  assert.equal(limitesVigentes(linha(null, crescer, 'teste')).max_filiais, 10);
  assert.equal(limitesVigentes(linha(rede, null)).max_membros, null);
});

test('cabe: compara o plano com o uso atual', () => {
  assert.ok(cabe(semente, { filiais: 0, membros: 150 }));
  assert.ok(!cabe(semente, { filiais: 1, membros: 10 }));
  assert.ok(!cabe(essencial, { filiais: 2, membros: 301 }));
  assert.ok(cabe(rede, { filiais: 500, membros: 9000 }));
});

// Conexão falsa: assinatura da matriz, uso da rede e catálogo de planos.
function conexao(assinatura, uso) {
  const consultas = [];
  return {
    consultas,
    query: async sql => {
      consultas.push(sql);
      if (sql.includes('FROM assinaturas a')) return [[assinatura]];
      if (sql.includes('AS filiais')) return [[{ filiais: uso.filiais }]];
      if (sql.includes('AS membros')) return [[{ membros: uso.membros }]];
      if (sql.includes('FROM planos')) return [PLANOS];
      throw new Error(`SQL inesperado: ${sql}`);
    },
  };
}

test('garantirLimite: recusa no limite, sugere o próximo plano e trava a assinatura', async () => {
  const conn = conexao(linha(semente, null), { filiais: 0, membros: 150 });
  await assert.rejects(garantirLimite(conn, 1, 'filial'), e => e instanceof LimiteError && e.code === 'PLANO_LIMITE' && /Semeadura é para uma igreja só/.test(e.message) && /Lavoura/.test(e.message));
  await assert.rejects(garantirLimite(conn, 1, 'membro'), /até 150 membros.*Lavoura/);
  assert.ok(conn.consultas[0].includes('FOR UPDATE'));

  await garantirLimite(conexao(linha(essencial, null), { filiais: 2, membros: 299 }), 1, 'filial');
  await garantirLimite(conexao(linha(essencial, null), { filiais: 2, membros: 299 }), 1, 'membro');
  await assert.rejects(garantirLimite(conexao(linha(essencial, null), { filiais: 3, membros: 10 }), 1, 'filial'), /até 3 filiais, e a igreja já tem 3.*Colheita/);
  await garantirLimite(conexao(linha(rede, null), { filiais: 80, membros: 5000 }), 1, 'filial');
  await garantirLimite(conexao(linha(null, null, 'teste'), { filiais: 80, membros: 5000 }), 1, 'membro');
});
