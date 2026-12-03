import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OAuth2Client } from 'google-auth-library';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL || (APP_URL ? APP_URL + '/auth/google/callback' : '');
const ELY_CLIENT_ID = process.env.ELY_CLIENT_ID || '';
const ELY_CLIENT_SECRET = process.env.ELY_CLIENT_SECRET || '';
const ELY_CALLBACK_URL = process.env.ELY_CALLBACK_URL || (APP_URL ? APP_URL + '/auth/ely/callback' : '');
const isProduction = process.env.NODE_ENV === 'production';
const DATA_DIR = process.env.DATA_DIR || '/data';
const SERVER_API_TOKEN = process.env.SERVER_API_TOKEN || '';
const KIWIFY_WEBHOOK_SECRET = process.env.KIWIFY_WEBHOOK_SECRET || '';
const SUPPORT_ADMIN_EMAIL = (process.env.SUPPORT_ADMIN_EMAIL || 'migueljogamuitoff@gmail.com').toLowerCase();
fs.mkdirSync(DATA_DIR, { recursive: true });
function readData(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')); }
  catch { return fallback; }
}
function writeData(file, value) {
  const target = path.join(DATA_DIR, file);
  const temp = target + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, target);
}
function serverAuthorized(req) {
  const header = req.get('authorization') || '';
  return Boolean(SERVER_API_TOKEN) && safeEqual(header, 'Bearer ' + SERVER_API_TOKEN);
}
function requireServer(req, res, next) {
  if (!serverAuthorized(req)) return res.status(401).json({ error: 'Servidor não autorizado.' });
  next();
}
function requireSupport(req, res, next) {
  const email = String(req.session.user?.email || '').toLowerCase();
  if (!req.session.user || email !== SUPPORT_ADMIN_EMAIL) return res.status(403).json({ error: 'Acesso restrito ao suporte autorizado.' });
  next();
}
const google = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL);

if (isProduction && (!APP_URL.startsWith('https://') || SESSION_SECRET.length < 32)) {
  console.error('Production requires HTTPS APP_URL and SESSION_SECRET with at least 32 characters.');
  process.exit(1);
}
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '20kb' }));
app.use(session({
  name: 'tw_smp_session',
  secret: SESSION_SECRET || crypto.randomBytes(48).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: isProduction, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const playerSearchLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });
const randomToken = () => crypto.randomBytes(32).toString('hex');
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
};
const googleConfigured = () => Boolean(APP_URL && GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_CALLBACK_URL);
const elyConfigured = () => Boolean(APP_URL && ELY_CLIENT_ID && ELY_CLIENT_SECRET && ELY_CALLBACK_URL);

