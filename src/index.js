import express from 'express';
import routes from './routes.js';
import cors from 'cors';
import verifyJWT from './middlewares/jwt.js';
import { createSecurityGate } from './middlewares/security.js';
import securityRepository from './repository/securityRepository.js';
import { createRateLimiter } from './middlewares/rateLimit.js';
import { incrementRateLimit } from './repository/rateLimitStore.js';
import { tokenSecret } from './helpers/tokenSecret.js';
import database from './repository/connection.js';
import { originAllowed } from './helpers/origin.js';
import cobranca from './services/cobrancaServices.js';
import retencao from './services/retencaoServices.js';
import appMembro from './controllers/appController.js';

tokenSecret();

const api = express();
if (process.env.TRUST_PROXY_CIDRS) api.set('trust proxy', process.env.TRUST_PROXY_CIDRS.split(',').map(value => value.trim()));

api.disable('x-powered-by');
api.use((_request, response, next) => {
    response.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
    });
    next();
});

// Usado pelo healthcheck do Docker: responde 200 só se o banco responde.
api.get('/health', async (_request, response) => {
    try {
        const conn = await database.connect();
        try { await conn.query('SELECT 1'); } finally { await conn.end(); }
        return response.status(200).json({ status: 'ok' });
    } catch {
        return response.status(503).json({ status: 'unavailable' });
    }
});

// A importação de membros manda até 2.000 linhas de planilha; o resto da API fica em 100 kB.
const jsonPadrao = express.json({ limit: '100kb' });
const jsonImportacao = express.json({ limit: '1mb' });
api.use((request, response, next) => (request.path.startsWith('/membro/importar') ? jsonImportacao : jsonPadrao)(request, response, next));

api.use(cors((request, callback) => {
    const origin = request.headers.origin;
    if (!origin || originAllowed(request, origin)) return callback(null, { credentials: true, origin: true });
    const error = new Error('Origem não permitida.');
    error.status = 403;
    return callback(error);
}));

// App do membro: sessão própria (cookie ceifeiro_app), fora da sessão do Ceifeiro e da porta do pastor.
api.use('/app', appMembro);

const limits = {
    login: createRateLimiter({ max: 10, windowMs: 15 * 60_000, store: incrementRateLimit }),
    recuperarLogin: createRateLimiter({ max: 5, windowMs: 60 * 60_000, store: incrementRateLimit }),
    cadastro: createRateLimiter({ max: 10, windowMs: 60 * 60_000, store: incrementRateLimit }),
    igreja: createRateLimiter({ max: 5, windowMs: 60 * 60_000, store: incrementRateLimit }),
    cep: createRateLimiter({ max: 30, windowMs: 60 * 60_000, store: incrementRateLimit }),
    report: createRateLimiter({ max: 5, windowMs: 60 * 60_000, store: incrementRateLimit }),
    convite: createRateLimiter({ max: 30, windowMs: 60 * 60_000, store: incrementRateLimit }),
    // Pede a senha de novo: o limite também segura quem tenta adivinhá-la.
    exportacao: createRateLimiter({ max: 10, windowMs: 60 * 60_000, store: incrementRateLimit }),
    assinatura: createRateLimiter({ max: 20, windowMs: 60 * 60_000, store: incrementRateLimit }),
};
api.use((request, response, next) => {
    if (request.method !== 'POST') return next();
    const route = request.path.split('/')[1];
    // O limite de igreja vale para o cadastro público; a criação de filiais exige login.
    if (route === 'igreja' && request.path !== '/igreja') return next();
    return limits[route] ? limits[route](request, response, next) : next();
});

api.use((request, response, next) => {
    const publicRoute = (request.path === '/login' && request.method === 'POST')
        || (request.path.startsWith('/recuperarLogin') && request.method === 'POST')
        || (request.path.startsWith('/cep/') && request.method === 'POST')
        || (request.path === '/igreja' && request.method === 'POST')
        || (request.path === '/convite/validar' && request.method === 'POST')
        // Webhook do provedor de pagamento: autenticado pelo token do próprio webhook.
        || (request.path === '/webhooks/asaas' && request.method === 'POST')
        || (request.path === '/cadastro' && request.method === 'POST' && (!!request.body?.registration_token || !!request.body?.convite_token));
    if (publicRoute) return next();
    return verifyJWT(request, response, next);
});
api.use(createSecurityGate(securityRepository));

api.use('/', routes);

api.use((error, _request, response, _next) => {
    if (error.status === 403) return response.status(403).json({ message: 'Origem não permitida.' });
    if (error.type === 'entity.parse.failed') return response.status(400).json({ message: 'JSON inválido.' });
    if (error.type === 'entity.too.large') return response.status(413).json({ message: 'Requisição muito grande.' });
    console.error('Erro na API:', error);
    response.status(500).json({ message: 'Erro interno.' });
});

const port = Number(process.env.API_PORT || 3333);
const server = api.listen(port, () => {
    console.log(`API ouvindo na porta ${port}`);
});

// Conferência das assinaturas com o Asaas: 1 minuto depois de subir e depois a cada 24 h.
if (process.env.ASAAS_API_KEY && process.env.NODE_ENV !== 'test') {
    const conferir = () => cobranca.conferir().catch(error => console.error('Falha na conferência com o Asaas:', error));
    setTimeout(conferir, 60_000).unref();
    setInterval(conferir, 24 * 60 * 60_000).unref();
}

// Retenção (LGPD): apaga visitantes antigos, relatos de problema, registro de atividades e escalas vencidos.
// 5 minutos depois de subir e depois a cada 24 h. Prazos em retencaoServices.js.
if (process.env.NODE_ENV !== 'test') {
    const limpar = () => retencao.limpar()
        .then(r => { if (r.visitantes || r.bugs || r.auditoria || r.escalas) console.log(`Retenção: ${r.visitantes} visitantes, ${r.bugs} relatos, ${r.auditoria} registros e ${r.escalas} escalas apagados.`); })
        .catch(error => console.error('Falha na retenção de dados:', error?.code || error?.message));
    setTimeout(limpar, 5 * 60_000).unref();
    setInterval(limpar, 24 * 60 * 60_000).unref();
}

// docker stop envia SIGTERM: termina as requisições em andamento e fecha o pool.
for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
        console.log(`${signal} recebido, encerrando...`);
        server.close(async () => {
            await database.close().catch(() => {});
            process.exit(0);
        });
        setTimeout(() => process.exit(1), 8000).unref();
    });
}
