const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIO(server);

const PORT = process.env.PORT || 3000;

// Diretório temporário para arquivos exportados (fora da pasta pública)
const TEMP_DIR = path.join(__dirname, '.temp');
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { mode: 0o700 });
}

// Constantes para validação de número de telefone
const PHONE_NUMBER = {
  MIN_LENGTH: 10,
  MAX_LENGTH: 15
};

// Função utilitária para validar número de telefone
function isValidPhoneNumber(number) {
  return number &&
         number.length >= PHONE_NUMBER.MIN_LENGTH &&
         number.length <= PHONE_NUMBER.MAX_LENGTH &&
         /^\d+$/.test(number);
}

// Função utilitária para timeout em promises
function withTimeout(promise, ms, errorMessage = 'Operação excedeu o tempo limite') {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(errorMessage)), ms)
    )
  ]);
}

// Global error handlers
process.on('uncaughtException', (err) => {
  console.error('FATAL - Uncaught Exception:', err);

  // Tentar desconectar WhatsApp se possível
  if (whatsappClient) {
    try {
      whatsappClient.destroy();
    } catch (e) {
      // Ignorar erro na destruição
    }
  }

  // Encerrar processo com código de erro
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise);
  console.error('Reason:', reason);
  // Logar mas não encerrar para permitir investigação
});

// Servir arquivos estáticos
app.use(express.static('public'));
app.use(express.json());

let whatsappClient = null;
let isConnected = false;
let isInitializing = false;
let initializationPromise = null;

// Rota principal
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Rota para iniciar conexão (com proteção contra race condition)
app.post('/api/connect', async (req, res) => {
  // Se já está inicializando, aguardar a mesma promise
  if (initializationPromise) {
    return res.json({ success: true, message: 'Já está iniciando conexão...' });
  }

  // Se já está conectado
  if (whatsappClient && isConnected) {
    io.emit('ready');
    return res.json({ success: true, message: 'Já conectado' });
  }

  // Se existe cliente mas não está conectado, destruir (sem logout)
  if (whatsappClient) {
    try {
      await safeDisconnect('Reiniciando conexão', false); // false = não fazer logout
    } catch (error) {
      console.log('Erro ao destruir cliente anterior:', error.message);
    }
  }

  // Criar promise de inicialização para evitar race condition
  initializationPromise = new Promise((resolve) => {
    initializeClient();
    // Resolver após um tempo para liberar novas tentativas
    setTimeout(() => {
      initializationPromise = null;
      resolve();
    }, 5000);
  });

  res.json({ success: true, message: 'Iniciando conexão...' });
});

// Função auxiliar para extrair membros de grupos (otimizada para memória)
async function extractGroupMembers() {
  try {
    const chats = await whatsappClient.getChats();
    const groups = chats.filter(chat => chat.isGroup);

    // Liberar referência aos chats não-grupos
    chats.length = 0;

    console.log(`[extractGroupMembers] Encontrados ${groups.length} grupos`);

    // Limitar a 50 grupos para evitar OOM
    const maxGroups = 50;
    const groupsToProcess = groups.slice(0, maxGroups);
    if (groups.length > maxGroups) {
      console.log(`[extractGroupMembers] Limitando a ${maxGroups} grupos (de ${groups.length})`);
    }

    const groupMembersMap = new Map();

    for (let i = 0; i < groupsToProcess.length; i++) {
      const group = groupsToProcess[i];
      try {
        // Usar apenas participantes já carregados (sem chamadas extras de API)
        let participants = group.participants ||
                          (group.groupMetadata && group.groupMetadata.participants) ||
                          [];

        if (!participants || participants.length === 0) {
          continue;
        }

        console.log(`[extractGroupMembers] Grupo ${i+1}/${groupsToProcess.length} "${group.name}": ${participants.length} participantes`);

        for (const participant of participants) {
          // Extrair número de várias formas possíveis
          let number = null;
          if (participant.id) {
            if (typeof participant.id === 'object') {
              number = participant.id.user || participant.id._serialized?.split('@')[0];
            } else if (typeof participant.id === 'string') {
              number = participant.id.split('@')[0];
            }
          }

          // Filtrar apenas números válidos usando função centralizada
          if (isValidPhoneNumber(number)) {
            if (!groupMembersMap.has(number)) {
              // Usar dados já disponíveis do participante (sem chamadas extras)
              let contactName = participant.pushname || participant.name || number;

              groupMembersMap.set(number, {
                name: contactName,
                number: number,
                type: 'Grupo',
                groups: [group.name],
                isGroup: false,
                isBusiness: false
              });
            }
          }
        }

        // Limpar referência após processar
        groupsToProcess[i] = null;
      } catch (groupError) {
        console.error(`[extractGroupMembers] Erro ao processar grupo:`, groupError.message);
      }
    }

    console.log(`[extractGroupMembers] Total: ${groupMembersMap.size} contatos únicos de ${groups.length} grupos`);
    return Array.from(groupMembersMap.values());
  } catch (error) {
    console.error('[extractGroupMembers] Erro geral:', error);
    return [];
  }
}

