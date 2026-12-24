import express from 'express';
import auditoria, { ACOES_DO_NAVEGADOR } from '../services/auditoriaServices.js';

const routes = express.Router();

// Registro de atividades da igreja de quem está logado (o gate deixa só pastor).
routes.get('/', async (request, response) => {
    try { response.status(200).json(await auditoria.listar(request.user.id_igreja)); }
    catch (error) { response.status(500).json({ message: 'Erro interno.' }); }
});

// Exportações feitas no navegador (relatório, informes em lote): o navegador avisa para ficar registrado.
routes.post('/', async (request, response) => {
    const { acao, detalhe } = request.body ?? {};
    if (!ACOES_DO_NAVEGADOR.includes(acao)) return response.status(400).json({ message: 'Ação inválida.' });
    if (detalhe != null && (typeof detalhe !== 'string' || detalhe.length > 120)) return response.status(400).json({ message: 'Detalhe inválido.' });
    await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao, detalhe: detalhe ?? null });
    response.status(201).json({ ok: true });
});

export default routes;
