import express from 'express';
import db, { CredencialError, DuplicadoError, MembroCelularError } from '../services/membrosServices.js';
import verifyJWT from '../middlewares/jwt.js';
import securityRepository from '../repository/securityRepository.js';
import { normalizePhone, PhoneValidationError } from '../helpers/phone.js';
import { LimiteError } from '../services/limitesServices.js';
import importacao, { ImportacaoError } from '../services/importacaoServices.js';
import auditoria from '../services/auditoriaServices.js';
import { AcompanhamentoError } from '../services/acompanhamentoServices.js';
import { FichaError, lerFicha } from '../helpers/fichaMembro.js';
import { ConsentimentoError, hojeBrasilia, lerConsentimento, lerResponsavel } from '../helpers/consentimento.js';

const routes = express.Router();

routes.use(verifyJWT);

routes.post('/', async (request, response) => {
    try{       
        const{cod_membro, nome, numero, birth, novo_convertido, id_departamento}=request.body;
        
        const id_igreja = request.user.id_igreja;
        const consentimento = lerConsentimento(request.body, { obrigatorio: true });
        const responsavel = lerResponsavel(request.body, birth, consentimento);
        
        // Vindo do acompanhamento de visitantes: o visitante vira membro na mesma transação.
        const { id_visitante } = request.body;
        if (id_visitante != null && !/^[1-9]\d*$/.test(String(id_visitante))) return response.status(400).json({ message: 'Visitante inválido.' });
        const visitante = id_visitante ? { id_visitante: Number(id_visitante), id_user: request.user.id_user, autor: request.user.nome ?? null, hoje: hojeBrasilia() } : null;

        const criado = await db.createMembro({ cod_membro, nome, numero: normalizePhone(numero), birth, novo_convertido, id_departamento, id_igreja, consentimento,
            responsavel: responsavel ?? null, ficha: lerFicha(request.body, birth), visitante, confirmar_duplicado: request.body.confirmar_duplicado === true });
        
        response.status(201).json({ message: "Membro cadastrado com sucesso", ...criado });
              
    } catch (error) {
        // A pessoa pode ser outra com o mesmo nome e nascimento: a tela mostra quem é e pede para confirmar.
        if (error instanceof DuplicadoError) return response.status(409).json({ code: 'MEMBRO_DUPLICADO', message: error.message, duplicado: error.membro });
        if (error instanceof PhoneValidationError || error instanceof ConsentimentoError || error instanceof FichaError || error instanceof AcompanhamentoError) return response.status(400).json({ message: error.message });
        if (error instanceof LimiteError) return response.status(error.status).json({ code: error.code, message: error.message });
        response.status(500).json({ error: 'Erro interno.' });
    }
});

routes.get('/count/:id_igreja', async (request, response) => {
    try {
        const { id_igreja } = request.params;

        const totalMembros = await db.countMembros(id_igreja);
        
        response.status(200).json(totalMembros);
    } catch (error) {
        response.status(500).json({ error: 'Erro interno.' });
    }
});

routes.put('/:id_membro/:id_igreja', async (request, response) => {
    try {
        const { id_membro, id_igreja } = request.params;
        
        const { cod_membro, nome, numero, birth, novo_convertido, id_departamento } = request.body;
        const consentimento = lerConsentimento(request.body);
        const responsavel = lerResponsavel(request.body, birth, consentimento);

        await db.updateMembro(id_membro, cod_membro, nome, normalizePhone(numero), birth, novo_convertido, id_departamento, id_igreja, consentimento, responsavel, lerFicha(request.body, birth));

        response.status(200).send({ message: "Membro atualizado com sucesso." });
    } catch (error) {
        if (error instanceof PhoneValidationError || error instanceof ConsentimentoError || error instanceof FichaError) return response.status(400).json({ message: error.message });
        if (error instanceof LimiteError) return response.status(error.status).json({ code: error.code, message: error.message });
        if (error instanceof MembroCelularError) return response.status(409).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

routes.get('/departamentos', async (request, response) => {
    try{
        const departamento = await db.selectDepartamentos(request.user.id_igreja);

        response.status(201).send(departamento);
    } catch (error) {
        response.status(500).send('Erro interno.')
    }
})

// Importação por planilha (o navegador lê o arquivo e manda as linhas). conferir não salva nada;
// importar grava as linhas prontas na igreja de quem está logado.
const importacaoFalhou = (response, error) => {
    if (error instanceof ImportacaoError) return response.status(error.status).json({ message: error.message });
    console.error('Erro na importação de membros:', error);
    return response.status(500).json({ message: 'Erro interno.' });
};
routes.post('/importar/conferir', async (request, response) => {
    try { response.status(200).json(await importacao.conferir(request.user, request.body?.linhas)); }
    catch (error) { importacaoFalhou(response, error); }
});
// declaracao_consentimento: a igreja confirma que tem o consentimento de todos da planilha (e dos
// responsáveis pelos menores de 12 anos). Fica registrado em cada membro como forma 'importacao'.
routes.post('/importar', async (request, response) => {
    try {
        if (request.body?.declaracao_consentimento !== true) return response.status(400).json({ message: 'Confirme que a igreja tem o consentimento dos membros da planilha.' });
        const resultado = await importacao.importar(request.user, request.body?.linhas, hojeBrasilia());
        if (resultado.importados) await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'membro.importar', detalhe: `${resultado.importados} membros` });
        response.status(201).json(resultado);
    }
    catch (error) { importacaoFalhou(response, error); }
});

// Exportar tudo o que a igreja guarda sobre o membro (pedido de acesso/portabilidade). Só pastor: inclui contribuições.
routes.get('/:id_membro/dados', async (request, response) => {
    const id = Number(request.params.id_membro);
    if (!Number.isInteger(id) || id < 1) return response.status(400).json({ message: 'Membro inválido.' });
    try {
        const dados = await db.exportarDados(id, request.user.id_igreja);
        if (!dados) return response.status(404).json({ message: 'Membro não encontrado.' });
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'membro.exportar', alvo_id: id });
        response.status(200).json(dados);
    } catch (error) {
        response.status(500).json({ message: 'Erro interno.' });
    }
});

