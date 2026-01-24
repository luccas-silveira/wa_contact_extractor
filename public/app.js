// Conectar ao Socket.io
// Detecta automaticamente o path baseado na URL atual
const basePath = window.location.pathname.replace(/\/$/, '');
const socket = io({
  path: basePath + '/socket.io'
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
    row.innerHTML = `
      <td>${escapeHtml(contact.name)}</td>
      <td>${escapeHtml(contact.number)}</td>
      <td><span class="type-badge type-${contact.type.toLowerCase().replace(' ', '-')}">${escapeHtml(contact.type)}</span></td>
      <td>${contact.isGroup ? 'Sim' : 'Não'}</td>
      <td>${contact.isBusiness ? 'Sim' : 'Não'}</td>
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

// ==================== Particle System ====================
class ParticleSystem {
  constructor() {
    this.canvas = document.getElementById('particle-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.particles = [];
    this.particleCount = 80;
    this.connectionDistance = 150;
    this.mouse = { x: null, y: null, radius: 150 };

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

  drawConnections() {
    for (let i = 0; i < this.particles.length; i++) {
      for (let j = i + 1; j < this.particles.length; j++) {
        const dx = this.particles[i].x - this.particles[j].x;
        const dy = this.particles[i].y - this.particles[j].y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (distance < this.connectionDistance) {
          const opacity = (1 - distance / this.connectionDistance) * 0.3;
          this.ctx.beginPath();
          this.ctx.moveTo(this.particles[i].x, this.particles[i].y);
          this.ctx.lineTo(this.particles[j].x, this.particles[j].y);
          this.ctx.strokeStyle = `rgba(0, 255, 136, ${opacity})`;
          this.ctx.lineWidth = 0.5;
          this.ctx.stroke();
        }
      }
    }
  }

  updateParticles() {
    this.particles.forEach(particle => {
      // Update position
      particle.x += particle.vx;
      particle.y += particle.vy;

      // Bounce off edges
      if (particle.x < 0 || particle.x > this.canvas.width) {
        particle.vx *= -1;
      }
      if (particle.y < 0 || particle.y > this.canvas.height) {
        particle.vy *= -1;
      }

      // Mouse interaction
      if (this.mouse.x !== null && this.mouse.y !== null) {
        const dx = this.mouse.x - particle.x;
        const dy = this.mouse.y - particle.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (distance < this.mouse.radius) {
          const force = (this.mouse.radius - distance) / this.mouse.radius;
          const angle = Math.atan2(dy, dx);
          particle.vx -= Math.cos(angle) * force * 0.05;
          particle.vy -= Math.sin(angle) * force * 0.05;
        }
      }

      // Speed limit
      const speed = Math.sqrt(particle.vx ** 2 + particle.vy ** 2);
      if (speed > 2) {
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

    requestAnimationFrame(() => this.animate());
  }

  setupEventListeners() {
    window.addEventListener('resize', () => {
      this.resize();
      this.createParticles();
    });

    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
    });

    window.addEventListener('mouseleave', () => {
      this.mouse.x = null;
      this.mouse.y = null;
    });
  }
}

// Initialize particle system when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new ParticleSystem();
});
