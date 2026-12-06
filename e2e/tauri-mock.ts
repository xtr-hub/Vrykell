import { expect, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const mainCapability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8')) as {
  permissions: (string | Record<string, unknown>)[];
};

export interface TauriMockOptions {
  shells?: { id: string; label: string; default: boolean }[];
  /** Use each terminal's requested directory for its initial prompt. */
  terminalDirectories?: boolean;
  launchDirectory?: string;
  /** Directories a second process forwarded before the window could listen (drains at startup). */
  pendingLaunchDirectories?: string[];
  contextMenu?: { available?: boolean; enabled?: boolean; stale?: boolean; certificateTrusted?: boolean };
  /** Whether OSC 133 shell integration is enabled (default true).
   *  When false the mock stays in the classic scene, for testing the fallback without integration. */
  integration?: boolean;
  sshHost?: 'known' | 'unknown' | 'changed';
  sshTrustConfirmed?: boolean;
  /** Simulate a remote shell with prompt hooks but no preexec hook. */
  sshPreexec?: boolean;
  /** Seed an archived tab group with members spanning directories and dates. */
  groupedHistoricalSession?: boolean;
  /** Keep the prompt but omit the OSC 133;B ready marker (older hooks / exotic shells). */
  shellReadyMarker?: boolean;
  /** Seed model list (default 2: main model + local model) */
  aiModels?: {
    id: string;
    name: string;
    provider: string;
    baseUrl: string;
    model: string;
    capabilities?: { vision: boolean; reasoning: boolean; tools: boolean; search: boolean };
  }[];
  /** Active model id (default '' = mirrors the config fields) */
  aiActive?: string;
  /** Seed skill list (default 2: write unit tests / legacy script skill) */
  skills?: Record<string, unknown>[];
  /** Seed the SSH workspace mode; management remains the default for existing workflows. */
  sshWorkspaceView?: 'dashboard' | 'manage';
  /** Leave layout storage empty to exercise first launch. */
  freshWorkspace?: boolean;
  workspaceWindows?: boolean;
}

/**
 * Browser-side fake that injects Tauri IPC:
 * - pty_* commands: fake shell (echoes what is written into the pty-output event)
 * - fs_list: fixed fake directory
 * - plugin:event|listen/unlisten: event registry
 * Also seeds an API key so ApiKeyField is skipped.
 *
 * The new terminal pipeline drives scene switches through OSC 133 shell integration,
 * so the mocked PTY output emits the full OSC 133 sequence by default.
 *
 * @tauri-apps/api v2 contract (see node_modules/@tauri-apps/api/core.js):
 * invoke → __TAURI_INTERNALS__.invoke(cmd, args)
 * listen → transformCallback registers window[`_${id}`], then invoke('plugin:event|listen', {event, handler: id})
 */
