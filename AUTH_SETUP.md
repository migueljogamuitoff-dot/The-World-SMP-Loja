# The World SMP — configuração de login

## O que foi preparado

- Backend Node.js/Express para hospedar a loja e as rotas de autenticação.
- Login OAuth no servidor para Microsoft e Ely.by.
- Sessão em cookie HttpOnly, SameSite=Lax e Secure em produção.
- Verificação de state contra CSRF, limitação de tentativas e cabeçalhos de segurança.
- O site não recebe nem armazena a senha do jogador ou os tokens OAuth.
- O login Microsoft confirma uma conta Microsoft; **não comprova propriedade de Minecraft**.
- O login Ely.by confirma uma conta Ely.by; **não é um login Microsoft/Mojang**.

## Deploy no Railway

1. Conecte o repositório `migueljogamuitoff-dot/The-World-SMP-Loja` a um serviço Railway.
2. O comando de início é `npm start`; o Railway fornece a variável `PORT`.
3. Gere um domínio público HTTPS para o serviço.
4. Cadastre as variáveis abaixo no painel Railway (não no GitHub):
   - `APP_URL`: domínio público HTTPS, sem barra no final.
   - `SESSION_SECRET`: string aleatória com pelo menos 32 caracteres.
   - `MICROSOFT_CLIENT_ID` e `MICROSOFT_CLIENT_SECRET`.
   - `ELYBY_CLIENT_ID` e `ELYBY_CLIENT_SECRET`.
   - `MICROSOFT_TENANT_ID=common`.
   - `NODE_ENV=production`.
5. Faça o redeploy depois de preencher as variáveis.

## URLs de retorno OAuth

Substitua o domínio pelo domínio HTTPS efetivamente gerado no Railway e cadastre exatamente:

- Microsoft: `https://SEU-DOMINIO/auth/microsoft/callback`
- Ely.by: `https://SEU-DOMINIO/auth/elyby/callback`

O mesmo endereço deve ser usado no `APP_URL`.

## Microsoft

Crie um App Registration no Microsoft Entra admin center / Azure portal. Configure a plataforma Web e o redirect URI acima. Gere um client secret e guarde o valor diretamente nas variáveis do Railway. Não cole o secret em chats, no GitHub ou no código.

O fluxo usa MSAL Node e solicita somente `openid profile email`. O login Microsoft sozinho não confirma que a conta possui Minecraft Java/Bedrock. Para validar propriedade do jogo e vincular benefícios do servidor, será necessário implementar separadamente o fluxo Xbox Live/XSTS/Minecraft Services, com consentimento e escopos adequados.

## Ely.by

Crie uma aplicação OAuth no painel de desenvolvedor Ely.by. Configure o redirect URI acima e a permissão `account_info`. Guarde Client ID e Client Secret nas variáveis do Railway. A integração consulta o perfil em `https://account.ely.by/api/account/v1/info`.

## Testes

- Saúde do serviço: `GET /health`
- Sessão atual: `GET /api/me`
- Início Microsoft: `GET /auth/microsoft`
- Início Ely.by: `GET /auth/elyby`
- Sair: `POST /auth/logout`

O serviço não deve ser considerado pronto para vendas/entrega automática de ranks até que o domínio, as credenciais, os callbacks e a identidade Minecraft sejam configurados e testados. O armazenamento de sessão padrão do Express é em memória; antes de escalar para múltiplas réplicas, configure um armazenamento de sessão persistente compatível.
