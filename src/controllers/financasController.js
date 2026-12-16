import express from 'express';
import acessoApp from '../services/acessoAppServices.js';
import db from '../services/financasServices.js';
import { FinancialValidationError } from '../services/financasServices.js';
import auditoria from '../services/auditoriaServices.js';

const routes = express.Router();

routes.post('/', async (request, response) => {
    try {
        const { tipo, categoria, valor, descricao, data, id_igreja, id_membro } = request.body;

        const financasId = await db.createFinancas(tipo, categoria, valor, descricao, data, id_igreja, id_membro ?? null);

        response.status(201).send({
            message: 'Movimentação financeira registrada com sucesso.',
            financasId,
        });
    } catch (error) {
        if (error instanceof FinancialValidationError) return response.status(400).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

// Recibo de dízimo/oferta: só entradas com contribuinte. O gate confere que o lançamento é da igreja do usuário.
routes.get('/recibo/:id_financas', async (request, response) => {
    try {
        const { id_financas } = request.params;
        if (!/^[1-9]\d*$/.test(id_financas)) return response.status(400).json({ message: 'Lançamento inválido.' });
        const recibo = await db.getRecibo(id_financas, request.user.id_igreja);
        if (!recibo) return response.status(404).json({ message: 'Lançamento não encontrado.' });
        if (recibo.tipo !== 'Entrada' || !recibo.contribuinte) return response.status(400).json({ message: 'Recibo só para entradas com contribuinte informado.' });
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'recibo.emitir', alvo_id: Number(id_financas) });
        response.status(200).json({ ...recibo, emitido_por: request.user.nome ?? null });
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

// Informe anual de contribuições da igreja de quem está logado (a igreja vem da sessão).
// O ano corrente segue o calendário de Brasília, não o UTC do servidor (que vira o ano às 21h de 31/12).
const anoAtual = () => Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()));
const anoValido = ano => /^\d{4}$/.test(ano) && Number(ano) >= 2000 && Number(ano) <= anoAtual();

routes.get('/informes/:ano', async (request, response) => {
    try {
        if (!anoValido(request.params.ano)) return response.status(400).json({ message: 'Ano inválido.' });
        const informes = await db.getInformes(request.user.id_igreja, Number(request.params.ano));
        if (!informes) return response.status(404).json({ message: 'Igreja não encontrada.' });
        // Quem pediu o informe pelo app aparece marcado para a tesouraria.
        const pedidos = new Set(await acessoApp.pedidosInforme(request.user.id_igreja, Number(request.params.ano)));
        informes.contribuintes = informes.contribuintes.map(c => ({ ...c, pedido_app: pedidos.has(Number(c.id_membro)) }));
        response.status(200).json({ ...informes, emitido_por: request.user.nome ?? null });
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

// Registra que o informe foi enviado ao membro. O ano em andamento não é enviado (os valores ainda são parciais).
// O gate confere que o membro é da igreja do usuário.
routes.post('/informes/:ano/:id_membro/envio', async (request, response) => {
    try {
        const { ano, id_membro } = request.params;
        if (!anoValido(ano)) return response.status(400).json({ message: 'Ano inválido.' });
        if (Number(ano) >= anoAtual()) return response.status(400).json({ message: 'O informe do ano em andamento só pode ser enviado em janeiro.' });
        if (!/^[1-9]\d*$/.test(id_membro)) return response.status(400).json({ message: 'Membro inválido.' });
        const envio = await db.marcarInformeEnviado(request.user.id_igreja, Number(id_membro), Number(ano));
        if (!envio) return response.status(400).json({ message: 'Este membro não tem contribuições nesse ano.' });
        await acessoApp.informePronto(request.user.id_igreja, Number(id_membro), Number(ano)).catch(e => console.error('Aviso do informe no app:', e?.code || e?.message));
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'informe.enviar', alvo_id: Number(id_membro), detalhe: `ano ${ano}` });
        response.status(200).json(envio);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/:id_igreja', async (request, response) => {
    try {
        const { id_igreja } = request.params;

        const financas = await db.getFinancas(id_igreja);

        response.status(200).send(financas);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
  });
  
routes.get('/saldo/:id_igreja', async (request, response) => {
    try {
        const { id_igreja } = request.params;

        const saldo = await db.getSaldo(id_igreja);

        response.status(200).send({ saldo });
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.put('/:id_financas/:id_igreja', async (request, response) => {
    try {
        const { id_financas, id_igreja } = request.params;
        
        const { tipo, categoria, valor, descricao, data, id_membro } = request.body;

        await db.updateFinancas(id_financas, tipo, categoria, valor, descricao, data, id_igreja, id_membro);

        response.status(200).send({ message: "Movimentação atualizada com sucesso." });
    } catch (error) {
        if (error instanceof FinancialValidationError) return response.status(400).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

export default routes;
