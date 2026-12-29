import express from 'express';
import exportacao from '../services/exportacaoServices.js';
import auditoria from '../services/auditoriaServices.js';

const routes = express.Router();

// Todos os dados da igreja de quem está logado (o gate deixa só pastor, mesmo com a assinatura vencida).
// É POST por causa da senha, que não pode ir no endereço. O navegador monta a planilha.
routes.post('/', async (request, response) => {
  const { id_user, id_igreja } = request.user;
  try {
    if (!await exportacao.confirmarSenha(id_user, request.body?.senha_atual)) return response.status(403).json({ message: 'Senha atual incorreta.' });
    const dados = await exportacao.exportar(id_igreja);
    if (!dados) return response.status(404).json({ message: 'Igreja não encontrada.' });
    await auditoria.registrar({ id_igreja, id_user, acao: 'igreja.exportar', detalhe: `${dados.membros.length} membros` });
    response.status(200).json(dados);
  } catch (error) {
    console.error('Erro ao exportar os dados da igreja:', error?.code || error?.message);
    response.status(500).json({ message: 'Erro interno.' });
  }
});

export default routes;