function completeLogin(req, res, user) {
  req.session.regenerate(err => {
    if (err) return res.status(500).send('Erro ao iniciar sua sessão. Tente novamente.');
    req.session.user = user;
    req.session.save(saveError => {
      if (saveError) return res.status(500).send('Erro ao salvar sua sessão. Tente novamente.');
      res.redirect('/');
    });
  });
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'the-world-smp-auth' }));
app.get('/api/me', (req, res) => {
  const linked = req.session.user ? Object.values(readData('links.json', {})).find(x => x.userId === req.session.user.id) : null;
  res.json({
  authenticated: Boolean(req.session.user),
  profileComplete: Boolean(req.session.user?.minecraftGamertag),
  minecraftLinked: Boolean(linked),
  linkedMinecraft: linked ? { uuid: linked.uuid, name: linked.name, verifiedAt: linked.verifiedAt } : null,
  user: req.session.user || null
  });
});
/* PLAYER REGISTRY + OWNERSHIP VERIFICATION */
app.post('/api/server/players', requireServer, (req, res) => {
  const { uuid, name, firstSeen, lastSeen } = req.body || {};
  if (typeof uuid !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(uuid) || typeof name !== 'string' || !/^[A-Za-z0-9_.]{3,20}$/.test(name)) {
    return res.status(400).json({ error: 'Registro de jogador inválido.' });
  }
  const players = readData('players.json', {});
  const old = players[uuid] || {};
  players[uuid] = { uuid, name, firstSeen: Number(firstSeen) || old.firstSeen || Date.now(), lastSeen: Number(lastSeen) || Date.now() };
  writeData('players.json', players);
  res.json({ ok: true });
});
app.get('/api/minecraft/players', playerSearchLimiter, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 16).toLowerCase();
  const allPlayers = Object.values(readData('players.json', {}));
  const filtered = q ? allPlayers.filter(p => p.name.toLowerCase().includes(q)) : allPlayers;
  const players = filtered
    .sort((a,b) => q ? a.name.localeCompare(b.name) : Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 20)
    .map(p => ({ uuid: p.uuid, name: p.name, avatar: 'https://mc-heads.net/avatar/' + encodeURIComponent(p.uuid) + '/64' }));
  res.json({ players });
});
app.post('/api/minecraft/link/start', authLimiter, (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Entre na sua conta primeiro.' });
  const uuid = String(req.body?.uuid || '');
  const players = readData('players.json', {});
  const player = players[uuid];
  if (!player) return res.status(404).json({ error: 'Jogador não encontrado no registro do servidor.' });
  const challenges = readData('challenges.json', {});
  for (const [code, item] of Object.entries(challenges)) if (item.expiresAt < Date.now()) delete challenges[code];
  let code;
  do { code = String(crypto.randomInt(100000, 1000000)); } while (challenges[code]);
  challenges[code] = { userId: req.session.user.id, email: req.session.user.email, uuid, name: player.name, expiresAt: Date.now() + 10 * 60 * 1000 };
  writeData('challenges.json', challenges);
  res.json({ ok: true, code, name: player.name, expiresInSeconds: 600, command: '/vincular ' + code });
});
app.get('/api/minecraft/link/status', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Entre na sua conta primeiro.' });
  const linked = Object.values(readData('links.json', {})).find(x => x.userId === req.session.user.id);
  res.json({ verified: Boolean(linked), player: linked ? { uuid: linked.uuid, name: linked.name } : null });
});
app.post('/api/server/link/confirm', requireServer, (req, res) => {
  const code = String(req.body?.code || '');
  const uuid = String(req.body?.uuid || '');
  const challenges = readData('challenges.json', {});
  const item = challenges[code];
  if (!item || item.expiresAt < Date.now() || item.uuid !== uuid) return res.status(400).json({ error: 'Código inválido, expirado ou de outra conta.' });
  const links = readData('links.json', {});
  const ownerId = item.userId || ('support:' + String(item.orderId || ''));
  const existing = Object.values(links).find(x => x.userId === item.userId && item.userId);
  if (existing && existing.uuid !== uuid) return res.status(409).json({ error: 'Esta conta da loja já está vinculada a outro jogador.' });
  if (links[uuid] && String(links[uuid].email || '').toLowerCase() !== String(item.email || '').toLowerCase())
    return res.status(409).json({ error: 'Este jogador já está vinculado a outro comprador.' });
  links[uuid] = { uuid, name: item.name, userId: ownerId, email: item.email, verifiedAt: Date.now() };
  if (item.supportIssued && item.orderId) {
    const orders = readData('orders.json', {});
    const order = orders[item.orderId];
    if (!order || order.deliveryStatus !== 'awaiting_link') return res.status(409).json({ error: 'Pedido não está aguardando vinculação.' });
    order.deliveryStatus = 'pending';
    order.linkedAt = Date.now();
    writeData('orders.json', orders);
  }
  delete challenges[code];
  writeData('links.json', links);
  writeData('challenges.json', challenges);
  res.json({ ok: true, name: item.name });
});
app.get('/api/server/deliveries', requireServer, (req, res) => {
  const orders = readData('orders.json', {});
  res.json({ deliveries: Object.values(orders).filter(o => o.deliveryStatus === 'pending').slice(0, 50) });
});
app.post('/api/server/deliveries/:id/ack', requireServer, (req, res) => {
  const orders = readData('orders.json', {});
  const order = orders[String(req.params.id)];
  if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });
  order.deliveryStatus = 'delivered';
  order.deliveredAt = Date.now();
  writeData('orders.json', orders);
  res.json({ ok: true });
});
app.post('/api/webhooks/kiwify/:secret', (req, res) => {
  if (!KIWIFY_WEBHOOK_SECRET || !safeEqual(String(req.params.secret || ''), KIWIFY_WEBHOOK_SECRET)) return res.status(401).json({ error: 'Webhook não autorizado.' });
  const event = req.body || {};
  const orderId = String(event.order_id || '');
  if (!orderId) return res.status(400).json({ error: 'order_id ausente.' });
  const orders = readData('orders.json', {});
  const previousOrder = orders[orderId];
  if (previousOrder && ['pending', 'delivered', 'awaiting_link'].includes(previousOrder.deliveryStatus)) return res.status(200).json({ ok: true, duplicate: true });
  const status = String(event.order_status || '').toLowerCase();
  const eventType = String(event.webhook_event_type || '').toLowerCase();
  const productName = String(event.Product?.product_name || '').toLowerCase();
  const email = String(event.Customer?.email || '').toLowerCase();
  if (status === 'paid' && (eventType.includes('approved') || eventType.includes('renewed')) && productName.includes('vip mensal')) {
    const link = Object.values(readData('links.json', {})).find(x => String(x.email || '').toLowerCase() === email);
    if (link) {
      orders[orderId] = { id: orderId, orderRef: String(event.order_ref || ''), email, uuid: link.uuid, playerName: link.name, product: event.Product?.product_name || 'VIP', rank: productName.includes('supervip') ? 'supervip' : 'vip', duration: '30d', deliveryStatus: 'pending', createdAt: Date.now() };
    } else {
      orders[orderId] = { id: orderId, email, product: event.Product?.product_name || 'VIP', deliveryStatus: 'account_unmatched', createdAt: Date.now() };
    }
  } else {
    orders[orderId] = { id: orderId, email, product: event.Product?.product_name || '', event: eventType, deliveryStatus: 'not_applicable', createdAt: Date.now() };
  }
  writeData('orders.json', orders);
  res.status(200).json({ ok: true });
});

