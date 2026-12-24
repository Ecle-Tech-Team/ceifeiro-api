import express from 'express';
import assinaturas from '../services/assinaturaServices.js';
import cobranca, { CobrancaError } from '../services/cobrancaServices.js';
import { AsaasError } from '../services/asaas.js';

const routes = express.Router();

function falha(response, error, contexto) {
  if (error instanceof CobrancaError) return response.status(error.status).json({ message: error.message });
  // Recusa de validação do Asaas (ex.: CNPJ inválido): a mensagem dele ajuda a corrigir o cadastro.
  if (error instanceof AsaasError && error.status >= 400 && error.status < 500 && error.status !== 401) {
    return response.status(422).json({ message: error.message });
  }
  console.error(`Erro ao ${contexto}:`, error);
  return response.status(502).json({ message: 'Não foi possível falar com o sistema de pagamento. Tente de novo em instantes.' });
}

// Situação da assinatura da igreja do usuário (qualquer cargo: o site mostra o aviso para todos).
routes.get('/', async (request, response) => {
  try {
    response.json(await assinaturas.resumo(request.user));
  } catch (error) {
    console.error('Erro ao ler assinatura:', error);
    response.status(500).json({ message: 'Erro interno.' });
  }
});

routes.get('/planos', async (_request, response) => {
  try {
    response.json(await assinaturas.listPlanos());
  } catch (error) {
    console.error('Erro ao listar planos:', error);
    response.status(500).json({ message: 'Erro interno.' });
  }
});

// As rotas abaixo são só do Pastor Matriz da própria matriz (regra no gate de segurança).
routes.get('/faturas', async (request, response) => {
  try { response.json(await cobranca.faturas(request.user)); }
  catch (error) { falha(response, error, 'listar faturas'); }
});

routes.post('/checkout', async (request, response) => {
  try { response.json(await cobranca.checkout(request.user, request.body?.plano)); }
  catch (error) { falha(response, error, 'contratar assinatura'); }
});

routes.post('/cancelar', async (request, response) => {
  try { response.json(await cobranca.cancelar(request.user)); }
  catch (error) { falha(response, error, 'cancelar assinatura'); }
});

export default routes;
