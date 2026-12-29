import express from 'express';
import rede, { RelatorioError, lerPeriodo } from '../services/redeServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';

const routes = express.Router();

// Totais da matriz e das filiais no período (o gate deixa só o Pastor Matriz; a matriz vem da sessão).
routes.get('/relatorio/:de/:ate', async (request, response) => {
  try {
    const hoje = hojeBrasilia();
    const dados = await rede.relatorio(request.user.id_igreja, lerPeriodo(request.params.de, request.params.ate, hoje), hoje);
    if (!dados) return response.status(404).json({ message: 'Igreja não encontrada.' });
    response.status(200).json(dados);
  } catch (error) {
    if (error instanceof RelatorioError) return response.status(error.status).json({ code: error.code, message: error.message });
    console.error('Erro no relatório da rede:', error?.code || error?.message);
    response.status(500).json({ message: 'Erro interno.' });
  }
});

export default routes;
