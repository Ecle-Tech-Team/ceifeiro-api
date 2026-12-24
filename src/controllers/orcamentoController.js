import express from 'express';
import db, { OrcamentoError, lerAno, lerOrcamento } from '../services/orcamentoServices.js';
import { ENTRADAS, SAIDAS } from '../services/categoriasFinancas.js';
import auditoria from '../services/auditoriaServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';

// Orçamento da igreja de quem está logado (a igreja vem da sessão). Só pastores, como o Financeiro.
const routes = express.Router();
const anoAtual = () => Number(hojeBrasilia().slice(0, 4));

routes.get('/categorias', (request, response) => {
    response.status(200).json({ entradas: ENTRADAS, saidas: SAIDAS });
});

routes.get('/:ano', async (request, response) => {
    try {
        const dados = await db.ver(request.user.id_igreja, lerAno(request.params.ano, anoAtual()));
        response.status(200).json({ ...dados, hoje: hojeBrasilia(), categorias: { entradas: ENTRADAS, saidas: SAIDAS } });
    } catch (error) {
        if (error instanceof OrcamentoError) return response.status(400).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

routes.put('/:ano', async (request, response) => {
    try {
        const ano = lerAno(request.params.ano, anoAtual());
        const linhas = lerOrcamento(request.body);
        await db.salvar(request.user.id_igreja, ano, linhas);
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'orcamento.salvar', alvo_id: ano, detalhe: `${linhas.length} categorias` });
        response.status(200).json({ message: `Orçamento de ${ano} salvo.` });
    } catch (error) {
        if (error instanceof OrcamentoError) return response.status(400).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

export default routes;
