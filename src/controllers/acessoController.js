import express from 'express';
import db from '../services/acessoAppServices.js';
import auditoria from '../services/auditoriaServices.js';

// Acesso ao app (canvas: Acesso ao app). Só pastores; a igreja vem da sessão.
const routes = express.Router();

const id = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
const responder = (fn, ok = 200) => async (request, response) => {
  try {
    const r = await fn(request);
    if (ok === 204) return response.status(204).end();
    return response.status(ok).json(r ?? {});
  } catch (error) {
    if (error?.status && error.status < 500) return response.status(error.status).json({ message: error.message });
    console.error('Erro no acesso ao app:', error);
    return response.status(500).json({ message: 'Erro interno.' });
  }
};
const registrar = (q, acao, alvo_id, detalhe = null) => auditoria.registrar({ id_igreja: q.user.id_igreja, id_user: q.user.id_user, acao, alvo_id, detalhe });

routes.get('/', responder((q) => db.painel(q.user.id_igreja)));

routes.post('/convite/:id_membro', responder(async (q) => {
  const r = await db.convidar(q.user, id(q.params.id_membro));
  await registrar(q, 'app.convidar', r.id_membro);
  return r;
}, 201));

routes.post('/convites', responder(async (q) => {
  const r = await db.convidarLote(q.user);
  await registrar(q, 'app.convidar_lote', null, `${r.convites.length} convites`);
  return r;
}, 201));

routes.post('/pedido/:id_pedido/aprovar', responder(async (q) => {
  const r = await db.aprovar(q.user, id(q.params.id_pedido), { atualizar_celular: q.body?.atualizar_celular === true });
  await registrar(q, 'app.aprovar', r.id_membro);
  return r;
}));

routes.post('/pedido/:id_pedido/recusar', responder(async (q) => {
  await db.recusar(q.user, id(q.params.id_pedido), q.body?.mensagem);
  await registrar(q, 'app.recusar', id(q.params.id_pedido));
}, 204));

routes.delete('/conta/:id_membro', responder(async (q) => {
  await db.revogar(q.user, id(q.params.id_membro));
  await registrar(q, 'app.revogar', id(q.params.id_membro));
}, 204));

export default routes;
