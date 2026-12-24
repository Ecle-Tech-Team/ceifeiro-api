import express from 'express';
import db, { ACOES, VisitaError, lerAdicionar, lerMarcacao, lerNovaData, lerVisita } from '../services/visitasServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';

// Visitas entre igrejas da rede (aba Congregar). A igreja vem da sessão; só pastores.
const routes = express.Router();

const isId = valor => /^[1-9]\d*$/.test(String(valor ?? ''));
const falha = (response, error) => {
    if (error instanceof VisitaError) return response.status(400).json({ message: error.message });
    return response.status(500).send('Erro interno.');
};

routes.get('/', async (request, response) => {
    try {
        const dados = await db.painel(Number(request.user.id_igreja), hojeBrasilia());
        if (!dados) return response.status(404).json({ message: 'Igreja não encontrada.' });
        response.status(200).json(dados);
    } catch (error) { falha(response, error); }
});

routes.post('/', async (request, response) => {
    try {
        response.status(201).json(await db.criar(request.user, lerVisita(request.body, hojeBrasilia())));
    } catch (error) { falha(response, error); }
});

// aceitar, sugerir, aceitar-sugestao, remarcar, cancelar
routes.put('/:id_visita/:acao', async (request, response) => {
    try {
        const { id_visita, acao } = request.params;
        if (!isId(id_visita) || !ACOES[acao]) return response.status(404).json({ message: 'Visita não encontrada.' });
        const dados = acao === 'sugerir' || acao === 'remarcar' ? lerNovaData(request.body, hojeBrasilia()) : {};
        const feito = await db.mudar(Number(request.user.id_igreja), Number(id_visita), acao, dados);
        if (!feito) return response.status(409).json({ message: 'Essa visita mudou ou não é da sua igreja. Atualize a página.' });
        response.status(200).json({ ok: true });
    } catch (error) { falha(response, error); }
});

// Lista de quem vai: o pastor marca à mão, põe alguém ou tira quem pôs.
const naoAchou = response => response.status(404).json({ message: 'Pessoa ou visita não encontrada. Atualize a página.' });

routes.post('/:id_visita/participante', async (request, response) => {
    try {
        if (!isId(request.params.id_visita)) return naoAchou(response);
        const feito = await db.adicionar(Number(request.user.id_igreja), Number(request.params.id_visita), lerAdicionar(request.body));
        if (!feito) return naoAchou(response);
        response.status(201).json(feito);
    } catch (error) { falha(response, error); }
});

routes.put('/:id_visita/participante/:id_part', async (request, response) => {
    try {
        const { id_visita, id_part } = request.params;
        if (!isId(id_visita) || !isId(id_part)) return naoAchou(response);
        const status = lerMarcacao(request.body);
        if (!await db.marcar(Number(request.user.id_igreja), Number(id_visita), Number(id_part), status)) return naoAchou(response);
        response.status(200).json({ id_part: Number(id_part), status });
    } catch (error) { falha(response, error); }
});

routes.delete('/:id_visita/participante/:id_part', async (request, response) => {
    try {
        const { id_visita, id_part } = request.params;
        if (!isId(id_visita) || !isId(id_part)) return naoAchou(response);
        if (!await db.remover(Number(request.user.id_igreja), Number(id_visita), Number(id_part))) return naoAchou(response);
        response.status(204).end();
    } catch (error) { falha(response, error); }
});

export default routes;