export async function setupTauriMock(page: Page | BrowserContext, opts: TauriMockOptions = {}) {
  const integration = opts.integration !== false;
  const seedModels = opts.aiModels ?? [
    {
      id: 'm-main',
      name: '主力模型',
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-5',
      capabilities: { vision: true, reasoning: true, tools: true, search: true },
    },
    {
      id: 'm-local',
      name: '本地模型',
      provider: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5',
      capabilities: { vision: false, reasoning: false, tools: true, search: false },
    },
  ];
  const seedActive = opts.aiActive ?? 'm-local';
  const seedSkills = opts.skills ?? [
    {
      name: '写单测',
      description: '为代码写单元测试',
      source: 'local',
      trusted: true,
      enabled: true,
      hasScripts: false,
      modified: false,
      files: ['SKILL.md'],
      dir: '/home/e2e/.vrykell/skills/写单测',
      prompt: '先看代码，再写 vitest 单测。',
    },
    {
      name: '旧脚本技能',
      description: '遗留技能，含脚本',
      source: 'market',
      trusted: false,
      enabled: false,
      hasScripts: true,
      modified: true,
      files: ['SKILL.md', 'scripts/run.sh', 'references/说明.md'],
      dir: '/home/e2e/.vrykell/skills/旧脚本技能',
      prompt: '运行 scripts/run.sh 完成工作。',
    },
  ];
  await page.addInitScript(
    ({
      enableIntegration,
      enableReadyMarker,
      models,
      active,
      skillsSeed,
      sshHost,
      sshTrustConfirmed,
      sshPreexec,
      groupedHistoricalSession,
      launchDirectory,
      pendingDirs,
      menuSeed,
      terminalDirectories,
      mainPermissions,
      sshWorkspaceView,
      shells,
      freshWorkspace,
      workspaceWindows,
    }) => {
      if (!freshWorkspace && localStorage.getItem('dock-layout-v6') === null) {
        localStorage.setItem(
          'dock-layout-v6',
          JSON.stringify({
            layoutVersion: 6,
            widthPreset: 'compact',
            leftZone: [],
            leftPanels: [],
            rightZone: ['files', 'git', 'command-history', 'chat'],
            rightPanels: [],
            panelWidths: {},
          }),
        );
      }
      if (!freshWorkspace && localStorage.getItem('workspace-navigation-v1') === null) {
        localStorage.setItem(
          'workspace-navigation-v1',
          JSON.stringify({ sidebarWidth: 208, workspaceOrder: ['terminal', 'code', 'ai', 'ssh', 'unified'] }),
        );
      }
      const menu = {
        supported: true,
        available: true,
        enabled: false,
        stale: false,
        certificateTrusted: false,
        certificateThumbprint: 'E2E-CERTIFICATE',
        ...menuSeed,
      };
      localStorage.setItem('vrykell-ssh-workspace-view', sshWorkspaceView ?? 'manage');
      const menuActions: string[] = [];
      (window as unknown as { __MENU_ACTIONS__: string[] }).__MENU_ACTIONS__ = menuActions;
      const pendingLaunchDirectories = [...pendingDirs];
      (window as unknown as { __PENDING_LAUNCH_DIRECTORIES__: string[] }).__PENDING_LAUNCH_DIRECTORIES__ = pendingLaunchDirectories;
      let cbCounter = 0;
      const eventListeners = new Map<string, number>();
      const toolListeners = new Map<string, number>();
      const windowRoute = new URLSearchParams(location.search);
      const windowToken = windowRoute.get('toolWindow') ?? (window.name.startsWith('tool-') ? window.name.slice(5) : null);
      const detached = window.name.startsWith('app-');
      const windowLabel = detached ? window.name : windowToken ? `tool-${windowToken}` : 'main';
      if (workspaceWindows) Object.defineProperty(window, 'isTauri', { value: true });
      const toolChannel = new BroadcastChannel('mock-tool-windows');
      const toolPopups = new Map<string, Window>();
      const hiddenWorkspaces = new Map<string, { url: string; label: string; width: number; height: number }>();
      const windowSurface = (label: string) => localStorage.getItem(`e2e-window-surface:${label}`) ?? 'visible';
      const setWindowSurface = (label: string, state: 'visible' | 'hidden' | 'cloaked' | 'closed') =>
        localStorage.setItem(`e2e-window-surface:${label}`, state);
      const openPopup = ({ url, label, width, height }: { url: string; label: string; width: number; height: number }) => {
        const popup = window.open(url, label, `popup,width=${width},height=${height}`);
        if (!popup) throw new Error('Popup blocked');
        toolPopups.set(label, popup);
      };
      const windowOps: { command: string; label?: string; value?: unknown }[] = [];
      (window as unknown as { __WINDOW_OPS__: typeof windowOps }).__WINDOW_OPS__ = windowOps;
      type WorkspaceReply = 'peer-ready' | 'peer-verified' | 'detached-ready';
      const heldReplies = new Map<WorkspaceReply, ((reject: boolean) => void)[]>();
      (window as unknown as { __WORKSPACE_REPLIES__: unknown }).__WORKSPACE_REPLIES__ = {
        hold: (reply: WorkspaceReply) => heldReplies.set(reply, []),
        count: (reply: WorkspaceReply) => heldReplies.get(reply)?.length ?? 0,
        release: (reply: WorkspaceReply, reject = false) => {
          const pending = heldReplies.get(reply);
          heldReplies.delete(reply);
          for (const deliver of pending ?? []) deliver(reject);
        },
      };
      const receiveTool = (data: { event: string; label: string; payload: unknown }) => {
        windowOps.push({
          command: `received:${data.event}`,
          label: data.label,
          value: data.event === 'tauri://destroyed' ? data.payload : undefined,
        });
        if (data.label === windowLabel) {
          if (workspaceWindows && data.event === 'pty-moved' && Array.isArray(data.payload)) {
            const epochs = data.payload.map((id) => Number(localStorage.getItem(`e2e-pty-epoch:${id}`) ?? 0));
            inputEpoch = Math.max(inputEpoch, ...epochs);
          }
          const reply =
            !workspaceWindows || !data.event.startsWith('workspace-handoff:')
              ? undefined
              : data.payload === true
                ? 'peer-ready'
                : data.payload === 'verified'
                  ? 'peer-verified'
                  : data.payload === 'ready' || (data.payload && typeof data.payload === 'object' && 'tabBounds' in data.payload)
                    ? 'detached-ready'
                    : undefined;
          const pending = reply && heldReplies.get(reply);
          if (pending) pending.push((reject = false) => emit(data.event, reject ? false : data.payload));
          else emit(data.event, data.payload);
        }
        const callback = toolListeners.get(`${data.event}:${data.label}`);
        if (callback !== undefined)
          (window as unknown as Record<string, (event: unknown) => void>)[`_${callback}`]?.({
            event: data.event,
            id: 0,
            payload: data.payload,
          });
      };
      toolChannel.onmessage = ({ data }: MessageEvent<{ event: string; label: string; payload: unknown }>) => receiveTool(data);
      (window as unknown as { __RECEIVE_TOOL__: typeof receiveTool }).__RECEIVE_TOOL__ = receiveTool;
      const sendTool = (data: { event: string; label: string; payload: unknown }) => {
        const target = data.label === 'main' ? (window.opener as Window | null) : toolPopups.get(data.label);
        const receive = target && !target.closed && (target as unknown as { __RECEIVE_TOOL__?: typeof receiveTool }).__RECEIVE_TOOL__;
        if (receive) receive(data);
        else toolChannel.postMessage(data);
      };
      let nativeFocused = true;
      let nativeMinimized = false;
      window.addEventListener('blur', () => {
        nativeFocused = false;
        if (windowToken) emit('tauri://blur', null);
      });
      window.addEventListener('focus', () => {
        nativeFocused = true;
        nativeMinimized = false;
        if (windowToken) emit('tauri://focus', null);
      });
      let fullscreen = false;
      let nativeMaximized = false;
      let nativePinned = false;
      const writes: string[] = [];
      const sshTrusts: Record<string, unknown>[] = [];
      const dialogs: Record<string, unknown>[] = [];
      const diagnosticsExports: Record<string, unknown>[] = [];
      /** Frontend diagnostic records the app sent, exposed so specs can check what the log keeps. */
      const diagnosticRecords: Record<string, unknown>[] = [];
      const spawns: Record<string, unknown>[] = [];
      const closes: Record<string, unknown>[] = [];
      (window as unknown as Record<string, unknown>).__SSH_TRUSTS__ = sshTrusts;
      (window as unknown as Record<string, unknown>).__SSH_DIALOGS__ = dialogs;
      (window as unknown as Record<string, unknown>).__DIAGNOSTICS_EXPORTS__ = diagnosticsExports;
      (window as unknown as Record<string, unknown>).__DIAGNOSTIC_RECORDS__ = diagnosticRecords;
      (window as unknown as Record<string, unknown>).__PTY_SPAWNS__ = spawns;
      (window as unknown as Record<string, unknown>).__PTY_CLOSES__ = closes;
      let hostKnown = sshHost === 'known';
      const trustedHosts = new Set<string>();
      let clipboardText = '';
      let clipboardFiles: { paths: string[]; mode: string } | null = null;
      const signals: { id: string; sig: number }[] = [];
      const killAttempts = new Map<string, number>();
      const resizes: { cols: number; rows: number }[] = [];
      const fsOps: { op: string; path: string; newName?: string }[] = [];
      /** Entries created by the mock (visible to later listings, so a spec can assert "create then rename immediately"). */
      const createdEntries: { name: string; path: string; is_dir: boolean }[] = [];
      const sshOps: { op: string; path: string; newName?: string; destDir?: string }[] = [];
      const downloads: Record<string, unknown>[] = [];
      const revealed: string[] = [];
      /** URLs handed to the system browser (plugin:opener|open_url). */
      const openedUrls: string[] = [];
      /** Paths handed to the system default application (plugin:opener|open_path). */
      const opened: string[] = [];
      /** Permission answers the page sent, so a spec can assert what the click produced. */
      const answered: { toolCallId: string; optionId: string | null }[] = [];
      /** Harness commands the page invoked, in order: one open per tab, never two. */
      const acpCalls: string[] = [];
      let acpSessionCount = 0;
      /** Mirrors the backend's app-private root for sessions started without a chosen folder. */
      const acpWorkspace = 'C:/Users/e2e/AppData/Local/com.vrykell.app/acp-workspace';
      let acpServers = JSON.parse(localStorage.getItem('mock-acp-servers') ?? 'null') as Array<Record<string, unknown>> | null;
      acpServers ??= [{ name: 'Fake ACP', command: 'node', args: ['scripts/fake-acp-agent.mjs'], env: {}, cwd: '', enabled: true }];
      /** The transcript mock mirrors the real SQLite store closely enough to survive a reload. */
      const acpTranscripts = JSON.parse(localStorage.getItem('mock-acp-transcripts') ?? '{}') as Record<string, Record<string, unknown>>;
      const acpTranscriptKey = (harness: string, sessionId: string) => JSON.stringify([harness, sessionId]);
      const persistAcpTranscripts = () => localStorage.setItem('mock-acp-transcripts', JSON.stringify(acpTranscripts));
      /** Native picker invocations the page made, so a spec can assert the mode it asked for. */
      const pickCalls: { mode: string }[] = [];
      const activeProfile = models.find((profile) => profile.id === active);
      const aiConfig: { hasKey: boolean; baseUrl: string; model: string } = {
        hasKey: true,
        baseUrl: activeProfile?.baseUrl ?? 'https://api.openai.com/v1',
        model: activeProfile?.model ?? '',
      };
      // ── AI multi-model configuration (read and written by the settings page's model configuration) ──
      const aiModels: { id: string; name: string; provider: string; baseUrl: string; model: string }[] = models;
      let aiActive = activeProfile?.id ?? '';
      let aiProvider: string = activeProfile?.provider ?? 'openai-compatible';
      /** Providers (endpoint ids) that hold a key in this mock; the local endpoint starts with one. */
      const aiProviderKeys = new Set<string>(['openai-compatible|http://127.0.0.1:11434/v1']);
      let aiHasTavily = false;
      const aiKeyCalls: { provider: string; key?: string }[] = [];
      const aiModelCalls: { kind: string; models?: unknown[]; active?: string; id?: string }[] = [];
      // ── Skill system ──
      const skills: Record<string, unknown>[] = skillsSeed;
      const skillOps: { op: string; name: string; trusted?: boolean | null; enabled?: boolean | null; prompt?: string }[] = [];
      // ── MCP ──
      const mcpServers: Record<string, unknown>[] = [
        {
          name: '文件系统',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem'],
          url: '',
          env: {},
          enabled: true,
          connected: true,
          toolCount: 3,
        },
      ];
      const mcpOps: { op: string; name: string; config?: unknown }[] = [];
      // ── Tool authorization (mirror of the Rust-side policy) ──
      const policyLevels: Record<string, string> = {
        run_command: 'ask',
        read_file: 'allow',
        write_file: 'ask',
        edit_file: 'ask',
        list_dir: 'allow',
        search_files: 'allow',
        web_search: 'allow',
        web_fetch: 'allow',
        web_crawl: 'allow',
        read_terminal: 'allow',
        terminal_keys: 'ask',
        use_skill: 'allow',
        install_skill: 'ask',
        mcp: 'ask',
        memory: 'allow',
      };
      const policyOps: { op: string; tool?: string; level?: string }[] = [];
      /** Session approvals (whole tool or one command shape), mirroring the Rust sets. */
      const sessionGrants = new Set<string>();
      const shapeGrants = new Set<string>();
      const approvalScopes: string[] = [];
      /** Shape the card would be labelled with; the real derivation lives in Rust and is unit-tested there. */
      const mockShape = (tool: string, args: Record<string, unknown>): string | null => {
        if (tool !== 'run_command') return null;
        const command = String(args.command ?? '').trim();
        const words = command.split(/\s+/).filter((word) => word && !word.startsWith('-'));
        if (words.length === 0) return null;
        return words.length > 1 ? `${words[0]} ${words[1]}` : words[0];
      };
      let leaseCounter = 0;
      const nextLease = () => `e2e-lease-${++leaseCounter}`;
      // ── Memory ──
      const memory: import('../src/features/agent/services/platform').MemoryRecord[] = [
        {
          id: 'legacy',
          key: 'legacy:memory.md:0',
          content: 'Old editor preference',
          scope: 'global',
          status: 'pending',
          source: 'memory.md',
          updatedAt: 1,
          expiresAt: 1,
          revision: 1,
        },
      ];
      // ── Theme ──
      const theme = {
        opacity: 1,
        backgroundImage: null,
        vars: {} as Record<string, string>,
        ...JSON.parse(localStorage.getItem('e2e-theme-config') || '{}'),
      };
      // ── Search / history ──
      const historyEntries: Record<string, unknown>[] = [
        { command: 'npm run dev', cwd: '/home/e2e/project', timestamp: Date.now() - 1000, exit_code: 0 },
        { command: 'git status', cwd: '/home/e2e/project', timestamp: Date.now() - 2000, exit_code: 0 },
        { command: 'echo hello-e2e', cwd: '/home/e2e', timestamp: Date.now() - 3000, exit_code: 0 },
      ];
      const searchCalls: { cmd: string; args: Record<string, unknown> }[] = [];
      const windowFrameCalls: { label: string; color: string }[] = [];
      const sshConnections: Record<string, unknown>[] = [
        {
          id: 'ssh-1',
          name: '生产服务器',
          host: 'prod.example.com',
          port: 22,
          user: 'root',
          password: '',
          authMethod: 'password',
          lastOpenedAt: null,
          hasPassword: true,
        },
      ];
      const terminalPayload = (id: string, kind = 'local', cwd = '', shellType = 'bash', ssh?: Record<string, string>) =>
        JSON.stringify({ layout: { type: 'leaf', terminal: { id, kind, cwd, shellType, ...(ssh ? { ssh } : {}) } } });
      const mockSessions: Record<string, unknown>[] = [
        {
          id: 't1',
          title: '终端',
          status: 'active',
          created_at: Date.now(),
          closed_at: null,
          block_count: 2,
          cwd: '',
          group_id: null,
          sort_order: 0,
          kind: 'local',
          payload: terminalPayload('t1#0'),
        },
        {
          id: 'hist-1',
          title: '旧的调试会话',
          status: 'historical',
          created_at: Date.now() - 1000,
          closed_at: Date.now() - 500,
          block_count: 5,
          cwd: '',
          group_id: null,
          sort_order: 0,
          kind: 'local',
          payload: terminalPayload('hist-1#0'),
        },
        ...(groupedHistoricalSession
          ? [
              {
                id: 'hist-group-1',
                title: '归档分组中的会话',
                status: 'historical',
                created_at: Date.now() - 2000,
                closed_at: Date.now() - 1000,
                block_count: 1,
                cwd: '/project/docs',
                group_id: 'archived-group',
                sort_order: 0,
                kind: 'local',
                payload: terminalPayload('hist-group-1#0', 'local', '/project/docs'),
              },
              {
                id: 'hist-group-2',
                title: 'Backend',
                status: 'historical',
                created_at: Date.now() - 3000,
                closed_at: Date.now() - 10 * 86400000,
                block_count: 0,
                cwd: '/srv/backend',
                group_id: 'archived-group',
                sort_order: 1,
                kind: 'ssh',
                payload: terminalPayload('hist-group-2#0', 'ssh', '/srv/backend', 'bash', { host: 'project.test', user: 'dev' }),
              },
              {
                id: 'hist-group-3',
                title: 'Frontend',
                status: 'historical',
                created_at: Date.now() - 4000,
                closed_at: Date.now() - 2000,
                block_count: 0,
                cwd: '/project/web',
                group_id: 'archived-group',
                sort_order: 2,
                kind: 'local',
                payload: terminalPayload('hist-group-3#0', 'local', '/project/web'),
              },
            ]
          : []),
      ];
      const mockGroups: Record<string, unknown>[] = groupedHistoricalSession
        ? [
            {
              id: 'archived-group',
              title: '已归档分组',
              sort_order: 0,
              collapsed: false,
              created_at: Date.now() - 3000,
              session_count: 0,
              archived: true,
            },
          ]
        : [];
      const mockChatMessages: Record<string, unknown>[] = [];
      const createdSessions = new Map<string, Record<string, unknown>>();
      const savedGroups = localStorage.getItem('mock-reviewed-tab-groups');
      const savedSessions = localStorage.getItem('mock-reviewed-tab-sessions');
      if (savedGroups && savedSessions) {
        mockGroups.splice(0, mockGroups.length, ...JSON.parse(savedGroups));
        mockSessions.splice(0, mockSessions.length, ...JSON.parse(savedSessions));
      }
      const mockConversations: Record<string, unknown>[] = [];
      const mockConversationMessages: Record<string, unknown>[] = [];
      let conversationsLoaded = false;
      const saveConversations = () => {
        localStorage.setItem('e2e-conversations', JSON.stringify(mockConversations));
        localStorage.setItem('e2e-conversation-messages', JSON.stringify(mockConversationMessages));
      };
      const sessionPayloads: { id: string; payload: string }[] = [];
      let pendingCmd = '';
      let integrationEnabled = enableIntegration;
      let sshSession = false;
      (window as unknown as Record<string, unknown>).__AI_MODELS__ = aiModels;
      (window as unknown as Record<string, unknown>).__PTY_WRITES__ = writes;
      (window as unknown as Record<string, unknown>).__CLIPBOARD_TEXT__ = clipboardText;
      (window as unknown as Record<string, unknown>).__PTY_SIGNALS__ = signals;
      (window as unknown as Record<string, unknown>).__PTY_RESIZES__ = resizes;
      (window as unknown as Record<string, unknown>).__FS_OPS__ = fsOps;
      (window as unknown as Record<string, unknown>).__SSH_OPS__ = sshOps;
      (window as unknown as Record<string, unknown>).__DOWNLOADS__ = downloads;
      (window as unknown as Record<string, unknown>).__REVEALED__ = revealed;
      (window as unknown as Record<string, unknown>).__OPENED_URLS__ = openedUrls;
      (window as unknown as Record<string, unknown>).__OPENED__ = opened;
      (window as unknown as Record<string, unknown>).__ACP_ANSWERED__ = answered;
      (window as unknown as Record<string, unknown>).__ACP_CALLS__ = acpCalls;
      // Lets a spec push exactly what the backend would push for a harness session.
      (window as unknown as Record<string, unknown>).__EMIT_EVENT__ = (event: string, payload: unknown) => emit(event, payload);
      (window as unknown as Record<string, unknown>).__PICK_CALLS__ = pickCalls;
      (window as unknown as Record<string, unknown>).__SESSION_PAYLOADS__ = sessionPayloads;
      (window as unknown as Record<string, unknown>).__AI_KEY_CALLS__ = aiKeyCalls;
      (window as unknown as Record<string, unknown>).__AI_MODEL_CALLS__ = aiModelCalls;
      (window as unknown as Record<string, unknown>).__SKILL_OPS__ = skillOps;
      (window as unknown as Record<string, unknown>).__MCP_SERVERS__ = mcpServers;
      (window as unknown as Record<string, unknown>).__MCP_OPS__ = mcpOps;
      (window as unknown as Record<string, unknown>).__MEMORY__ = memory;
      (window as unknown as Record<string, unknown>).__THEME__ = theme;
      (window as unknown as Record<string, unknown>).__SEARCH_CALLS__ = searchCalls;
      (window as unknown as Record<string, unknown>).__POLICY_OPS__ = policyOps;
      (window as unknown as Record<string, unknown>).__POLICY_LEVELS__ = policyLevels;
      (window as unknown as Record<string, unknown>).__APPROVAL_SCOPES__ = approvalScopes;
      (window as unknown as Record<string, unknown>).__WINDOW_FRAME_CALLS__ = windowFrameCalls;

      const A = '\x1b]133;A\x07';
      const C = '\x1b]133;C\x07';
      const D = (ec: number) => `\x1b]133;D;${ec}\x07`;
      const encodeText = (text: string) => btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(''));
      const E = (cmd: string) => `\x1b]133;E;${encodeText(cmd)}\x07`;
      const G = (branch: string) => `\x1b]133;G;${encodeText(branch)}\x07`;
      const OSC7 = (p: string) => `\x1b]7;file://host${p}\x07`;

      function emit(event: string, payload: unknown) {
        const cbId = eventListeners.get(event);
        if (cbId !== undefined) {
          (window as unknown as Record<string, (e: unknown) => void>)[`_${cbId}`]?.({ event, id: 0, payload });
        }
      }

      /** Alt-screen CSI direction: true = enter (h), false = exit (l), null = not alt.
       *  Inspects every parameter so a mode combined with other DEC private modes is recognized. */
      function altDirection(seq: string): boolean | null {
        if (!seq.startsWith('\x1b[?')) return null;
        const body = seq.slice(3);
        const finalByte = body.slice(-1);
        if (finalByte !== 'h' && finalByte !== 'l') return null;
        if (
          !body
            .slice(0, -1)
            .split(';')
            .some((param) => param === '1049' || param === '1047' || param === '47')
        )
          return null;
        return finalByte === 'h';
      }

      /** Minimal OSC/alt scanner: splits the raw byte stream into frontend `DispatchEvent`s (mirrors the Rust StreamScanner). */
      function scanEvents(chunk: string): { kind: string; text?: string; code?: string; payload?: string; raw?: string }[] {
        const events: { kind: string; text?: string; code?: string; payload?: string; raw?: string }[] = [];
        const flushData = (end: number) => {
          if (end > textStart) events.push({ kind: 'data', text: chunk.slice(textStart, end) });
        };
        let textStart = 0;
        let i = 0;
        while (i < chunk.length) {
          if (chunk.charCodeAt(i) !== 0x1b) {
            i++;
            continue;
          }
          if (i + 1 >= chunk.length) break;
          const next = chunk[i + 1]!;
          if (next === ']') {
            const rest = chunk.slice(i + 2);
            const bel = rest.indexOf('\x07');
            const st = rest.indexOf('\x1b\\');
            let end = -1;
            let termLen = 0;
            if (bel !== -1 && (st === -1 || bel < st)) {
              end = i + 2 + bel;
              termLen = 1;
            } else if (st !== -1) {
              end = i + 2 + st;
              termLen = 2;
            } else break;
            const raw = chunk.slice(i, end + termLen);
            const body = chunk.slice(i + 2, end);
            const semi = body.indexOf(';');
            let code = body;
            let payload = '';
            if (semi !== -1) {
              const num = body.slice(0, semi);
              const rest2 = body.slice(semi + 1);
              if (num === '133') {
                const semi2 = rest2.indexOf(';');
                if (semi2 === -1) {
                  code = `133;${rest2}`;
                } else {
                  code = `133;${rest2.slice(0, semi2)}`;
                  payload = rest2.slice(semi2 + 1);
                }
              } else {
                code = num;
                payload = rest2;
              }
            }
            flushData(i);
            events.push({ kind: 'osc', code, payload, raw });
            i = end + termLen;
            textStart = i;
          } else if (next === '[') {
            let j = i + 2;
            while (j < chunk.length && /[0-9;?]/.test(chunk[j]!)) j++;
            if (j >= chunk.length) break;
            const seq = chunk.slice(i, j + 1);
            const alt = altDirection(seq);
            if (alt !== null) {
              flushData(i);
              events.push({ kind: alt ? 'altEnter' : 'altExit', raw: seq });
              textStart = j + 1;
            }
            i = j + 1;
          } else {
            i++;
          }
        }
        flushData(chunk.length);
        return events;
      }

      let inputEpoch = 0;
      function emitOutput(data: string) {
        const events = scanEvents(data);
        if (
          events.some(
            (event) =>
              event.kind === 'altEnter' ||
              event.kind === 'altExit' ||
              (event.kind === 'osc' && ['133;A', '133;C', '133;D'].includes(event.code)),
          )
        )
          inputEpoch++;
        const epoch = inputEpoch;
        setTimeout(() => emit('pty-output', { id: 'e2e-session', events, inputEpoch: epoch }), 10);
      }

      /** Send the initial prompt, switching the scene from classic to blockList.
       *  Order matches the real RC (shell_integration.rs: OSC7 → D → A → G) so cwd attribution cannot regress. */
      function emitInitialPrompt(cwd = '/home/e2e/project') {
        if (!integrationEnabled) return;
        const ready = enableReadyMarker ? '\x1b]133;B\x07' : '';
        emitOutput(`${OSC7(cwd)}${A}~/project${G('main')} $ ${ready}`);
      }

      /** Send OSC 133 sequences to simulate shell integration output */
      function emitOsc133(data: string): string[] {
        if (!integrationEnabled) {
          return [data];
        }

        // Accumulate command text until a newline arrives
        pendingCmd += data;
        if (!pendingCmd.includes('\n') && !pendingCmd.includes('\r')) return [];

        const lines = pendingCmd.split(/[\r\n]+/);
        pendingCmd = lines.pop() ?? '';
        const results: string[] = [];

        for (const cmd of lines) {
          if (!cmd.trim()) continue;
          const clean = cmd.trim();
          const output = generateOutput(clean);
          if (!sshSession || sshPreexec) {
            results.push(E(clean));
            results.push(C);
          }
          if (output) results.push(`${output}\r\n`);
          // Same order as the real RC: OSC7 comes before D/A
          results.push(OSC7('/home/e2e/project'));
          results.push(D(0));
          results.push(`${A}~/project${G('main')} $ ${enableReadyMarker ? '\x1b]133;B\x07' : ''}`);
        }
        return results;
      }

      /** Generate assertable output for a few fixed commands */
      function generateOutput(cmd: string): string {
        if (cmd === 'echo hello-e2e') return 'hello-e2e';
        if (cmd === 'echo e2e-block-test') return 'e2e-block-test';
        if (cmd.startsWith('echo ')) return cmd.slice(5);
        if (cmd === 'pwd') return '/home/e2e/project';
        if (cmd === 'ls') return 'Documents Downloads notes.txt';
        return '';
      }

      function buildOpenAiSse(text: string): string {
        const pieces: string[] = [];
        for (let i = 0; i < text.length; i += 24) pieces.push(text.slice(i, i + 24));
        const lines = [
          'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}',
        ];
        for (const p of pieces) {
          lines.push(
            `data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":${JSON.stringify(p)},"role":"assistant"},"finish_reason":null}]}`,
          );
        }
        lines.push(
          'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
        );
        // Streaming usage arrives on a final chunk without choices (the request asks for it).
        lines.push(
          'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
        );
        lines.push('data: [DONE]');
        return lines.join('\n\n') + '\n\n';
      }

      /** One streamed tool call: what the mocked model asks for before it can answer. */
      function buildAnthropicToolCallSse(name: string, input: unknown): string {
        const start = {
          type: 'message_start',
          message: {
            id: 'msg_tool',
            type: 'message',
            role: 'assistant',
            content: [],
            model: 'claude-sonnet-5',
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        };
        const blockStart = { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_e2e', name, input: {} } };
        const delta = {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
        };
        const lines = [
          `event: message_start\ndata: ${JSON.stringify(start)}`,
          `event: content_block_start\ndata: ${JSON.stringify(blockStart)}`,
          `event: content_block_delta\ndata: ${JSON.stringify(delta)}`,
          `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
          `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 12 } })}`,
          'event: message_stop\ndata: {"type":"message_stop"}',
        ];
        return lines.join('\n\n') + '\n\n';
      }

      /** Same scripted call in the OpenAI chunk format, which is the e2e default provider. */
      function buildOpenAiToolCallSse(name: string, input: unknown): string {
        const call = {
          index: 0,
          id: 'call_e2e',
          type: 'function',
          function: { name, arguments: JSON.stringify(input) },
        };
        const lines = [
          'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}',
          `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model: 'gpt-4o-mini', choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: null }] })}`,
          'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
          'data: [DONE]',
        ];
        return lines.join('\n\n') + '\n\n';
      }

      function buildAnthropicSse(text: string): string {
        const start = {
          type: 'message_start',
          message: {
            id: 'msg_01',
            type: 'message',
            role: 'assistant',
            content: [],
            model: 'claude-sonnet-5',
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 1 },
          },
        };
        const blockStart = { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } };
        const pieces: string[] = [];
        for (let i = 0; i < text.length; i += 24) pieces.push(text.slice(i, i + 24));
        const lines = [
          `event: message_start\ndata: ${JSON.stringify(start)}`,
          `event: content_block_start\ndata: ${JSON.stringify(blockStart)}`,
        ];
        for (const p of pieces) {
          lines.push(
            `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } })}`,
          );
        }
        lines.push(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`);
        lines.push(
          `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } })}`,
        );
        lines.push('event: message_stop\ndata: {"type":"message_stop"}');
        return lines.join('\n\n') + '\n\n';
      }

      (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (_event: string, eventId: number) => {
          for (const [key, id] of eventListeners) if (id === eventId) eventListeners.delete(key);
        },
      };
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: windowLabel }, currentWebview: { label: windowLabel }, windows: [{ label: windowLabel }] },
        transformCallback: (cb: (r: unknown) => void, once = false) => {
          const id = ++cbCounter;
          (window as unknown as Record<string, unknown>)[`_${id}`] = (response: unknown) => {
            cb(response);
            if (once) delete (window as unknown as Record<string, unknown>)[`_${id}`];
          };
          return id;
        },
        unregisterCallback: (id: number) => {
          delete (window as unknown as Record<string, unknown>)[`_${id}`];
        },
        convertFileSrc: (p: string) => p,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        invoke: async (cmd: string, args: any) => {
          // Read fixtures after every initialization script has had a chance to seed storage.
          if (!conversationsLoaded) {
            conversationsLoaded = true;
            mockConversations.push(...JSON.parse(localStorage.getItem('e2e-conversations') || '[]'));
            mockConversationMessages.push(...JSON.parse(localStorage.getItem('e2e-conversation-messages') || '[]'));
          }
          switch (cmd) {
            case 'editor_read_file': {
              const target = args.target as { path: string; connectionId?: string; encoding?: string };
              const key = JSON.stringify([target.connectionId || '', target.path]);
              const files = JSON.parse(localStorage.getItem('mock-editor-files') || '{}') as Record<string, string>;
              const missing = JSON.parse(localStorage.getItem('mock-editor-missing') || '[]') as string[];
              if (missing.includes(target.path) && !(key in files)) throw new Error('File not found');
              const text = files[key] ?? 'export const value = "working";\n';
              return {
                kind: target.path.endsWith('.svg') ? 'binary' : target.path.endsWith('.large') ? 'tooLarge' : 'text',
                text,
                revision: `mock:${text}`,
                encoding: target.encoding || 'utf8',
              };
            }
            case 'editor_save_file': {
              const target = args.target as { path: string; connectionId?: string };
              const key = JSON.stringify([target.connectionId || '', target.path]);
              const files = JSON.parse(localStorage.getItem('mock-editor-files') || '{}') as Record<string, string>;
              const before = files[key] ?? 'export const value = "working";\n';
              if (
                localStorage.getItem('mock-editor-save-error') ||
                (args.expected === 'new' ? key in files : args.expected !== `mock:${before}`)
              )
                throw new Error('The file changed on disk. Reload it before saving; your unsaved text is kept.');
              files[key] = String(args.text);
              localStorage.setItem('mock-editor-files', JSON.stringify(files));
              return `mock:${String(args.text)}`;
            }
            case 'git_snapshot': {
              const error = localStorage.getItem('mock-git-error');
              if (error) throw new Error(error);
              const snapshots = JSON.parse(localStorage.getItem('mock-git-snapshots') || '{}') as Record<string, unknown>;
              const target = args.target as { cwd: string };
              if (snapshots[target.cwd]) return snapshots[target.cwd];
              return JSON.parse(
                localStorage.getItem('mock-git-snapshot') ??
                  JSON.stringify({
                    root: '/home/e2e/project',
                    branch: 'main',
                    remotes: ['origin'],
                    upstream: 'origin/main',
                    ahead: 1,
                    behind: 2,
                    entries: [
                      { path: 'src/main.ts', previousPath: null, indexStatus: 'M', worktreeStatus: 'M' },
                      { path: 'new file.ts', previousPath: null, indexStatus: '?', worktreeStatus: '?' },
                      { path: 'image.svg', previousPath: null, indexStatus: ' ', worktreeStatus: 'M' },
                      { path: 'conflict.ts', previousPath: null, indexStatus: 'U', worktreeStatus: 'U' },
                    ],
                  }),
              );
            }
            case 'git_diff':
              return {
                original: args.scope === 'staged' ? 'export const value = "base";\n' : 'export const value = "staged";\n',
                modified: args.scope === 'staged' ? 'export const value = "staged";\n' : 'export const value = "working";\n',
                kind: args.path === 'image.svg' ? 'binary' : 'text',
              };
            case 'git_change_file': {
              const repository = await (
                window as unknown as {
                  __TAURI_INTERNALS__: {
                    invoke: (
                      command: string,
                      args: unknown,
                    ) => Promise<{ entries: { path: string; indexStatus: string; worktreeStatus: string }[] }>;
                  };
                }
              ).__TAURI_INTERNALS__.invoke('git_snapshot', { target: args.target });
              const entry = repository.entries.find((entry) => entry.path === args.path);
              if (entry) {
                if (args.action === 'stage' || args.action === 'resolve') {
                  entry.indexStatus = entry.indexStatus === '?' ? 'A' : 'M';
                  entry.worktreeStatus = ' ';
                } else if (args.action === 'discard') {
                  if (entry.indexStatus === '?') repository.entries = repository.entries.filter((item) => item.path !== args.path);
                  else {
                    entry.worktreeStatus = ' ';
                    if (entry.indexStatus === ' ') repository.entries = repository.entries.filter((item) => item.path !== args.path);
                  }
                } else {
                  entry.worktreeStatus = entry.indexStatus === 'A' ? '?' : 'M';
                  entry.indexStatus = entry.indexStatus === 'A' ? '?' : ' ';
                }
              }
              localStorage.setItem('mock-git-snapshot', JSON.stringify(repository));
              return;
            }
            case 'git_commit_context':
              return 'Staged files:\nM src/main.ts\n\nStaged patch:\n-export const value = "base";\n+export const value = "staged";';
            case 'git_branches':
              return ['main', 'feature/review'];
            case 'git_references':
              return JSON.parse(
                localStorage.getItem('mock-git-references') ||
                  JSON.stringify([
                    { name: 'refs/heads/main', shortName: 'main', kind: 'branch', hash: 'a'.repeat(40) },
                    { name: 'refs/heads/feature/review', shortName: 'feature/review', kind: 'branch', hash: 'b'.repeat(40) },
                    { name: 'refs/remotes/origin/main', shortName: 'origin/main', kind: 'remote', hash: 'c'.repeat(40) },
                    { name: 'refs/tags/v1.0', shortName: 'v1.0', kind: 'tag', hash: 'a'.repeat(40) },
                  ]),
              );
            case 'git_edit_reference': {
              const operations = JSON.parse(localStorage.getItem('mock-git-ref-operations') || '[]') as unknown[];
              operations.push(args);
              localStorage.setItem('mock-git-ref-operations', JSON.stringify(operations));
              const repository = JSON.parse(localStorage.getItem('mock-git-snapshot') || '{}') as Record<string, unknown>;
              const error = localStorage.getItem('mock-git-ref-error');
              if (error) {
                if (args.action === 'merge' || args.action === 'rebase') repository.operation = args.action;
                localStorage.setItem('mock-git-snapshot', JSON.stringify(repository));
                throw new Error(error);
              }
              if (args.action === 'abortMerge' || args.action === 'abortRebase' || args.action === 'continueRebase')
                repository.operation = null;
              localStorage.setItem('mock-git-snapshot', JSON.stringify(repository));
              return;
            }
            case 'git_worktrees':
              return JSON.parse(
                localStorage.getItem('mock-git-worktrees') ||
                  JSON.stringify([
                    { path: '/home/e2e/project', branch: 'main', head: 'abc', detached: false, bare: false, locked: null, prunable: null },
                    {
                      path: '/home/e2e/feature',
                      branch: 'feature/review',
                      head: 'def',
                      detached: false,
                      bare: false,
                      locked: 'in use',
                      prunable: null,
                    },
                  ]),
              );
            case 'git_switch_branch': {
              const repository = JSON.parse(localStorage.getItem('mock-git-snapshot') || '{}') as Record<string, unknown>;
              repository.branch = args.branch;
              localStorage.setItem('mock-git-snapshot', JSON.stringify(repository));
              return;
            }
            case 'git_operate': {
              const operations = JSON.parse(localStorage.getItem('mock-git-operations') || '[]') as unknown[];
              operations.push(args);
              localStorage.setItem('mock-git-operations', JSON.stringify(operations));
              const error = localStorage.getItem('mock-git-operation-error');
              if (error) throw new Error(error);
              const repository = await (
                window as unknown as {
                  __TAURI_INTERNALS__: {
                    invoke: (
                      command: string,
                      args: unknown,
                    ) => Promise<{
                      entries: { path: string; indexStatus: string; worktreeStatus: string }[];
                      ahead: number;
                      behind: number;
                    }>;
                  };
                }
              ).__TAURI_INTERNALS__.invoke('git_snapshot', { target: args.target });
              if (args.operation === 'commit') {
                repository.entries = repository.entries.filter((entry) => {
                  if (entry.indexStatus === ' ' || entry.indexStatus === '?') return true;
                  entry.indexStatus = ' ';
                  return entry.worktreeStatus !== ' ';
                });
                repository.ahead = (repository.ahead ?? 0) + 1;
              } else if (args.operation === 'stageAll') {
                repository.entries.forEach((entry) => {
                  entry.indexStatus = entry.indexStatus === '?' ? 'A' : 'M';
                  entry.worktreeStatus = ' ';
                });
              } else if (args.operation === 'unstageAll') {
                repository.entries.forEach((entry) => {
                  if (entry.indexStatus !== ' ' && entry.indexStatus !== '?') {
                    entry.worktreeStatus = entry.indexStatus === 'A' ? '?' : 'M';
                    entry.indexStatus = entry.indexStatus === 'A' ? '?' : ' ';
                  }
                });
              } else if (args.operation === 'push') repository.ahead = 0;
              else if (args.operation === 'pull') repository.behind = 0;
              else if (args.operation === 'sync') {
                repository.ahead = 0;
                repository.behind = 0;
              }
              localStorage.setItem('mock-git-snapshot', JSON.stringify(repository));
              return;
            }
            case 'command_history_context':
              return {
                root: args.root || String(args.cwd).replace(/\/src-tauri\/?$/, ''),
                platform: args.connectionId ? 'remote POSIX' : 'linux',
                files: args.includeFiles ? [{ path: 'package.json', text: '{"scripts":{"build":"vite build"}}' }] : [],
              };
            case 'command_history_preferences':
              return JSON.parse(localStorage.getItem(`mock-command-history-preferences:${args.scope}`) || 'null');
            case 'command_history_save_preferences':
              localStorage.setItem(`mock-command-history-preferences:${args.scope}`, JSON.stringify(args.payload));
              return undefined;
            case 'command_history_record': {
              const runs = JSON.parse(localStorage.getItem('mock-command-history-runs') || '[]') as Record<string, unknown>[];
              const removed = JSON.parse(localStorage.getItem('mock-command-history-removed-runs') || '[]') as string[];
              if (removed.includes(args.entry.id)) return undefined;
              const index = runs.findIndex((run) => run.id === args.entry.id);
              if (index >= 0) runs[index] = args.entry;
              else runs.push(args.entry);
              localStorage.setItem('mock-command-history-runs', JSON.stringify(runs));
              return undefined;
            }
            case 'command_history_mutate': {
              const change = args.change as {
                target: string;
                root: string;
                scope: string;
                original: { shell: string; cwd: string; command: string } | null;
                draft: { name: string; shell: string; cwd: string; command: string } | null;
                preferences: unknown;
              };
              let runs = JSON.parse(localStorage.getItem('mock-command-history-runs') || '[]') as Record<string, unknown>[];
              const matches = (run: Record<string, unknown>, key: NonNullable<typeof change.original>) =>
                run.target === change.target && run.shell === key.shell && run.cwd === key.cwd && run.command === key.command;
              const previous = change.original ? runs.filter((run) => matches(run, change.original!)) : [];
              const same =
                change.original &&
                change.draft &&
                change.original.shell === change.draft.shell &&
                change.original.cwd === change.draft.cwd &&
                change.original.command === change.draft.command;
              if (change.draft && change.original && !previous.length)
                throw new Error('This command no longer exists. Refresh the history and try again.');
              if (change.draft && !same && runs.some((run) => matches(run, change.draft!)))
                throw new Error('A command with this text already exists in this directory.');
              if (same) runs = runs.map((run) => (previous.includes(run) ? { ...run, name: change.draft!.name } : run));
              else {
                const removed = JSON.parse(localStorage.getItem('mock-command-history-removed-runs') || '[]') as string[];
                localStorage.setItem(
                  'mock-command-history-removed-runs',
                  JSON.stringify([...new Set([...removed, ...previous.map((run) => String(run.id))])]),
                );
                runs = runs.filter((run) => !previous.includes(run));
                if (change.draft)
                  runs.push({
                    id: `manual:${crypto.randomUUID()}`,
                    target: change.target,
                    ...change.draft,
                    timestamp: Date.now(),
                    runCount: 0,
                    status: 'unknown',
                    exitCode: null,
                  });
              }
              localStorage.setItem('mock-command-history-runs', JSON.stringify(runs));
              localStorage.setItem(`mock-command-history-preferences:${change.scope}`, JSON.stringify(change.preferences));
              return change.preferences;
            }
            case 'command_history_list': {
              const runs = JSON.parse(localStorage.getItem('mock-command-history-runs') || '[]') as Record<string, unknown>[];
              const merged = new Map<string, Record<string, unknown>>();
              for (const run of runs.filter(
                (run) => run.target === args.target && (run.cwd === args.root || String(run.cwd).startsWith(`${args.root}/`)),
              )) {
                const key = JSON.stringify([run.shell, run.cwd, run.command]);
                const previous = merged.get(key);
                merged.set(key, {
                  ...(Number(previous?.timestamp ?? 0) > Number(run.timestamp) ? previous : run),
                  name: String(run.name || previous?.name || ''),
                  runCount: Number(previous?.runCount ?? 0) + Number(run.runCount ?? 1),
                });
              }
              return [...merged.values()].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
            }
            case 'pty_spawn': {
              spawns.push(args);
              sshSession = Boolean(args.ssh);
              // Send the initial prompt only after the listener is registered, so nothing is lost
              setTimeout(() => emitInitialPrompt(terminalDirectories ? args.cwd || '/home/e2e/project' : undefined), 20);
              return 'e2e-session';
            }
            case 'pty_write': {
              if (args.expectedEpoch !== undefined && args.expectedEpoch !== inputEpoch) throw new Error('terminal input target changed');
              writes.push(args.data as string);
              // Fake shell plus OSC 133 shell integration
              const chunks = emitOsc133(args.data as string);
              const data = chunks.length > 0 ? chunks.join('') : (args.data as string);
              emitOutput(data);
              return undefined;
            }
            case 'pty_resize':
              resizes.push({ cols: args.cols as number, rows: args.rows as number });
              return undefined;
            case 'pty_input_epoch':
              return inputEpoch;
            case 'pty_move_to_window':
              windowOps.push({ command: cmd, label: args.target as string, value: args.moves });
              if (!(args.moves as { inputEpoch: number }[]).every((move) => move.inputEpoch === inputEpoch)) {
                throw new Error('The terminal changed during the move');
              }
              for (const move of args.moves as { id: string; inputEpoch: number }[]) {
                localStorage.setItem(`e2e-pty-epoch:${move.id}`, String(move.inputEpoch));
              }
              sendTool({
                event: 'pty-moved',
                label: args.target as string,
                payload: (args.moves as { id: string }[]).map((move) => move.id),
              });
              return undefined;
            case 'pty_close':
              closes.push({ id: args.id });
              return undefined;
            case 'pty_close_all':
              return 0;
            case 'drag_workspace_window': {
              const state = window as unknown as {
                __WINDOW_DRAG_RELEASE__?: [number, number];
                __HOLD_WINDOW_DRAG__?: boolean;
                __WORKSPACE_DRAG__?: {
                  sample: (point: { x: number; y: number }) => void;
                  release: (point: { x: number; y: number }) => void;
                };
              };
              if (!args.moveWindow && !state.__HOLD_WINDOW_DRAG__) return null;
              windowOps.push({ command: cmd, label: windowLabel, value: args.moveWindow });
              if (!state.__HOLD_WINDOW_DRAG__) return state.__WINDOW_DRAG_RELEASE__ ?? null;
              return new Promise((resolve) => {
                let index = 0;
                const update = (window as unknown as Record<string, (event: unknown) => void>)[`_${args.updates.id}`];
                type Sample = { x: number; y: number; over?: string; client?: { x: number; y: number }; dock?: number };
                const cloakSource = (point: Sample | null) => {
                  if (!args.moveWindow || !args.dockable) return false;
                  const cloak = !!(point?.over && point.over !== windowLabel && point.client);
                  setWindowSurface(windowLabel, cloak ? 'cloaked' : 'visible');
                  return cloak;
                };
                state.__WORKSPACE_DRAG__ = {
                  sample: (point) => {
                    cloakSource(point);
                    update?.({ message: point, index: index++ });
                  },
                  release: (point) => {
                    const cloaked = cloakSource(point);
                    update?.({ end: true, index });
                    delete state.__WORKSPACE_DRAG__;
                    resolve(cloaked && point ? { ...point, dock: (point as Sample).dock ?? 17 } : point);
                  },
                };
              });
            }
            case 'restore_workspace_dock':
              windowOps.push({ command: cmd, label: windowLabel, value: args.dock });
              if (windowSurface(windowLabel) === 'cloaked') setWindowSurface(windowLabel, 'visible');
              return undefined;
            case 'plugin:clipboard-manager|write_text':
              clipboardText = args.text as string;
              (window as unknown as Record<string, string>).__CLIPBOARD_TEXT__ = clipboardText;
              return undefined;
            case 'plugin:clipboard-manager|read_text':
              // Tests may seed the clipboard by assigning __CLIPBOARD_TEXT__ before pasting.
              return (window as unknown as Record<string, string>).__CLIPBOARD_TEXT__ ?? clipboardText;
            case 'plugin:clipboard-manager|read_image':
              if ((window as unknown as { __CLIPBOARD_IMAGE__?: boolean }).__CLIPBOARD_IMAGE__) return 700;
              throw new Error('No clipboard image');
            case 'plugin:resources|close':
              return undefined;
            case 'clipboard_write_files': {
              clipboardFiles = { paths: args.paths as string[], mode: args.mode as string };
              (window as unknown as Record<string, unknown>).__CLIPBOARD_FILES__ = clipboardFiles;
              return undefined;
            }
            case 'pty_kill_foreground': {
              const id = args.id as string;
              const now = Date.now();
              const last = killAttempts.get(id);
              const escalate = last !== undefined && now - last < 3000;
              killAttempts.set(id, now);
              const sig = escalate ? 9 : 15;
              signals.push({ id, sig });
              return escalate ? 'kill' : 'term';
            }
            case 'ai_stream': {
              const id = args.id as string;
              const text = (window as unknown as Record<string, string>).__AI_REPLY__ ?? '';
              return new Promise<void>((resolve) => {
                const chunks: string[] = [];
                for (let i = 0; i < text.length; i += 24) chunks.push(text.slice(i, i + 24));
                let idx = 0;
                const next = () => {
                  if (idx >= chunks.length) {
                    resolve();
                    return;
                  }
                  emit('ai-chunk', { id, text: chunks[idx] });
                  idx += 1;
                  setTimeout(next, 20);
                };
                setTimeout(next, 10);
              });
            }
            case 'llm_stream': {
              // AI SDK proxy stream: the backend pushes events keyed by callback id; the browser mock is
              // equivalent to calling window[`_${id}`]({ index, message }), while Channel keeps index order and cleans up on end.
              // The request URL distinguishes the Anthropic / OpenAI SSE formats.
              const raw = args.onEvent as unknown;
              const idStr = typeof raw === 'string' ? raw : ((raw as { toJSON?: () => string })?.toJSON?.() ?? String(raw));
              const m = /__CHANNEL__:(\d+)/.exec(idStr);
              const cbId = m ? Number(m[1]) : null;
              const text = (window as unknown as Record<string, string>).__AI_REPLY__ ?? '';
              const url = (args.req as { url?: string })?.url ?? '';
              searchCalls.push({ cmd: 'llm_stream', args: { url, method: (args.req as { method?: string })?.method } });
              const isAnthropic = /anthropic|\/v1\/messages/.test(url);
              // generateText uses non-streaming JSON; streamText uses SSE (the request body carries "stream":true)
              const reqBody = (args.req as { body?: string })?.body ?? '';
              const wantsStream = /"stream"\s*:\s*true/.test(reqBody);
              const streamId = String((args as { id?: unknown }).id ?? '');
              const chunkDelayMs = Number((window as unknown as Record<string, number>).__AI_CHUNK_DELAY_MS__ ?? 0);
              setTimeout(() => {
                if (cbId === null) return;
                const win = window as unknown as Record<string, (msg: { index: number; message?: unknown; end?: boolean }) => void>;
                let idx = 0;
                const send = (message: unknown) => win[`_${cbId}`]?.({ index: idx++, message });
                const failure = (window as unknown as { __AI_CONNECTION_FAILURES__?: { remaining: number; retryable: boolean } })
                  .__AI_CONNECTION_FAILURES__;
                if (wantsStream && failure && failure.remaining > 0) {
                  failure.remaining--;
                  send({ kind: 'error', retryable: failure.retryable, message: 'Model connection interrupted' });
                  win[`_${cbId}`]?.({ index: idx, end: true });
                  return;
                }
                const pieces: unknown[] = [];
                let body: string;
                if (!wantsStream) {
                  pieces.push({ kind: 'started', status: 200, headers: [['content-type', 'application/json']] });
                  const completion = {
                    id: 'chatcmpl-1',
                    object: 'chat.completion',
                    model: 'gpt-4o-mini',
                    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
                    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
                  };
                  body = JSON.stringify(completion);
                } else {
                  pieces.push({ kind: 'started', status: 200, headers: [['content-type', 'text/event-stream']] });
                  const plan = (window as unknown as Record<string, { tool: string; args: unknown; arm?: number } | undefined>)
                    .__AI_TOOL_CALL__;
                  // Historical results precede the latest user request and must not disarm a new turn.
                  const history = (JSON.parse(reqBody) as { messages?: { role: string; content: unknown }[] }).messages ?? [];
                  const resultMessage = (message: { role: string; content: unknown }) =>
                    message.role === 'tool' ||
                    (Array.isArray(message.content) && message.content.some((part) => part?.type === 'tool_result'));
                  let latestUser = -1;
                  history.forEach((message, index) => {
                    if (message.role === 'user' && !resultMessage(message)) latestUser = index;
                  });
                  const hasToolResult = history.slice(latestUser + 1).some(resultMessage);
                  if (plan && (plan.arm ?? 0) > 0 && !hasToolResult) {
                    plan.arm = (plan.arm ?? 0) - 1;
                    body = isAnthropic ? buildAnthropicToolCallSse(plan.tool, plan.args) : buildOpenAiToolCallSse(plan.tool, plan.args);
                  } else {
                    body = isAnthropic ? buildAnthropicSse(text) : buildOpenAiSse(text);
                  }
                }
                const b64 = btoa(unescape(encodeURIComponent(body)));
                for (let i = 0; i < b64.length; i += 64) {
                  pieces.push({ kind: 'chunk', data: b64.slice(i, i + 64) });
                }
                pieces.push({ kind: 'done' });
                const finish = () => win[`_${cbId}`]?.({ index: idx, end: true });
                if (chunkDelayMs <= 0) {
                  // Default: the whole answer arrives at once.
                  for (const piece of pieces) send(piece);
                  finish();
                  return;
                }
                // A paced stream keeps the answer in flight long enough for a test to press Stop. An
                // aborted request stops sending without a terminal event, exactly like the Rust proxy.
                const flush = () => {
                  if ((window as unknown as { __LLM_ABORTED__?: Set<string> }).__LLM_ABORTED__?.has(streamId)) return;
                  const piece = pieces.shift();
                  if (piece === undefined) {
                    finish();
                    return;
                  }
                  send(piece);
                  setTimeout(flush, chunkDelayMs);
                };
                flush();
              }, 10);
              return new Promise(() => {});
            }
            case 'llm_abort': {
              // Rust cancels the request and returns silently, so the frontend stream settles on its
              // own through llmFetch's abort listener.
              const aborted = ((window as unknown as { __LLM_ABORTED__?: Set<string> }).__LLM_ABORTED__ ??= new Set<string>());
              aborted.add(String((args as { id?: unknown }).id ?? ''));
              return undefined;
            }
            case 'tool_policy_get':
              return { ...policyLevels };
            case 'tool_policy_set_level':
              policyOps.push({ op: 'set', tool: args.tool as string, level: args.level as string });
              policyLevels[args.tool as string] = args.level as string;
              return undefined;
            case 'tool_policy_clear_session_grants':
              policyOps.push({ op: 'clear-grants' });
              for (const grants of [sessionGrants, shapeGrants]) {
                for (const key of grants)
                  if (!args.conversationId || key.startsWith(`${String(args.conversationId)}\n`)) grants.delete(key);
              }
              return undefined;
            case 'authorize_tool_call': {
              // Mirrors the Rust table: deny → deny, allow → lease, ask → the approval card, and a
              // session approval (whole tool or one command shape) answers without the card. The
              // danger/credential heuristics and the shape derivation live in Rust (cargo tests).
              const request =
                (args as { request?: { tool?: string; mode?: string; conversationId?: string; args?: Record<string, unknown> } }).request ??
                {};
              const tool = String(request.tool ?? '');
              const mode = request.mode ?? 'standard';
              const level = mode === 'relaxed' ? 'allow' : mode === 'strict' ? 'ask' : (policyLevels[tool] ?? 'ask');
              if (level === 'deny') return { decision: 'deny', reason: 'policy.denied' };
              if (level === 'allow') return { decision: 'allow', lease: nextLease() };
              const shape = mockShape(tool, request.args ?? {});
              const owner = request.conversationId;
              if (owner && (sessionGrants.has(`${owner}\n${tool}`) || (shape && shapeGrants.has(`${owner}\n${shape}`)))) {
                return { decision: 'allow', lease: nextLease() };
              }
              return { decision: 'ask', shape };
            }
            case 'approve_tool_call': {
              const scope = String(args.scope ?? 'once');
              approvalScopes.push(scope);
              if (scope !== 'once' && !args.conversationId) return { decision: 'deny' };
              if (scope === 'session') sessionGrants.add(`${String(args.conversationId)}\n${String(args.tool ?? '')}`);
              if (scope === 'shape') {
                const shape = mockShape(String(args.tool ?? ''), (args.args ?? {}) as Record<string, unknown>);
                if (shape) shapeGrants.add(`${String(args.conversationId)}\n${shape}`);
              }
              return { decision: 'allow', lease: nextLease() };
            }
            case 'get_ai_config':
              return {
                has_key: [...aiProviderKeys].some((id) => id.startsWith('openai-compatible|')),
                base_url: aiConfig.baseUrl,
                model: aiConfig.model,
                provider: aiProvider,
                has_anthropic_key: [...aiProviderKeys].some((id) => id.startsWith('anthropic|')),
                has_gemini_key: [...aiProviderKeys].some((id) => id.startsWith('gemini|')),
                provider_keys: [...aiProviderKeys],
                has_tavily_key: aiHasTavily,
                models: aiModels,
                active_model: aiActive,
              };
            case 'set_ai_key':
              aiConfig.hasKey = true;
              return undefined;
            case 'clear_ai_key':
              aiConfig.hasKey = false;
              return undefined;
            case 'set_ai_base_url':
              aiConfig.baseUrl = args.baseUrl as string;
              return undefined;
            case 'set_ai_model':
              aiConfig.model = args.model as string;
              return undefined;
            case 'set_ai_provider':
              aiProvider = args.provider as string;
              return undefined;
            case 'set_ai_models': {
              aiModels.splice(0, aiModels.length, ...(args.models as typeof aiModels));
              aiActive = args.activeModel as string;
              const selected = aiModels.find((model) => model.id === aiActive);
              if (selected) {
                aiProvider = selected.provider;
                aiConfig.baseUrl = selected.baseUrl;
                aiConfig.model = selected.model;
              } else {
                aiActive = '';
                aiConfig.model = '';
              }
              aiModelCalls.push({ kind: 'set_models', models: args.models as unknown[], active: args.activeModel as string });
              return undefined;
            }
            case 'set_active_model': {
              aiActive = args.id as string;
              const selected = aiModels.find((model) => model.id === aiActive);
              if (selected) {
                aiProvider = selected.provider;
                aiConfig.baseUrl = selected.baseUrl;
                aiConfig.model = selected.model;
              }
              aiModelCalls.push({ kind: 'set_active', id: args.id as string });
              return undefined;
            }
            case 'set_provider_key': {
              aiKeyCalls.push({ provider: args.providerId as string, key: args.key as string });
              aiProviderKeys.add(args.providerId as string);
              return undefined;
            }
            case 'clear_provider_key': {
              aiKeyCalls.push({ provider: args.providerId as string });
              aiProviderKeys.delete(args.providerId as string);
              return undefined;
            }
            case 'provider_key_hint':
              return aiProviderKeys.has(args.providerId as string) ? 'sk-********abcd' : null;
            case 'provider_key_reveal':
              return aiProviderKeys.has(args.providerId as string) ? 'sk-test-key-1234abcd' : null;
            case 'provider_fetch_models':
              searchCalls.push({ cmd: 'provider_fetch_models', args });
              return ['gpt-4o', 'deepseek-chat', 'gemini-2.5-pro'];
            case 'set_tavily_key':
              aiHasTavily = true;
              aiKeyCalls.push({ provider: 'tavily', key: args.key as string });
              return undefined;
            case 'clear_tavily_key':
              aiHasTavily = false;
              return undefined;
            case 'web_search':
              searchCalls.push({ cmd: 'web_search', args });
              return { results: [{ title: 'Rust 官网', url: 'https://www.rust-lang.org', content: 'A language empowering everyone' }] };
            case 'web_fetch':
              searchCalls.push({ cmd: 'web_fetch', args });
              return {
                title: 'Rust 文档',
                url: args.url,
                text: '# 欢迎\n这是抓取到的正文',
                links: [{ text: '入门', url: 'https://doc.rust-lang.org/book' }],
              };
            case 'web_crawl':
              searchCalls.push({ cmd: 'web_crawl', args });
              return { pages: [{ title: '首页', url: args.startUrl, text: '爬到的第一页' }], truncated: false };
            // ── Skill system ──
            case 'list_skills':
              return skills.map((s) => ({ ...s }));
            case 'get_skill': {
              const sk = skills.find((s) => s.name === args.name);
              if (!sk) throw new Error(`未找到技能「${args.name}」`);
              return sk;
            }
            case 'set_skill_state': {
              const sk = skills.find((s) => s.name === args.name);
              if (sk) {
                if (args.trusted !== null && args.trusted !== undefined) sk.trusted = args.trusted;
                if (args.enabled !== null && args.enabled !== undefined) sk.enabled = args.enabled;
              }
              skillOps.push({
                op: 'set_state',
                name: args.name as string,
                trusted: args.trusted as boolean | null,
                enabled: args.enabled as boolean | null,
              });
              return undefined;
            }
            case 'remove_skill': {
              const i = skills.findIndex((s) => s.name === args.name);
              if (i >= 0) skills.splice(i, 1);
              skillOps.push({ op: 'remove', name: args.name as string });
              return undefined;
            }
            case 'install_skill_md': {
              const meta = {
                name: args.name,
                description: args.description,
                source: 'url',
                trusted: false,
                enabled: false,
                hasScripts: false,
                modified: false,
                files: ['SKILL.md'],
                dir: `/home/e2e/.vrykell/skills/${args.name}`,
                prompt: args.prompt,
              };
              const i = skills.findIndex((s) => s.name === args.name);
              if (i >= 0) skills[i] = meta;
              else skills.push(meta);
              skillOps.push({ op: 'install', name: args.name as string, prompt: args.prompt as string });
              return meta;
            }
            case 'read_skill_file':
              return `# ${args.relativePath}\n这是技能文件 ${args.name}/${args.relativePath} 的内容。`;
            case 'fetch_skill_registry':
              return [
                { name: '远程技能A', description: '来自 URL 的技能', prompt: '步骤…' },
                { name: '远程技能B', description: '另一个技能', prompt: '步骤…' },
              ];
            case 'import_skills_from_path':
              return [
                {
                  name: '导入技能',
                  description: '从目录导入',
                  source: 'local',
                  trusted: false,
                  enabled: false,
                  hasScripts: false,
                  modified: false,
                  files: ['SKILL.md'],
                  dir: args.path,
                  prompt: '导入的正文',
                },
              ];
            case 'find_skill_reference':
              return null;
            case 'shell_complete':
              return [];
            case 'warm_shell_completion':
              return null;

            // ── MCP ──
            case 'mcp_get_servers':
              return mcpServers.map((s) => ({ ...s }));
            case 'mcp_save_server': {
              const cfg = args.config as Record<string, unknown>;
              const existing = mcpServers.find((s) => s.name === cfg.name);
              const stored = { ...cfg, connected: existing?.connected ?? false, toolCount: existing?.toolCount ?? 0 };
              if (existing) Object.assign(existing, stored);
              else mcpServers.push(stored);
              mcpOps.push({ op: 'save', name: cfg.name as string, config: cfg });
              return undefined;
            }
            case 'mcp_remove_server': {
              const i = mcpServers.findIndex((s) => s.name === args.name);
              if (i >= 0) mcpServers.splice(i, 1);
              mcpOps.push({ op: 'remove', name: args.name as string });
              return undefined;
            }
            case 'mcp_toggle_server': {
              const s = mcpServers.find((x) => x.name === args.name);
              if (s) s.enabled = args.enabled;
              mcpOps.push({ op: 'toggle', name: args.name as string });
              return undefined;
            }
            case 'mcp_connect': {
              const s = mcpServers.find((x) => x.name === args.name);
              if (s) {
                s.connected = true;
                s.toolCount = 2;
              }
              mcpOps.push({ op: 'connect', name: args.name as string });
              return undefined;
            }
            case 'mcp_disconnect': {
              const s = mcpServers.find((x) => x.name === args.name);
              if (s) s.connected = false;
              mcpOps.push({ op: 'disconnect', name: args.name as string });
              return undefined;
            }
            case 'mcp_list_all_tools':
              return [{ server: '文件系统', name: 'read_file', description: '读取文件' }];
            case 'mcp_call_tool':
              return { ok: true, result: 'mcp 工具结果' };
            case 'authorize_ui_command':
              return nextLease();
            case 'memory_stats':
              return {
                total: memory.length,
                active: memory.filter((record) => record.status === 'active' && record.expiresAt > Date.now()).length,
                pending: memory.filter((record) => record.status === 'pending').length,
                inactive: memory.filter((record) => record.status === 'inactive').length,
                expired: memory.filter((record) => record.status === 'active' && record.expiresAt <= Date.now()).length,
              };
            case 'query_memories': {
              const input = args.input as { query?: string; scope?: string; includeInactive?: boolean; offset?: number; limit?: number };
              return memory
                .filter(
                  (record) =>
                    (!input.scope || ['global', input.scope].includes(record.scope)) &&
                    (input.includeInactive || (record.status === 'active' && record.expiresAt > Date.now())) &&
                    (input.includeInactive ||
                      record.scope !== 'global' ||
                      !input.scope ||
                      input.scope === 'global' ||
                      !memory.some(
                        (override) =>
                          override.scope === input.scope &&
                          override.key === record.key &&
                          override.status === 'active' &&
                          override.expiresAt > Date.now(),
                      )) &&
                    (!input.query || `${record.key} ${record.content}`.toLowerCase().includes(input.query.toLowerCase())),
                )
                .slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 20))
                .map((record) => ({ ...record }));
            }
            case 'save_memory': {
              const input = args.input as import('../src/features/agent/services/platform').MemoryWrite;
              const existing = memory.find((record) => record.id === input.id);
              if (input.id && (!existing || existing.revision !== input.expectedRevision))
                throw new Error('Memory changed. Reload before saving.');
              if (memory.some((record) => record.id !== input.id && record.scope === input.scope && record.key === input.key))
                throw new Error('Memory key already exists.');
              const record = {
                ...input,
                id: input.id ?? `memory-${Date.now()}`,
                revision: (existing?.revision ?? 0) + 1,
                updatedAt: Date.now(),
                expiresAt: input.expiresAt ?? Date.now() + 90 * 86_400_000,
              };
              if (existing) Object.assign(existing, record);
              else memory.push(record);
              return { ...record };
            }
            // ── Theme ──
            case 'apply_window_frame':
              windowFrameCalls.push({ label: windowLabel, color: 'system' });
              return undefined;
            case 'get_theme_config':
              // Real IPC serializes results; hand out copies so the store never aliases the mock.
              return { ...theme, vars: { ...theme.vars } };
            case 'set_theme_config':
              Object.assign(theme, args.config);
              localStorage.setItem('e2e-theme-config', JSON.stringify(theme));
              return undefined;
            case 'theme_export':
              return undefined;
            case 'theme_import': {
              const cfg = args.config ?? theme;
              Object.assign(theme, cfg);
              localStorage.setItem('e2e-theme-config', JSON.stringify(theme));
              return { ...theme, vars: { ...theme.vars } };
            }
            case 'get_theme_path':
              return '/home/e2e/.vrykell/theme.json';
            // ── Search / history ──
            case 'search_files':
              searchCalls.push({ cmd: 'search_files', args });
              return [
                {
                  path: '/home/e2e/project/notes.txt',
                  name: 'notes.txt',
                  is_dir: false,
                  size: 1234,
                  modified: Date.now() - 3600_000,
                  line: null,
                  snippet: null,
                },
              ];
            case 'search_history':
              searchCalls.push({ cmd: 'search_history', args });
              return historyEntries;
            case 'search_blocks':
              searchCalls.push({ cmd: 'search_blocks', args });
              return [
                {
                  id: 'b1',
                  session_id: 'hist-1',
                  pane_id: null,
                  command: 'npm run dev',
                  output_raw: 'o',
                  output_clean: 'dev server running',
                  exit_code: 0,
                  status: 'done',
                  started_at: Date.now() - 60000,
                  ended_at: Date.now() - 59000,
                  session_title: '终端',
                  session_status: 'historical',
                },
              ];
            case 'search_sessions':
              searchCalls.push({ cmd: 'search_sessions', args });
              return [
                {
                  id: 't1',
                  title: 'npm run dev',
                  status: 'active',
                  created_at: Date.now(),
                  closed_at: null,
                  block_count: 2,
                  cwd: '',
                  group_id: null,
                  sort_order: 0,
                  kind: 'local',
                  payload: terminalPayload('t1#0'),
                },
              ];
            case 'shell_launch_directory':
              return launchDirectory ?? null;
            case 'shell_take_forwarded_directories':
              return pendingLaunchDirectories.splice(0);
            case 'context_menu_status':
              return { ...menu };
            case 'context_menu_manage': {
              const action = args.action as string;
              menuActions.push(action);
              if (action === 'trust') menu.certificateTrusted = true;
              if (action === 'untrust') menu.certificateTrusted = false;
              if (action === 'enable') {
                if (!menu.certificateTrusted) throw new Error('Certificate trust required');
                menu.enabled = true;
                menu.stale = false;
              }
              if (action === 'disable') menu.enabled = false;
              return { ...menu };
            }
            case 'record_history':
              historyEntries.unshift({ command: args.command, cwd: args.cwd, timestamp: args.timestamp, exit_code: args.exitCode });
              return undefined;
            case 'clear_history':
              historyEntries.length = 0;
              return undefined;
            case 'save_attachment':
              return {
                name: args.name as string,
                blob_path: `/home/e2e/.vrykell/attachments/${args.name}`,
                text: null,
                size: 123,
                mime: 'image/png',
              };
            case 'import_attachment': {
              const path = String(args.path ?? '');
              const name = path.split('/').pop() ?? 'file';
              const image = /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
              return {
                name,
                blob_path: path,
                text: image ? null : 'Test attachment content',
                size: 123,
                mime: image ? 'image/png' : 'text/plain',
              };
            }
            case 'read_attachment':
              if ((window as unknown as { __READ_ATTACHMENT_FAIL__?: boolean }).__READ_ATTACHMENT_FAIL__)
                throw new Error('Attachment read failed');
              return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSFAAAAAASUVORK5CYII=';
            case 'fs_home':
              return '/home/e2e';
            case 'list_shells':
              return (
                shells ?? [
                  { id: 'zsh', label: 'Zsh', default: true },
                  { id: 'bash', label: 'Bash', default: false },
                ]
              );
            case 'ssh_connections_list':
              // Real IPC serializes results; hand out copies so the UI never shares state with the mock.
              return sshConnections.map((c) => ({ ...c }));
            case 'ssh_forwards_status':
              return JSON.parse(localStorage.getItem('e2e-running-forwards') ?? '[]');
            case 'ssh_forward_start': {
              const statuses = JSON.parse(localStorage.getItem('e2e-running-forwards') ?? '[]') as {
                id: string;
                running: boolean;
                error: null;
              }[];
              const id = `${args.connectionId}/${args.ruleId}`;
              if (!statuses.some((status) => status.id === id)) statuses.push({ id, running: true, error: null });
              localStorage.setItem('e2e-running-forwards', JSON.stringify(statuses));
              return undefined;
            }
            case 'ssh_forward_stop': {
              const statuses = JSON.parse(localStorage.getItem('e2e-running-forwards') ?? '[]') as { id: string }[];
              localStorage.setItem(
                'e2e-running-forwards',
                JSON.stringify(statuses.filter((status) => status.id !== `${args.connectionId}/${args.ruleId}`)),
              );
              return undefined;
            }
            case 'ssh_proxy_configuration': {
              const config = JSON.parse(localStorage.getItem('e2e-ssh-proxies') ?? '{"profiles":[],"defaultId":null}');
              return config;
            }
            case 'ssh_proxy_save': {
              const config = JSON.parse(localStorage.getItem('e2e-ssh-proxies') ?? '{"profiles":[],"defaultId":null}') as {
                profiles: Record<string, unknown>[];
              };
              const index = config.profiles.findIndex((profile) => profile.id === args.profile.id);
              const profile = {
                ...args.profile,
                password: undefined,
                hasPassword: !!args.profile.password || config.profiles[index]?.hasPassword === true,
              };
              if (index >= 0) config.profiles[index] = profile;
              else config.profiles.push(profile);
              localStorage.setItem('e2e-ssh-proxies', JSON.stringify(config));
              return undefined;
            }
            case 'ssh_proxy_delete': {
              const config = JSON.parse(localStorage.getItem('e2e-ssh-proxies') ?? '{"profiles":[],"defaultId":null}') as {
                profiles: Record<string, unknown>[];
                defaultId: string | null;
              };
              config.profiles = config.profiles.filter((profile) => profile.id !== args.id);
              if (config.defaultId === args.id) config.defaultId = null;
              localStorage.setItem('e2e-ssh-proxies', JSON.stringify(config));
              return undefined;
            }
            case 'ssh_proxy_set_default': {
              const config = JSON.parse(localStorage.getItem('e2e-ssh-proxies') ?? '{"profiles":[],"defaultId":null}');
              config.defaultId = args.id;
              localStorage.setItem('e2e-ssh-proxies', JSON.stringify(config));
              return undefined;
            }
            case 'ssh_config_candidates':
              return [
                {
                  name: 'web',
                  host: '10.0.0.5',
                  user: 'deploy',
                  port: 2222,
                  identityFile: '/keys/web',
                  localForwards: ['8080:localhost:80'],
                  remoteForwards: [],
                  dynamicForwards: [],
                },
                { name: 'db', host: 'db.internal', user: '', port: 22, localForwards: [], remoteForwards: [], dynamicForwards: [] },
              ];
            case 'ssh_host_key_info':
              if (sshHost === 'changed') return { known: false, mismatch: true, fingerprint: 'SHA256:e2e-changed-key', keyType: 'ed25519' };
              return { known: hostKnown, mismatch: false, fingerprint: 'SHA256:e2e-verified-key', keyType: 'ed25519' };
            case 'ssh_trust_host_key':
              sshTrusts.push(args);
              trustedHosts.add(String(args.host));
              hostKnown = true;
              return undefined;
            case 'plugin:dialog|message':
              dialogs.push(args);
              if (args.buttons?.OkCancelCustom) return args.buttons.OkCancelCustom[sshTrustConfirmed ? 0 : 1];
              return sshTrustConfirmed ? 'Yes' : 'No';
            case 'ssh_connection_save': {
              const conn = args.conn as Record<string, unknown>;
              const idx = sshConnections.findIndex((c) => c.id === conn.id);
              const existing = idx >= 0 ? sshConnections[idx] : null;
              const stored = {
                ...conn,
                password: '',
                hasPassword: conn.password ? true : (existing?.hasPassword ?? false),
              };
              if (idx >= 0) sshConnections[idx] = stored;
              else sshConnections.push(stored);
              return undefined;
            }
            case 'ssh_connection_delete':
              for (let i = sshConnections.length - 1; i >= 0; i--) {
                if (sshConnections[i]!.id === args.id) sshConnections.splice(i, 1);
              }
              return undefined;
            case 'ssh_connection_touch':
              sshConnections.forEach((c) => {
                if (c.id === args.id) c.lastOpenedAt = Date.now();
              });
              return undefined;
            case 'ssh_test': {
              const host = String(args.host);
              const port = Number(args.port ?? 22);
              if (host === 'bad.example.com') return { status: 'network_error', host, port, message: '连接超时' };
              if (host === 'changed.example.com')
                return {
                  status: 'host_key_mismatch',
                  host,
                  port,
                  keyType: 'ed25519',
                  fingerprint: 'SHA256:e2e-changed-key',
                  message: 'The host key does not match the saved record.',
                };
              if (host === 'fresh.example.com' && !trustedHosts.has(host))
                return {
                  status: 'unknown_host_key',
                  host,
                  port,
                  keyType: 'ed25519',
                  fingerprint: 'SHA256:e2e-verified-key',
                  message: 'The host key is not trusted yet.',
                };
              if (!hostKnown)
                return {
                  status: 'unknown_host_key',
                  host,
                  port,
                  keyType: 'ed25519',
                  fingerprint: 'SHA256:e2e-verified-key',
                  message: 'The host key is not trusted yet.',
                };
              return { status: 'success', host, port, message: 'Connection succeeded.' };
            }
            case 'ssh_network_probe': {
              const globals = window as unknown as Record<string, unknown>;
              globals.__NETWORK_PROBE_CALLS__ = Number(globals.__NETWORK_PROBE_CALLS__ ?? 0) + 1;
              if (globals.__NETWORK_PROBE_ERROR__) throw new Error(String(globals.__NETWORK_PROBE_ERROR__));
              return (
                globals.__NETWORK_PROBE_RESULT__ ?? {
                  dnsMs: 1.2,
                  attempts: [36, 42, 38, 40, 39].map((latencyMs) => ({ latencyMs, errorKind: null })),
                }
              );
            }
            case 'ssh_system_status': {
              const globals = window as unknown as Record<string, unknown>;
              globals.__SSH_STATUS_CALLS__ = Number(globals.__SSH_STATUS_CALLS__ ?? 0) + 1;
              const fixture = (globals.__SSH_STATUS_BY_HOST__ as Record<string, { error?: string; status?: unknown }> | undefined)?.[
                String(args.id)
              ];
              if (fixture?.error) throw new Error(fixture.error);
              if (fixture?.status) return fixture.status;
              if (globals.__SSH_STATUS_ERROR__) throw new Error(String(globals.__SSH_STATUS_ERROR__));
              return {
                system: 'Linux 6.8',
                hostname: 'production-api',
                latencyMs: 42,
                uptimeSeconds: 1047600,
                load: '0.12 0.08 0.05',
                cpuTotal: Number(globals.__SSH_STATUS_CALLS__) * 1000,
                cpuIdle: Number(globals.__SSH_STATUS_CALLS__) * 880,
                memoryTotal: 8589934592,
                networkReceived: Number(globals.__SSH_STATUS_CALLS__) * 153600,
                networkTransmitted: Number(globals.__SSH_STATUS_CALLS__) * 76800,
                memoryAvailable: 6335076762,
                diskTotal: 107374182400,
                diskUsed: 40802189312,
              };
            }
            case 'ssh_list': {
              if (!hostKnown) throw new Error('HOST_KEY_UNKNOWN:SHA256:e2e-verified-key');
              const base = (args.path as string) || '/home/root';
              return {
                base,
                entries: [
                  { name: 'Documents', path: `${base}/Documents`, is_dir: true },
                  { name: 'app.log', path: `${base}/app.log`, is_dir: false },
                  ...((window as unknown as { __SSH_EXTRA_ENTRIES__?: { name: string; path: string; is_dir: boolean }[] })
                    .__SSH_EXTRA_ENTRIES__ ?? []),
                  ...createdEntries,
                ],
              };
            }
            case 'ssh_stat': {
              const path = args.path as string;
              const created = createdEntries.find((item) => item.path === path);
              // app.log is the one file every mocked remote directory lists; other
              // unknown paths are treated as directories so navigation still works.
              const isDir = created ? created.is_dir : !path.endsWith('/app.log');
              return {
                name: path.split('/').filter(Boolean).pop() ?? path,
                path,
                is_dir: isDir,
                is_symlink: false,
                size: isDir ? 0 : 2048,
                created_ms: null,
                modified_ms: Date.UTC(2026, 0, 5, 6, 7, 8),
              };
            }
            case 'ssh_download': {
              const name = (args.path as string).split('/').pop() ?? 'file';
              const rec = {
                id: downloads.length + 1,
                name,
                localPath: `/tmp/${name}`,
                remotePath: args.path as string,
                connectionName: '生产服务器',
                isDir: false,
                size: 123,
                downloadedAt: Date.now(),
              };
              downloads.unshift(rec);
              return rec.localPath;
            }
            case 'transfers_list':
              return [];
            case 'transfers_clear':
              return undefined;
            case 'transfers_control':
              return undefined;
            case 'transfers_delete':
              return undefined;
            case 'downloads_list':
              return downloads;
            case 'downloads_clear':
              downloads.length = 0;
              return undefined;
            case 'plugin:opener|reveal_item_in_dir':
              revealed.push(...(args.paths as string[]));
              return undefined;
            case 'plugin:opener|open_path':
              opened.push(args.path as string);
              return undefined;
            case 'plugin:opener|open_url':
              // Recorded so a spec can prove the link left for the system browser instead of
              // navigating the app window.
              openedUrls.push(String(args.url ?? ''));
              return undefined;
            case 'acp_harnesses':
              acpCalls.push('acp_harnesses');
              return acpServers;
            case 'acp_workspace_root':
              return acpWorkspace;
            case 'acp_harness_save':
              acpServers = args.harnesses as Array<Record<string, unknown>>;
              localStorage.setItem('mock-acp-servers', JSON.stringify(acpServers));
              return undefined;
            case 'acp_open': {
              const resuming = Boolean(args.resumeSessionId);
              const sessionId = resuming
                ? String(args.resumeSessionId)
                : ++acpSessionCount === 1
                  ? 'sess_e2e'
                  : `sess_e2e_${acpSessionCount}`;
              acpCalls.push(resuming ? `acp_open:${String(args.name ?? '')}:resume` : `acp_open:${String(args.name ?? '')}`);
              const replay = (text: string, sessionUpdate: string) => ({
                sessionId,
                kind: 'update',
                payload: { params: { sessionId, update: { sessionUpdate, content: { type: 'text', text } } } },
              });
              return {
                sessionId,
                harness: 'Fake ACP',
                appToolsConnected: Array.isArray(args.appTools) && args.appTools.length > 0,
                cwd: String(args.cwd ?? '') || `${acpWorkspace}/${sessionId}`,
                agent: {
                  protocolVersion: 1,
                  agentInfo: { name: 'fake-acp', title: 'Fake ACP agent', version: '0.1.0' },
                  agentCapabilities: { promptCapabilities: { image: true, audio: false, embeddedContext: true } },
                  authMethods: [{ id: 'fake-login', name: 'Log in', description: 'Run `fake login` in the terminal' }],
                },
                modes: {
                  currentModeId: 'default',
                  availableModes: [
                    { id: 'default', name: 'Default', description: 'Ask before changing anything' },
                    { id: 'plan', name: 'Plan', description: 'Analyze only, do not modify files' },
                  ],
                },
                models: {
                  currentModelId: 'm1',
                  availableModels: [
                    { modelId: 'm1', name: 'Model One', description: 'The fast one' },
                    { modelId: 'm2', name: 'Model Two', description: 'The careful one' },
                  ],
                },
                configOptions: null,
                resumed: resuming,
                replayed: resuming
                  ? [replay('earlier question', 'user_message_chunk'), replay('earlier answer', 'agent_message_chunk')]
                  : [],
              };
            }
            case 'acp_transcript_save': {
              const key = acpTranscriptKey(String(args.harness ?? ''), String(args.sessionId ?? ''));
              acpTranscripts[key] = args;
              persistAcpTranscripts();
              return undefined;
            }
            case 'acp_transcript_list':
              return Object.values(acpTranscripts).sort((left, right) => Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0));
            case 'acp_transcript_get':
              return acpTranscripts[acpTranscriptKey(String(args.harness ?? ''), String(args.sessionId ?? ''))] ?? null;
            case 'acp_transcript_delete':
              delete acpTranscripts[acpTranscriptKey(String(args.harness ?? ''), String(args.sessionId ?? ''))];
              persistAcpTranscripts();
              return undefined;
            case 'acp_set_mode':
              acpCalls.push(`acp_set_mode:${String(args.modeId ?? '')}`);
              return undefined;
            case 'acp_set_model':
              acpCalls.push(`acp_set_model:${String(args.modelId ?? '')}`);
              return undefined;
            case 'acp_set_config_option':
              acpCalls.push(`acp_set_config_option:${String(args.configId ?? '')}=${String(args.value ?? '')}`);
              return null;
            case 'acp_prompt': {
              const images = Array.isArray(args.images) ? args.images.length : 0;
              acpCalls.push(`acp_prompt:${String(args.sessionId ?? '')}${images ? `:images:${images}` : ''}`);
              return undefined;
            }
            case 'acp_cancel':
            case 'acp_close':
              acpCalls.push(`${cmd}:${String(args.sessionId ?? '')}`);
              return undefined;
            case 'acp_answer_elicitation': {
              const memory = window as unknown as { __ELICITATION_ANSWERS__?: unknown[] };
              (memory.__ELICITATION_ANSWERS__ ??= []).push(args);
              return undefined;
            }
            case 'acp_answer_permission':
              answered.push({ toolCallId: String(args.toolCallId ?? ''), optionId: (args.optionId ?? null) as string | null });
              return undefined;
            case 'acp_app_tool_result': {
              const memory = window as unknown as { __APP_MCP_RESULTS__?: unknown[] };
              (memory.__APP_MCP_RESULTS__ ??= []).push(args);
              return undefined;
            }
            case 'pick_path': {
              // The real command opens a native picker and records the choice. The mock answers with
              // a scripted path (or an empty list when a spec never configures one) and replays the
              // grant the runtime would have made, so attachment flows keep working in tests.
              const scripted = (window as unknown as Record<string, string[] | undefined>).__PICK_PATHS__;
              const picked = scripted ?? [];
              pickCalls.push({ mode: String((args.request as { mode?: string } | undefined)?.mode ?? 'file') });
              return picked;
            }
            case 'list_sessions':
              return mockSessions;
            case 'history_page': {
              const request = args.request as {
                limit: number;
                source: string;
                sort: string;
                layout?: string;
                cursor: { value: string; key: string } | null;
              };
              const descending = request.sort.endsWith('desc');
              const entry = (source: string, row: Record<string, unknown>) => ({
                source,
                row,
                key: `${source === 'terminal' ? 'session' : 'conversation'}:${row.id}`,
                value: request.sort.startsWith('title')
                  ? String(row.title).toLowerCase()
                  : Number(
                      request.sort.startsWith('created')
                        ? row.created_at
                        : source === 'terminal'
                          ? (row.closed_at ?? row.created_at)
                          : row.updated_at,
                    ),
              });
              const sessions = [...new Map([...mockSessions, ...createdSessions.values()].map((row) => [row.id, row])).values()];
              const entries = [
                ...sessions.filter((row) => row.status === 'historical').map((row) => entry('terminal', row)),
                ...mockConversations.map((row) => entry('conversation', row)),
              ]
                .filter((item) => {
                  const payload =
                    item.source === 'terminal'
                      ? (JSON.parse(String(item.row.payload || '{}')) as { layout?: { type?: string }; members?: { kind: string }[] })
                      : {};
                  const split = payload.layout?.type === 'split';
                  const matchesType =
                    request.source === 'all' ||
                    (item.row.kind === 'workspace'
                      ? payload.members?.some((member) =>
                          request.source === 'terminal'
                            ? member.kind === 'terminal'
                            : member.kind === 'conversation' || member.kind === 'agent',
                        )
                      : request.source === item.source);
                  return matchesType && (!request.layout || request.layout === 'all' || (request.layout === 'split' ? split : !split));
                })
                .sort((first, second) => {
                  const order = first.value < second.value ? -1 : first.value > second.value ? 1 : 0;
                  return order ? order * (descending ? -1 : 1) : first.key.localeCompare(second.key);
                })
                .filter((item) => {
                  if (!request.cursor) return true;
                  const cursor = request.sort.startsWith('title') ? request.cursor.value : Number(request.cursor.value);
                  return (
                    (descending ? item.value < cursor : item.value > cursor) || (item.value === cursor && item.key > request.cursor.key)
                  );
                });
              const page = entries.slice(0, request.limit);
              const last = page[page.length - 1];
              return {
                sessions: page.filter((item) => item.source === 'terminal').map((item) => item.row),
                conversations: page.filter((item) => item.source === 'conversation').map((item) => item.row),
                nextCursor: entries.length > request.limit && last ? { value: String(last.value), key: last.key } : null,
              };
            }
            case 'get_conversation':
              return mockConversations.find((row) => row.id === args.id) ?? null;
            case 'diagnostics_auto_save':
              return false;
            case 'diagnostics_set_auto_save':
              return args.enabled;
            case 'diagnostics_records':
              diagnosticRecords.push(...(args.records as Record<string, unknown>[]));
              return undefined;
            case 'diagnostics_export':
              diagnosticsExports.push(args);
              return undefined;
            case 'diagnostics_log_path':
              return '/home/e2e/.vrykell/logs/diagnostics-20261014T07.jsonl';
            case 'diagnostics_log_directory':
              return '/home/e2e/.vrykell/logs';
            case 'plugin:dialog|save':
              return (args.options as Record<string, unknown> | undefined)?.defaultPath ?? '/home/e2e/vrykell-diagnostics.jsonl';
            case 'archive_session':
              {
                const session = mockSessions.find((item) => item.id === args.id) ?? createdSessions.get(args.id);
                if (session) {
                  session.status = 'historical';
                  session.closed_at = args.timestamp as number;
                }
              }
              return undefined;
            case 'save_workspace_history': {
              const request = args.request as { id: string; title: string; createdAt: number; timestamp: number; payload: string };
              const existing = mockSessions.find((row) => row.id === request.id);
              if (existing) Object.assign(existing, { title: request.title, payload: request.payload, closed_at: request.timestamp });
              else
                mockSessions.push({
                  id: request.id,
                  title: request.title,
                  status: 'historical',
                  created_at: request.createdAt,
                  closed_at: request.timestamp,
                  block_count: 0,
                  cwd: '',
                  group_id: null,
                  sort_order: 0,
                  kind: 'workspace',
                  payload: request.payload,
                });
              return undefined;
            }
            case 'create_session':
              createdSessions.set(args.id, {
                id: args.id,
                title: args.title,
                status: 'active',
                created_at: args.timestamp,
                closed_at: null,
                block_count: 0,
                cwd: args.cwd ?? '',
                group_id: null,
                sort_order: 0,
                kind: args.kind,
                payload: args.payload,
              });
              return undefined;
            case 'restore_session': {
              const session = mockSessions.find((item) => item.id === args.id);
              if (session) {
                session.status = 'active';
                session.closed_at = null;
                const group = mockGroups.find((item) => item.id === session.group_id);
                if (group) group.archived = false;
              }
              return undefined;
            }
            case 'get_session':
              return mockSessions.find((s) => s.id === args.id) ?? createdSessions.get(args.id) ?? null;
            case 'groups_list':
              return mockGroups.map((group) => ({
                ...group,
                session_count: [...new Map([...mockSessions, ...createdSessions.values()].map((row) => [row.id, row])).values()].filter(
                  (session) => session.group_id === group.id && session.status === 'active',
                ).length,
              }));
            case 'groups_apply_plan': {
              const plan = args.groups as { id: string; title: string; itemIds: string[] }[];
              if (
                plan.some((group) =>
                  group.itemIds.some(
                    (id) => !mockSessions.some((session) => session.id === id && session.status === 'active') && !createdSessions.has(id),
                  ),
                )
              )
                throw new Error('A session changed.');
              for (const [index, group] of plan.entries()) {
                if (!mockGroups.some((entry) => entry.id === group.id))
                  mockGroups.push({
                    id: group.id,
                    title: group.title,
                    sort_order: mockGroups.length + index,
                    collapsed: false,
                    archived: false,
                    created_at: Date.now(),
                    session_count: 0,
                  });
                group.itemIds.forEach((id, order) => {
                  let session = mockSessions.find((session) => session.id === id);
                  if (!session) {
                    session = createdSessions.get(id)!;
                    mockSessions.push(session);
                  }
                  session.group_id = group.id;
                  session.sort_order = order;
                });
              }
              localStorage.setItem('mock-reviewed-tab-groups', JSON.stringify(mockGroups));
              localStorage.setItem('mock-reviewed-tab-sessions', JSON.stringify(mockSessions));
              return undefined;
            }
            case 'group_rename': {
              const group = mockGroups.find((item) => item.id === args.id);
              if (group) group.title = args.title;
              return undefined;
            }
            case 'group_archive': {
              const group = mockGroups.find((item) => item.id === args.id);
              if (group) group.archived = true;
              for (const session of mockSessions.filter((item) => item.group_id === args.id && item.status === 'active')) {
                session.status = 'historical';
                session.closed_at = args.timestamp as number;
              }
              return undefined;
            }
            case 'sessions_reorder':
              (args.ids as string[]).forEach((id, index) => {
                const session = mockSessions.find((item) => item.id === id && item.group_id === args.groupId);
                if (session) session.sort_order = index;
              });
              return undefined;
            case 'group_create':
              if (!mockGroups.some((group) => group.id === args.id))
                mockGroups.push({
                  id: args.id,
                  title: args.title,
                  sort_order: mockGroups.length,
                  collapsed: false,
                  archived: false,
                  created_at: args.timestamp,
                  session_count: 0,
                });
              return undefined;
            case 'group_set_collapsed': {
              const group = mockGroups.find((item) => item.id === args.id);
              if (group) group.collapsed = args.collapsed;
              return undefined;
            }
            case 'group_delete':
            case 'group_delete_with_sessions': {
              if (cmd === 'group_delete_with_sessions') {
                for (let index = mockSessions.length - 1; index >= 0; index--)
                  if (mockSessions[index].group_id === args.id) mockSessions.splice(index, 1);
                for (const [id, session] of createdSessions) if (session.group_id === args.id) createdSessions.delete(id);
              } else
                for (const session of [...mockSessions, ...createdSessions.values()])
                  if (session.group_id === args.id) session.group_id = null;
              const index = mockGroups.findIndex((item) => item.id === args.id);
              if (index >= 0) mockGroups.splice(index, 1);
              return undefined;
            }
            case 'groups_reorder':
              (args.ids as string[]).forEach((id, index) => {
                const group = mockGroups.find((group) => group.id === id);
                if (group) group.sort_order = index;
              });
              return undefined;
            case 'group_restore': {
              const group = mockGroups.find((item) => item.id === args.id);
              if (group) group.archived = false;
              for (const session of mockSessions)
                if (session.group_id === args.id && session.kind !== 'workspace') {
                  session.status = 'active';
                  session.closed_at = null;
                }
              return undefined;
            }
            case 'move_terminal_panes':
            case 'delete_terminal_panes':
              return undefined;
            case 'session_set_group': {
              const session = mockSessions.find((item) => item.id === args.sessionId) ?? createdSessions.get(args.sessionId);
              if (session) session.group_id = args.groupId ?? null;
              return undefined;
            }
            case 'delete_session': {
              const i = mockSessions.findIndex((s) => s.id === args.id);
              if (i >= 0) mockSessions.splice(i, 1);
              return undefined;
            }
            case 'get_session_blocks':
              if (args.sessionId === 'hist-1') {
                return [
                  {
                    id: 'b1',
                    session_id: 'hist-1',
                    pane_id: null,
                    command: 'ls -la',
                    output_raw: 'o',
                    output_clean: 'total 1',
                    output_html: '<span style="color:#4e9a06">total 1</span>',
                    exit_code: 0,
                    status: 'done',
                    started_at: 1,
                    ended_at: 2,
                    collapsed: true,
                  },
                ];
              }
              return [];
            case 'update_session_payload':
              sessionPayloads.push({ id: args.id as string, payload: args.payload as string });
              return undefined;
            case 'list_conversations':
              return mockConversations;
            case 'fork_conversation': {
              const original = mockConversations.find((item) => item.id === args.parent);
              const messages = mockConversationMessages.filter((item) => item.conversation_id === args.parent);
              const cut = messages.findIndex((message) => message.id === args.source && message.role === 'assistant');
              if (!original || cut < 0) throw new Error('Unknown branch point');
              mockConversations.push({ ...original, id: args.child, title: args.title, created_at: args.now, updated_at: args.now });
              mockConversationMessages.push(
                ...messages.slice(0, cut + 1).map((message) => ({ ...message, id: crypto.randomUUID(), conversation_id: args.child })),
              );
              saveConversations();
              return undefined;
            }
            case 'save_conversation': {
              const entry = {
                id: args.id,
                title: args.title,
                created_at: args.createdAt,
                updated_at: args.updatedAt,
                environment: args.environment,
              };
              const index = mockConversations.findIndex((item) => item.id === args.id);
              if (index >= 0) mockConversations[index] = entry;
              else mockConversations.push(entry);
              saveConversations();
              return undefined;
            }
            case 'append_conversation_message': {
              const entry = {
                id: args.id,
                conversation_id: args.conversationId,
                role: args.role,
                content: args.content,
                created_at: args.createdAt,
                parts: args.parts,
                attachments: args.attachments,
                pane_id: args.paneId,
                context: args.context,
              };
              const index = mockConversationMessages.findIndex((item) => item.id === args.id);
              if (index >= 0) mockConversationMessages[index] = entry;
              else mockConversationMessages.push(entry);
              saveConversations();
              return undefined;
            }
            case 'list_conversation_messages':
              return mockConversationMessages.filter((item) => item.conversation_id === args.id);
            case 'delete_conversation_message': {
              const index = mockConversationMessages.findIndex((item) => item.id === args.id);
              if (index >= 0) mockConversationMessages.splice(index, 1);
              saveConversations();
              return undefined;
            }
            case 'delete_conversation': {
              const index = mockConversations.findIndex((item) => item.id === args.id);
              if (index >= 0) mockConversations.splice(index, 1);
              for (let position = mockConversationMessages.length - 1; position >= 0; position--) {
                if (mockConversationMessages[position].conversation_id === args.id) mockConversationMessages.splice(position, 1);
              }
              saveConversations();
              return undefined;
            }
            case 'append_chat_message': {
              const i = mockChatMessages.findIndex((m) => m.id === args.id);
              const msg = { id: args.id, session_id: args.sessionId, role: args.role, content: args.content, created_at: args.createdAt };
              if (i >= 0) mockChatMessages[i] = msg;
              else mockChatMessages.push(msg);
              return undefined;
            }
            case 'list_chat_messages':
              return mockChatMessages
                .filter((m) => (m as Record<string, unknown>).session_id === args.sessionId)
                .map((m) => ({ id: m.id, role: m.role, content: m.content, created_at: m.created_at }));
            case 'file_open':
              return { via: 'terminal', command: `vim ${args.path}`, editor: 'vim' };
            case 'fs_list':
              return [
                { name: 'Documents', path: '/home/e2e/Documents', is_dir: true },
                { name: 'Downloads', path: '/home/e2e/Downloads', is_dir: true },
                { name: 'notes.txt', path: '/home/e2e/notes.txt', is_dir: false },
                // Newly created entries appear in the listing (simulating a real filesystem)
                ...createdEntries,
                // Changes made outside the panel (test-injected), visible after a refresh.
                ...((window as unknown as { __FS_EXTRA_ENTRIES__?: { name: string; path: string; is_dir: boolean }[] })
                  .__FS_EXTRA_ENTRIES__ ?? []),
              ];
            case 'fs_disks':
              return [
                { name: 'e2e-root', path: '/', total_bytes: 500 * 1024 ** 3, free_bytes: 250 * 1024 ** 3 },
                { name: 'Backup', path: '/Volumes/Backup', total_bytes: 2 * 1024 ** 4, free_bytes: 1.5 * 1024 ** 4 },
              ];
            case 'fs_stat': {
              const path = args.path as string;
              const created = createdEntries.find((item) => item.path === path);
              // The mock serves the same flat layout for every directory: only the
              // listed files count as files so typed directory paths keep navigating.
              const isDir = created ? created.is_dir : path !== '/home/e2e/notes.txt';
              return {
                name: path.split('/').filter(Boolean).pop() ?? path,
                path,
                is_dir: isDir,
                is_symlink: false,
                size: isDir ? 0 : 1536,
                created_ms: Date.UTC(2026, 0, 2, 3, 4, 5),
                modified_ms: Date.UTC(2026, 0, 2, 3, 4, 5),
              };
            }
            case 'fs_rename': {
              fsOps.push({ op: 'rename', path: args.oldPath as string, newName: args.newName as string });
              const oldPath = args.oldPath as string;
              const parent = oldPath.slice(0, oldPath.lastIndexOf('/'));
              const name = args.newName as string;
              // Name collision avoidance (the real implementation lives in the backend): return a numbered path when the target is taken
              const taken =
                ['Documents', 'Downloads', 'notes.txt'].includes(name) || createdEntries.some((item) => item.path === `${parent}/${name}`);
              return `${parent}/${taken ? `${name.replace(/(\.[^.]*)?$/, ' (1)$1')}` : name}`;
            }
            case 'fs_create_file':
            case 'fs_create_dir': {
              const dir = String(args.dir ?? '');
              const name = args.name as string;
              // Name collision avoidance: the real backend appends a number and returns the final path; the mock imitates it from created entries
              let finalName = name;
              let path = `${dir}/${name}`;
              if (createdEntries.some((item) => item.path === path)) {
                const dot = name.lastIndexOf('.');
                const stem = dot > 0 ? name.slice(0, dot) : name;
                const ext = dot > 0 ? name.slice(dot) : '';
                let index = 1;
                while (createdEntries.some((item) => item.path === `${dir}/${stem} (${index})${ext}`)) index += 1;
                finalName = `${stem} (${index})${ext}`;
                path = `${dir}/${finalName}`;
              }
              fsOps.push({ op: cmd === 'fs_create_file' ? 'create-file' : 'create-dir', path });
              createdEntries.push({ name: finalName, path, is_dir: cmd === 'fs_create_dir' });
              return path;
            }
            case 'fs_copy':
            case 'fs_move': {
              const op = cmd === 'fs_copy' ? 'copy' : 'move';
              const paths = args.paths as string[];
              const destDir = args.destDir as string;
              for (const path of paths) fsOps.push({ op, path, destDir });
              return {
                completed: paths.map((path) => {
                  const name = path.split('/').pop() ?? 'file';
                  const candidate = `${destDir}/${name}`;
                  // Name collision avoidance (the real implementation lives in the backend): return a numbered path when the target is taken
                  const taken =
                    ['Documents', 'Downloads', 'notes.txt'].includes(name) || createdEntries.some((item) => item.path === candidate);
                  return { from: path, to: taken ? candidate.replace(/(\.[^.]*)?$/, ' (1)$1') : candidate };
                }),
                errors: [],
              };
            }
            case 'fs_stage_delete': {
              const paths = args.paths as string[];
              for (const path of paths) fsOps.push({ op: 'delete', path });
              return {
                completed: paths.map((path) => ({
                  from: path,
                  to: args.undoEnabled === false ? '' : `/home/e2e/.vrykell/undo/u-${path.split('/').pop()}`,
                })),
                errors: [],
              };
            }
            case 'fs_restore_staged': {
              const items = args.items as { from: string; to: string }[];
              for (const item of items) fsOps.push({ op: 'restore', path: item.from });
              return { completed: items, errors: [] };
            }
            case 'fs_purge_staged': {
              for (const path of args.paths as string[]) fsOps.push({ op: 'purge', path });
              return undefined;
            }
            case 'ssh_rename': {
              sshOps.push({ op: 'rename', path: args.path as string, newName: args.newName as string });
              const oldPath = args.path as string;
              const parent = oldPath.slice(0, oldPath.lastIndexOf('/'));
              const name = args.newName as string;
              const taken = ['Documents', 'app.log'].includes(name) || createdEntries.some((item) => item.path === `${parent}/${name}`);
              return `${parent}/${taken ? `${name.replace(/(\.[^.]*)?$/, ' (1)$1')}` : name}`;
            }
            case 'ssh_create_file':
            case 'ssh_create_dir': {
              const dir = String(args.dir ?? '');
              const name = args.name as string;
              const path = `${dir}/${name}`;
              sshOps.push({ op: cmd === 'ssh_create_file' ? 'create-file' : 'create-dir', path });
              const created = { name, path, is_dir: cmd === 'ssh_create_dir' };
              createdEntries.push(created);
              return path;
            }
            case 'ssh_move': {
              sshOps.push({ op: 'move', path: args.path as string, destDir: args.destDir as string });
              const source = args.path as string;
              const name = source.split('/').pop();
              const dir = String(args.destDir);
              const candidate = `${dir === '/' ? '' : dir}/${name}`;
              // The target already has an entry with the same name: return the numbered real target path (the real implementation lives in the backend)
              const taken = [...createdEntries, { name: 'app.log', path: `${dir}/app.log`, is_dir: false }].some(
                (item) => item.path === candidate,
              );
              return taken ? candidate.replace(/(\.[^.]*)?$/, ' (1)$1') : candidate;
            }
            case 'ssh_copy': {
              const paths = args.paths as string[];
              const destDir = args.destDir as string;
              for (const path of paths) sshOps.push({ op: 'copy', path, destDir });
              return {
                completed: paths.map((path) => ({ from: path, to: `${destDir === '/' ? '' : destDir}/${path.split('/').pop()}` })),
                errors: [],
              };
            }
            case 'ssh_stage_delete': {
              const paths = args.paths as string[];
              for (const path of paths) sshOps.push({ op: 'delete', path });
              return {
                completed: paths.map((path) => ({ from: path, to: `/home/tester/.vrykell/undo/u-${path.split('/').pop()}` })),
                errors: [],
              };
            }
            case 'ssh_restore_staged': {
              const items = args.items as { from: string; to: string }[];
              for (const item of items) sshOps.push({ op: 'restore', path: item.from });
              return { completed: items, errors: [] };
            }
            case 'ssh_purge_staged': {
              for (const path of args.paths as string[]) sshOps.push({ op: 'purge', path });
              return undefined;
            }
            case 'plugin:event|listen':
              if (
                (args.target as { label?: string })?.label?.startsWith('tool-') &&
                (args.target as { label: string }).label !== windowLabel
              ) {
                toolListeners.set(`${args.event}:${(args.target as { label: string }).label}`, args.handler as number);
                return 0;
              }
              eventListeners.set(args.event as string, args.handler as number);
              return 0;
            case 'plugin:event|emit_to': {
              windowOps.push({ command: `sent:${args.event}`, label: (args.target as { label: string }).label });
              const label = (args.target as { label: string }).label;
              if (label === windowLabel) emit(args.event as string, args.payload);
              else sendTool({ event: args.event as string, label, payload: args.payload });
              return undefined;
            }
            case 'plugin:webview|create_webview_window': {
              const options = args.options as { url: string; label: string; width: number; height: number; visible?: boolean };
              windowOps.push({ command: cmd, label: options.label, value: options });
              if (
                options.label.startsWith('app-') &&
                (window as unknown as { __FAIL_WORKSPACE_WINDOW__?: boolean }).__FAIL_WORKSPACE_WINDOW__
              )
                throw new Error('Window unavailable');
              if (workspaceWindows && options.label.startsWith('app-') && options.visible === false) {
                setWindowSurface(options.label, 'hidden');
                // Keep the hidden renderer alive when input pass-through is deferred until show.
                if (/Linux/.test(navigator.userAgent)) openPopup(options);
                else hiddenWorkspaces.set(options.label, options);
              } else {
                setWindowSurface(options.label, 'visible');
                openPopup(options);
              }
              return undefined;
            }
            case 'plugin:window|close':
              windowOps.push({ command: cmd, label: args.label as string });
              if (eventListeners.has('tauri://close-requested')) emit('tauri://close-requested', null);
              else if (!windowToken) for (const popup of toolPopups.values()) popup.close();
              return undefined;
            case 'plugin:window|destroy':
              if (!windowToken && !mainPermissions.includes('core:window:allow-destroy')) throw new Error('Window destroy is not allowed');
              setWindowSurface(args.label as string, 'closed');
              windowOps.push({
                command: cmd,
                label: args.label as string,
                value: (window as unknown as { __LLM_ABORTED__?: Set<string> }).__LLM_ABORTED__?.size ?? 0,
              });
              if (hiddenWorkspaces.delete(args.label as string)) return undefined;
              if (toolPopups.has(args.label as string)) toolPopups.get(args.label as string)?.close();
              else if (windowToken || detached) {
                sendTool({
                  label: windowLabel,
                  event: 'tauri://destroyed',
                  payload: { aborted: (window as unknown as { __LLM_ABORTED__?: Set<string> }).__LLM_ABORTED__?.size ?? 0 },
                });
                setTimeout(() => window.close(), 0);
              } else for (const popup of toolPopups.values()) popup.close();
              return undefined;
            case 'plugin:window|minimize':
              nativeMinimized = true;
              windowOps.push({ command: cmd, label: args.label as string });
              return undefined;
            case 'plugin:window|is_focused':
              return nativeFocused;
            case 'plugin:window|get_all_windows':
              return [
                windowLabel,
                ...(detached ? ['main'] : []),
                ...[...toolPopups].filter(([, popup]) => !popup.closed).map(([label]) => label),
                ...hiddenWorkspaces.keys(),
              ];
            case 'plugin:window|is_visible':
              return !toolPopups.get(args.label as string)?.closed && ['visible', 'cloaked'].includes(windowSurface(args.label as string));
            case 'plugin:window|inner_position':
              return { x: 100, y: 100 };
            case 'plugin:window|outer_position':
              return { x: 100, y: 100 };
            case 'plugin:window|inner_size':
              return { width: innerWidth, height: innerHeight };
            case 'plugin:window|outer_size':
              return { width: innerWidth, height: innerHeight };
            case 'plugin:window|scale_factor':
              return 1;
            case 'plugin:window|monitor_from_point':
              return {
                name: 'Test display',
                size: { width: 1600, height: 1000 },
                position: { x: 0, y: 0 },
                workArea: { position: { x: 0, y: 0 }, size: { width: 1600, height: 960 } },
                scaleFactor: 1,
              };
            case 'plugin:window|set_position':
              windowOps.push({ command: cmd, label: args.label as string, value: JSON.parse(JSON.stringify(args.value)) });
              return undefined;
            case 'plugin:window|set_size':
              return undefined;
            case 'plugin:window|is_minimized':
              return nativeMinimized;
            case 'plugin:window|unminimize':
              nativeMinimized = false;
              toolPopups.get(args.label as string)?.dispatchEvent(new Event('focus'));
              windowOps.push({ command: cmd, label: args.label as string });
              return undefined;
            case 'plugin:window|set_focus':
              nativeFocused = true;
              nativeMinimized = false;
              toolPopups.get(args.label as string)?.dispatchEvent(new Event('focus'));
              windowOps.push({ command: cmd, label: args.label as string });
              return undefined;
            case 'plugin:window|set_ignore_cursor_events': {
              const pending = args.value === true && hiddenWorkspaces.get(args.label as string);
              if (pending) {
                openPopup(pending);
                hiddenWorkspaces.delete(pending.label);
              }
              return undefined;
            }
            case 'plugin:window|show': {
              const pending = hiddenWorkspaces.get(args.label as string);
              if (pending) {
                openPopup(pending);
                hiddenWorkspaces.delete(pending.label);
              }
              setWindowSurface(args.label as string, 'visible');
              windowOps.push({ command: cmd, label: args.label as string });
              return undefined;
            }
            case 'plugin:window|hide':
              setWindowSurface(args.label as string, 'hidden');
              windowOps.push({ command: cmd, label: args.label as string });
              return undefined;
            case 'plugin:window|start_dragging':
            case 'plugin:window|start_resize_dragging':
              windowOps.push({ command: cmd, label: args.label as string, value: args.alwaysOnTop });
              return undefined;
            case 'plugin:window|set_always_on_top':
              nativePinned = args.value as boolean;
              windowOps.push({ command: cmd, label: args.label as string, value: args.value });
              return undefined;
            case 'plugin:window|toggle_maximize':
              nativeMaximized = !nativeMaximized;
              return undefined;
            case 'plugin:window|is_maximized':
              return nativeMaximized;
            case 'plugin:window|is_always_on_top':
              return nativePinned;
            case 'plugin:window|is_resizable':
            case 'plugin:window|is_maximizable':
            case 'plugin:window|is_minimizable':
              return true;
            case 'plugin:event|unlisten':
              return undefined;
            case 'plugin:window|is_fullscreen':
              return fullscreen;
            default:
              return null;
          }
        },
        // Tests can inject arbitrary PTY output bytes directly (for example altScreen sequences)
        emitPtyExit: (code: number | null) => emit('pty-exit', { id: 'e2e-session', code }),
        emitEvent: (event: string, payload: unknown) => emit(event, payload),
        emitPtyOutput: (data: string) => {
          emitOutput(data);
        },
        setFullscreen: (value: boolean) => {
          fullscreen = value;
          emit('tauri://resize', { width: window.innerWidth, height: window.innerHeight });
        },
      };
      localStorage.setItem('vrykell-api-key', 'sk-e2e-fake');
    },
    {
      enableIntegration: integration,
      enableReadyMarker: opts.shellReadyMarker !== false,
      models: seedModels,
      active: seedActive,
      skillsSeed: seedSkills,
      sshHost: opts.sshHost ?? 'known',
      sshTrustConfirmed: opts.sshTrustConfirmed ?? true,
      sshPreexec: opts.sshPreexec ?? true,
      groupedHistoricalSession: opts.groupedHistoricalSession ?? false,
      launchDirectory: opts.launchDirectory,
      pendingDirs: opts.pendingLaunchDirectories ?? [],
      menuSeed: opts.contextMenu,
      terminalDirectories: opts.terminalDirectories ?? false,
      mainPermissions: mainCapability.permissions.filter((permission): permission is string => typeof permission === 'string'),
      sshWorkspaceView: opts.sshWorkspaceView ?? 'manage',
      shells: opts.shells,
      freshWorkspace: opts.freshWorkspace ?? false,
      workspaceWindows: opts.workspaceWindows ?? false,
    },
  );
}

