# The World SMP — configuração de login Google

## Variáveis privadas no Railway

Configure no serviço `the-world-smp-auth`:

- `APP_URL=https://the-world-smp-auth-production.up.railway.app`
- `GOOGLE_CLIENT_ID`: ID do cliente OAuth criado no Google Cloud.
- `GOOGLE_CLIENT_SECRET`: chave secreta do cliente OAuth. Nunca coloque no GitHub ou em chats.
- `GOOGLE_CALLBACK_URL=https://the-world-smp-auth-production.up.railway.app/auth/google/callback`
- `SESSION_SECRET`: chave aleatória com pelo menos 32 caracteres.
- `NODE_ENV=production`

No Google Cloud Console, o tipo de cliente deve ser **Aplicativo da Web** e o URI de redirecionamento autorizado deve ser exatamente:

`https://the-world-smp-auth-production.up.railway.app/auth/google/callback`

O fluxo solicita somente `openid email profile`, verifica state e nonce e valida o token de identidade recebido do Google.

## Cadastro Minecraft

Depois do login Google, a loja exige o gamertag Minecraft e o associa à sessão autenticada. **O texto digitado não prova propriedade da conta Minecraft.** A verificação de propriedade e o armazenamento durável do perfil ainda precisam ser implementados antes de vender ou entregar VIP automaticamente.

## Estado de produção — atenção

O servidor ainda usa o armazenamento de sessão padrão em memória do Express. As sessões podem desaparecer quando o serviço reiniciar ou for implantado novamente. Antes de abrir a loja ao público, configure um armazenamento persistente de sessão e uma base de dados durável para usuários, gamertags, pedidos e entregas.

Também faltam a verificação real de propriedade da conta Minecraft, integração com webhook Kiwify e integração autorizada com o servidor Minecraft. Os checkouts permanecem desativados. Não prometa entrega automática nem considere a loja pronta para vendas até concluir e testar essas etapas.

## Endpoints

- `GET /health` — saúde do serviço.
- `GET /api/me` — estado da sessão.
- `GET /auth/google` — início do login Google.
- `GET /auth/google/callback` — retorno OAuth Google.
- `POST /api/profile` — cadastro do gamertag após login.
- `POST /auth/logout` — sair.
