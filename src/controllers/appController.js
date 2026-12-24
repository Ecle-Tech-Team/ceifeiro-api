import express from 'express';
import jwt from 'jsonwebtoken';
import { tokenSecret } from '../helpers/tokenSecret.js';
import { cookieSecure, originAllowed } from '../helpers/origin.js';
import { createRateLimiter } from '../middlewares/rateLimit.js';
import { incrementRateLimit } from '../repository/rateLimitStore.js';
import acessoPadrao from '../services/appAcessoServices.js';
import appPadrao from '../services/appServices.js';
import grupoPadrao from '../services/grupoAppServices.js';
import hinosPadrao from '../services/hinosAdoracao.js';

// API do app do membro (/app). Fica fora da sessão do Ceifeiro: o membro entra com o cookie ceifeiro_app,
// que só abre estas rotas. Um token de membro nunca passa pela porta do pastor e vice-versa.

export const COOKIE = 'ceifeiro_app';
const DIAS_SESSAO = 30;

export function createAppRouter({ acesso = acessoPadrao, app = appPadrao, grupo = grupoPadrao, hinos = hinosPadrao, limitar = true } = {}) {
  const routes = express.Router();
  const limite = (chave, max) => {
    if (!limitar) return (_q, _r, next) => next();
    const lim = createRateLimiter({ max, windowMs: 15 * 60_000, store: incrementRateLimit });
    return (request, response, next) => lim({ ip: request.ip, path: `/${chave}` }, response, next);
  };
  const publico = limite('app-publico', 120);
  const entrar = limite('app-login', 60);

  const responder = (fn, ok = 200) => async (request, response) => {
    try {
      const r = await fn(request, response);
      if (response.headersSent) return undefined;
      if (ok === 204) return response.status(204).end();
      return response.status(ok).json(r ?? {});
    } catch (error) {
      if (error?.status && error.status < 500 || error?.status === 503) {
        return response.status(error.status).json({ message: error.message, ...(error.tentativas !== undefined ? { tentativas: error.tentativas } : {}) });
      }
      console.error('Erro no app do membro:', error);
      return response.status(500).json({ message: 'Erro interno.' });
    }
  };

  function abrirSessao(request, response, conta) {
    const token = jwt.sign({ purpose: 'membro', id_acesso: conta.id_acesso, id_igreja: conta.id_igreja, sv: Number(conta.session_version || 0) },
      tokenSecret(), { algorithm: 'HS256', expiresIn: `${DIAS_SESSAO}d` });
    response.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: cookieSecure(request), maxAge: DIAS_SESSAO * 86_400_000, path: '/' });
  }
  const fecharSessao = (request, response) => response.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: cookieSecure(request), path: '/' });

  async function membro(request, response, next) {
    const token = request.headers.cookie?.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!token) return response.status(401).json({ message: 'Entre no app para continuar.' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !originAllowed(request, request.headers.origin)) {
      return response.status(403).json({ message: 'Origem não permitida.' });
    }
    let claims;
    try { claims = jwt.verify(token, tokenSecret(), { algorithms: ['HS256'] }); } catch { return response.status(401).json({ message: 'Sessão vencida. Entre de novo.' }); }
    if (claims?.purpose !== 'membro') return response.status(401).json({ message: 'Sessão inválida.' });
    try {
      const m = await acesso.sessao(claims.id_acesso, claims.id_igreja, claims.sv);
      if (!m) { fecharSessao(request, response); return response.status(401).json({ message: 'Sessão vencida. Entre de novo.' }); }
      request.membro = m;
      return next();
    } catch (error) { return next(error); }
  }

  const eu = (m) => ({
    nome: m.nome, primeiro: m.nome.split(' ')[0], cod_membro: m.cod_membro, igreja: m.igreja_nome, cidade: m.igreja_cidade,
    perfil: m.perfil, departamento: m.dep_nome ?? null, hinario: m.hinario, notificacoes: m.notificacoes,
  });
  const id = (v) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw Object.assign(new Error('Não encontrado.'), { status: 404 }); return n; };

  // ---- Público: onboarding, login, pedido de acesso e o hinário em modo visitante ----
  routes.post('/convite', publico, responder((q) => acesso.validarConvite(q.body?.codigo)));
  routes.post('/convite/nascimento', publico, responder(async (q) => {
    const r = await acesso.confirmarNascimento(q.body?.codigo, q.body?.nascimento);
    const etapa = jwt.sign({ purpose: 'app-convite', id_convite: r.id_convite }, tokenSecret(), { algorithm: 'HS256', expiresIn: '20m' });
    const { id_convite, ...resto } = r;
    return { ...resto, etapa };
  }));
  routes.post('/acesso', publico, responder(async (q, r) => {
    let claims;
    try { claims = jwt.verify(String(q.body?.etapa ?? ''), tokenSecret(), { algorithms: ['HS256'] }); } catch { claims = null; }
    if (claims?.purpose !== 'app-convite') return r.status(401).json({ message: 'O tempo para criar o acesso acabou. Digite o código de novo.' }) && undefined;
    const conta = await acesso.criarAcesso(claims.id_convite, q.body?.senha, q.body?.aceite);
    abrirSessao(q, r, conta);
    const m = await acesso.sessao(conta.id_acesso, conta.id_igreja, conta.session_version);
    return eu(m);
  }, 201));
  routes.post('/login', entrar, responder(async (q, r) => {
    const conta = await acesso.login(q.body?.celular, q.body?.senha);
    if (!conta) return r.status(401).json({ message: 'Celular ou senha não conferem.' }) && undefined;
    abrirSessao(q, r, conta);
    return eu(await acesso.sessao(conta.id_acesso, conta.id_igreja, conta.session_version));
  }));
  routes.get('/igrejas', publico, responder((q) => acesso.buscarIgrejas(q.query.q)));
  routes.post('/pedido', publico, responder((q) => acesso.pedir(q.body), 201));
  routes.get('/pedido/:token', publico, responder((q) => acesso.statusPedido(q.params.token)));
  routes.get('/publico/hinos/:hinario', publico, responder((q) => (q.query.q ? hinos.buscar(q.query.q, [q.params.hinario], 200) : hinos.listar(q.params.hinario))));
  routes.get('/publico/hinos/:hinario/:numero', publico, responder(async (q) => {
    const { partes, letra, liberacao, ...h } = await hinos.obter(q.params.hinario, q.params.numero);
    return { ...h, partes, letra, liberacao };
  }));

  // ---- Do membro (sessão ceifeiro_app) ----
  routes.use(membro);

  routes.get('/eu', responder((q) => eu(q.membro)));
  routes.put('/eu', responder(async (q) => { await acesso.preferencias(q.membro.id_acesso, q.body); return eu(await acesso.sessao(q.membro.id_acesso, q.membro.id_igreja, q.membro.session_version)); }));
  routes.post('/sair', responder(async (q, r) => { await acesso.sair(q.membro.id_acesso, q.membro.session_version); fecharSessao(q, r); }, 204));

  routes.get('/inicio', responder((q) => app.inicio(q.membro)));
  routes.get('/igreja', responder((q) => app.igreja(q.membro)));
  routes.get('/hinos/:hinario', responder((q) => app.listarHinos(q.membro, q.params.hinario, q.query.q)));
  routes.get('/busca', responder((q) => app.buscar(q.membro, q.query.q)));
  routes.get('/hino/:hinario/:numero', responder((q) => app.hino(q.membro, q.params.hinario, q.params.numero)));
  routes.put('/favoritos/:hinario/:numero', responder((q) => app.favoritar(q.membro, q.params.hinario, q.params.numero, true)));
  routes.delete('/favoritos/:hinario/:numero', responder((q) => app.favoritar(q.membro, q.params.hinario, q.params.numero, false)));
  routes.get('/favoritos', responder((q) => app.favoritos(q.membro)));
  routes.get('/playlists', responder((q) => app.playlists(q.membro)));
  routes.post('/playlists', responder((q) => app.criarPlaylist(q.membro, q.body), 201));
  routes.delete('/playlists/:id', responder((q) => app.apagarPlaylist(q.membro, id(q.params.id)), 204));
  routes.put('/playlists/:id/:hinario/:numero', responder((q) => app.hinoNaPlaylist(q.membro, id(q.params.id), q.params.hinario, q.params.numero, true)));
  routes.delete('/playlists/:id/:hinario/:numero', responder((q) => app.hinoNaPlaylist(q.membro, id(q.params.id), q.params.hinario, q.params.numero, false)));
  routes.get('/notificacoes', responder((q) => app.notificacoes(q.membro)));
  routes.get('/carteirinha', responder((q) => app.carteirinha(q.membro)));
  routes.get('/informes', responder((q) => app.informes(q.membro)));
  routes.post('/informes', responder((q) => app.pedirInforme(q.membro, q.body?.ano), 201));
  routes.get('/informes/:ano', responder((q) => app.verInforme(q.membro, q.params.ano)));

  // Grupo de louvor (Componente e Regente; o serviço confere o perfil).
  routes.get('/grupo', responder((q) => grupo.grupo(q.membro)));
  routes.get('/grupo/agenda', responder((q) => grupo.agenda(q.membro)));
  routes.post('/grupo/agenda', responder((q) => grupo.criarEvento(q.membro, q.body), 201));
  routes.put('/grupo/agenda/:id', responder((q) => grupo.editarEvento(q.membro, id(q.params.id), q.body)));
  routes.delete('/grupo/agenda/:id', responder((q) => grupo.apagarEvento(q.membro, id(q.params.id)), 204));
  routes.put('/grupo/agenda/:id/presenca', responder((q) => grupo.presenca(q.membro, id(q.params.id), q.body?.status)));
  routes.get('/grupo/candidatos', responder((q) => grupo.candidatos(q.membro, q.query.q)));
  routes.post('/grupo/componentes', responder((q) => grupo.adicionarComponente(q.membro, id(q.body?.id_membro)), 201));
  routes.delete('/grupo/componentes/:id', responder((q) => grupo.removerComponente(q.membro, id(q.params.id)), 204));
  routes.get('/grupo/hinario', responder((q) => grupo.hinario(q.membro)));
  routes.post('/grupo/hinario', responder((q) => grupo.porNoHinario(q.membro, q.body), 201));
  routes.delete('/grupo/hinario/:hinario/:numero', responder((q) => grupo.tirarDoHinario(q.membro, q.params.hinario, q.params.numero), 204));
  routes.put('/grupo/estrutura/:hinario/:numero', responder((q) => grupo.salvarEstrutura(q.membro, q.params.hinario, q.params.numero, q.body)));

  return routes;
}

export default createAppRouter();
