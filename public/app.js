// Conectar ao Socket.io
// Detecta automaticamente o path baseado na URL atual
function getSocketPath() {
  const pathname = window.location.pathname;

  // Se estiver na raiz ou vazio, usar path padrão
  if (pathname === '/' || pathname === '' || pathname === '/index.html') {
    return '/socket.io';
  }

  // Remover trailing slash e arquivo html se houver
  let basePath = pathname
    .replace(/\/index\.html$/, '')
    .replace(/\/+$/, '');

  // Se basePath ficou vazio, usar padrão
  if (!basePath) {
    return '/socket.io';
  }

  return basePath + '/socket.io';
}

const socket = io({
  path: getSocketPath(),
  reconnection: true,
  reconnectionAttempts: 5,
  reconnectionDelay: 1000,
  timeout: 20000
});

// Elementos do DOM
const connectBtn = document.getElementById('connect-btn');
const qrCodeDiv = document.getElementById('qr-code');
const qrImage = document.getElementById('qr-image');
const statusDiv = document.getElementById('status');
const extractSection = document.getElementById('extract-section');
const extractBtn = document.getElementById('extract-btn');
const progressText = document.getElementById('progress-text');
const viewSection = document.getElementById('view-section');
const contactCount = document.getElementById('contact-count');
const contactsTbody = document.getElementById('contacts-tbody');
const exportSection = document.getElementById('export-section');
const exportBtn = document.getElementById('export-btn');
const exportStatus = document.getElementById('export-status');
const disconnectSection = document.getElementById('disconnect-section');
const disconnectBtn = document.getElementById('disconnect-btn');

let contacts = [];

// Event Listeners
connectBtn.addEventListener('click', connectToWhatsApp);
extractBtn.addEventListener('click', extractContacts);
exportBtn.addEventListener('click', exportContacts);
disconnectBtn.addEventListener('click', disconnect);

// Socket.io Events
socket.on('qr', (qrDataUrl) => {
  console.log('QR Code recebido');
  qrImage.src = qrDataUrl;
  qrCodeDiv.style.display = 'block';
  connectBtn.style.display = 'none';
  showStatus('Escaneie o QR Code com seu WhatsApp', 'info');
});

socket.on('authenticated', () => {
  console.log('Autenticado');
  showStatus('Autenticado! Aguarde...', 'success');
});

socket.on('ready', () => {
  console.log('Cliente pronto');
  qrCodeDiv.style.display = 'none';
  showStatus('Conectado com sucesso!', 'success');
  extractSection.style.display = 'block';
  disconnectSection.style.display = 'block';
});

socket.on('auth_failure', (msg) => {
  console.error('Falha na autenticação:', msg);
  showStatus('Falha na autenticação. Tente novamente.', 'error');
  resetUI();
});

socket.on('disconnected', (reason) => {
  console.log('Desconectado:', reason);
  if (reason && reason.includes('Download concluído')) {
    showStatus('✅ Download concluído! WhatsApp desconectado automaticamente. Pronto para nova conexão.', 'success');
  } else {
    showStatus('Desconectado do WhatsApp', 'info');
  }
  resetUI();
});

// Funções
async function connectToWhatsApp() {
  try {
    connectBtn.disabled = true;
    showStatus('Iniciando conexão...', 'info');

    const response = await fetch('api/connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      }
    });

    const data = await response.json();

    if (!data.success) {
      showStatus(data.message, 'error');
      connectBtn.disabled = false;
    }
  } catch (error) {
    console.error('Erro ao conectar:', error);
    showStatus('Erro ao conectar: ' + error.message, 'error');
    connectBtn.disabled = false;
  }
}

