import express from 'express';
import db, { EscalaError, lerEscala, lerResposta } from '../services/escalasServices.js';
import visitas, { VisitaError, lerPresenca } from '../services/visitasServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';

// Escalas da igreja de quem está logado (a igreja vem da sessão).
// O pastor monta e ajusta; "minhas" é a lista do próprio ceifeiro no app.
const routes = express.Router();

const isId = valor => /^[1-9]\d*$/.test(String(valor ?? ''));
const falha = (response, error) => {
    if (error instanceof EscalaError || error instanceof VisitaError) return response.status(400).json({ message: error.message });
    return response.status(500).send('Erro interno.');
};
const naoAchou = response => response.status(404).json({ message: 'Escala não encontrada.' });

routes.get('/', async (request, response) => {
    try {
        response.status(200).json(await db.listar(request.user.id_igreja, hojeBrasilia()));
    } catch (error) { falha(response, error); }
});

routes.post('/', async (request, response) => {
    try {
        const criadas = await db.criar(request.user, lerEscala(request.body, hojeBrasilia()));
        response.status(201).json({ criadas });
    } catch (error) { falha(response, error); }
});

routes.get('/minhas', async (request, response) => {
    try {
        const hoje = hojeBrasilia();
        const [cultos, visitasDoCeifeiro] = await Promise.all([db.minhas(request.user, hoje), visitas.minhas(request.user, hoje)]);
        response.status(200).json({ ...cultos, visitas: visitasDoCeifeiro });
    } catch (error) { falha(response, error); }
});

// Visita de departamento: o ceifeiro diz se vai.
routes.put('/minhas/visita/:id_part', async (request, response) => {
    try {
        if (!isId(request.params.id_part)) return naoAchou(response);
        const feito = await visitas.responder(request.user, request.params.id_part, lerPresenca(request.body), hojeBrasilia());
        return feito ? response.status(200).json(feito) : response.status(404).json({ message: 'Visita não encontrada.' });
    } catch (error) { falha(response, error); }
});

routes.put('/minhas/:id_item', async (request, response) => {
    try {
        if (!isId(request.params.id_item)) return naoAchou(response);
        const feito = await db.responder(request.user, request.params.id_item, lerResposta(request.body), hojeBrasilia());
        return feito ? response.status(200).json(feito) : naoAchou(response);
    } catch (error) { falha(response, error); }
});

routes.get('/item/:id_item/substitutos', async (request, response) => {
    try {
        if (!isId(request.params.id_item)) return naoAchou(response);
        const lista = await db.substitutos(request.user.id_igreja, request.params.id_item);
        return lista ? response.status(200).json(lista) : naoAchou(response);
    } catch (error) { falha(response, error); }
});

routes.put('/item/:id_item/confirmar', async (request, response) => {
    try {
        if (!isId(request.params.id_item)) return naoAchou(response);
        const feito = await db.confirmar(request.user.id_igreja, request.params.id_item);
        return feito ? response.status(200).json(feito) : naoAchou(response);
    } catch (error) { falha(response, error); }
});

routes.put('/item/:id_item', async (request, response) => {
    try {
        if (!isId(request.params.id_item)) return naoAchou(response);
        if (!isId(request.body?.id_membro)) throw new EscalaError('Escolha quem vai substituir.');
        const feito = await db.trocar(request.user.id_igreja, request.params.id_item, Number(request.body.id_membro));
        return feito ? response.status(200).json(feito) : naoAchou(response);
    } catch (error) { falha(response, error); }
});

routes.delete('/item/:id_item', async (request, response) => {
    try {
        if (!isId(request.params.id_item)) return naoAchou(response);
        const feito = await db.remover(request.user.id_igreja, request.params.id_item);
        return feito ? response.status(200).json(feito) : naoAchou(response);
    } catch (error) { falha(response, error); }
});

export default routes;