// Função auxiliar para processar contatos e remover duplicatas
function processContacts(contacts, options = {
  includeSaved: true,
  includeUnsaved: false,
  includeGroups: false
}) {
  const contactMap = new Map();

  contacts
    .filter(contact => {
      // Verificar tipo de contato
      const isSavedContact = contact.isMyContact && !contact.isGroup;
      const isUnsavedContact = !contact.isMyContact && !contact.isGroup;
      const isGroupContact = contact.isGroup;

      // Aplicar filtros baseados nas opções
      return (isSavedContact && options.includeSaved) ||
             (isUnsavedContact && options.includeUnsaved) ||
             (isGroupContact && options.includeGroups);
    })
    .forEach(contact => {
      const number = contact.number || contact.id.user;

      // Filtrar apenas números de telefone válidos usando função centralizada
      if (isValidPhoneNumber(number)) {
        const name = contact.name || contact.pushname || 'Sem nome';

        // Determinar o tipo do contato
        let type;
        if (contact.isGroup) {
          type = 'Grupo';
        } else if (contact.isMyContact) {
          type = 'Salvo';
        } else {
          type = 'Não Salvo';
        }

        // Usar o número como chave para evitar duplicatas
        // Prioridade: Salvo > Não Salvo > Grupo
        if (!contactMap.has(number)) {
          contactMap.set(number, {
            name: name,
            number: number,
            type: type,
            isGroup: contact.isGroup,
            isBusiness: contact.isBusiness || false
          });
        } else {
          // Se já existe, atualizar apenas se o novo tipo tem prioridade maior
          const existing = contactMap.get(number);
          const typePriority = { 'Salvo': 3, 'Não Salvo': 2, 'Grupo': 1 };
          if (typePriority[type] > typePriority[existing.type]) {
            contactMap.set(number, {
              name: name,
              number: number,
              type: type,
              isGroup: contact.isGroup,
              isBusiness: contact.isBusiness || false
            });
          }
        }
      }
    });

  return Array.from(contactMap.values());
}

// Rota para obter contatos
app.get('/api/contacts', async (req, res) => {
  if (!whatsappClient || !isConnected) {
    return res.status(400).json({ success: false, message: 'WhatsApp não conectado' });
  }

  try {
    // Obter parâmetros de filtro da query (default: apenas salvos)
    const options = {
      includeSaved: req.query.includeSaved !== 'false',
      includeUnsaved: req.query.includeUnsaved === 'true',
      includeGroups: req.query.includeGroups === 'true'
    };

    // Obter contatos com timeout de 30 segundos
    const contacts = await withTimeout(
      whatsappClient.getContacts(),
      30000,
      'Timeout ao obter contatos do WhatsApp'
    );
    let contactList = processContacts(contacts, options);

    // Se incluir membros de grupos, extrair e mesclar
    if (options.includeGroups) {
      const groupMembers = await extractGroupMembers();

      // Mesclar com contatos, evitando duplicatas (prioridade para contatos salvos)
      const contactMap = new Map();

      // Adicionar contatos regulares primeiro (têm prioridade)
      contactList.forEach(contact => {
        contactMap.set(contact.number, contact);
      });

      // Adicionar membros de grupos apenas se não existirem
      groupMembers.forEach(member => {
        if (!contactMap.has(member.number)) {
          contactMap.set(member.number, member);
        }
      });

      contactList = Array.from(contactMap.values());
    }

    res.json({ success: true, contacts: contactList });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Erro ao obter contatos: ' + error.message });
  }
});

