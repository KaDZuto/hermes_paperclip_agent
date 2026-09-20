# Guide to Asuna's Tool System

Asuna uses a modular plugin architecture for her tools. You can extend her capabilities by adding local plugins or connecting to external MCP servers.

## 1. Local Plugins

Local plugins are JavaScript files located in `tools/plugins/`. The system automatically scans this directory on startup.

### Single Tool Plugin
Create a file (e.g., `tools/plugins/my_tool.js`) exporting a tool object:

```javascript
module.exports = {
  name: 'my_tool', // Unique name used by the LLM
  description: 'What this tool does (used in the system prompt)',
  argsHint: '{"param1": "string", "param2": "number"}', // Hint for the LLM on expected arguments
  handler: async (args, ctx) => {
    // args: The arguments passed by the LLM
    // ctx: Context object containing store, petWin, etc.
    
    console.log('Tool called with:', args);
    return 'The result of the tool execution';
  }
};
```

### Group Tool Plugin
If you have several related tools, you can export them as a group:

```javascript
module.exports = {
  name: 'my_group',
  plugins: {
    tool_one: {
      description: 'Description of tool one',
      argsHint: '{}',
      handler: async (args, ctx) => { return 'Result 1'; }
    },
    tool_two: {
      description: 'Description of tool two',
      argsHint: '{"q": "string"}',
      handler: async (args, ctx) => { return `Result 2 for ${args.q}`; }
    }
  }
};
```

## 2. MCP (Model Context Protocol) Servers

Asuna supports external MCP servers. These servers run as separate processes and communicate via JSON-RPC over stdio.

### Where to find servers ("The MCP Store")
Since there is no single official "App Store" for MCP, you can find a wide variety of high-quality servers in these community directories:
- **[Claude.ai Directory](https://claude.ai/directory)** — The official directory of reviewed connectors.
- **[Smithery.ai](https://smithery.ai)** — A popular community-driven registry for MCP servers.
- **[MCP.Directory](https://mcp.directory)** — Another comprehensive list of available servers.

### Adding an MCP Server
To add a server, go to **Settings** (or edit `vectorheart-settings.json`) and add a server configuration to the `mcpServers` array:

```json
"mcpServers": [
  {
    "name": "everything-server",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-everything"],
    "env": {}
  }
]
```

### Special Case: Blender MCP
The Blender integration uses the `uv` package manager for fast execution.
1. **Install `uv`** (if not already installed):
   - Windows: `powershell -c "irm https://astral.sh/uv/install.ps1 | iex"`
2. **Install the Blender Add-on**:
   - Run `uvx blender-mcp install-addon` in your terminal.
3. **Enable in Blender**:
   - Open Blender $\rightarrow$ Preferences $\rightarrow$ Add-ons $\rightarrow$ Enable **Interface: Blender MCP**.
   - In the 3D Viewport (press `N`), open the **BlenderMCP** tab and click **Connect to Claude**.

Asuna will automatically connect to these servers on startup and integrate their tools into her registry.

## 3. Tool Development Tips

- **Keep Descriptions Clear**: The LLM decides which tool to use based on the `description`. Be specific about when the tool should be used.
- **Use `argsHint`**: Provide a clear JSON-like schema in `argsHint` so the LLM knows exactly what parameters to send.
- **Async Handlers**: Always use `async` handlers, as tools often involve network requests or file I/O.
- **Context usage**: The `ctx` object provides access to:
  - `store`: Read/Write app settings.
  - `petWin()`: Access the Live2D window to send messages (e.g., `win.webContents.send('music:play', ...)`).
  - `calendarStore`: Interact with the local calendar.
  - `googleCalendar`: Interact with the connected Google Calendar.

## 4. Tool Execution Flow

1. **Detection**: LLM sees a tool description in the system prompt.
2. **Call**: LLM responds with `<tool>{"name":"...", "args":{...}}</tool>`.
3. **Execution**: The app parses the call and executes the corresponding `handler`.
4. **Feedback**: The handler's return value is sent back to the LLM as a special message.
5. **Response**: The LLM generates a final response to the user based on the tool's output.