async function extractContacts() {
  try {
    extractBtn.disabled = true;
    progressText.textContent = 'Extraindo contatos...';

    // Obter valores dos checkboxes
    const includeSaved = document.getElementById('filter-saved').checked;
    const includeUnsaved = document.getElementById('filter-unsaved').checked;
    const includeGroups = document.getElementById('filter-groups').checked;

    // Validar que pelo menos um filtro está selecionado
    if (!includeSaved && !includeUnsaved && !includeGroups) {
      progressText.textContent = 'Erro: Selecione pelo menos um filtro de extração';
      extractBtn.disabled = false;
      return;
    }

    // Construir query string
    const params = new URLSearchParams({
      includeSaved: includeSaved,
      includeUnsaved: includeUnsaved,
      includeGroups: includeGroups
    });

    const response = await fetch(`api/contacts?${params}`);
    const data = await response.json();

    if (data.success) {
      contacts = data.contacts;
      displayContacts(contacts);
      progressText.textContent = `${contacts.length} contatos extraídos com sucesso!`;
      viewSection.style.display = 'block';
      exportSection.style.display = 'block';
    } else {
      progressText.textContent = 'Erro: ' + data.message;
    }
  } catch (error) {
    console.error('Erro ao extrair contatos:', error);
    progressText.textContent = 'Erro ao extrair contatos: ' + error.message;
  } finally {
    extractBtn.disabled = false;
  }
}

function displayContacts(contacts) {
  contactCount.textContent = contacts.length;
  contactsTbody.innerHTML = '';

  contacts.forEach(contact => {
    const row = document.createElement('tr');

    // Valores seguros com fallback para evitar undefined
    const name = contact.name || contact.pushname || 'Sem nome';
    const number = contact.number || 'N/A';
    const type = contact.type || 'Desconhecido';
    const typeClass = type.toLowerCase().replace(/\s+/g, '-');
    const isGroup = contact.isGroup === true ? 'Sim' : 'Não';
    const isBusiness = contact.isBusiness === true ? 'Sim' : 'Não';

    row.innerHTML = `
      <td>${escapeHtml(name)}</td>
      <td>${escapeHtml(number)}</td>
      <td><span class="type-badge type-${escapeHtml(typeClass)}">${escapeHtml(type)}</span></td>
      <td>${isGroup}</td>
      <td>${isBusiness}</td>
    `;
    contactsTbody.appendChild(row);
  });
}

async function exportContacts() {
  try {
    exportBtn.disabled = true;
    exportStatus.textContent = ''; // Limpar mensagem anterior
    exportStatus.textContent = 'Gerando planilha...';

    // Obter valores dos checkboxes
    const includeSaved = document.getElementById('filter-saved').checked;
    const includeUnsaved = document.getElementById('filter-unsaved').checked;
    const includeGroups = document.getElementById('filter-groups').checked;

    // Validar que pelo menos um filtro está selecionado
    if (!includeSaved && !includeUnsaved && !includeGroups) {
      exportStatus.textContent = 'Erro: Selecione pelo menos um filtro de extração';
      exportBtn.disabled = false;
      return;
    }

    const response = await fetch('api/export', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        includeSaved: includeSaved,
        includeUnsaved: includeUnsaved,
        includeGroups: includeGroups
      })
    });

    const data = await response.json();

    if (data.success) {
      exportStatus.textContent = `Planilha gerada com ${data.count} contatos! Baixando... (WhatsApp será desconectado após download)`;

      // Download do arquivo
      window.location.href = `api/download/${data.filename}`;

      // Nota: A UI será resetada automaticamente pelo evento 'disconnected' do socket
    } else {
      exportStatus.textContent = 'Erro: ' + data.message;
    }
  } catch (error) {
    console.error('Erro ao exportar:', error);
    exportStatus.textContent = 'Erro ao exportar: ' + error.message;
  } finally {
    exportBtn.disabled = false;
  }
}

