# WhatsApp Contact Extractor

Aplicação simples para conectar-se ao WhatsApp via QR Code e extrair a lista de contatos, exportando-os para uma planilha Excel (XLSX).

## 📋 Descrição

Esta aplicação permite:
- Conectar-se ao WhatsApp Web via QR Code
- Extrair todos os contatos da conta conectada
- Visualizar os contatos em uma tabela
- Exportar os contatos para um arquivo de planilha (XLSX)

## 🏗️ Arquitetura

### Backend
- **Node.js** com **Express**: Servidor web
- **Socket.io**: Comunicação em tempo real
- **whatsapp-web.js**: Integração com WhatsApp Web
- **qrcode**: Geração de QR Code
- **xlsx**: Geração de planilhas Excel

### Frontend
- **HTML5**: Estrutura da página
- **CSS3**: Estilização básica
- **JavaScript Vanilla**: Lógica da interface
- **Socket.io Client**: Comunicação em tempo real

## 📁 Estrutura de Pastas

```
wa_contact_extractor/
├── package.json          # Dependências e scripts
├── server.js             # Servidor backend
├── public/               # Arquivos estáticos
│   ├── index.html       # Interface do usuário
│   ├── style.css        # Estilos
│   └── app.js           # Lógica do frontend
└── README.md            # Documentação
```

## 🚀 Instalação e Uso

### Pré-requisitos
- Node.js (versão 14 ou superior)
- npm ou yarn

### Passo 1: Instalar Dependências

```bash
npm install
```

### Passo 2: Iniciar a Aplicação

```bash
npm start
```

Ou para desenvolvimento com auto-reload:

```bash
npm run dev
```

### Passo 3: Acessar a Aplicação

Abra seu navegador e acesse:
```
http://localhost:3000
```

## 📱 Como Usar

1. **Conectar ao WhatsApp**
   - Clique no botão "Conectar ao WhatsApp"
   - Um QR Code será exibido na tela
   - Abra o WhatsApp no seu celular
   - Vá em Menu (⋮) > Aparelhos conectados > Conectar um aparelho
   - Escaneie o QR Code exibido na tela

2. **Extrair Contatos**
   - Após a conexão ser estabelecida, clique em "Extrair Contatos"
   - Aguarde enquanto os contatos são carregados
   - Os contatos serão exibidos em uma tabela

3. **Exportar para Planilha**
   - Clique em "Exportar para Planilha (XLSX)"
   - O arquivo será gerado e baixado automaticamente
   - O arquivo contém: Nome, Número, Grupo (Sim/Não), Negócio (Sim/Não)

4. **Desconectar**
   - Clique em "Desconectar" quando terminar
   - Isso encerrará a sessão do WhatsApp Web

## 🔧 Tecnologias Utilizadas

| Tecnologia | Versão | Propósito |
|------------|--------|-----------|
| Node.js | - | Ambiente de execução |
| Express | ^4.18.2 | Framework web |
| Socket.io | ^4.6.1 | Comunicação em tempo real |
| whatsapp-web.js | ^1.23.0 | API do WhatsApp Web |
| qrcode | ^1.5.3 | Geração de QR Code |
| xlsx | ^0.18.5 | Geração de planilhas |

## 📊 Endpoints da API

### POST `/api/connect`
Inicia a conexão com o WhatsApp Web

### GET `/api/contacts`
Retorna a lista de contatos (requer conexão ativa)

### POST `/api/export`
Gera e retorna um arquivo XLSX com os contatos

### GET `/api/download/:filename`
Faz download do arquivo gerado

### POST `/api/disconnect`
Desconecta a sessão do WhatsApp Web

## ⚠️ Limitações e Observações

- A aplicação usa `LocalAuth` para manter a sessão, então você não precisará escanear o QR Code toda vez
- A primeira conexão pode levar alguns segundos
- É necessário manter a aplicação rodando durante o uso
- O WhatsApp Web tem limitações de taxa, use com moderação
- Apenas contatos salvos na agenda são extraídos (não inclui contatos de grupos que não estão na agenda)

## 🔒 Segurança

- A aplicação roda localmente na sua máquina
- Nenhum dado é enviado para servidores externos
- A sessão do WhatsApp é armazenada localmente na pasta `.wwebjs_auth`
- Mantenha esta pasta segura e não compartilhe

## 🛠️ Troubleshooting

### Erro ao conectar
- Certifique-se de que não há outra instância do WhatsApp Web aberta
- Tente deletar a pasta `.wwebjs_auth` e conectar novamente

### QR Code não aparece
- Verifique se o servidor está rodando corretamente
- Verifique o console do navegador e do servidor para erros

### Contatos não são extraídos
- Certifique-se de que a conexão foi estabelecida com sucesso
- Aguarde alguns segundos após a conexão antes de extrair

## 📝 Licença

MIT

## 👨‍💻 Desenvolvimento

Esta é uma aplicação minimalista focada em funcionalidade básica. Não inclui:
- Sistema de autenticação de usuários
- Banco de dados
- Dashboards complexos
- Estilização avançada
- Automações de envio de mensagens

O código foi mantido simples e direto para facilitar compreensão e manutenção.
