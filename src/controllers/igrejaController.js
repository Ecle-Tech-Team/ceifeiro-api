import express, { request, response } from 'express';
import db from '../services/igrejaServices.js';
import verifyJWT from '../middlewares/jwt.js';
import { generateRegistrationToken, verifyRegistrationToken } from '../helpers/userFeatures.js';
import { CnpjError } from '../helpers/cnpj.js';
import securityRepository from '../repository/securityRepository.js';
import filiais, { FilialError } from '../services/filialServices.js';
import { LimiteError } from '../services/limitesServices.js';

const routes = express.Router();

// Problema no CNPJ: o código deixa a tela mostrar a mensagem no próprio campo.
const erroDeCnpj = (response, error) => error instanceof CnpjError && response.status(error.status).json({ code: error.code, message: error.message });

// Igreja do cadastro que esta aba já começou, se o código dela ainda vale.
function cadastroIniciado(token) {
  if (typeof token !== 'string' || !token) return null;
  try { return verifyRegistrationToken(token); } catch { return null; }
}

routes.post('/', async (request, response) => {
    try {
        const { nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_matriz, termos_versao } = request.body;
        if (id_matriz) return response.status(403).json({ message: 'Vínculo com matriz requer autorização.' });
        // Cadastro público da igreja: precisa do aceite dos termos e do contrato de tratamento de dados.
        if (typeof termos_versao !== 'string' || !/^[\w.-]{1,20}$/.test(termos_versao)) return response.status(400).json({ message: 'Aceite os termos de uso para continuar.' });

        if (!nome || !cnpj || !data_fundacao || !ministerio || !cep || !endereco || !bairro || !cidade) {
          return response.status(400).json({ message: 'Preencha os campos obrigatórios da igreja.' });
        }

        if (id_matriz) {
          const matriz = await db.getIgrejaById(id_matriz);
          if (!matriz || matriz.id_matriz !== null) {
            return response.status(400).json({ message: 'A igreja matriz fornecida não é válida.' });
          }
        }

        const iniciado = cadastroIniciado(request.body.registration_token);
        const retomou = iniciado && await db.retomarCadastro(iniciado, { nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, termos_versao });
        const id_igreja = retomou ? iniciado : await db.createIgreja(nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_matriz || null, termos_versao);
        response.status(201).json({ message: 'Cadastro da igreja realizado com sucesso.', id_igreja, nome, registration_token: generateRegistrationToken(id_igreja) });
    } catch (error) {
        if (erroDeCnpj(response, error)) return;
        response.status(500).send('Erro interno.');
    }
});

// Pastor Matriz cria uma filial ligada à sua igreja.
routes.post('/filial', async (request, response) => {
    try {
        const id_igreja = await filiais.createFilial(request.user.id_igreja, request.body);
        response.status(201).json({ message: 'Filial cadastrada.', id_igreja });
    } catch (error) {
        if (erroDeCnpj(response, error)) return;
        if (error instanceof FilialError) return response.status(error.status).json({ message: error.message });
        if (error instanceof LimiteError) return response.status(error.status).json({ code: error.code, message: error.message });
        response.status(500).json({ message: 'Erro interno.' });
    }
});

// Filiais da matriz com a situação do pastor (ativo, convite pendente ou sem pastor).
routes.get('/filiais', async (request, response) => {
    try {
        response.status(200).json(await filiais.listFiliais(request.user.id_igreja));
    } catch (error) {
        response.status(500).json({ message: 'Erro interno.' });
    }
});

routes.put('/:id_igreja', verifyJWT, async (request, response) => {
    try {
        const { id_igreja } = request.params;
        
        const { nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade,  } = request.body;

        await db.updateIgreja(nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_igreja);

        response.status(200).send({ message: "Igreja atualizada com sucesso." });
    } catch (error) {
        if (erroDeCnpj(response, error)) return;
        response.status(500).send('Erro interno.');
    }
});

// Listar todas as igrejas subordinadas a uma matriz
routes.get('/subordinadas/:id_matriz', verifyJWT, async (request, response) => {
  try {
    const igrejas = await db.listarIgrejasSubordinadas(request.params.id_matriz);
    response.status(200).send(igrejas);
  } catch (error) {
    response.status(500).send('Erro interno.');
  }
});

// Listar igrejs subordinadas do usuário 
routes.get('/subordinadasUser/:id_user', async (req, res) => {
  try {
    const igreja = await db.getIgrejaById(req.user.id_igreja);
    if (!igreja || igreja.id_matriz != null) {
      return res.status(403).json({ message: 'Usuário não pertence a uma igreja matriz' });
    }
    const subordinadas = await db.listarIgrejasSubordinadas(igreja.id_igreja);
    res.status(200).json([igreja, ...subordinadas]);
  } catch (error) {
    console.error('Erro ao buscar igrejas subordinadas:', error);
    res.status(500).json({ error: 'Erro ao buscar igrejas subordinadas' });
  }
});


// Definir igreja como subordinada de uma matriz
routes.put('/igreja/vincular', verifyJWT, async (request, response) => {
  try {
    const { id_igreja, id_matriz } = request.body;
    await db.vincularIgrejaAMatriz(id_igreja, id_matriz);
    response.status(200).send("Igreja vinculada com sucesso");
  } catch (error) {
    response.status(500).send('Erro interno.');
  }
});

routes.get('/', async (request, response) => {
    try {
        const igrejas = await securityRepository.listVisibleChurches(request.user);
        response.status(200).send(igrejas);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/:id_igreja', verifyJWT, async (req, res) => {
  try {
    const { id_igreja } = req.params;
    
    const igreja = await db.getIgrejaById(id_igreja);
    
    if (igreja) {
      res.status(200).json(igreja);
    } else {
      res.status(404).json({ message: "Igreja não encontrada" });
    }
  } catch (error) {
    res.status(500).json({ error: 'Erro interno.' });
  }
});

routes.get('/count/subordinadas/:id_matriz', async (req, res) => {
  try {
    const { id_matriz } = req.params;
    const total = await db.countIgrejasSubordinadas(id_matriz);
    res.status(200).json(total);
  } catch (error) {
    res.status(500).json({ error: 'Erro interno.' });
  }
});

export default routes;