/* SUPORTE: chamados, busca de jogadores e emissão de código após conferência manual da Kiwify */
app.post('/api/support/tickets', authLimiter, (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Entre com Google para abrir um chamado.' });
  const orderId = String(req.body?.orderId || '').trim().slice(0, 100);
  const issue = String(req.body?.issue || '').trim().slice(0, 2000);
  if (orderId.length < 4 || issue.length < 8) return res.status(400).json({ error: 'Informe o ID do pedido e explique o problema.' });
  const tickets = readData('tickets.json', {});
  const id = crypto.randomUUID();
  tickets[id] = { id, orderId, issue, email: String(req.session.user.email || '').toLowerCase(), customerName: String(req.session.user.name || '').slice(0,100), status: 'open', createdAt: Date.now() };
  writeData('tickets.json', tickets);
  res.status(201).json({ ok: true, ticketId: id, message: 'Chamado enviado. Guarde o número do protocolo.' });
});
app.get('/api/support/players', requireSupport, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 20).toLowerCase();
  const players = Object.values(readData('players.json', {}))
    .filter(p => !q || p.name.toLowerCase().includes(q))
    .sort((a,b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 40)
    .map(p => ({ uuid: p.uuid, name: p.name, lastSeen: p.lastSeen, avatar: 'https://mc-heads.net/avatar/' + encodeURIComponent(p.uuid) + '/64' }));
  res.json({ players });
});
app.get('/api/support/orders', requireSupport, (_req, res) => {
  const orders = Object.values(readData('orders.json', {})).sort((a,b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0,100);
  res.json({ orders });
});
app.get('/api/support/tickets', requireSupport, (_req, res) => {
  const tickets = Object.values(readData('tickets.json', {})).sort((a,b) => b.createdAt - a.createdAt).slice(0,100);
  res.json({ tickets });
});
app.post('/api/support/issue-code', authLimiter, requireSupport, (req, res) => {
  const orderId = String(req.body?.orderId || '').trim().slice(0,100);
  const email = String(req.body?.buyerEmail || '').trim().toLowerCase().slice(0,200);
  const uuid = String(req.body?.uuid || '');
  const rank = String(req.body?.rank || 'vip').toLowerCase();
  const verified = req.body?.paymentVerified === true;
  if (!verified) return res.status(400).json({ error: 'Marque pagamento verificado somente depois de conferir o pedido na Kiwify.' });
  if (orderId.length < 4 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9a-f-]{32,36}$/i.test(uuid) || !['vip','supervip'].includes(rank))
    return res.status(400).json({ error: 'Pedido, e-mail, jogador ou plano inválido.' });
  const player = readData('players.json', {})[uuid];
  if (!player) return res.status(404).json({ error: 'Esse UUID ainda não consta no registro do CirilandCore. Peça ao jogador para entrar no servidor.' });
  const orders = readData('orders.json', {});
  if (orders[orderId] && ['pending','delivered'].includes(orders[orderId].deliveryStatus))
    return res.status(409).json({ error: 'Esse pedido já possui entrega criada. Não emita outro código inicial.' });
  const challenges = readData('challenges.json', {});
  let code;
  do { code = String(crypto.randomInt(100000, 1000000)); } while (challenges[code]);
  challenges[code] = { supportIssued: true, email, uuid, name: player.name, orderId, rank, duration: '30d', expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 };
  writeData('challenges.json', challenges);
  orders[orderId] = { id: orderId, email, uuid, playerName: player.name, product: rank === 'supervip' ? 'SuperVIP Mensal' : 'VIP Mensal', rank, duration: '30d', paymentVerified: true, deliveryStatus: 'awaiting_link', createdAt: Date.now() };
  writeData('orders.json', orders);
  const audit = readData('support-audit.json', []);
  audit.push({ action: 'issue-link-code', orderId, email, uuid, playerName: player.name, rank, staff: SUPPORT_ADMIN_EMAIL, at: Date.now() });
  writeData('support-audit.json', audit);
  res.status(201).json({ ok: true, code, playerName: player.name, expiresInHours: 168, instruction: 'Envie o código ao comprador. Ele deve entrar no servidor com este jogador e usar /vincular ' + code });
});