/** Seed the AI reply text: the mock ai_stream emits ai-chunk events chunk by chunk.
 *  AI streaming now lives in Rust (invoke ai_stream + ai-chunk events) instead of browser HTTP. */
export async function mockAnthropic(page: Page, replyText: string) {
  await page.addInitScript((text: string) => {
    (window as unknown as Record<string, string>).__AI_REPLY__ = text;
  }, replyText);
}

/** Let startup restoration finish before a test changes navigation or resource ownership. */
export async function waitForWorkbench(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const path = '/src/features/workspace/stores/workbench.ts';
          const { useWorkbenchStore } = (await import(path)) as typeof import('../src/features/workspace/stores/workbench');
          return useWorkbenchStore.getState().ready;
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

/** Exercise platform-specific controls independently of the runner operating system. */
export async function useWindowsPlatform(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
    Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent.replace(/\([^)]*\)/, '(Windows NT 10.0; Win64; x64)') });
  });
}

/** Make the mocked model ask for one tool call before it answers; `times` scripts several turns. */
export async function mockAnthropicToolCall(page: Page, tool: string, args: Record<string, unknown>, times = 1) {
  await page.addInitScript(
    (plan: { tool: string; args: Record<string, unknown>; arm: number }) => {
      (window as unknown as Record<string, unknown>).__AI_TOOL_CALL__ = plan;
    },
    { tool, args, arm: times },
  );
}