// Rota para exportar contatos
app.post('/api/export', async (req, res) => {
  if (!whatsappClient || !isConnected) {
    return res.status(400).json({ success: false, message: 'WhatsApp não conectado' });
  }

  try {
    // Obter parâmetros de filtro do body (default: apenas salvos)
    const options = {
      includeSaved: req.body.includeSaved !== false,
      includeUnsaved: req.body.includeUnsaved === true,
      includeGroups: req.body.includeGroups === true
    };

    // Obter contatos com timeout de 30 segundos
    const contacts = await withTimeout(
      whatsappClient.getContacts(),
      30000,
      'Timeout ao obter contatos do WhatsApp'
    );
    let processedContacts = processContacts(contacts, options);

    // Se incluir membros de grupos, extrair e mesclar
    if (options.includeGroups) {
      const groupMembers = await extractGroupMembers();

      // Mesclar com contatos, evitando duplicatas
      const contactMap = new Map();

      processedContacts.forEach(contact => {
        contactMap.set(contact.number, contact);
      });

      groupMembers.forEach(member => {
        if (!contactMap.has(member.number)) {
          contactMap.set(member.number, member);
        }
      });

      processedContacts = Array.from(contactMap.values());
    }

    const contactList = processedContacts.map(contact => ({
      Nome: contact.name || 'Sem nome',
      Número: contact.number || 'N/A',
      Tipo: contact.type || 'Desconhecido',
      'É Grupo': contact.isGroup === true ? 'Sim' : 'Não',
      'É Negócio': contact.isBusiness === true ? 'Sim' : 'Não'
    }));

    // Criar planilha
    const worksheet = XLSX.utils.json_to_sheet(contactList);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Contatos');

    // Salvar arquivo em diretório temporário privado (não público)
    const filename = `contatos_whatsapp_${Date.now()}.xlsx`;
    const filepath = path.join(TEMP_DIR, filename);
    XLSX.writeFile(workbook, filepath);

    res.json({ success: true, filename: filename, count: contactList.length });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Erro ao exportar contatos: ' + error.message });
  }
});

// Função auxiliar para desconectar o cliente de forma segura
async function safeDisconnect(reason = 'Desconexão manual', doLogout = true) {
  if (!whatsappClient && !isInitializing) {
    console.log('Nenhum cliente para desconectar');
    return false;
  }

  const client = whatsappClient;
  whatsappClient = null;
  isConnected = false;
  isInitializing = false;
  initializationPromise = null;

  if (!client) {
    io.emit('disconnected', reason);
    return true;
  }

  try {
    console.log(`[DISCONNECT] Iniciando desconexão: ${reason}`);

    // Aguardar um pouco para operações pendentes
    await new Promise(resolve => setTimeout(resolve, 500));

    // FAZER LOGOUT REAL da sessão do WhatsApp (desconecta no celular)
    if (doLogout && isConnected) {
      console.log('[DISCONNECT] Fazendo logout da sessão do WhatsApp...');
      try {
        await withTimeout(
          client.logout(),
          10000,
          'Timeout ao fazer logout'
        );
        console.log('[DISCONNECT] Logout realizado com sucesso');
      } catch (logoutErr) {
        console.error('[DISCONNECT] Erro ao fazer logout:', logoutErr.message);
        // Continuar mesmo se logout falhar
      }
    }

    // Destruir o cliente (fecha o Puppeteer)
    console.log('[DISCONNECT] Destruindo cliente...');
    await withTimeout(
      client.destroy(),
      5000,
      'Timeout ao destruir cliente'
    );

    console.log('[DISCONNECT] WhatsApp desconectado com sucesso');
    io.emit('disconnected', reason);
    return true;
  } catch (err) {
    console.error('[DISCONNECT] Erro ao desconectar:', err.message);
    io.emit('disconnected', reason);
    return false;
  }
}

