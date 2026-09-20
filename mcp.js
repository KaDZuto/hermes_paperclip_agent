const { spawn } = require('child_process');

class MCPClient {
  constructor(config) {
    this.config = config;
    this.process = null;
    this.requestId = 0;
    this.pendingRequests = new Map();
  }

  async connect() {
    this.process = spawn(this.config.command, this.config.args, {
      env: { ...process.env, ...this.config.env },
      stdio: ['pipe', 'pipe', 'inherit'],
      shell: true
    });

    this.process.stdout.on('data', (data) => {
      const lines = data.toString().split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.jsonrpc === '2.0' && msg.id !== undefined) {
            const resolver = this.pendingRequests.get(msg.id);
            if (resolver) {
              resolver(msg);
              this.pendingRequests.delete(msg.id);
            }
          }
        } catch (e) {
          console.error('[MCP] JSON parse error:', e, line);
        }
      }
    });

    // Send initialization request
    try {
      await this.sendRequest('initialize', {
        capabilities: {},
        clientInfo: { name: 'Asuna-MCP-Client', version: '1.0.0' }
      });
    } catch (e) {
      console.error(`[MCP] Failed to initialize server ${this.config.name}:`, e.message);
      throw e;
    }
  }

  async sendRequest(method, params) {
    const id = ++this.requestId;
    const request = {
      jsonrpc: '2.0',
      id,
      method,
      params
    };

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`MCP request ${method} timed out after 30s`));
      }, 30000);

      this.pendingRequests.set(id, (res) => {
        clearTimeout(timeout);
        if (res.error) reject(new Error(res.error.message));
        else resolve(res.result);
      });
      this.process.stdin.write(JSON.stringify(request) + '\n');
    });
  }

  async listTools() {
    const result = await this.sendRequest('tools/list', {});
    return result.tools || [];
  }

  async callTool(name, args) {
    const result = await this.sendRequest('tools/call', { name, arguments: args });
    return result.content || [];
  }

  disconnect() {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
  }
}

module.exports = { MCPClient };
