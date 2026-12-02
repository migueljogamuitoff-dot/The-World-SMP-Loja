import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfidentialClientApplication } from '@azure/msal-node';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && (!APP_URL.startsWith('https://') || SESSION_SECRET.length < 32)) {
  console.error('Production requires an HTTPS APP_URL and SESSION_SECRET with at least 32 characters.');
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
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const randomState = () => crypto.randomBytes(32).toString('hex');
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
};
const callback = (provider) => {
  if (!APP_URL) throw new Error('APP_URL is not configured');
  return `${APP_URL}/auth/${provider}/callback`;
};
const config = {
  microsoft: () => ({
    clientId: process.env.MICROSOFT_CLIENT_ID,
    clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
    tenant: process.env.MICROSOFT_TENANT_ID || 'common'
  }),
  elyby: () => ({
    clientId: process.env.ELYBY_CLIENT_ID,
    clientSecret: process.env.ELYBY_CLIENT_SECRET
  })
};
const missing = (provider) => {
  const c = config[provider]();
  return !APP_URL || !c.clientId || !c.clientSecret || (provider === 'microsoft' && !SESSION_SECRET);
};

app.get('/health', (_req, res) => res.json({ ok: true, service: 'the-world-smp-auth' }));
app.get('/api/me', (req, res) => res.json({ authenticated: Boolean(req.session.user), user: req.session.user || null }));

app.get('/auth/:provider', authLimiter, async (req, res) => {
  const provider = req.params.provider;
  if (!['microsoft', 'elyby'].includes(provider)) return res.sendStatus(404);
  if (missing(provider)) return res.status(503).send(configPage(provider));
  const state = randomState();
  req.session.oauthState = state;
  req.session.oauthProvider = provider;

  if (provider === 'microsoft') {
    try {
      const c = config.microsoft();
      const msal = new ConfidentialClientApplication({
        auth: {
          clientId: c.clientId,
          authority: `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}`,
          clientSecret: c.clientSecret
        }
      });
      const nonce = randomState();
      req.session.oauthNonce = nonce;
      const url = await msal.getAuthCodeUrl({
        scopes: ['openid', 'profile', 'email'],
        redirectUri: callback('microsoft'),
        state,
        nonce,
        prompt: 'select_account'
      });
      return res.redirect(url);
    } catch (error) {
      console.error('Microsoft authorization setup failed:', error.message);
      return res.status(500).send('Não foi possível iniciar o login Microsoft. Confira a configuração do provedor.');
    }
  }

  const params = new URLSearchParams({
    client_id: config.elyby().clientId,
    redirect_uri: callback('elyby'),
    response_type: 'code',
    scope: 'account_info',
    state
  });
  return res.redirect(`https://account.ely.by/oauth2/v1?${params.toString()}`);
});

app.get('/auth/:provider/callback', authLimiter, async (req, res) => {
  const provider = req.params.provider;
  if (!['microsoft', 'elyby'].includes(provider)) return res.sendStatus(404);
  const expectedState = req.session.oauthState;
  const expectedProvider = req.session.oauthProvider;
  delete req.session.oauthState;
  delete req.session.oauthProvider;
  if (!safeEqual(req.query.state, expectedState) || expectedProvider !== provider || typeof req.query.code !== 'string') {
    return res.status(400).send('Solicitação de login inválida ou expirada. Volte à loja e tente novamente.');
  }

  try {
    let user;
    if (provider === 'microsoft') {
      const c = config.microsoft();
      if (missing(provider)) return res.status(503).send(configPage(provider));
      const msal = new ConfidentialClientApplication({
        auth: {
          clientId: c.clientId,
          authority: `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}`,
          clientSecret: c.clientSecret
        }
      });
      const result = await msal.acquireTokenByCode({
        code: req.query.code,
        nonce: req.session.oauthNonce,
        scopes: ['openid', 'profile', 'email'],
        redirectUri: callback('microsoft')
      });
      const claims = result.idTokenClaims || {};
      if (!claims.oid || !claims.tid || !claims.nonce || !safeEqual(claims.nonce, req.session.oauthNonce)) {
        delete req.session.oauthNonce;
        return res.status(401).send('Não foi possível validar a identidade Microsoft. Tente novamente.');
      }
      delete req.session.oauthNonce;
      user = {
        provider: 'Microsoft',
        id: String(claims.oid),
        name: String(claims.name || claims.preferred_username || 'Jogador Microsoft').slice(0, 100),
        username: String(claims.preferred_username || claims.email || '').slice(0, 150)
      };
    } else {
      const c = config.elyby();
      if (missing(provider)) return res.status(503).send(configPage(provider));
      const tokenResponse = await fetch('https://account.ely.by/api/oauth2/v1/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: c.clientId,
          client_secret: c.clientSecret,
          redirect_uri: callback('elyby'),
          code: req.query.code
        })
      });
      if (!tokenResponse.ok) throw new Error('Ely.by token exchange failed');
      const token = await tokenResponse.json();
      if (!token.access_token) throw new Error('Ely.by did not return an access token');
      const profileResponse = await fetch('https://account.ely.by/api/account/v1/info', {
        headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' }
      });
      if (!profileResponse.ok) throw new Error('Ely.by profile lookup failed');
      const profile = await profileResponse.json();
      user = {
        provider: 'Ely.by',
        id: String(profile.id || profile.uuid || ''),
        name: String(profile.username || profile.name || 'Jogador Ely.by').slice(0, 100),
        username: String(profile.username || '').slice(0, 150)
      };
      if (!user.id) throw new Error('Ely.by profile did not include an account identifier');
    }
    req.session.user = user;
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('Erro ao iniciar sua sessão. Tente novamente.');
      req.session.user = user;
      req.session.save((saveError) => {
        if (saveError) return res.status(500).send('Erro ao salvar sua sessão. Tente novamente.');
        res.redirect('/');
      });
    });
  } catch (error) {
    console.error(`${provider} authentication failed:`, error.message);
    res.status(401).send('O login não foi concluído. Volte à loja e tente novamente.');
  }
});

app.post('/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('tw_smp_session', { httpOnly: true, sameSite: 'lax', secure: isProduction });
    res.json({ ok: true });
  });
});

function configPage(provider) {
  const label = provider === 'microsoft' ? 'Microsoft' : 'Ely.by';
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Login em configuração</title><body style="margin:0;background:#17120f;color:#f5ead5;font:22px monospace;display:grid;min-height:100vh;place-items:center;text-align:center"><main style="max-width:600px;padding:28px"><h1 style="color:#ffe3a0">LOGIN ${label.toUpperCase()} EM CONFIGURAÇÃO</h1><p>O servidor ainda precisa das credenciais oficiais deste provedor. Nenhuma senha sua foi solicitada ou armazenada.</p><a style="color:#ffe3a0" href="/">Voltar para a loja</a></main></body></html>`;
}

app.use(express.static(__dirname, { index: 'index.html', extensions: ['html'] }));
app.use((req, res) => res.status(404).send('Página não encontrada.'));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`The World SMP auth server listening on port ${PORT}`);
});