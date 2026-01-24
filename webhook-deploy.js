#!/usr/bin/env node

/**
 * GitHub Webhook Receiver para Auto-Deploy
 *
 * Recebe webhooks do GitHub quando há push na branch main
 * e automaticamente atualiza o código no servidor.
 */

const http = require('http');
const crypto = require('crypto');
const { execSync } = require('child_process');
const fs = require('fs');

// ============================================
// CONFIGURAÇÃO
// ============================================

const CONFIG = {
  port: process.env.WEBHOOK_PORT || 3009,
  secret: process.env.WEBHOOK_SECRET || '',
  repoPath: '/root/wa_contact_extractor',
  targetBranch: 'main',
  logFile: '/root/wa_contact_extractor/webhook-deploy.log',
  serviceName: 'wa-contact-extractor'
};

// ============================================
// FUNÇÕES AUXILIARES
// ============================================

function log(message, level = 'INFO') {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] [${level}] ${message}\n`;

  // Console
  console.log(logMessage.trim());

  // Arquivo
  try {
    fs.appendFileSync(CONFIG.logFile, logMessage);
  } catch (err) {
    console.error('Erro ao escrever log:', err.message);
  }
}

function verifySignature(payload, signature) {
  if (!CONFIG.secret) {
    log('AVISO: WEBHOOK_SECRET não configurado - validação desabilitada', 'WARN');
    return true;
  }

  if (!signature) {
    log('Signature não fornecida no header', 'ERROR');
    return false;
  }

  const hmac = crypto.createHmac('sha256', CONFIG.secret);
  const digest = 'sha256=' + hmac.update(payload).digest('hex');

  const isValid = crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(digest)
  );

  if (!isValid) {
    log('Signature inválida', 'ERROR');
  }

  return isValid;
}

function executeCommand(command, description) {
  log(`Executando: ${description}`);
  try {
    const output = execSync(command, {
      cwd: CONFIG.repoPath,
      encoding: 'utf8',
      stdio: 'pipe'
    });
    log(`✓ ${description} - Sucesso`);
    return { success: true, output };
  } catch (error) {
    log(`✗ ${description} - Erro: ${error.message}`, 'ERROR');
    return { success: false, error: error.message };
  }
}

function deployUpdate() {
  log('===== INICIANDO DEPLOY =====');

  const steps = [
    {
      command: 'git fetch origin',
      description: 'Fetch do repositório remoto'
    },
    {
      command: 'git reset --hard origin/main',
      description: 'Reset para origin/main'
    },
    {
      command: 'git clean -fd',
      description: 'Limpeza de arquivos não rastreados'
    },
    {
      command: 'npm install --production',
      description: 'Instalação de dependências'
    },
    {
      command: `systemctl restart ${CONFIG.serviceName}`,
      description: `Restart do serviço ${CONFIG.serviceName}`
    },
    {
      command: `systemctl is-active ${CONFIG.serviceName}`,
      description: 'Verificação do status do serviço'
    }
  ];

  const results = [];

  for (const step of steps) {
    const result = executeCommand(step.command, step.description);
    results.push({ ...step, ...result });

    if (!result.success) {
      log('Deploy FALHOU - interrompido', 'ERROR');
      return { success: false, steps: results };
    }
  }

  log('===== DEPLOY CONCLUÍDO COM SUCESSO =====');
  return { success: true, steps: results };
}

// ============================================
// SERVIDOR HTTP
// ============================================

const server = http.createServer((req, res) => {
  // Health check
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      service: 'wa-contact-extractor-webhook',
      uptime: process.uptime()
    }));
    return;
  }

  // Webhook endpoint
  if (req.method === 'POST' && req.url === '/webhook') {
    let body = '';

    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', () => {
      try {
        const signature = req.headers['x-hub-signature-256'];
        const event = req.headers['x-github-event'];

        log(`Webhook recebido - Evento: ${event}`);

        // Verificar signature
        if (!verifySignature(body, signature)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid signature' }));
          return;
        }

        // Parse payload
        const payload = JSON.parse(body);

        // Verificar se é evento push
        if (event !== 'push') {
          log(`Evento ignorado: ${event}`, 'INFO');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Event ignored', event }));
          return;
        }

        // Verificar se é na branch main
        const branch = payload.ref?.replace('refs/heads/', '');
        if (branch !== CONFIG.targetBranch) {
          log(`Branch ignorada: ${branch}`, 'INFO');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Branch ignored', branch }));
          return;
        }

        log(`Push detectado na branch ${branch} por ${payload.pusher?.name}`);
        log(`Commits: ${payload.commits?.length || 0}`);

        // Executar deploy
        const deployResult = deployUpdate();

        res.writeHead(deployResult.success ? 200 : 500, {
          'Content-Type': 'application/json'
        });
        res.end(JSON.stringify({
          success: deployResult.success,
          message: deployResult.success ? 'Deploy completed' : 'Deploy failed',
          timestamp: new Date().toISOString(),
          steps: deployResult.steps.map(s => ({
            description: s.description,
            success: s.success
          }))
        }));

      } catch (error) {
        log(`Erro ao processar webhook: ${error.message}`, 'ERROR');
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      }
    });

    return;
  }

  // 404 para outras rotas
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

// ============================================
// INICIALIZAÇÃO
// ============================================

server.listen(CONFIG.port, '127.0.0.1', () => {
  log(`===== WA CONTACT EXTRACTOR WEBHOOK DEPLOY =====`);
  log(`Servidor rodando em http://127.0.0.1:${CONFIG.port}`);
  log(`Repositório: ${CONFIG.repoPath}`);
  log(`Branch alvo: ${CONFIG.targetBranch}`);
  log(`Secret configurado: ${CONFIG.secret ? 'Sim' : 'Não (INSEGURO!)'}`);
  log(`Log file: ${CONFIG.logFile}`);
  log(`================================================`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  log('SIGTERM recebido - encerrando servidor');
  server.close(() => {
    log('Servidor encerrado');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  log('SIGINT recebido - encerrando servidor');
  server.close(() => {
    log('Servidor encerrado');
    process.exit(0);
  });
});
