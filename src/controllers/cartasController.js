import express from 'express';
import db, { CartaError, lerCarta } from '../services/cartasServices.js';
import auditoria from '../services/auditoriaServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';

// Cartas da igreja de quem está logado (a igreja vem da sessão). Só pastores: a carta sai com a assinatura dele.
const routes = express.Router();

routes.get('/', async (request, response) => {
    try {
        const dados = await db.listar(request.user.id_igreja);
        if (!dados) return response.status(404).json({ message: 'Igreja não encontrada.' });
        response.status(200).json(dados);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.post('/', async (request, response) => {
    try {
        const carta = await db.emitir(request.user, lerCarta(request.body), hojeBrasilia());
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'carta.emitir', alvo_id: carta.id_carta, detalhe: `Nº ${carta.num}` });
        response.status(201).json(carta);
    } catch (error) {
        if (error instanceof CartaError) return response.status(400).json({ message: error.message });
        if (error?.code === 'ER_DUP_ENTRY') return response.status(409).json({ message: 'Outra carta foi emitida ao mesmo tempo. Tente de novo.' });
        response.status(500).send('Erro interno.');
    }
});

export default routes;
