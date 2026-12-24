import express from 'express';
import db, { DepartamentoAppError } from '../services/departamentosServices.js';
import verifyJWT from '../middlewares/jwt.js';
import securityRepository from '../repository/securityRepository.js';

const routes = express.Router();

routes.use(verifyJWT);

routes.post('/', async (request, response) => {
    try{
        const{nome, birth, data_congresso}=request.body;
       
        const id_igreja = request.user.id_igreja;

        await db.createDepartamentos(nome, birth, data_congresso, id_igreja);

        response.status(201).send({message: "Cadastro realizado com sucesso."})
              
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

// Tipo do departamento no app (geral ou grupo de louvor) e o regente do grupo nesta igreja. Só pastor (regra no portão).
routes.put('/:id_departamento/app', async (request, response) => {
    try {
        const { tipo, id_regente } = request.body ?? {};
        const regente = id_regente == null || id_regente === '' ? null : Number(id_regente);
        if (regente !== null && (!Number.isSafeInteger(regente) || regente < 1)) return response.status(400).json({ message: 'Regente inválido.' });
        await db.setApp(Number(request.params.id_departamento), request.user.id_igreja, tipo, regente);
        response.status(200).json({ message: 'Departamento atualizado.' });
    } catch (error) {
        if (error instanceof DepartamentoAppError) return response.status(400).json({ message: error.message });
        response.status(500).json({ message: 'Erro interno.' });
    }
});

routes.put('/:id_departamento/:id_igreja', async (request, response) => {
    try {
        const { id_departamento, id_igreja } = request.params;
        
        const { nome, birth, data_congresso } = request.body;

        await db.updateDepartamento(id_departamento, nome, birth, data_congresso, id_igreja);

        response.status(200).send({ message: "Departamento atualizado com sucesso." });
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/', async (request, response) => {
    try{        
        const id_igreja = request.user.id_igreja; 
        
        const departamento = await db.selectDepartamento(id_igreja);
 
        if (departamento) {
            response.status(200).send(departamento);
        } else {
            response.status(404).send("Departamento não encontrado!");
        }
    } catch (error){
        response.status(500).send('Erro interno.');
    }
})

routes.get('/igreja', async (request, response) => {
    try {
        const igrejas = await securityRepository.listVisibleChurches(request.user);
        response.status(200).send(igrejas);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/:id_igreja', async (request, response) => {
    try {
        const { id_igreja } = request.params;

        const departamento = await db.selectDepartamento(id_igreja);

        if (departamento) {
            response.status(201).send(departamento);
        } else {
            response.status(404).send("Departamento não encontrado!");
        }
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/matriz/:id_igreja', async (request, response) => {
    try {
    const { id_igreja } = request.params;

    const igreja = await securityRepository.getChurch(id_igreja);

    if (!igreja) {
      return response.status(404).json({ error: "Igreja não encontrada" });
    }

    let departamentos = [];

    // Se a igreja for uma matriz
    if (igreja.id_igreja === igreja.id_matriz) {
      departamentos = await db.selectDepartamentosPorMatriz(igreja.id_igreja);
    } else {
      departamentos = await db.selectDepartamento(igreja.id_igreja);
    }

    response.status(200).json(departamentos);
  } catch (error) {
    console.error("Erro ao buscar departamentos:", error);
    response.status(500).json({ error: "Erro ao buscar departamentos" });
  }
});

export default routes;