/** Arm the scripted tool call again, for a later turn in the same page. */
export function armToolCall(page: Page, times = 1): Promise<void> {
  return page.evaluate((count: number) => {
    const plan = (window as unknown as Record<string, { arm?: number } | undefined>).__AI_TOOL_CALL__;
    if (plan) plan.arm = count;
  }, times);
}

/** Approval scopes the app recorded ("once" / "session" / "shape"), in order. */
export function approvalScopes(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__APPROVAL_SCOPES__);
}

/** Deliver the mocked answer one piece at a time, so a test can stop it while it is still arriving.
 *  Without this the whole answer lands at once and there is nothing left to abort. */
export async function paceLlmStream(page: Page, delayMs: number) {
  await page.addInitScript((ms: number) => {
    (window as unknown as Record<string, number>).__AI_CHUNK_DELAY_MS__ = ms;
  }, delayMs);
}

/** Read every write the fake PTY received */
export function ptyWrites(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__PTY_WRITES__);
}

/** Read the native clipboard value captured by the Tauri mock. */
export function clipboardText(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as Record<string, string>).__CLIPBOARD_TEXT__ ?? '');
}

/** Read the file list the panel wrote to the system clipboard (captured by the Tauri mock). */
export function clipboardFiles(page: Page): Promise<{ paths: string[]; mode: string } | null> {
  return page.evaluate(
    () => (window as unknown as Record<string, { paths: string[]; mode: string } | undefined>).__CLIPBOARD_FILES__ ?? null,
  );
}

