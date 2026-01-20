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

// Servir arquivos estáticos
app.use(express.static('public'));
app.use(express.json());

let whatsappClient = null;
let isConnected = false;

// Rota principal
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Rota para iniciar conexão
app.post('/api/connect', async (req, res) => {
  // Se já existe um cliente
  if (whatsappClient) {
    // Se já está conectado, notificar o frontend
    if (isConnected) {
      io.emit('ready');
      return res.json({ success: true, message: 'Já conectado' });
    }

    // Se existe mas não está conectado, destruir e reiniciar
    try {
      await whatsappClient.destroy();
    } catch (error) {
      console.log('Erro ao destruir cliente anterior:', error.message);
    }
    whatsappClient = null;
    isConnected = false;
  }

  initializeClient();
  res.json({ success: true, message: 'Iniciando conexão...' });
});

// Função auxiliar para extrair membros de grupos
async function extractGroupMembers() {
  try {
    const chats = await whatsappClient.getChats();
    const groups = chats.filter(chat => chat.isGroup);

    const groupMembersMap = new Map();

    for (const group of groups) {
      if (group.participants && group.participants.length > 0) {
        for (const participant of group.participants) {
          const number = participant.id.user || participant.id._serialized.split('@')[0];

          // Filtrar apenas números válidos
          if (number && number.length >= 10 && number.length <= 13) {
            // Se já existe, adicionar ao array de grupos
            if (groupMembersMap.has(number)) {
              const existing = groupMembersMap.get(number);
              existing.groups.push({
                name: group.name,
                isAdmin: participant.isAdmin || false
              });
            } else {
              // Usar dados já disponíveis do participante (evita milhares de chamadas API)
              // O pushname geralmente está disponível no objeto participant ou no contact
              let contactName = number; // fallback para o número

              // Tentar obter nome de várias fontes disponíveis
              if (participant.contact) {
                contactName = participant.contact.name ||
                             participant.contact.pushname ||
                             participant.contact.shortName ||
                             number;
              } else if (participant.pushname) {
                contactName = participant.pushname;
              }

              groupMembersMap.set(number, {
                name: contactName,
                number: number,
                type: 'Grupo',
                groups: [{
                  name: group.name,
                  isAdmin: participant.isAdmin || false
                }],
                isGroup: false,
                isBusiness: false
              });
            }
          }
        }
      }
    }

    console.log(`Membros de grupos extraídos: ${groupMembersMap.size} contatos únicos de ${groups.length} grupos`);
    return Array.from(groupMembersMap.values());
  } catch (error) {
    console.error('Erro ao extrair membros de grupos:', error);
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

      // Filtrar apenas números de telefone válidos
      // Números de telefone reais: 10-13 dígitos
      // IDs internos do WhatsApp: 14-15 dígitos
      if (number && number.length >= 10 && number.length <= 13) {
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

    // Obter contatos
    const contacts = await whatsappClient.getContacts();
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

    // Obter contatos
    const contacts = await whatsappClient.getContacts();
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
      Nome: contact.name,
      Número: contact.number,
      Tipo: contact.type,
      'É Grupo': contact.isGroup ? 'Sim' : 'Não',
      'É Negócio': contact.isBusiness ? 'Sim' : 'Não'
    }));

    // Criar planilha
    const worksheet = XLSX.utils.json_to_sheet(contactList);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Contatos');

    // Salvar arquivo temporário
    const filename = `contatos_whatsapp_${Date.now()}.xlsx`;
    const filepath = path.join(__dirname, 'public', filename);
    XLSX.writeFile(workbook, filepath);

    res.json({ success: true, filename: filename, count: contactList.length });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Erro ao exportar contatos: ' + error.message });
  }
});

// Rota para download do arquivo
app.get('/api/download/:filename', (req, res) => {
  const filename = req.params.filename;
  const filepath = path.join(__dirname, 'public', filename);

  if (fs.existsSync(filepath)) {
    res.download(filepath, filename, (err) => {
      if (err) {
        console.error('Erro ao fazer download:', err);
      }
      // Deletar arquivo após download
      fs.unlinkSync(filepath);
    });
  } else {
    res.status(404).json({ success: false, message: 'Arquivo não encontrado' });
  }
});

// Rota para desconectar
app.post('/api/disconnect', async (req, res) => {
  if (whatsappClient) {
    await whatsappClient.destroy();
    whatsappClient = null;
    isConnected = false;
    io.emit('disconnected');
    res.json({ success: true, message: 'Desconectado com sucesso' });
  } else {
    res.json({ success: false, message: 'Nenhum cliente conectado' });
  }
});

// Inicializar cliente WhatsApp
function initializeClient() {
  whatsappClient = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    }
  });

  whatsappClient.on('qr', async (qr) => {
    console.log('QR Code recebido');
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
    io.emit('ready');
  });

  whatsappClient.on('authenticated', () => {
    console.log('Autenticado com sucesso');
    io.emit('authenticated');
  });

  whatsappClient.on('auth_failure', (msg) => {
    console.error('Falha na autenticação:', msg);
    io.emit('auth_failure', msg);
  });

  whatsappClient.on('disconnected', (reason) => {
    console.log('Cliente desconectado:', reason);
    isConnected = false;
    whatsappClient = null;
    io.emit('disconnected', reason);
  });

  whatsappClient.initialize();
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