async function disconnect() {
  try {
    disconnectBtn.disabled = true;
    showStatus('Desconectando...', 'info');

    const response = await fetch('api/disconnect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      }
    });

    const data = await response.json();

    if (data.success) {
      showStatus('Desconectado com sucesso', 'success');
      resetUI();
    } else {
      showStatus(data.message, 'error');
    }
  } catch (error) {
    console.error('Erro ao desconectar:', error);
    showStatus('Erro ao desconectar: ' + error.message, 'error');
  } finally {
    disconnectBtn.disabled = false;
  }
}

function showStatus(message, type) {
  statusDiv.textContent = message;
  statusDiv.className = `status ${type}`;
  statusDiv.style.display = 'block';
}

function resetUI() {
  connectBtn.style.display = 'block';
  connectBtn.disabled = false;
  qrCodeDiv.style.display = 'none';
  extractSection.style.display = 'none';
  viewSection.style.display = 'none';
  exportSection.style.display = 'none';
  disconnectSection.style.display = 'none';
  statusDiv.style.display = 'none';
  statusDiv.textContent = '';
  contacts = [];
  contactsTbody.innerHTML = '';
  progressText.textContent = '';
  exportStatus.textContent = '';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ==================== Utility Functions ====================

// Função debounce para evitar execuções excessivas
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func.apply(this, args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// ==================== Spatial Hash para otimização O(n) ====================
class SpatialHash {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.grid = new Map();
  }

  getKey(x, y) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(y / this.cellSize)}`;
  }

  insert(particle) {
    const key = this.getKey(particle.x, particle.y);
    if (!this.grid.has(key)) {
      this.grid.set(key, []);
    }
    this.grid.get(key).push(particle);
  }

  getNearby(particle) {
    const nearby = [];
    const cx = Math.floor(particle.x / this.cellSize);
    const cy = Math.floor(particle.y / this.cellSize);

    // Verificar células adjacentes (3x3)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = `${cx + dx},${cy + dy}`;
        if (this.grid.has(key)) {
          nearby.push(...this.grid.get(key));
        }
      }
    }
    return nearby;
  }

  clear() {
    this.grid.clear();
  }
}

// ==================== Particle System (Otimizado) ====================
class ParticleSystem {
  constructor() {
    this.canvas = document.getElementById('particle-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.particles = [];
    this.particleCount = 80;
    this.connectionDistance = 150;
    this.mouse = { x: null, y: null, radius: 150 };
    this.spatialHash = new SpatialHash(this.connectionDistance);
    this.animationId = null;

    this.init();
    this.animate();
    this.setupEventListeners();
  }

  init() {
    this.resize();
    this.createParticles();
  }

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  // Reposicionar partículas que estão fora da tela (melhor que recriar)
  repositionParticles() {
    this.particles.forEach(particle => {
      if (particle.x > this.canvas.width) {
        particle.x = this.canvas.width - 10;
      }
      if (particle.y > this.canvas.height) {
        particle.y = this.canvas.height - 10;
      }
      if (particle.x < 0) {
        particle.x = 10;
      }
      if (particle.y < 0) {
        particle.y = 10;
      }
    });
  }

  createParticles() {
    this.particles = [];
    for (let i = 0; i < this.particleCount; i++) {
      this.particles.push({
        x: Math.random() * this.canvas.width,
        y: Math.random() * this.canvas.height,
        vx: (Math.random() - 0.5) * 0.5,
        vy: (Math.random() - 0.5) * 0.5,
        size: Math.random() * 2 + 1,
        opacity: Math.random() * 0.5 + 0.2
      });
    }
  }

  drawParticle(particle) {
    this.ctx.beginPath();
    this.ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
    this.ctx.fillStyle = `rgba(0, 255, 136, ${particle.opacity})`;
    this.ctx.shadowBlur = 10;
    this.ctx.shadowColor = 'rgba(0, 255, 136, 0.5)';
    this.ctx.fill();
    this.ctx.shadowBlur = 0;
  }

  // Versão otimizada usando spatial hash - O(n) em vez de O(n²)
  drawConnections() {
    // Atualizar spatial hash
    this.spatialHash.clear();
    this.particles.forEach(p => this.spatialHash.insert(p));

    // Set para evitar desenhar conexões duplicadas
    const drawnConnections = new Set();

    this.particles.forEach(particle => {
      const nearby = this.spatialHash.getNearby(particle);

      nearby.forEach(other => {
        if (particle === other) return;

        // Criar chave única para a conexão
        const key = particle.x < other.x
          ? `${particle.x},${particle.y}-${other.x},${other.y}`
          : `${other.x},${other.y}-${particle.x},${particle.y}`;

        if (drawnConnections.has(key)) return;

        const dx = particle.x - other.x;
        const dy = particle.y - other.y;
        const distanceSquared = dx * dx + dy * dy;
        const maxDistSquared = this.connectionDistance * this.connectionDistance;

        if (distanceSquared < maxDistSquared) {
          const distance = Math.sqrt(distanceSquared);
          const opacity = (1 - distance / this.connectionDistance) * 0.3;

          this.ctx.beginPath();
          this.ctx.moveTo(particle.x, particle.y);
          this.ctx.lineTo(other.x, other.y);
          this.ctx.strokeStyle = `rgba(0, 255, 136, ${opacity})`;
          this.ctx.lineWidth = 0.5;
          this.ctx.stroke();

          drawnConnections.add(key);
        }
      });
    });
  }

  updateParticles() {
    this.particles.forEach(particle => {
      // Update position
      particle.x += particle.vx;
      particle.y += particle.vy;

      // Bounce off edges
      if (particle.x < 0 || particle.x > this.canvas.width) {
        particle.vx *= -1;
        particle.x = Math.max(0, Math.min(this.canvas.width, particle.x));
      }
      if (particle.y < 0 || particle.y > this.canvas.height) {
        particle.vy *= -1;
        particle.y = Math.max(0, Math.min(this.canvas.height, particle.y));
      }

      // Mouse interaction
      if (this.mouse.x !== null && this.mouse.y !== null) {
        const dx = this.mouse.x - particle.x;
        const dy = this.mouse.y - particle.y;
        const distanceSquared = dx * dx + dy * dy;
        const radiusSquared = this.mouse.radius * this.mouse.radius;

        if (distanceSquared < radiusSquared) {
          const distance = Math.sqrt(distanceSquared);
          const force = (this.mouse.radius - distance) / this.mouse.radius;
          const angle = Math.atan2(dy, dx);
          particle.vx -= Math.cos(angle) * force * 0.05;
          particle.vy -= Math.sin(angle) * force * 0.05;
        }
      }

      // Speed limit
      const speedSquared = particle.vx * particle.vx + particle.vy * particle.vy;
      if (speedSquared > 4) { // 2² = 4
        const speed = Math.sqrt(speedSquared);
        particle.vx = (particle.vx / speed) * 2;
        particle.vy = (particle.vy / speed) * 2;
      }
    });
  }

  animate() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    this.updateParticles();
    this.drawConnections();
    this.particles.forEach(particle => this.drawParticle(particle));

    this.animationId = requestAnimationFrame(() => this.animate());
  }

  setupEventListeners() {
    // Debounce no resize para evitar recriações excessivas
    const debouncedResize = debounce(() => {
      this.resize();
      this.repositionParticles(); // Reposicionar em vez de recriar
    }, 250);

    window.addEventListener('resize', debouncedResize);

    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
    });

    window.addEventListener('mouseleave', () => {
      this.mouse.x = null;
      this.mouse.y = null;
    });

    // Pausar animação quando a aba não está visível (economia de recursos)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.animationId) {
          cancelAnimationFrame(this.animationId);
          this.animationId = null;
        }
      } else {
        if (!this.animationId) {
          this.animate();
        }
      }
    });
  }
}

// Initialize particle system when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new ParticleSystem();
});