/** Read the pty_signal call log (used to assert the end button's escalation chain) */
export function ptySignals(page: Page): Promise<{ id: string; sig: number }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { id: string; sig: number }[]>).__PTY_SIGNALS__);
}

/** Read the pty_resize call log (used to assert the width follows the card) */
export function ptyResizes(page: Page): Promise<{ cols: number; rows: number }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { cols: number; rows: number }[]>).__PTY_RESIZES__);
}

/** Read the fs_rename / fs_delete calls made by the file panel (for delete/rename assertions) */
export function fsOps(page: Page): Promise<{ op: string; path: string; newName?: string }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { op: string; path: string; newName?: string }[]>).__FS_OPS__);
}

/** Read the ssh_rename / ssh_move / ssh_copy / ssh_stage_delete calls made by the remote file panel */
export function sshOps(page: Page): Promise<{ op: string; path: string; newName?: string; destDir?: string }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { op: string; path: string; newName?: string }[]>).__SSH_OPS__);
}

/** Native picker modes the page asked for, in order. */
export function pickCalls(page: Page): Promise<{ mode: string }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { mode: string }[]>).__PICK_CALLS__ ?? []);
}

/** URLs handed to the system browser via the opener plugin, in order. */
export function openedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__OPENED_URLS__ ?? []);
}

