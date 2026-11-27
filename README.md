# PromoFlash

MVP de ofertas afiliadas com Node.js 22.13+, Express e SQLite persistente.

## Iniciar
1. npm install
2. Copie .env.example para .env e configure ADMIN_TOKEN forte.
3. npm start
4. GET /health

A coleta Shopee usa GraphQL assinado e offerLink da conta afiliada. Confirme os campos e acesso na documentação da sua conta. Mercado Livre e TikTok Shop aceitam cadastro manual de ofertas com links oficiais; não há coleta automática dessas plataformas ainda.

## Administração
Use Authorization: Bearer SEU_ADMIN_TOKEN.
- GET /admin/offers
- POST /admin/offers com JSON: {"platform":"mercadolivre","id":"123","title":"Produto","price":99.90,"discount":30,"link":"https://SEU-LINK-AFILIADO"}
- POST /admin/collect
- PUT /admin/subscribers/5511999999999 com {"active":true,"consentConfirmed":true} somente após consentimento registrado; para cancelar, {"active":false}.
- GET /admin/stats

## WhatsApp
Configure credenciais Cloud API, versão Graph autorizada e template de marketing aprovado com cinco parâmetros de texto nesta ordem: título, preço, desconto, marketplace, link. Inclua texto fixo de publicidade afiliada, validade do preço e instrução de descadastro no template; processe pedidos de descadastro imediatamente pelo endpoint administrativo. Não envia a grupos comuns. DRY_RUN=true por padrão; mude para false somente após testar e obter consentimento. A cada 20 minutos envia no máximo uma oferta recente por inscrito; tentativas incertas ficam para revisão manual. Não representa confirmação de entrega nem de comissão.

## Limitações
Integrações reais não testadas sem credenciais; não há dashboard visual, webhook, relatórios de vendas nem histórico de preços nesta primeira versão. Use volume persistente para data/ e uma instância única. Não publique credenciais. Para ofertas manuais, valide preço, estoque e link antes de cadastrar; expiram em 30 minutos.
