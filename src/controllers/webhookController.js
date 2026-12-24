import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import cobranca from '../services/cobrancaServices.js';

const routes = express.Router();

// Compara em tempo constante (o hash iguala os tamanhos).
const igual = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

// Avisos do Asaas. Rota pública: a origem é provada pelo token configurado no webhook do Asaas,
// enviado no header asaas-access-token. O Asaas só considera entregue com HTTP 200.
routes.post('/asaas', async (request, response) => {
  const esperado = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!esperado || esperado.length < 32) return response.status(503).json({ message: 'Webhook não configurado.' });
  const recebido = request.get('asaas-access-token');
  if (!recebido || !igual(recebido, esperado)) return response.status(401).json({ message: 'Token inválido.' });
  try {
    const resultado = await cobranca.processarEvento(request.body);
    return response.status(200).json({ resultado });
  } catch (error) {
    console.error('Erro ao processar webhook do Asaas:', error);
    return response.status(500).json({ message: 'Erro interno.' });
  }
});

export default routes;
