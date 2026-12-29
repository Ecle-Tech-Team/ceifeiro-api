import express from 'express';
import login from './controllers/loginController.js';
import cadastro from './controllers/cadastroController.js';
import igreja from './controllers/igrejaController.js';
import financas from './controllers/financasController.js'
import membro from './controllers/membrosController.js';
import departamento from './controllers/departamentosController.js';
import visitante from './controllers/visitantesController.js';
import estoque from './controllers/estoqueController.js';
import pedido from './controllers/pedidoController.js';
import evento from './controllers/eventoController.js';
import report from './controllers/reportController.js';
import consultCep from './helpers/cep.js';
import recLogin from './controllers/recoverLogin.js';
import aviso from './controllers/avisosController.js';
import mover from  './controllers/movimentacaoController.js';
import convite from './controllers/conviteController.js';
import assinatura from './controllers/assinaturaController.js';
import webhooks from './controllers/webhookController.js';
import auditoria from './controllers/auditoriaController.js';
import cartas from './controllers/cartasController.js';
import orcamento from './controllers/orcamentoController.js';
import escalas from './controllers/escalasController.js';
import visitas from './controllers/visitasController.js';
import acesso from './controllers/acessoController.js';
import exportacao from './controllers/exportacaoController.js';
import rede from './controllers/redeController.js';

const route = express();

route.use ('/login', login);
route.use ('/cadastro', cadastro);
route.use ('/igreja', igreja);
route.use('/cep', consultCep);
route.use ('/financas', financas)
route.use ('/membro', membro);
route.use ('/departamento', departamento);
route.use ('/visitante', visitante);
route.use ('/estoque', estoque);
route.use ('/evento', evento);
route.use ('/pedido', pedido);
route.use('/recuperarLogin', recLogin);
route.use('/report', report);
route.use('/avisos', aviso);
route.use('/mover', mover)
route.use('/convite', convite);
route.use('/assinatura', assinatura);
route.use('/webhooks', webhooks);
route.use('/auditoria', auditoria);
route.use('/carta', cartas);
route.use('/orcamento', orcamento);
route.use('/escala', escalas);
route.use('/visita', visitas);
route.use('/acesso', acesso);
route.use('/exportacao', exportacao);
route.use('/rede', rede);

//http://localhost:3333/(routes)

export default route;