/** Harness commands the page invoked, in order. */
export function acpCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__ACP_CALLS__ ?? []);
}

/** Permission answers the page sent, in order. */
export function acpAnswered(page: Page): Promise<{ toolCallId: string; optionId: string | null }[]> {
  return page.evaluate(
    () => (window as unknown as Record<string, { toolCallId: string; optionId: string | null }[]>).__ACP_ANSWERED__ ?? [],
  );
}

/** Push one harness session event exactly as the backend would. */
export function emitAcpSession(page: Page, event: Record<string, unknown>): Promise<void> {
  return page.evaluate((payload) => {
    const emit = (window as unknown as Record<string, (name: string, data: unknown) => void>).__EMIT_EVENT__;
    emit?.('acp://session', payload);
  }, event);
}

/** One session update, shaped like the protocol's notification. */
export function acpUpdate(sessionId: string, update: Record<string, unknown>): Record<string, unknown> {
  return { sessionId, kind: 'update', payload: { sessionId, update } };
}

/** Read the reveal path log for the download manager's reveal action */
export function revealedPaths(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__REVEALED__);
}

/** Paths handed to the system default application (plugin:opener|open_path). */
export function openedPaths(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Record<string, string[]>).__OPENED__);
}

/** Read the update_session_payload log (used to assert split layout persistence) */
export function sessionPayloads(page: Page): Promise<{ id: string; payload: string }[]> {
  return page.evaluate(() => (window as unknown as Record<string, { id: string; payload: string }[]>).__SESSION_PAYLOADS__);
}

