# Guia Rápido de Publicação na Apify Store (PT-BR)

Este pacote já contém toda a estrutura pronta do **Actor #1 (`goodfirms-b2b-agency-scraper`)** para você subir no GitHub e publicar na Apify Store em menos de 15 minutos.

## 1. Subir no GitHub
1. Descompacte o arquivo `goodfirms-b2b-agency-scraper.zip`.
2. Crie um repositório novo no seu GitHub chamado `goodfirms-b2b-agency-scraper` (pode ser **Private** ou **Public**).
3. Envie todos os arquivos (inclusive a pasta `.actor/` e `src/`) para a branch `main`.

## 2. Conectar na Apify Console
1. Acesse `console.apify.com` e clique em **Actors -> Create new**.
2. Em **Source**, escolha **Git repository** e cole a URL do seu repositório do GitHub (conecte sua conta GitHub se for privado).
3. Clique em **Build** (leva cerca de 1 a 2 minutos, pois não usa navegador pesado).

## 3. Rodar o primeiro teste (validação real)
1. Após o build ficar verde (`Succeeded`), abra a aba **Input**.
2. Deixe `maxItems: 15` e `maxPages: 2` e clique em **Start**.
3. Verifique a aba **Output -> B2B Agency Leads Overview**:
   - Se os campos (`companyName`, `rating`, `hourlyRate`, `location`, `websiteUrl`) vierem preenchidos, está pronto para monetizar!
   - Se aparecer bloqueio Cloudflare no log, troque o `proxyConfiguration` no teste para **Residential** e rode de novo; ou me mande o log aqui no chat que eu ajusto em 1 minuto.

## 4. Ativar Monetização Pay-Per-Event (PPE)
1. Antes de monetizar, confirme seus dados de recebimento em **Settings -> Billing & Payouts** (Pessoa Física + **Wise** ou **PayPal**, mínimo US$ 20).
2. No seu Actor, abra **Publication -> Monetization**:
   - Escolha **Pay-Per-Event (PPE)**.
   - Mantenha `apify-actor-start` em **US$ 0.00005** (a Apify cobre os primeiros 5 segundos de computação).
   - Em `apify-default-dataset-item`, defina **US$ 0.003** (= US$ 3,00 por 1.000 agências B2B).
3. Marque o Actor como **Public** na Apify Store, selecione as categorias **Lead generation** e **Business** (e marque compatibilidade **MCP**).

## 5. Manutenção pós-21 de janeiro
- Ative um **Schedule** semanal de teste com `maxItems: 5` (custa frações de centavo) com alerta por e-mail se falhar. Se um dia o GoodFirms mudar o HTML, você só cola o erro aqui que eu atualizo o `src/main.js`.