app.get('/auth/google', authLimiter, (req, res) => {
  if (!googleConfigured()) return res.status(503).send(configPage('Google'));
  const state = randomToken();
  const nonce = randomToken();
  req.session.oauthState = state;
  req.session.oauthNonce = nonce;
  const url = google.generateAuthUrl({
    access_type: 'online',
    prompt: 'select_account',
    scope: ['openid', 'email', 'profile'],
    state,
    nonce
  });
  req.session.save(err => {
    if (err) return res.status(500).send('Não foi possível iniciar sua sessão. Tente novamente.');
    res.redirect(url);
  });
});

app.get('/auth/google/callback', authLimiter, async (req, res) => {
  const expectedState = req.session.oauthState;
  const expectedNonce = req.session.oauthNonce;
  delete req.session.oauthState;
  delete req.session.oauthNonce;
  if (!safeEqual(req.query.state, expectedState) || typeof req.query.code !== 'string') {
    return res.status(400).send('Solicitação de login Google inválida ou expirada. Volte à loja e tente novamente.');
  }
  if (!googleConfigured()) return res.status(503).send(configPage('Google'));
  try {
    const { tokens } = await google.getToken({ code: req.query.code, redirect_uri: GOOGLE_CALLBACK_URL });
    if (!tokens.id_token) throw new Error('Google did not return an ID token');
    const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: GOOGLE_CLIENT_ID });
    const claims = ticket.getPayload();
    if (!claims?.sub || !claims.nonce || !safeEqual(claims.nonce, expectedNonce) || !claims.email_verified) {
      return res.status(401).send('Não foi possível validar sua conta Google. Tente novamente.');
    }
    completeLogin(req, res, {
      provider: 'Google',
      id: String(claims.sub),
      name: String(claims.name || claims.email || 'Aventureiro').slice(0, 100),
      email: String(claims.email || '').slice(0, 200),
      minecraftGamertag: null,
      gamertagVerified: false
    });
  } catch (error) {
    console.error('Google authentication failed:', error.message);
    res.status(401).send('O login Google não foi concluído. Volte à loja e tente novamente.');
  }
});

app.get('/auth/ely', authLimiter, (req, res) => {
  if (!elyConfigured()) return res.status(503).send(configPage('Ely.by'));
  const state = randomToken();
  req.session.elyOAuthState = state;
  const params = new URLSearchParams({
    client_id: ELY_CLIENT_ID,
    redirect_uri: ELY_CALLBACK_URL,
    response_type: 'code',
    scope: 'account_info account_email',
    state,
    prompt: 'select_account'
  });
  req.session.save(err => {
    if (err) return res.status(500).send('Não foi possível iniciar sua sessão. Tente novamente.');
    res.redirect('https://account.ely.by/oauth2/v1?' + params.toString());
  });
});

