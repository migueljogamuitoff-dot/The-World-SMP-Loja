# The World SMP — configuração de login Google e Ely.by

## Variáveis privadas no Railway

Configure no serviço `the-world-smp-auth`:

- `APP_URL=https://the-world-smp-auth-production.up.railway.app`
- `SESSION_SECRET`: chave aleatória com pelo menos 32 caracteres.
- `NODE_ENV=production`

### Google

- `GOOGLE_CLIENT_ID`: ID do cliente OAuth criado no Google Cloud.
- `GOOGLE_CLIENT_SECRET`: segredo do cliente OAuth. Nunca coloque no GitHub ou em chats.
- `GOOGLE_CALLBACK_URL=https://the-world-smp-auth-production.up.railway.app/auth/google/callback`

No Google Cloud Console, o tipo de cliente deve ser **Aplicativo da Web** e o URI de redirecionamento autorizado deve ser exatamente o endereço acima.

### Ely.by

1. Acesse [Ely.by para desenvolvedores](https://account.ely.by/dev) e entre na sua conta Ely.by.
2. Crie uma aplicação do tipo **Website**.
3. No campo Redirect URI, cadastre exatamente:
   `https://the-world-smp-auth-production.up.railway.app/auth/ely/callback`
4. Copie o Client ID e o Client Secret que a Ely.by fornecer.
5. Cadastre no Railway:
   - `ELY_CLIENT_ID` = Client ID da aplicação Ely.by.
   - `ELY_CLIENT_SECRET` = Client Secret da aplicação Ely.by.
   - `ELY_CALLBACK_URL=https://the-world-smp-auth-production.up.railway.app/auth/ely/callback`

Nunca compartilhe o Client Secret no chat nem no GitHub. O login solicita `account_info account_email`, usa state contra CSRF, troca o código no servidor e consulta o endpoint oficial de informações da conta Ely.by. O nome e UUID retornados pela Ely.by são usados no cadastro.

## Cadastro Minecraft

O login Ely.by autentica a conta Ely.by e obtém o nome/UUID do perfil retornado pelo serviço. O login Google autentica somente a conta Google; nesse caso o jogador ainda precisa informar seu gamertag e a propriedade precisa ser verificada separadamente. Antes de ativar vendas, confirme que a identidade usada corresponde ao sistema de autenticação do servidor Minecraft.

## Estado de produção — atenção

O servidor ainda usa o armazenamento de sessão padrão em memória do Express. As sessões podem desaparecer quando o serviço reiniciar ou for implantado novamente. Antes de abrir a loja ao público, configure um armazenamento persistente de sessão e uma base de dados durável para usuários, gamertags, pedidos e entregas.

Também faltam integração com webhook Kiwify, verificação de pagamento e integração autorizada com o servidor Minecraft. Os checkouts permanecem desativados. Não prometa entrega automática nem considere a loja pronta para vendas até concluir e testar essas etapas.

## Endpoints

- `GET /health` — saúde do serviço.
- `GET /api/me` — estado da sessão.
- `GET /auth/google` e `GET /auth/google/callback` — login Google.
- `GET /auth/ely` e `GET /auth/ely/callback` — login Ely.by.
- `POST /api/profile` — cadastro do gamertag.
- `POST /auth/logout` — sair.
