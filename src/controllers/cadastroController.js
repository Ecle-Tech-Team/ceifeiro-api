import express from 'express';
import db from '../services/cadastroService.js';
import verifyJWT from '../middlewares/jwt.js';
import sendEmail from '../services/emailServices.js';
import securityRepository from '../repository/securityRepository.js';
import { verifyPassword } from '../helpers/password.js';
import { LastPastorError } from '../helpers/pastorGuard.js';
import filiais, { FilialError } from '../services/filialServices.js';

const routes = express.Router();

routes.post('/', async (request, response) => {
    try {
        const{ cod_membro, nome, email, senha, birth, cargo, id_igreja } = request.body;

        if (request.inviteToken) {
            await filiais.acceptInvite(request.inviteToken, { cod_membro, nome, email, senha, birth });
        } else if (request.bootstrapChurchId) {
            await db.createFirstUser(cod_membro, nome, email, senha, birth, request.bootstrapChurchId);
        } else {
            await db.createUser(cod_membro, nome, email, senha, birth, cargo, request.user.id_igreja);
        }

        response.status(201).send({message: "Cadastro realizado com sucesso."})

    } catch (error) {
        if (error instanceof FilialError) return response.status(error.status).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

routes.put('/:id_user', verifyJWT, async (request, response) => {
    try {
        const { id_user } = request.params;

        const { email, senha, senha_atual, ...userData } = request.body;

        const user = await db.selectUserOnly(id_user);

        if (!user) {
            return response.status(404).send("Usuário não encontrado.");
        }

        const oldEmail = user.email;

        // Trocar a própria senha ou o próprio email exige a senha atual.
        const self = Number(id_user) === Number(request.user.id_user);
        if (self && (senha || (email && email !== oldEmail)) && !await verifyPassword(senha_atual, user.senha)) {
            return response.status(403).json({ message: 'Senha atual incorreta.' });
        }

        const userDataToUpdate = { ...userData };
        if (email) userDataToUpdate.email = email;
        if (senha) userDataToUpdate.senha = senha;

        await db.updateUserPartial(id_user, userDataToUpdate, request.user.id_igreja);

        try {
        if (email && oldEmail && email !== oldEmail) {
            await sendEmail.sendEmail(
                oldEmail,
                'Seu email foi alterado',
                `
                    <div style="font-family: Arial, sans-serif; padding: 20px;">
                        <h2 style="color: #2D6A4F;">Confirmação de Alteração de Email</h2>
                        <p>Olá,</p>
                        <p>Informamos que o email da sua conta foi alterado com sucesso.</p>
                        <p>Se você não reconhece essa alteração, entre em contato com o suporte imediatamente.</p>
                        <h4 style="color: #2D6A4F;">Atenciosamente,<br>Equipe Ceifeiro</h4>
                        <br/>
                        <p style="font-size: 12px; color: #888;">Este é um email automático, por favor, não responda.</p>
                    </div>
                `
            );
        }

        else if (senha){
            await sendEmail.sendEmail(
                user.email,
                'Sua senha foi alterada',
                `
                    <div style="font-family: Arial, sans-serif; padding: 20px;">
                        <h2 style="color: #2D6A4F;">Confirmação de Alteração de Senha</h2>
                        <p>Olá,</p>
                        <p>Informamos que a senha da sua conta foi alterada com sucesso.</p>
                        <p>Se você não reconhece essa alteração, entre em contato com o suporte imediatamente.</p>
                        <h4 style="color: #2D6A4F;">Atenciosamente,<br>Equipe Ceifeiro</h4>
                        <br/>
                        <p style="font-size: 12px; color: #888;">Este é um email automático, por favor, não responda.</p>
                    </div>
                `
            );

        }
        } catch (emailError) { console.error('Falha ao enviar notificação de conta:', emailError); }

        response.status(200).send({ message: "Usuário atualizado com sucesso." });
    } catch (error) {
        if (error instanceof LastPastorError) return response.status(409).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

routes.get('/cadastro', verifyJWT, async (request, response) => {
    try{
        const id_igreja = request.user.id_igreja;

        const users = await db.selectUserIdIgreja(id_igreja);

        response.status(200).send(users);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/', verifyJWT, async (request, response) => {
    try{
        const user = await db.selectUser(request.user.id_user);

        if (user) {
            response.status(201).send(user);
        } else {
            response.status(404).send("Usuário não encontrado!");
        }
    } catch (error){
        response.status(500).send('Erro interno.');
    }
});

routes.get('/ceifeiros/:id_igreja', verifyJWT, async (request, response) => {
    try {
        const { id_igreja } = request.params;
        const consult = await db.selectUserIdIgreja(id_igreja);

        if (consult.length > 0) {
            response.status(200).send(consult)
        } else {
            response.status(201).send(consult);
        }
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
})

routes.get('/cadastro/igreja', async (request, response) => {
    try {
        const igrejas = await securityRepository.listVisibleChurches(request.user);
        response.status(200).send(igrejas);
    } catch (error) {
        response.status(500).send('Erro interno.');
    }
});

routes.get('/matriz/:id_igreja', verifyJWT, async (request, response) => {
    try {
    const { id_igreja } = request.params;

    const igreja = await securityRepository.getChurch(id_igreja);

    if (!igreja) {
      return response.status(404).json({ error: "Igreja não encontrada" });
    }

    let user = [];

    // Se a igreja for uma matriz
    if (igreja.id_igreja === igreja.id_matriz) {
      user = await db.selectUsersPorMatriz(igreja.id_igreja);
    } else {
      user = await db.selectUserIdIgreja(igreja.id_igreja);
    }

    response.status(200).json(user);
  } catch (error) {
    console.error("Erro ao buscar usuários:", error);
    response.status(500).json({ error: "Erro ao buscar usuários" });
  }
});

routes.delete('/:id_user', verifyJWT, async (request, response) => {
    try {
        const { id_user } = request.params;

        await db.deleteUser(id_user, request.user.id_igreja);

        response.status(200).send({ message: "Usuário removido com sucesso." });

    } catch (error) {
        if (error instanceof LastPastorError) return response.status(409).json({ message: error.message });
        response.status(500).send('Erro interno.');
    }
});

export default routes;