app.get('/auth/ely/callback', authLimiter, async (req, res) => {
  const expectedState = req.session.elyOAuthState;
  delete req.session.elyOAuthState;
  if (req.query.error) return res.status(401).send('O login Ely.by foi cancelado ou recusado. Volte à loja e tente novamente.');
  if (!safeEqual(req.query.state, expectedState) || typeof req.query.code !== 'string') {
    return res.status(400).send('Solicitação de login Ely.by inválida ou expirada. Volte à loja e tente novamente.');
  }
  if (!elyConfigured()) return res.status(503).send(configPage('Ely.by'));
  try {
    const tokenResponse = await fetch('https://account.ely.by/api/oauth2/v1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      body: new URLSearchParams({
        client_id: ELY_CLIENT_ID,
        client_secret: ELY_CLIENT_SECRET,
        redirect_uri: ELY_CALLBACK_URL,
        grant_type: 'authorization_code',
        code: req.query.code
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.access_token) throw new Error(tokens.error_description || 'Ely.by token exchange failed');
    const infoResponse = await fetch('https://account.ely.by/api/account/v1/info', {
      headers: { 'Authorization': 'Bearer ' + tokens.access_token, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    const account = await infoResponse.json();
    if (!infoResponse.ok || !account.id || !account.username || !account.uuid) throw new Error('Ely.by account information could not be verified');
    completeLogin(req, res, {
      provider: 'Ely.by',
      id: String(account.id),
      uuid: String(account.uuid),
      name: String(account.username).slice(0, 100),
      email: String(account.email || '').slice(0, 200),
      minecraftGamertag: String(account.username).slice(0, 16),
      gamertagVerified: true
    });
  } catch (error) {
    console.error('Ely.by authentication failed:', error.message);
    res.status(401).send('Não foi possível validar sua conta Ely.by. Volte à loja e tente novamente.');
  }
});

app.post('/api/profile', authLimiter, (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Entre com Google ou Ely.by primeiro.' });
  const gamertag = typeof req.body?.minecraftGamertag === 'string' ? req.body.minecraftGamertag.trim() : '';
  if (gamertag.length < 3 || gamertag.length > 16 || !/^[A-Za-z0-9_ ]+$/.test(gamertag)) {
    return res.status(400).json({ error: 'Digite um gamertag Minecraft válido (3 a 16 caracteres; letras, números, espaços ou _).' });
  }
  if (req.session.user.provider === 'Ely.by' && gamertag.toLowerCase() !== String(req.session.user.name).toLowerCase()) {
    return res.status(400).json({ error: 'O nome precisa corresponder ao perfil autenticado pela Ely.by.' });
  }
  req.session.user.minecraftGamertag = gamertag;
  if (req.session.user.provider !== 'Ely.by') req.session.user.gamertagVerified = false;
  req.session.save(err => {
    if (err) return res.status(500).json({ error: 'Não foi possível salvar seu cadastro. Tente novamente.' });
    res.json({ ok: true, user: req.session.user });
  });
});

app.post('/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('tw_smp_session', { httpOnly: true, sameSite: 'lax', secure: isProduction });
    res.json({ ok: true });
  });
});

function configPage(provider) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Login em configuração</title><body style="margin:0;background:#17120f;color:#f5ead5;font:22px monospace;display:grid;min-height:100vh;place-items:center;text-align:center"><main style="max-width:600px;padding:28px"><h1 style="color:#ffe3a0">LOGIN ${provider.toUpperCase()} EM CONFIGURAÇÃO</h1><p>O servidor ainda precisa das credenciais privadas de ${provider} nas variáveis do Railway.</p><a style="color:#ffe3a0" href="/">Voltar para a loja</a></main></body></html>`;
}
app.use(express.static(__dirname, { index: 'index.html', extensions: ['html'] }));
app.use((req, res) => res.status(404).send('Página não encontrada.'));
app.listen(PORT, '0.0.0.0', () => console.log('The World SMP auth server listening on port ' + PORT));
