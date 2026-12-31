const recordTables = Object.freeze({
  cadastro: ['user', 'id_user'], membro: ['membro', 'id_membro'],
  departamento: ['departamentos', 'id_departamento'], estoque: ['estoque', 'id_produto'],
  pedido: ['pedidos', 'id_pedido'], evento: ['eventos', 'id_evento'],
  avisos: ['avisos', 'id_aviso'], financas: ['financas', 'id_financas'],
  visitante: ['visitante', 'id_visitante'],
});

const isId = value => /^(?:[1-9]\d*)$/.test(String(value ?? ''));
const pastor = user => user.cargo === 'Pastor' || user.cargo === 'Pastor Matriz';
const matriz = user => user.cargo === 'Pastor Matriz' || user.cargo === 'Ceifeiro Matriz';
import { verifyRegistrationToken } from '../helpers/userFeatures.js';
import { situacao, leitura } from '../helpers/assinatura.js';

export function createSecurityGate(repository) {
  return async (request, response, next) => {
    try {
      const parts = request.path.split('/').filter(Boolean);
      const [module, first, second] = parts;
      if (!module || (module === 'login' && first !== 'logout') || module === 'cep' || module === 'recuperarLogin') return next();
      // Webhook do Asaas: o próprio controller confere o token do provedor.
      if (module === 'webhooks' && request.method === 'POST' && first === 'asaas' && parts.length === 2) return next();
      // Cadastro público de igreja: só o caminho exato /igreja (filiais exigem login).
      if (module === 'igreja' && request.method === 'POST' && parts.length === 1 && !request.user) return next();
      if (module === 'convite' && request.method === 'POST' && first === 'validar' && parts.length === 2) return next();
      if (module === 'cadastro' && request.method === 'POST' && !request.user && request.body?.convite_token) {
        // O convite é conferido e consumido dentro da transação que cria a conta.
        request.inviteToken = String(request.body.convite_token);
        return next();
      }
      if (module === 'cadastro' && request.method === 'POST' && !request.user) {
        let churchId;
        try { churchId = verifyRegistrationToken(request.body.registration_token); }
        catch { return response.status(401).json({ message: 'Cadastro inicial não autorizado.' }); }
        const church = await repository.getChurch(churchId);
        if (!church || church.id_matriz != null || Number(request.body.id_igreja) !== churchId || request.body.cargo !== 'Pastor Matriz') {
          return response.status(403).json({ message: 'Cadastro inicial não autorizado.' });
        }
        if (await repository.countUsers?.(churchId)) return response.status(403).json({ message: 'Cadastro inicial já realizado.' });
        request.bootstrapChurchId = churchId;
        return next();
      }
      if (!request.user?.id_user) return response.status(401).json({ message: 'Autenticação necessária.' });
      const user = await repository.getUser(request.user.id_user);
      if (!user || Number(user.id_igreja) !== Number(request.user.id_igreja) || (user.auth_tag && user.auth_tag !== request.user.auth_tag) || Number(user.session_version || 0) !== Number(request.user.session_version || 0)) {
        return response.status(401).json({ message: 'Sessão inválida.' });
      }
      request.user = { ...request.user, ...user };
      if (module === 'login' && first === 'logout') return next();
      // Assinatura vencida: a igreja só consulta. Continuam abertos a tela de assinatura, o relato de
      // erro, a exportação dos dados da igreja e a troca dos dados da própria conta (ex.: senha).
      const propriaConta = module === 'cadastro' && request.method === 'PUT' && Number(first) === Number(user.id_user);
      if (!leitura(request.method) && module !== 'assinatura' && module !== 'report' && module !== 'exportacao' && !propriaConta && repository.getSubscription) {
        if (situacao(await repository.getSubscription(user.id_igreja)).acesso === 'leitura') {
          return response.status(402).json({ code: 'ASSINATURA_INATIVA', message: 'A assinatura do Ceifeiro desta igreja não está ativa. Dá para consultar tudo, mas não criar, editar ou excluir.' });
        }
      }
      const own = Number(user.id_igreja);
      // allowBranch: a matriz lê o cadastro da filial (nome, endereço, CNPJ) e a usa como destino.
      // Das pessoas e do dinheiro da filial ela só tem os totais (GET /igreja/filiais e /rede/relatorio).
      const allowedChurch = async (id, allowBranch = false) => {
        if (!isId(id)) return false;
        if (Number(id) === own) return true;
        if (!allowBranch || !matriz(user)) return false;
        const church = await repository.getChurch(id);
        return church && Number(church.id_matriz) === own;
      };
      const deny = () => response.status(403).json({ message: 'Acesso negado.' });
      const sameChurch = async id => (await allowedChurch(id)) ? next() : deny();
      const record = async (table, id) => {
        if (!isId(id)) return deny();
        const owner = await repository.getOwner(table, id);
        return owner != null && await allowedChurch(owner) ? next() : deny();
      };
      if (module === 'financas') {
        if (!pastor(user)) return deny();
        // Informes: a igreja vem da sessão; ao marcar o envio, o membro precisa ser da igreja do usuário.
        if (first === 'informes') {
          if (request.method === 'GET' && parts.length === 3) return next();
          if (request.method === 'POST' && parts.length === 5 && parts[4] === 'envio') return record('membro', parts[3]);
          return deny();
        }
        if (request.method === 'POST') return sameChurch(request.body.id_igreja);
        if (first === 'saldo') return sameChurch(second);
        if (request.method === 'GET' && first === 'recibo') return parts.length === 3 ? record('financas', second) : deny();
        if (request.method === 'GET') return sameChurch(first);
        if (request.method === 'PUT') {
          if (!await allowedChurch(second) || !isId(first)) return deny();
          return record('financas', first);
        }
      }
      if (module === 'cadastro') {
        if (request.method === 'POST') {
          if (!pastor(user) || !await allowedChurch(request.body.id_igreja)) return deny();
          if (request.body.cargo?.includes('Matriz') && !matriz(user)) return deny();
          return next();
        }
        if (first === 'ceifeiros') return sameChurch(second);
        if (request.method === 'GET' && parts.length === 1) return next();
        if (request.method === 'PUT' || request.method === 'DELETE') {
          if (!isId(first)) return deny();
          const target = await repository.getUser(first);
          if (!target || Number(target.id_igreja) !== own) return deny();
          // Só o próprio usuário ou um pastor altera/remove a conta; contas Matriz só por usuários Matriz.
          const self = Number(first) === Number(user.id_user);
          if (!self && !pastor(user)) return deny();
          if (!self && target.cargo?.includes('Matriz') && !matriz(user)) return deny();
          if (request.method === 'PUT' && request.body.id_igreja !== undefined) return deny();
          if (request.method === 'PUT' && request.body.cargo !== undefined && (!pastor(user) || (request.body.cargo.includes('Matriz') && !matriz(user)))) return deny();
          return next();
        }
      }
      if (module === 'mover') {
        if (!matriz(user) || !pastor(user)) return deny();
        const table = first === 'membro' ? 'membro' : first === 'cadastro' ? 'user' : null;
        const id = first === 'membro' ? request.body.id_membro : request.body.id_user;
        if (!table || !isId(id) || !await allowedChurch(request.body.nova_igreja_id, true)) return deny();
        // Só quem é da própria igreja: a matriz envia para uma filial, mas não puxa pessoas de lá.
        return record(table, id);
      }
      if (module === 'visitante') {
        // Acompanhamento: a lista usa a igreja da sessão; o contato precisa ser de visitante da própria igreja.
        if (request.method === 'GET' && first === 'acompanhamento') return parts.length === 2 ? next() : deny();
        if (request.method === 'POST' && second === 'contato') return parts.length === 3 ? record('visitante', first) : deny();
        if (request.method === 'POST') {
          if (!await allowedChurch(request.body.id_igreja)) return deny();
          if (request.body.convidado_por && Number(await repository.getOwner('membro', request.body.convidado_por)) !== own) return deny();
          return next();
        }
        if (request.method === 'DELETE') return parts.length === 2 ? record('visitante', first) : deny();
        if (first === 'count') return sameChurch(second);
        if (first === 'membros' || first === 'igreja') return next();
        return sameChurch(first);
      }
      if (module === 'convite') {
        // Só o Pastor Matriz gera convites; o serviço confere se a filial é dele.
        return request.method === 'POST' && parts.length === 1 && user.cargo === 'Pastor Matriz' ? next() : deny();
      }
      if (module === 'igreja') {
        if (request.method === 'POST' && first === 'filial' && parts.length === 2) {
          const church = await repository.getChurch(own);
          return user.cargo === 'Pastor Matriz' && church && church.id_matriz == null ? next() : deny();
        }
        if (request.method === 'GET' && first === 'filiais' && parts.length === 2) return matriz(user) ? next() : deny();
        if (request.method === 'GET' && parts.length === 1) return next();
        if (first === 'subordinadasUser') return Number(second) === Number(user.id_user) && matriz(user) ? next() : deny();
        if (first === 'subordinadas' || first === 'count') return Number(first === 'count' ? parts[3] : second) === own && matriz(user) ? next() : deny();
        if (request.method === 'PUT' && first === 'igreja') return deny(); // vínculo requer fluxo administrativo separado
        if (request.method === 'PUT' && !pastor(user)) return deny();
        if (request.method === 'GET') return await allowedChurch(first, true) ? next() : deny();
        return sameChurch(first);
      }
      if (module === 'perfil') return deny(); // endpoint legado sem identidade equivalente
      if (module === 'pedido') {
        // Pedidos são respondidos pela igreja responsável: a matriz, ou a própria igreja se ela não tiver matriz.
        const canRespond = pastor(user) || matriz(user);
        if (request.method === 'GET' && first === 'recebidos' && parts.length === 2) return canRespond ? next() : deny();
        if (request.method === 'PUT' && second === 'responder' && parts.length === 3) {
          if (!canRespond || !isId(first)) return deny();
          const owner = await repository.getOwner('pedidos', first);
          const church = owner != null ? await repository.getChurch(owner) : null;
          return church && Number(church.id_matriz ?? church.id_igreja) === own ? next() : deny();
        }
      }
      if (module === 'departamento' || module === 'membro' || module === 'estoque' || module === 'pedido' || module === 'evento' || module === 'avisos') {
        if (module === 'departamento' && request.method === 'GET' && parts.length === 1) return next();
        if (module === 'departamento' && request.method === 'PUT' && parts.length === 3 && second === 'app') return pastor(user) ? record('departamentos', first) : deny();
        if ((module === 'evento' || module === 'avisos') && request.method === 'POST' && request.body.is_global && user.cargo !== 'Pastor Matriz') return deny();
        if ((module === 'evento' || module === 'avisos') && ['PUT', 'DELETE'].includes(request.method) && !pastor(user)) return deny();
        if (module === 'membro' && request.method === 'POST' && request.body.id_departamento && Number(await repository.getOwner('departamentos', request.body.id_departamento)) !== own) return deny();
        if (module === 'membro' && request.method === 'POST' && request.body.id_visitante != null && Number(await repository.getOwner('visitante', request.body.id_visitante)) !== own) return deny();
        if (request.method === 'POST') return next();
        if (module === 'membro' && first === 'membro' && second === 'igreja') return next();
        // Aniversariantes: a rota usa a igreja do próprio usuário.
        if (module === 'membro' && request.method === 'GET' && first === 'aniversariantes' && parts.length === 3) return next();
        // Exportar os dados do membro (inclui contribuições) e gerar a credencial de obreiro: só pastor e só membro da própria igreja.
        if (module === 'membro' && request.method === 'GET' && (second === 'dados' || second === 'credencial')) return parts.length === 3 && pastor(user) ? record('membro', first) : deny();
        if (first === 'igreja' && second && module === 'membro') return sameChurch(second);
        if (first === 'count') return sameChurch(parts.at(-1));
        if (first === 'semana') {
          if (!await allowedChurch(second)) return deny();
          const church = await repository.getChurch(second);
          const expectedMatrix = church?.id_matriz ?? church?.id_igreja;
          return Number(parts[3]) === Number(expectedMatrix) ? next() : deny();
        }
        // Eventos e avisos da igreja com os globais da matriz: sempre pela própria igreja.
        if (first === 'matriz') return sameChurch(second);
        if (first === 'igreja' || first === 'departamentos' || first === 'search' || (module === 'pedido' && first === 'igreja')) return next();
        if (request.method === 'GET' && module === 'membro') return record('membro', first);
        if (request.method === 'GET') return sameChurch(first);
        if (request.method === 'PUT' && second && second !== 'responder') {
          if (!await allowedChurch(second)) return deny();
          if (module === 'membro' && request.body.id_departamento && Number(await repository.getOwner('departamentos', request.body.id_departamento)) !== own) return deny();
        }
        if (request.method === 'PUT' || request.method === 'DELETE') return record(recordTables[module][0], first);
      }
      // Rotas que usam apenas a identidade do próprio usuário (request.user).
      if (module === 'assinatura') {
        if (request.method === 'GET' && (parts.length === 1 || (parts.length === 2 && first === 'planos'))) return next();
        // Contratar, cancelar e ver faturas: só o Pastor Matriz da própria matriz.
        const gerente = async () => user.cargo === 'Pastor Matriz' && (await repository.getChurch(own))?.id_matriz == null;
        if (request.method === 'GET' && parts.length === 2 && first === 'faturas') return await gerente() ? next() : deny();
        if (request.method === 'POST' && parts.length === 2 && (first === 'checkout' || first === 'cancelar')) return await gerente() ? next() : deny();
        return deny();
      }
      if (module === 'report' && request.method === 'POST' && parts.length === 1) return next();
      // Cartas: só pastor (a carta sai com a assinatura dele); a igreja vem da sessão e o membro precisa ser dela.
      // Orçamento: só pastores, como o Financeiro; a igreja vem da sessão.
      if (module === 'orcamento') {
        if (!pastor(user) || parts.length !== 2) return deny();
        if (request.method === 'GET') return next();
        if (request.method === 'PUT' && /^\d{4}$/.test(first)) return next();
        return deny();
      }
      if (module === 'carta') {
        if (!pastor(user) || parts.length !== 1) return deny();
        if (request.method === 'GET') return next();
        if (request.method === 'POST') return record('membro', request.body.id_membro);
        return deny();
      }
      // Escalas: a igreja vem da sessão e o serviço confere cada linha e cada membro contra ela.
      // "minhas" é do próprio ceifeiro (qualquer cargo); montar e ajustar a escala é do pastor.
      if (module === 'escala') {
        if (first === 'minhas') {
          if (request.method === 'GET' && parts.length === 2) return next();
          if (request.method === 'PUT' && parts.length === 3 && isId(second)) return next();
          if (request.method === 'PUT' && parts.length === 4 && second === 'visita' && isId(parts[3])) return next();
          return deny();
        }
        if (!pastor(user)) return deny();
        if (parts.length === 1 && ['GET', 'POST'].includes(request.method)) return next();
        if (first === 'item' && isId(second)) {
          if (parts.length === 3 && ['PUT', 'DELETE'].includes(request.method)) return next();
          if (parts.length === 4 && request.method === 'GET' && parts[3] === 'substitutos') return next();
          if (parts.length === 4 && request.method === 'PUT' && parts[3] === 'confirmar') return next();
        }
        return deny();
      }
      // Visitas entre igrejas da rede: só pastor; o serviço confere a rede e de que lado a igreja está.
      if (module === 'visita') {
        if (!pastor(user)) return deny();
        if (parts.length === 1 && ['GET', 'POST'].includes(request.method)) return next();
        if (parts.length === 3 && request.method === 'PUT' && isId(first)) return next();
        if (parts.length === 3 && request.method === 'POST' && isId(first) && second === 'participante') return next();
        if (parts.length === 4 && ['PUT', 'DELETE'].includes(request.method) && isId(first) && second === 'participante' && isId(parts[3])) return next();
        return deny();
      }
      // Acesso ao app do membro: só pastor; o serviço confere membro e pedido contra a igreja da sessão.
      if (module === 'acesso') {
        if (!pastor(user)) return deny();
        if (request.method === 'GET' && parts.length === 1) return next();
        if (request.method === 'POST' && parts.length === 2 && first === 'convites') return next();
        if (request.method === 'POST' && parts.length === 3 && first === 'convite' && isId(second)) return record('membro', second);
        if (request.method === 'POST' && parts.length === 4 && first === 'pedido' && isId(second) && ['aprovar', 'recusar'].includes(parts[3])) return next();
        if (request.method === 'DELETE' && parts.length === 3 && first === 'conta' && isId(second)) return record('membro', second);
        return deny();
      }
      // Registro de atividades: só pastor; a igreja vem da sessão.
      if (module === 'auditoria') return parts.length === 1 && ['GET', 'POST'].includes(request.method) && pastor(user) ? next() : deny();
      // Exportar todos os dados da igreja: só pastor; a igreja vem da sessão e o controller confere a senha.
      if (module === 'exportacao') return parts.length === 1 && request.method === 'POST' && pastor(user) ? next() : deny();
      // Relatório da rede: só o Pastor Matriz; a matriz vem da sessão e saem só totais por igreja.
      if (module === 'rede') return request.method === 'GET' && first === 'relatorio' && parts.length === 4 && user.cargo === 'Pastor Matriz' ? next() : deny();
      if (module === 'cadastro' && request.method === 'GET' && first === 'cadastro' && (parts.length === 2 || (parts.length === 3 && second === 'igreja'))) return next();
      // Negar por padrão: rota nova precisa de regra explícita aqui.
      return deny();
    } catch (error) {
      return next(error);
    }
  };
}

export { recordTables };