// Aniversariantes do mês (1 a 12) na igreja de quem está logado.
routes.get('/aniversariantes/:mes', async (request, response) => {
    const mes = Number(request.params.mes);
    if (!Number.isInteger(mes) || mes < 1 || mes > 12) return response.status(400).json({ message: 'Mês inválido.' });
    try {
        response.status(200).json(await db.selectAniversariantes(request.user.id_igreja, mes));
    } catch (error) {
        response.status(500).json({ message: 'Erro interno.' });
    }
});

// Carteirinha de um membro da igreja de quem está logado (o portão já confere o dono do membro).
routes.get('/:id_membro/carteirinha', async (request, response) => {
    const id = Number(request.params.id_membro);
    if (!Number.isInteger(id) || id < 1) return response.status(400).json({ message: 'Membro inválido.' });
    try {
        const dados = await db.selectCarteirinha(id, request.user.id_igreja);
        if (!dados) return response.status(404).json({ message: 'Membro não encontrado.' });
        response.status(200).json(dados);
    } catch (error) {
        response.status(500).json({ message: 'Erro interno.' });
    }
});

// Credencial de obreiro (o portão deixa só pastor: ela sai com a assinatura dele). Fica no registro de atividades.
routes.get('/:id_membro/credencial', async (request, response) => {
    const id = Number(request.params.id_membro);
    if (!Number.isInteger(id) || id < 1) return response.status(400).json({ message: 'Membro inválido.' });
    try {
        const dados = await db.selectCredencial(id, request.user.id_igreja);
        if (!dados) return response.status(404).json({ message: 'Membro não encontrado.' });
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'credencial.emitir', alvo_id: id });
        response.status(200).json(dados);
    } catch (error) {
        if (error instanceof CredencialError) return response.status(409).json({ message: error.message });
        response.status(500).json({ message: 'Erro interno.' });
    }
});

routes.get('/:id_membro', async (request, response) => {
    try{
        const { id_membro } = request.params;

        const membro = await db.selectMembroOnly(id_membro);
 
        if (membro) {
            response.status(201).send(membro);
        } else {
            response.status(404).send("Membro não encontrado!");
        }
    } catch (error){
        response.status(500).send('Erro interno.');
    }
});

routes.get('/membro/igreja', async (request, response) => {
    try {
        const igrejas = await securityRepository.listVisibleChurches(request.user);
        response.status(200).send(igrejas);        
    } catch (error) {
        response.status(500).send('Erro interno.');
        console.log(error)
    }
});

routes.get('/igreja/:id_igreja', async (request, response) => {
    try {
        const { id_igreja } = request.params;
        const { search } = request.query; 
        
        const membros = await db.selectMembro(id_igreja);

        if (membros.length > 0) {
            response.status(200).send(membros);
        } else {
            response.status(404).send("Nenhum membro encontrado!");
        }
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.delete('/:id_membro', async (request, response) => {
    try {
        const { id_membro } = request.params;

        await db.deleteMembro(id_membro, request.user.id_igreja);
        await auditoria.registrar({ id_igreja: request.user.id_igreja, id_user: request.user.id_user, acao: 'membro.excluir', alvo_id: Number(id_membro) });

        response.status(200).send({ message: "Membro removido com sucesso." });

    } catch (error) {        
        response.status(500).send('Erro interno.');
    }
});

export default routes;