/** Inject arbitrary PTY output directly through the mock */
export async function emitPtyOutput(page: Page, data: string): Promise<void> {
  await page.evaluate((d) => {
    const internals = (window as unknown as Record<string, (data: string) => void>).__TAURI_INTERNALS__;
    internals?.emitPtyOutput(d);
  }, data);
}

/** Simulate a second process forwarding a context-menu launch to the running window. */
export async function forwardLaunchDirectory(page: Page, directory: string): Promise<void> {
  await page.evaluate((dir) => {
    const globals = window as unknown as {
      __PENDING_LAUNCH_DIRECTORIES__: string[];
      __TAURI_INTERNALS__: { emitEvent: (event: string, payload: unknown) => void };
    };
    globals.__PENDING_LAUNCH_DIRECTORIES__.push(dir);
    globals.__TAURI_INTERNALS__.emitEvent('shell-launch-forwarded', null);
  }, directory);
}

/** Read the set_provider_key / set_tavily_key call log */
export function aiKeyCalls(page: Page): Promise<{ provider: string; key?: string }[]> {
  return page.evaluate(() => (window as unknown as { __AI_KEY_CALLS__: { provider: string; key?: string }[] }).__AI_KEY_CALLS__);
}

/** Read the set_ai_models / set_active_model call log */
export function aiModelCalls(page: Page): Promise<{ kind: string; models?: unknown[]; active?: string; id?: string }[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __AI_MODEL_CALLS__: { kind: string; models?: unknown[]; active?: string; id?: string }[] })
        .__AI_MODEL_CALLS__,
  );
}