// Rota para download do arquivo (com proteção contra path traversal)
app.get('/api/download/:filename', (req, res) => {
  // Sanitizar filename - remover qualquer path
  const filename = path.basename(req.params.filename);

  // Validar que é um arquivo xlsx gerado pela aplicação
  if (!filename.match(/^contatos_whatsapp_\d+\.xlsx$/)) {
    return res.status(400).json({ success: false, message: 'Nome de arquivo inválido' });
  }

  const filepath = path.join(TEMP_DIR, filename);

  // Verificar que o caminho resolvido está dentro do TEMP_DIR
  const resolvedPath = path.resolve(filepath);
  if (!resolvedPath.startsWith(path.resolve(TEMP_DIR))) {
    return res.status(403).json({ success: false, message: 'Acesso negado' });
  }

  if (fs.existsSync(filepath)) {
    res.download(filepath, filename, async (err) => {
      if (err) {
        console.error('Erro ao fazer download:', err);
        return;
      }

      // Deletar arquivo após download
      try {
        fs.unlinkSync(filepath);
        console.log('Arquivo temporário deletado com sucesso');
      } catch (unlinkErr) {
        console.error('Erro ao deletar arquivo temporário:', unlinkErr);
        // Agendar tentativa de deleção posterior
        setTimeout(() => {
          try {
            if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
          } catch (e) { /* ignorar */ }
        }, 5000);
      }

      // Desconectar automaticamente após download
      console.log('Download concluído, iniciando desconexão automática...');
      await safeDisconnect('Download concluído - desconexão automática');
    });
  } else {
    res.status(404).json({ success: false, message: 'Arquivo não encontrado' });
  }
});

// Rota para desconectar (com logout real)
app.post('/api/disconnect', async (req, res) => {
  if (whatsappClient || isConnected) {
    console.log('[API] Solicitação de desconexão manual recebida');
    const success = await safeDisconnect('Desconexão manual', true); // true = fazer logout
    if (success) {
      res.json({ success: true, message: 'Desconectado e sessão encerrada com sucesso' });
    } else {
      res.json({ success: true, message: 'Desconectado (com avisos - verifique logs)' });
    }
  } else {
    res.json({ success: false, message: 'Nenhum cliente conectado' });
  }
});

// Rota para verificar status da conexão
app.get('/api/status', (req, res) => {
  res.json({
    connected: isConnected,
    initializing: isInitializing,
    hasClient: whatsappClient !== null
  });
});

// Inicializar cliente WhatsApp
function initializeClient() {
  if (isInitializing) {
    console.log('Já está inicializando, ignorando...');
    return;
  }

  isInitializing = true;
  console.log('Inicializando cliente WhatsApp...');

  whatsappClient = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    }
  });

  whatsappClient.on('qr', async (qr) => {
    console.log('QR Code recebido');
    isInitializing = false;
    try {
      const qrDataUrl = await qrcode.toDataURL(qr);
      io.emit('qr', qrDataUrl);
    } catch (err) {
      console.error('Erro ao gerar QR code:', err);
    }
  });

  whatsappClient.on('ready', () => {
    console.log('Cliente WhatsApp está pronto!');
    isConnected = true;
    isInitializing = false;
    io.emit('ready');
  });

  whatsappClient.on('authenticated', () => {
    console.log('Autenticado com sucesso');
    io.emit('authenticated');
  });

  whatsappClient.on('auth_failure', (msg) => {
    console.error('Falha na autenticação:', msg);
    isInitializing = false;
    isConnected = false;
    whatsappClient = null;
    io.emit('auth_failure', msg);
  });

  whatsappClient.on('disconnected', (reason) => {
    console.log('Cliente desconectado:', reason);
    isConnected = false;
    isInitializing = false;
    whatsappClient = null;
    io.emit('disconnected', reason);
  });

  whatsappClient.initialize().catch(err => {
    console.error('Erro ao inicializar cliente:', err.message);
    isInitializing = false;
    isConnected = false;
    whatsappClient = null;
    io.emit('auth_failure', 'Erro ao inicializar: ' + err.message);
  });
}

// Socket.io conexão
io.on('connection', (socket) => {
  console.log('Cliente conectado via socket');

  socket.on('disconnect', () => {
    console.log('Cliente desconectado do socket');
  });
});

server.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
  console.log(`Acesse: http://localhost:${PORT}`);
});