/** Read the skill operation log (set_state/remove/install) */
export function skillOps(
  page: Page,
): Promise<{ op: string; name: string; trusted?: boolean | null; enabled?: boolean | null; prompt?: string }[]> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __SKILL_OPS__: { op: string; name: string; trusted?: boolean | null; enabled?: boolean | null; prompt?: string }[];
        }
      ).__SKILL_OPS__,
  );
}

/** Read MCP server state and the operation log */
export function mcpServers(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => (window as unknown as { __MCP_SERVERS__: Record<string, unknown>[] }).__MCP_SERVERS__);
}
export function mcpOps(page: Page): Promise<{ op: string; name: string; config?: unknown }[]> {
  return page.evaluate(() => (window as unknown as { __MCP_OPS__: { op: string; name: string; config?: unknown }[] }).__MCP_OPS__);
}

/** Read the tool permission write log and current table (mirror of the Rust-side policy) */
export function policyOps(page: Page): Promise<{ op: string; tool?: string; level?: string }[]> {
  return page.evaluate(() => (window as unknown as { __POLICY_OPS__: { op: string; tool?: string; level?: string }[] }).__POLICY_OPS__);
}

export function policyLevels(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => (window as unknown as { __POLICY_LEVELS__: Record<string, string> }).__POLICY_LEVELS__);
}

/** Read the search invoke call log */
export function searchCalls(page: Page): Promise<{ cmd: string; args: Record<string, unknown> }[]> {
  return page.evaluate(
    () => (window as unknown as { __SEARCH_CALLS__: { cmd: string; args: Record<string, unknown> }[] }).__SEARCH_CALLS__,
  );
}

/** Read the theme configuration (state after get_theme_config / set_theme_config) */
export function themeConfig(page: Page): Promise<{ opacity: number; backgroundImage: string | null; vars: Record<string, string> }> {
  return page.evaluate(
    () => (window as unknown as { __THEME__: { opacity: number; backgroundImage: string | null; vars: Record<string, string> } }).__THEME__,
  );
}

/** Read the window frame color sync log (apply_window_frame) */
export function windowFrameCalls(page: Page): Promise<{ label: string; color: string }[]> {
  return page.evaluate(() => (window as unknown as { __WINDOW_FRAME_CALLS__: { label: string; color: string }[] }).__WINDOW_FRAME_CALLS__);
}

/**
 * Read the visible screen text of the given pane's main xterm (under the WebGL renderer terminal output does not
 * reach the DOM, so getByText cannot read it in tests; read the buffer through the __vrykellTerms registry instead).
 * Returns null when the pane has no xterm instance.
 */
export async function readTermScreen(page: Page, paneId: string): Promise<string | null> {
  return page.evaluate((pid) => {
    const terms = (
      window as unknown as Record<
        string,
        Map<
          string,
          {
            buffer: {
              active: {
                viewportY: number;
                length: number;
                cursorY: number;
                getLine(y: number): { translateToString(t?: boolean): string } | undefined;
              };
            };
          }
        >
      >
    ).__vrykellTerms;
    const term = terms?.get(pid);
    if (!term) return null;
    const buf = term.buffer.active;
    const start = Math.max(0, buf.viewportY);
    const end = Math.min(buf.length - 1, start + 24 - 1);
    const lines: string[] = [];
    for (let i = start; i <= end; i++) {
      const line = buf.getLine(i);
      lines.push(line ? line.translateToString(true) : '');
    }
    while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
    return lines.join('\n');
  }, paneId);
}

/** Poll until the pane's xterm buffer contains the given text (replaces toContainText under WebGL). */
export async function expectTermContains(page: Page, paneId: string, text: string, timeout = 5000): Promise<void> {
  const { expect } = await import('@playwright/test');
  await expect.poll(() => readTermScreen(page, paneId), { timeout, message: `pane ${paneId} 应包含「${text}」` }).toContain(text);
}

/** Read the screen text of every registered xterm (for tests that do not know the paneId). */
export async function readAllTermScreens(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const terms = (
      window as unknown as Record<
        string,
        Map<
          string,
          {
            buffer: {
              active: { viewportY: number; length: number; getLine(y: number): { translateToString(t?: boolean): string } | undefined };
            };
          }
        >
      >
    ).__vrykellTerms;
    if (!terms) return [];
    const out: string[] = [];
    terms.forEach((term) => {
      if (!term) return;
      const buf = term.buffer.active;
      const start = Math.max(0, buf.viewportY);
      const end = Math.min(buf.length - 1, start + 24 - 1);
      const lines: string[] = [];
      for (let i = start; i <= end; i++) {
        const line = buf.getLine(i);
        lines.push(line ? line.translateToString(true) : '');
      }
      while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
      out.push(lines.join('\n'));
    });
    return out;
  });
}

/** Poll until any pane's xterm buffer contains the given text. */
export async function expectAnyTermContains(page: Page, text: string, timeout = 5000): Promise<void> {
  const { expect } = await import('@playwright/test');
  await expect
    .poll(() => readAllTermScreens(page).then((screens) => screens.some((s) => s.includes(text))), {
      timeout,
      message: `任一 pane 应包含「${text}」`,
    })
    .toBe(true);
}

/** Ensure the session list panel is open, covering both the default layout and open-on-demand states. */
export async function ensureTabsOpen(page: Page): Promise<void> {
  await waitForWorkbench(page);
  const terminal = page.getByTestId('workspace-area-terminal');
  if ((await terminal.getAttribute('aria-current')) !== 'page' || (await page.locator('.settings-view').isVisible())) {
    if (!(await terminal.isVisible())) await page.getByTestId('workspace-sidebar-expand').click();
    await terminal.click();
  }
  const search = page.getByTestId('tab-search');
  if (!(await search.isVisible())) await page.getByTestId('tab-search-toggle').click();
  await expect(search).toBeVisible();
}

/** Expand the conversation configuration without changing the message draft. */
export async function ensureChatSettingsOpen(page: Page): Promise<void> {
  const trigger = page.getByRole('button', { name: '会话设置', exact: true });
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await page.getByRole('region', { name: '会话设置' }).waitFor({ state: 'visible' });
}

/**
 * Returns the measured cell height used by completed-block snapshots.
 * Geometry assertions should compare against this value rather than hard-coded pixels.
 */
export async function terminalRowHeight(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const font =
      (await import('/src/features/terminal/model/terminalFont.ts')) as typeof import('../src/features/terminal/model/terminalFont');
    return font.measureTerminalDomCellHeight();
  });
}
