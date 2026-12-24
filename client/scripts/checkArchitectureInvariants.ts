/**
 * Master architecture invariant verifier — Phase Q.
 * Aggregates multiplayer boundary checks, purity audits, and documentation drift detection.
 * Run: npm run check:architecture
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APPROVED_SOCKET_REGISTRAR_FILES,
  getEnforcedTournamentRegistryEntries,
  GRANDFATHERED_DIRECT_SOCKET_ON,
  SOCKET_EVENT_REGISTRY,
} from '../src/multiplayer/socketEventRegistry.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(__dirname, '..');
const CLIENT_SRC = path.join(CLIENT_ROOT, 'src');
const REPO_ROOT = path.resolve(CLIENT_ROOT, '..');
const SERVER_SRC = path.join(REPO_ROOT, 'server/src');
const MANIFEST_PATH = path.join(REPO_ROOT, 'docs/architecture/architecture-manifest.json');

// ---------------------------------------------------------------------------
// Wave 3 — Invariants guarding the server-authority takeover (dailyFritz.ts,
// useLiveMatchActions.ts, AppRoutes.tsx extraction). These are intentionally
// simple heuristic checks (guardrails, not proofs) per the Wave 3 charter.
// ---------------------------------------------------------------------------

// Files (relative to server/src) that legitimately call socket.on() but do
// not follow the register*Handlers.ts naming convention. This list is a
// closed grandfather set frozen at Wave 3 time — it must not grow. Any new
// file outside this set and outside the register*Handlers.ts pattern that
// calls socket.on() is a regression and fails INV-11.
const SERVER_SOCKET_ON_GRANDFATHER: string[] = [
  'index.ts',
  'matchmaking/index.ts',
  'scheduledTournament/socketHandlers.ts',
  'spectator/spectatorRegistry.ts',
  'legacyTournament/registerLegacyTournamentHandlers.ts',
  'social/registerFriendInviteHandlers.ts',
  'social/registerPresenceHandlers.ts',
];

const LOC_CAPS: Array<{ file: string; cap: number }> = [
  { file: 'server/src/http/routes/dailyFritz.ts', cap: 800 },
  { file: 'client/src/match/session/actions/useLiveMatchActions.ts', cap: 400 },
  { file: 'client/src/AppRoutes.tsx', cap: 500 },
];

/**
 * INV-15 — Guarded floating imports.
 *
 * A dynamic import started as a floating promise (`void import(...)`) has
 * nowhere to report a failure. A failed chunk fetch therefore surfaced as an
 * unhandled rejection, which the global module-import-recovery handler could
 * not distinguish from a chunk the UI actually needs — so a telemetry chunk
 * failing to load could force-reload a working app.
 *
 * Deliberately narrow. It looks only at the floating form: an awaited import
 * is owned by its enclosing try/catch, and `React.lazy` failures reach an
 * ErrorBoundary, which is the path module-import recovery now runs on.
 *
 * Returns the offending `import(...)` expressions, so a failure names them.
 */
export function findUnguardedFloatingImports(source: string): string[] {
  const offenders: string[] = [];
  const floating = /\bvoid\s+import\s*\(/g;

  let match: RegExpExecArray | null;
  while ((match = floating.exec(source)) !== null) {
    const importStart = source.indexOf('import', match.index);
    const openParen = source.indexOf('(', importStart);
    const specifierEnd = matchingParen(source, openParen);
    if (specifierEnd < 0) continue;

    const expression = source.slice(importStart, specifierEnd + 1).replace(/\s+/g, '');
    const chainEnd = endOfStatement(source, specifierEnd + 1);
    const chain = source.slice(specifierEnd + 1, chainEnd);
    if (!/\.catch\s*\(/.test(chain)) offenders.push(expression);
  }

  return offenders;
}

/** Index of the `)` closing the `(` at `open`, or -1. */
function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * End of the statement that began at `from`: the first `;` at paren/brace
 * depth zero. Bounded by the source length so an unterminated statement does
 * not swallow the rest of the file and borrow a later statement's `.catch`.
 */
function endOfStatement(source: string, from: number): number {
  let depth = 0;
  for (let i = from; i < source.length; i += 1) {
    const char = source[i];
    if (char === '(' || char === '{' || char === '[') depth += 1;
    else if (char === ')' || char === '}' || char === ']') depth -= 1;
    else if (char === ';' && depth <= 0) return i;
  }
  return source.length;
}

type CheckResult = {
  id: string;
  name: string;
  status: 'pass' | 'fail' | 'warn';
  errors: string[];
  warnings: string[];
  metrics?: Record<string, number | string | boolean>;
};

type ArchitectureManifest = {
  runtime: {
    allowedConstructionSites: string[];
    nestedRuntimeFactoriesFile: string;
    singletonGuard: boolean;
  };
  socketRegistry: {
    grandfatheredDirectSocketOn: number;
    approvedRegistrarFiles: number;
  };
  session: {
    pureCoreFiles: string[];
    adapterAllowlist: string[];
  };
  registrar: {
    approvedFiles: string[];
    grandfatheredBusinessLogic: string[];
  };
  projection: {
    pureTransformFiles: string[];
    applyLayerFile: string;
  };
  documentation: {
    canonicalReports: string[];
    stalePatterns: string[];
  };
};

const results: CheckResult[] = [];
const allErrors: string[] = [];
const allWarnings: string[] = [];

function relativeSrcPath(absolutePath: string): string {
  return path.relative(CLIENT_SRC, absolutePath).split(path.sep).join('/');
}

function walkTsFiles(dir: string, results: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walkTsFiles(fullPath, results);
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function readFile(relativePath: string): string {
  const absolute = relativePath.startsWith('multiplayer/') || relativePath.startsWith('tournament/')
    ? path.join(CLIENT_SRC, relativePath)
    : path.join(CLIENT_SRC, relativePath);
  return fs.readFileSync(absolute, 'utf8');
}

function addResult(result: CheckResult): void {
  results.push(result);
  for (const error of result.errors) {
    allErrors.push(`[${result.id}] ${error}`);
  }
  for (const warning of result.warnings) {
    allWarnings.push(`[${result.id}] ${warning}`);
  }
}

function extractImportPaths(content: string): string[] {
  const imports: string[] = [];
  const patterns = [
    /import\s+(?:type\s+)?(?:[\w*{}\s,]+\s+from\s+)?['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      imports.push(match[1]);
    }
  }
  return imports;
}

function resolvesToForbiddenModule(
  importPath: string,
  file: string,
  forbidden: Array<{ label: string; test: (resolved: string) => boolean }>,
): string[] {
  const violations: string[] = [];
  const fileDir = path.dirname(path.join(CLIENT_SRC, file));
  let resolved = importPath;
  if (importPath.startsWith('.')) {
    resolved = path.normalize(path.relative(CLIENT_SRC, path.join(fileDir, importPath)));
  }
  resolved = resolved.split(path.sep).join('/');

  for (const rule of forbidden) {
    if (rule.test(resolved) || rule.test(importPath)) {
      violations.push(rule.label);
    }
  }
  return violations;
}

function loadManifest(): ArchitectureManifest {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as ArchitectureManifest;
}

// ---------------------------------------------------------------------------
// 1. Runtime Ownership
// ---------------------------------------------------------------------------
function checkRuntimeOwnership(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sourceFiles = walkTsFiles(CLIENT_SRC);
  const allowedSites = new Set(manifest.runtime.allowedConstructionSites);
  const allowedNestedFiles = new Set([
    manifest.runtime.nestedRuntimeFactoriesFile,
    'multiplayer/runtime/createMultiplayerRuntime.ts',
  ]);

  const multiplayerRuntimeCalls: Array<{ file: string; line: number }> = [];
  const nestedRuntimeCalls: Array<{ file: string; line: number; callee: string }> = [];

  for (const absolutePath of sourceFiles) {
    const file = relativeSrcPath(absolutePath);
    if (file.includes('modules/match/')) continue;

    const content = fs.readFileSync(absolutePath, 'utf8');
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (
        /\bcreateMultiplayerRuntime\s*\(/.test(line) &&
        !line.trim().startsWith('//') &&
        !/\bfunction\s+createMultiplayerRuntime\b/.test(line) &&
        !/\bexport\s+function\s+createMultiplayerRuntime\b/.test(line)
      ) {
        multiplayerRuntimeCalls.push({ file, line: i + 1 });
      }
      const nestedMatch = line.match(/\b(create[A-Z]\w*Runtime)\s*\(/);
      if (
        nestedMatch &&
        nestedMatch[1] !== 'createMultiplayerRuntime' &&
        !/\bfunction\s+/.test(line) &&
        !/\bexport\s+function\s+/.test(line)
      ) {
        nestedRuntimeCalls.push({ file, line: i + 1, callee: nestedMatch[1] });
      }
    }

    if (
      file.endsWith('.tsx') &&
      file !== 'App.tsx' &&
      /\bcreateMultiplayerRuntime\s*\(/.test(content)
    ) {
      errors.push(`Component ${file} constructs createMultiplayerRuntime — only App.tsx may construct runtime`);
    }
    if (/^multiplayer\/use/.test(file) && content.includes('createMultiplayerRuntime')) {
      errors.push(`Hook ${file} references createMultiplayerRuntime`);
    }
  }

  for (const call of multiplayerRuntimeCalls) {
    if (!allowedSites.has(call.file)) {
      errors.push(
        `createMultiplayerRuntime() at ${call.file}:${call.line} — allowed only in ${[...allowedSites].join(', ')}`,
      );
    }
  }

  for (const call of nestedRuntimeCalls) {
    if (!allowedNestedFiles.has(call.file)) {
      errors.push(
        `Nested ${call.callee}() at ${call.file}:${call.line} — slice factories only in runtimeComposition.ts / createMultiplayerRuntime.ts`,
      );
    }
  }

  const compositionRoot = readFile('multiplayer/runtime/createMultiplayerRuntime.ts');
  if (!compositionRoot.includes('activeRuntime') || !compositionRoot.includes('called more than once')) {
    errors.push('createMultiplayerRuntime.ts missing singleton guard (activeRuntime)');
  }

  addResult({
    id: 'INV-01',
    name: 'Runtime Ownership',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: {
      createMultiplayerRuntimeCallSites: multiplayerRuntimeCalls.length,
      nestedRuntimeCallSites: nestedRuntimeCalls.length,
      allowedConstructionSites: allowedSites.size,
    },
  });
}

// ---------------------------------------------------------------------------
// 2. Session Purity
// ---------------------------------------------------------------------------
function checkSessionPurity(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sessionDir = path.join(CLIENT_SRC, 'multiplayer/session');
  const sessionFiles = walkTsFiles(sessionDir).map(relativeSrcPath);

  const forbiddenForCore = [
    { label: 'React', test: (p: string) => p === 'react' || p.startsWith('react/') },
    { label: 'socket.io', test: (p: string) => p.includes('socket.io') },
    { label: 'projection', test: (p: string) => p.includes('projection/') || p.includes('/projection') },
    { label: 'RecoveryMachine', test: (p: string) => p.includes('recoveryMachine') },
    { label: 'gameplay', test: (p: string) => /gameplay/.test(p) && !p.includes('sessionTypes') },
    { label: 'runtime/', test: (p: string) => p.includes('runtime/') },
  ];

  const adapterAllowlist = new Set(manifest.session.adapterAllowlist);
  const pureCore = new Set(manifest.session.pureCoreFiles);

  for (const file of sessionFiles) {
    if (/\.(test|behaviorTests)\./.test(file)) continue;
    const content = readFile(file);
    const imports = extractImportPaths(content);

    if (pureCore.has(file) || (!adapterAllowlist.has(file) && !file.endsWith('.tsx'))) {
      for (const importPath of imports) {
        const violations = resolvesToForbiddenModule(importPath, file, forbiddenForCore);
        for (const violation of violations) {
          if (adapterAllowlist.has(file) && (violation === 'React' || violation === 'runtime/')) {
            continue;
          }
          if (!adapterAllowlist.has(file)) {
            errors.push(`${file} imports forbidden ${violation} via "${importPath}"`);
          }
        }
      }
    }

    if (adapterAllowlist.has(file)) {
      for (const importPath of imports) {
        const violations = resolvesToForbiddenModule(importPath, file, forbiddenForCore);
        for (const violation of violations) {
          if (violation !== 'React' && violation !== 'runtime/') {
            errors.push(`Session adapter ${file} imports forbidden ${violation} via "${importPath}"`);
          }
        }
      }
    }
  }

  const bridgeInSession = sessionFiles.some((f) => f.endsWith('sessionProjectionBridge.ts'));
  if (bridgeInSession) {
    errors.push('sessionProjectionBridge.ts must live outside multiplayer/session/ (projection bridge is not session core)');
  }

  addResult({
    id: 'INV-02',
    name: 'Session Purity',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: {
      sessionFilesScanned: sessionFiles.length,
      pureCoreFiles: pureCore.size,
      adapterAllowlist: adapterAllowlist.size,
    },
  });
}

// ---------------------------------------------------------------------------
// 3. Registrar Purity
// ---------------------------------------------------------------------------
function checkRegistrarPurity(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (manifest.registrar.grandfatheredBusinessLogic.length > 0) {
    errors.push(
      `Manifest registrar.grandfatheredBusinessLogic must be empty (Phase S) — found ${manifest.registrar.grandfatheredBusinessLogic.length}`,
    );
  }

  const hookPatterns = [
    /\buseState\s*\(/,
    /\buseEffect\s*\(/,
    /\buseLayoutEffect\s*\(/,
    /\buseNavigate\s*\(/,
    /\buseCallback\s*\(/,
    /\bnavigate\s*\(/,
  ];

  const businessLogicImports = [
    /from\s+['"]\.\.\/bot\//,
    /from\s+['"]\.\.\/game\//,
    /from\s+['"]\.\.\/utils\/sound/,
    /from\s+['"]\.\/botEngine/,
  ];

  const businessLogicPatterns = [
    /\bplay(?:Blocked|HandWin|HandLose)Sound\s*\(/,
    /\bhandRevealTimerRef\b/,
    /\bhandRevealShownRef\b/,
    /\bwinningScore\b/,
  ];

  const reactTypeImport = /import\s+type\s+[^;]+\sfrom\s+['"]react['"]/;

  for (const file of manifest.registrar.approvedFiles) {
    const content = readFile(file);

    for (const pattern of hookPatterns) {
      if (pattern.test(content)) {
        errors.push(`${file} uses React hooks or navigate — registrars must only register and dispatch delegates`);
      }
    }

    if (reactTypeImport.test(content)) {
      errors.push(`${file} imports React types — use protocol/runtime RefBox types in registrars`);
    }

    if (!content.includes('registerRawSocketEventHandler') && !content.includes('registerNormalizedSocketRouter')) {
      errors.push(`${file} missing socket registration — registrar must register handlers`);
    }

    for (const pattern of businessLogicImports) {
      if (pattern.test(content)) {
        errors.push(`${file} imports business logic directly — registrars must dispatch delegates only`);
      }
    }

    for (const pattern of businessLogicPatterns) {
      if (pattern.test(content)) {
        errors.push(`${file} contains inline business logic — registrars must dispatch delegates only`);
      }
    }
  }

  addResult({
    id: 'INV-03',
    name: 'Registrar Purity',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { registrarFiles: manifest.registrar.approvedFiles.length },
  });
}

// ---------------------------------------------------------------------------
// 4. Projection Purity
// ---------------------------------------------------------------------------
function checkProjectionPurity(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  const forbidden = [
    { label: 'React', test: (p: string) => p === 'react' || p.startsWith('react/') },
    { label: 'navigation', test: (p: string) => p.includes('react-router') || p.includes('navigate') },
    { label: 'socket emit', test: (p: string) => p.includes('socket.io') || p === './socketEventBus' },
    { label: 'session mutation', test: (p: string) => p.includes('sessionReducer') || p.includes('dispatchSession') },
  ];

  const forbiddenPatterns = [
    { label: 'navigate()', pattern: /\bnavigate\s*\(/ },
    { label: 'socket.emit', pattern: /\bsocket\.emit\s*\(/ },
    { label: 'dispatchSession', pattern: /\bdispatchSession\s*\(/ },
    { label: 'reduceSession', pattern: /\breduceSession\s*\(/ },
  ];

  for (const file of manifest.projection.pureTransformFiles) {
    const content = readFile(file);
    const imports = extractImportPaths(content);

    for (const importPath of imports) {
      const violations = resolvesToForbiddenModule(importPath, file, forbidden);
      for (const violation of violations) {
        errors.push(`Projection transform ${file} imports forbidden ${violation} via "${importPath}"`);
      }
    }

    for (const { label, pattern } of forbiddenPatterns) {
      if (pattern.test(content)) {
        errors.push(`Projection transform ${file} contains forbidden ${label}`);
      }
    }
  }

  const applyContent = readFile(manifest.projection.applyLayerFile);
  if (!applyContent.includes('MutableRefObject')) {
    warnings.push(`${manifest.projection.applyLayerFile} expected to bridge React refs — apply layer is not pure projection`);
  }

  addResult({
    id: 'INV-04',
    name: 'Projection Purity',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { pureTransformFiles: manifest.projection.pureTransformFiles.length },
  });
}

// ---------------------------------------------------------------------------
// 5. Recovery Isolation
// ---------------------------------------------------------------------------
function checkRecoveryIsolation(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const file = 'multiplayer/recoveryMachine.ts';
  const content = readFile(file);
  const imports = extractImportPaths(content);

  const forbidden = [
    { label: 'projection', test: (p: string) => p.includes('projection/') },
    { label: 'gameplay', test: (p: string) => /\/gameplay|gameplayRuntime|boardSnapshot/.test(p) },
    { label: 'React', test: (p: string) => p === 'react' || p.startsWith('react/') },
  ];

  for (const importPath of imports) {
    const violations = resolvesToForbiddenModule(importPath, file, forbidden);
    for (const violation of violations) {
      errors.push(`recoveryMachine.ts imports forbidden ${violation} via "${importPath}"`);
    }
  }

  addResult({
    id: 'INV-05',
    name: 'Recovery Isolation',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
  });
}

// ---------------------------------------------------------------------------
// 6. Runtime Dependency Direction (runtime → controllers → UI)
// ---------------------------------------------------------------------------
function checkRuntimeDependencyDirection(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const runtimeDir = path.join(CLIENT_SRC, 'multiplayer/runtime');
  const runtimeFiles = walkTsFiles(runtimeDir).map(relativeSrcPath);

  const controllerPattern = /\/use[A-Z]\w+\.ts$/;
  const uiPattern = /\.tsx$/;

  for (const file of runtimeFiles) {
    if (file.endsWith('runtimeProvider.tsx')) continue;
    const content = readFile(file);
    const imports = extractImportPaths(content);

    for (const importPath of imports) {
      const resolved = importPath.startsWith('.')
        ? path.normalize(path.relative(CLIENT_SRC, path.join(path.dirname(path.join(CLIENT_SRC, file)), importPath))).split(path.sep).join('/')
        : importPath;

      if (controllerPattern.test(resolved) || /^multiplayer\/use/.test(resolved)) {
        errors.push(`Runtime layer ${file} imports controller hook ${resolved} — violates runtime → controllers → UI direction`);
      }
      if (uiPattern.test(resolved) && !resolved.includes('runtimeProvider')) {
        errors.push(`Runtime layer ${file} imports UI ${resolved}`);
      }
      if (resolved.startsWith('components/')) {
        errors.push(`Runtime layer ${file} imports component ${resolved}`);
      }
    }
  }

  const controllerFiles = walkTsFiles(path.join(CLIENT_SRC, 'multiplayer'))
    .map(relativeSrcPath)
    .filter((f) => /^multiplayer\/use/.test(f) && f.endsWith('.ts'));

  for (const file of controllerFiles) {
    const content = readFile(file);
    if (/\bcreateMultiplayerRuntime\s*\(/.test(content)) {
      errors.push(`Controller ${file} constructs runtime — must consume via provider/selectors`);
    }
  }

  addResult({
    id: 'INV-06',
    name: 'Runtime Dependency Direction',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { runtimeFilesScanned: runtimeFiles.length, controllerHooksScanned: controllerFiles.length },
  });
}

// ---------------------------------------------------------------------------
// 7. Socket Registry Completeness (delegate to existing validator)
// ---------------------------------------------------------------------------
function checkSocketRegistryCompleteness(): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    execSync('npx tsx scripts/validateSocketEventRegistry.ts', {
      cwd: CLIENT_ROOT,
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    const output = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    errors.push('Socket registry validator failed — orphan or missing registration path');
    if (output.trim()) {
      for (const line of output.split('\n').filter((l) => l.includes('✗'))) {
        errors.push(line.replace(/^\s*✗\s*/, '').trim());
      }
    }
  }

  const enforcedRaw = SOCKET_EVENT_REGISTRY.filter((e) => e.enforced && e.registrationKind === 'raw').length;
  const enforcedNormalized = SOCKET_EVENT_REGISTRY.filter(
    (e) => e.enforced && e.registrationKind === 'normalized',
  ).length;
  const tournament = getEnforcedTournamentRegistryEntries().length;

  addResult({
    id: 'INV-07',
    name: 'Socket Registry Completeness',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: {
      enforcedRawEvents: enforcedRaw,
      enforcedNormalizedRoutes: enforcedNormalized,
      enforcedTournamentEvents: tournament,
      grandfatheredDirectSocketOn: GRANDFATHERED_DIRECT_SOCKET_ON.length,
      approvedRegistrarFiles: APPROVED_SOCKET_REGISTRAR_FILES.length,
    },
  });
}

// ---------------------------------------------------------------------------
// 8. Singleton Runtime
// ---------------------------------------------------------------------------
function checkSingletonRuntime(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const appContent = readFile('App.tsx');

  if (!appContent.includes('multiplayerRuntimeRef.current = createMultiplayerRuntime')) {
    errors.push('App.tsx must assign createMultiplayerRuntime() to a ref exactly once per app session');
  }

  const testContent = readFile('multiplayer/runtime/runtimeBehaviorTests.ts');
  if (!testContent.includes('duplicate createMultiplayerRuntime throws')) {
    warnings.push('runtimeBehaviorTests.ts should assert duplicate construction throws');
  }

  if (!manifest.runtime.singletonGuard) {
    errors.push('architecture-manifest.json must declare singletonGuard: true');
  }

  addResult({
    id: 'INV-08',
    name: 'Singleton Runtime',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { singletonGuardInManifest: manifest.runtime.singletonGuard },
  });
}

// ---------------------------------------------------------------------------
// 9. React Boundary
// ---------------------------------------------------------------------------
function checkReactBoundary(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  const forbiddenZones = [
    ...manifest.session.pureCoreFiles,
    'multiplayer/recoveryMachine.ts',
    'multiplayer/session/sessionReducer.ts',
    ...manifest.registrar.approvedFiles,
    ...manifest.projection.pureTransformFiles,
  ];

  const reactValueImport = /import\s+(?!type\b)[^;]*\sfrom\s+['"]react['"]/;
  const reactHookUsage = /\buse(?:State|Effect|LayoutEffect|Callback|Memo|Ref|Context|Reducer|SyncExternalStore)\s*\(/;

  const runtimeTsFiles = walkTsFiles(path.join(CLIENT_SRC, 'multiplayer/runtime'))
    .map(relativeSrcPath)
    .filter((f) => f.endsWith('.ts'));

  for (const file of runtimeTsFiles) {
    const content = readFile(file);
    if (reactValueImport.test(content) || reactHookUsage.test(content)) {
      errors.push(`Runtime module ${file} uses React values/hooks — React confined to runtimeProvider.tsx and adapters`);
    }
  }

  for (const file of forbiddenZones) {
    const content = readFile(file);
    if (reactValueImport.test(content) || reactHookUsage.test(content)) {
      errors.push(`${file} uses React — reducers, recovery, registrars, and pure projection must stay React-free`);
    }
    if (/import\s+type\s+[^;]+\sfrom\s+['"]react['"]/.test(content) && !manifest.session.adapterAllowlist.includes(file)) {
      if (manifest.registrar.approvedFiles.includes(file)) {
        errors.push(`${file} uses React type-only imports — registrars must use protocol/runtime types`);
      } else if (file.includes('runtime/')) {
        warnings.push(`${file} uses React type-only imports — prefer protocol/runtime types (runtime layer)`);
      }
    }
  }

  addResult({
    id: 'INV-09',
    name: 'React Boundary',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { forbiddenZonesScanned: forbiddenZones.length },
  });
}

// ---------------------------------------------------------------------------
// 10. Documentation Drift
// ---------------------------------------------------------------------------
function checkDocumentationDrift(manifest: ArchitectureManifest): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  const actualGrandfathered = GRANDFATHERED_DIRECT_SOCKET_ON.length;
  const actualRegistrars = APPROVED_SOCKET_REGISTRAR_FILES.length;

  if (manifest.socketRegistry.grandfatheredDirectSocketOn !== 0) {
    errors.push('Manifest must declare grandfatheredDirectSocketOn: 0 (Phase S zero-tolerance)');
  }
  if (actualGrandfathered !== 0) {
    errors.push(
      `Grandfather list must be empty — found ${actualGrandfathered} entries in GRANDFATHERED_DIRECT_SOCKET_ON`,
    );
  }
  if (actualGrandfathered !== manifest.socketRegistry.grandfatheredDirectSocketOn) {
    errors.push(
      `Manifest grandfathered count ${manifest.socketRegistry.grandfatheredDirectSocketOn} !== source ${actualGrandfathered} — update docs/architecture/architecture-manifest.json`,
    );
  }
  if (actualRegistrars !== manifest.socketRegistry.approvedRegistrarFiles) {
    errors.push(
      `Manifest approved registrar count ${manifest.socketRegistry.approvedRegistrarFiles} !== source ${actualRegistrars}`,
    );
  }

  for (const docPath of manifest.documentation.canonicalReports) {
    const absolute = path.join(REPO_ROOT, docPath);
    if (!fs.existsSync(absolute)) {
      errors.push(`Canonical report missing: ${docPath}`);
      continue;
    }
    const content = fs.readFileSync(absolute, 'utf8');
    for (const stale of manifest.documentation.stalePatterns) {
      if (content.includes(stale)) {
        errors.push(`Stale architecture claim "${stale}" found in ${docPath}`);
      }
    }
  }

  addResult({
    id: 'INV-10',
    name: 'Documentation Drift',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: {
      grandfatheredDirectSocketOn: actualGrandfathered,
      approvedRegistrarFiles: actualRegistrars,
      canonicalReports: manifest.documentation.canonicalReports.length,
    },
  });
}

// ---------------------------------------------------------------------------
// Aggregate: dep-cruiser (existing CI boundaries)
// ---------------------------------------------------------------------------
/**
 * Where `@racehorse/game-core` resolves, as a real path, found the way Node would: the first `node_modules/@racehorse/game-core` on the way up
 * from `startDir`. Null when there is none.
 */
export function resolveGameCoreDir(startDir: string): string | null {
  for (let dir = startDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', '@racehorse', 'game-core');
    try {
      return fs.realpathSync(candidate);
    } catch {
      /* not here: keep walking up */
    }
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * INV-06b reads game-core's built files through dependency-cruiser. In a git worktree that shares `node_modules` with other checkouts,
 * `@racehorse/game-core` resolves to a directory OUTSIDE this checkout, where no build exists, so the tool fails with ENOENT and prints
 * "NOT CERTIFIED" on every local run, which teaches people to ignore the gate. Returns the reason to skip, or null to run it.
 * It never skips in CI (the whole point of CI is that it cannot be skipped) and never when it cannot tell (it then runs and fails loudly).
 */
export function dependencyCruiserSkipReason(input: { ci: boolean; repoRoot: string; gameCoreDir: string | null }): string | null {
  if (input.ci || input.gameCoreDir === null) return null;
  const root = input.repoRoot.endsWith(path.sep) ? input.repoRoot : input.repoRoot + path.sep;
  if (input.gameCoreDir === input.repoRoot || input.gameCoreDir.startsWith(root)) return null;
  return `@racehorse/game-core resolves to ${input.gameCoreDir}, outside this checkout (${input.repoRoot}); this looks like a git worktree sharing node_modules, so dependency-cruiser cannot read its build. CI runs INV-06b (it never skips there). To run it here, use a checkout with its own npm ci.`;
}

function checkDependencyCruiser(): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  const skipReason = dependencyCruiserSkipReason({ ci: Boolean(process.env.CI), repoRoot: fs.realpathSync(REPO_ROOT), gameCoreDir: resolveGameCoreDir(CLIENT_ROOT) });
  if (skipReason) {
    addResult({
      id: 'INV-06b',
      name: 'Dependency Cruiser Boundaries',
      status: 'warn',
      errors,
      warnings: [`SKIPPED locally, not passed: ${skipReason}`],
      metrics: { skipped: true },
    });
    return;
  }

  const commands = [
    { label: 'multiplayer-arch', cmd: 'npx depcruise src/multiplayer --config .dependency-cruiser.multiplayer-arch.json --output-type err' },
    { label: 'multiplayer-cycles', cmd: 'npx depcruise src/multiplayer --config .dependency-cruiser.multiplayer-cycles.json --output-type err' },
  ];

  for (const { label, cmd } of commands) {
    try {
      execSync(cmd, { cwd: CLIENT_ROOT, stdio: 'pipe', encoding: 'utf8' });
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string };
      errors.push(`depcruise ${label} failed`);
      const output = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim();
      if (output) {
        errors.push(output.split('\n').slice(0, 5).join(' | '));
      }
    }
  }

  addResult({
    id: 'INV-06b',
    name: 'Dependency Cruiser Boundaries',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
  });
}

// ---------------------------------------------------------------------------
// 11. Server Socket Registrar Boundary
// ---------------------------------------------------------------------------
function checkServerSocketRegistrarBoundary(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const registrarPattern = /register[\w]*Handlers\.ts$/;
  const grandfather = new Set(SERVER_SOCKET_ON_GRANDFATHER);

  const serverFiles = walkTsFiles(SERVER_SRC)
    .map((abs) => path.relative(SERVER_SRC, abs).split(path.sep).join('/'))
    .filter((f) => !/\.test\.ts$/.test(f));

  let violatingFiles = 0;
  for (const file of serverFiles) {
    if (registrarPattern.test(file) || grandfather.has(file)) continue;
    const content = fs.readFileSync(path.join(SERVER_SRC, file), 'utf8');
    if (/\bsocket\.on\s*\(/.test(content)) {
      violatingFiles += 1;
      errors.push(
        `server/src/${file} calls socket.on() outside an approved register*Handlers.ts registrar or the frozen grandfather list`,
      );
    }
  }

  addResult({
    id: 'INV-11',
    name: 'Server Socket Registrar Boundary',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: {
      serverFilesScanned: serverFiles.length,
      grandfatheredFiles: grandfather.size,
      violatingFiles,
    },
  });
}

// ---------------------------------------------------------------------------
// 12. No Backup Files
// ---------------------------------------------------------------------------
/** Paths that are build output or installed dependencies and must never be tracked. */
export const BUILD_ARTEFACT_PATTERNS: Array<{ label: string; test: RegExp }> = [
  { label: 'node_modules', test: /(^|\/)node_modules\// },
  { label: 'SwiftPM .build', test: /(^|\/)\.build\// },
  { label: 'build output (dist)', test: /(^|\/)dist(-ios)?\// },
  { label: 'test or coverage output', test: /(^|\/)(?:coverage|playwright-report|test-results)\// },
  { label: 'log file', test: /\.log$/ },
  { label: '.DS_Store', test: /(^|\/)\.DS_Store$/ },
];

/** Tracked files that are build artefacts, each with why. Takes `git ls-files` output so it can be tested with an injected violation. */
export function findTrackedBuildArtefacts(trackedFiles: string[]): string[] {
  const found: string[] = [];
  for (const file of trackedFiles) {
    const hit = BUILD_ARTEFACT_PATTERNS.find((p) => p.test.test(file));
    if (hit) found.push(`${file} (${hit.label})`);
  }
  return found;
}

function checkNoBackupFiles(): void {
  const errors: string[] = [];
  const warnings: string[] = [];

  let trackedArtefacts: string[] = [];
  let trackedChecked = false;
  try {
    const tracked = execSync('git ls-files -z', { cwd: REPO_ROOT, stdio: 'pipe', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
    trackedArtefacts = findTrackedBuildArtefacts(tracked);
    trackedChecked = true;
  } catch {
    warnings.push('git ls-files failed (not a git checkout?): the tracked build-artefact check was skipped');
  }
  for (const file of trackedArtefacts) {
    errors.push(`Tracked build artefact: ${file}. Remove it from git (git rm --cached) and ignore it; it was committed by accident (see #593 for .build/, the first commit for node_modules/)`);
  }

  let output = '';
  try {
    output = execSync(
      "find . -iname '*.bak*' -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/.worktrees/*' -not -path '*/.claude/*' -not -path '*/dist/*'",
      { cwd: REPO_ROOT, stdio: 'pipe', encoding: 'utf8' },
    );
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    output = err.stdout ?? '';
  }

  const bakFiles = output.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const file of bakFiles) {
    errors.push(`Stray backup file found: ${file} — remove before merge`);
  }

  addResult({
    id: 'INV-12',
    name: 'No Backup Files or Tracked Build Artefacts',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { bakFilesFound: bakFiles.length, trackedBuildArtefacts: trackedArtefacts.length, trackedArtefactCheckRan: trackedChecked },
  });
}

// ---------------------------------------------------------------------------
// INV-22 — Plain-Node behaviour tests must not reach assets
// ---------------------------------------------------------------------------
// `*.behaviorTests.ts` and `*.invariantTests.ts` run under plain Node (tsx), which cannot load a stylesheet or an image: the first static
// import of one fails with ERR_UNKNOWN_FILE_EXTENSION. It happened in #587: a socket hook imported a banner that imported its .css, and the
// behaviour-test runner died twice in CI. Vitest and Vite handle assets, so only these entry points are affected.
export const ASSET_SPECIFIER = /\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|woff2?|ttf|otf)(?:\?[^'"]*)?$/i;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.cts', '/index.ts', '/index.tsx'];
/** `./x.js` in TypeScript source means `./x.ts` on disk; try those too. */
export function candidateBases(base: string): string[] {
  const m = /^(.*)\.(?:js|mjs|cjs|jsx)$/.exec(base);
  return m ? [base, m[1]!] : [base];
}

/** Static, value-level specifiers of a module: `import ... from`, `import 'x'`, `export ... from`. Type-only imports are erased, so ignored. */
export function staticImportSpecifiers(source: string): string[] {
  // Block comments and whole-line comments are not code. (A trailing `// ...` cannot hide an import: the specifier ends at its quote.)
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out: string[] = [];
  // A statement starts at the start of the text, after a newline, `;`, `{` or `}`, so several imports on one line, and imports with no spaces
  // (`import{a}from'./a.css'`), are all seen.
  const patterns = [
    /(?:^|[;{}\n])\s*import(?!\s+type\b)(?:\s*[\w$*{}\s,]+?\s*from)?\s*['"]([^'"]+)['"]/g,
    /(?:^|[;{}\n])\s*export(?!\s+type\b)\s*(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) out.push(match[1]!);
  }
  return out;
}

export type AssetReach = { entry: string; asset: string; chain: string[] };

/**
 * For every entry file, follow its relative static imports and report the first path that reaches an asset specifier.
 * `readSource` returns a module's text (null when it is not a file we can read); `resolveFile` maps (fromFile, specifier) to a file or null.
 * Only relative specifiers are followed: packages are not ours to crawl.
 */
export function findAssetImportsReachableFromEntries(
  entries: string[],
  readSource: (file: string) => string | null,
  resolveFile: (fromFile: string, specifier: string) => string | null,
): AssetReach[] {
  const reaches: AssetReach[] = [];
  for (const entry of entries) {
    const seen = new Set<string>([entry]);
    const queue: Array<{ file: string; chain: string[] }> = [{ file: entry, chain: [entry] }];
    let reported = false;
    while (queue.length > 0 && !reported) {
      const { file, chain } = queue.shift()!;
      const source = readSource(file);
      if (source === null) continue;
      for (const spec of staticImportSpecifiers(source)) {
        if (ASSET_SPECIFIER.test(spec)) {
          reaches.push({ entry, asset: spec, chain: [...chain, spec] });
          reported = true;
          break;
        }
        if (!spec.startsWith('.')) continue;
        const next = resolveFile(file, spec);
        if (next && !seen.has(next)) {
          seen.add(next);
          queue.push({ file: next, chain: [...chain, next] });
        }
      }
    }
  }
  return reaches;
}

function listBehaviourTestEntries(): string[] {
  return walkTsFiles(CLIENT_SRC).filter((f) => /\.(?:behaviorTests|invariantTests)\.ts$/.test(f));
}

function checkPlainNodeTestsReachNoAssets(): void {
  const errors: string[] = [];
  const entries = listBehaviourTestEntries();
  const reaches = findAssetImportsReachableFromEntries(
    entries,
    (file) => {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
    (fromFile, spec) => {
      const base = path.resolve(path.dirname(fromFile), spec);
      for (const b of candidateBases(base)) {
        for (const suffix of RESOLVE_SUFFIXES) {
          const candidate = b + suffix;
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
        }
      }
      return null;
    },
  );
  const rel = (f: string) => (path.isAbsolute(f) ? path.relative(REPO_ROOT, f).split(path.sep).join('/') : f);
  for (const r of reaches) {
    errors.push(`${rel(r.entry)} reaches ${r.asset} under plain Node, which cannot load it (ERR_UNKNOWN_FILE_EXTENSION): ${r.chain.map(rel).join(' -> ')}. Split the module so the code the test needs does not import the asset (see #587).`);
  }
  addResult({
    id: 'INV-22',
    name: 'Plain-Node Behaviour Tests Reach No Assets',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { behaviourTestEntries: entries.length, assetReaches: reaches.length },
  });
}

// ---------------------------------------------------------------------------
// 13. Daily Fritz Score Trust (heuristic guardrail, not a proof)
// ---------------------------------------------------------------------------
// Exported so the detection heuristic can be unit-tested directly (see
// checkArchitectureInvariants.test.ts) without spawning the full script.
export const DAILY_FRITZ_VERIFIER_SIGNAL = /verif/i;
export const DAILY_FRITZ_SUSPICIOUS_BODY_ACCESS = /\breq\.body\??\.\[?['"]?\w*(score|result)\w*/i;

export function isSuspiciousDailyFritzScoreAccess(content: string): boolean {
  return (
    DAILY_FRITZ_SUSPICIOUS_BODY_ACCESS.test(content) && !DAILY_FRITZ_VERIFIER_SIGNAL.test(content)
  );
}

function checkDailyFritzScoreTrust(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const routesDir = path.join(SERVER_SRC, 'http/routes');

  const files = fs.existsSync(routesDir)
    ? fs
        .readdirSync(routesDir)
        .filter((f) => /^dailyFritz.*\.ts$/.test(f) && !/\.test\.ts$/.test(f))
    : [];

  let flaggedFiles = 0;
  for (const file of files) {
    const content = fs.readFileSync(path.join(routesDir, file), 'utf8');
    if (isSuspiciousDailyFritzScoreAccess(content)) {
      flaggedFiles += 1;
      errors.push(
        `server/src/http/routes/${file} reads a client-supplied score/result field from req.body with no verifier reference in the file — this must be verified before being trusted/persisted (INV-13 hard gate)`,
      );
    }
  }

  addResult({
    id: 'INV-13',
    name: 'Daily Fritz Score Trust',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics: { dailyFritzRouteFilesScanned: files.length, flaggedFiles },
  });
}

// ---------------------------------------------------------------------------
// 14. Godfile LOC Caps
// ---------------------------------------------------------------------------
function checkLocCaps(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const metrics: Record<string, number | string | boolean> = {};

  for (const { file, cap } of LOC_CAPS) {
    const absolute = path.join(REPO_ROOT, file);
    if (!fs.existsSync(absolute)) {
      errors.push(`LOC-capped file missing: ${file}`);
      continue;
    }
    const lineCount = fs.readFileSync(absolute, 'utf8').split('\n').length;
    metrics[file] = lineCount;
    if (lineCount > cap) {
      errors.push(`${file} is ${lineCount} lines — exceeds cap of ${cap}`);
    }
  }

  addResult({
    id: 'INV-14',
    name: 'Godfile LOC Caps',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings,
    metrics,
  });
}

// ---------------------------------------------------------------------------
// 15. Guarded floating imports
// ---------------------------------------------------------------------------
function checkFloatingImports(): void {
  const errors: string[] = [];
  const files = walkTsFiles(CLIENT_SRC).filter((f) => !/\.test\.tsx?$/.test(f));

  let flaggedFiles = 0;
  for (const file of files) {
    const offenders = findUnguardedFloatingImports(fs.readFileSync(file, 'utf8'));
    if (offenders.length === 0) continue;
    flaggedFiles += 1;
    for (const offender of offenders) {
      errors.push(
        `${relativeSrcPath(file)} starts ${offender} as a floating promise with no .catch — ` +
        `a failed chunk fetch becomes an unhandled rejection (INV-15)`,
      );
    }
  }

  addResult({
    id: 'INV-15',
    name: 'Guarded Floating Imports',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { clientFilesScanned: files.length, flaggedFiles },
  });
}

// ---------------------------------------------------------------------------
// 16. Shared rating-constant parity (ENGINEERING_GUARDRAILS.md §2 — narrowed)
// ---------------------------------------------------------------------------
// Guardrail #2 ("no second implementation of shared logic") in its full form
// wants any client re-implementation of shared math flagged. That general case
// is not cheaply expressible without false positives — `client/src/ranking/
// glicko2.ts` and `server/src/ranking/glicko2.ts` legitimately differ in body,
// return shape, and which functions each exports (RK-3, §8.3), so no
// name/shape or content-hash check passes clean on the code as it stands today.
//
// What CAN be checked with zero false positives, and is the highest-signal
// half of that pair, is the tuning table: the `export const` numeric/string
// constants (Glicko-2 τ-adjacent params, the Fritz rating/RD ladder, the Fritz
// UUIDs). Those two files carry the same set today with identical values. If a
// future edit bumps a Fritz difficulty rating or a default RD on one side and
// not the other, the client rating prediction silently diverges from the
// server's authoritative update — exactly the RK-3 drift class. This check
// fails CI on that.
//
// Scope narrowing stated plainly: the Ghost move-log vs Daily Fritz transcript
// pair (RT-2, §9.3) is NOT covered here. That divergence was a semantic drift
// in "reconstruct omitted forced draws" logic between `server/src/ghost/
// verifier.ts` and `server/src/dailyFritzVerifier.ts` — two verifiers that are
// deliberately different in structure and evolve independently. No cheap
// static check catches a logic drift there without either false positives or
// constant low-signal manifest churn; it belongs with Guardrail #4 (verifier-
// strictness parity, still NOT YET BUILT), which is about those same two
// single-player verifiers agreeing.

const RATING_CONST_FILES = {
  client: 'client/src/ranking/glicko2.ts',
  server: 'server/src/ranking/glicko2.ts',
};

type RatingConstDrift = { name: string; client: string; server: string | null };

/**
 * Every `export const NAME = <literal>` in the client rating module must be
 * declared in the server rating module with a byte-identical right-hand side.
 * A client-only rating constant, or a mismatched value, is drift.
 */
export function findDriftedRatingConstants(
  clientSource: string,
  serverSource: string,
): RatingConstDrift[] {
  const constPattern = /export\s+const\s+([A-Z][A-Z0-9_]*)\s*=\s*([^;\n]+);/g;

  const serverConsts = new Map<string, string>();
  let match: RegExpExecArray | null;
  while ((match = constPattern.exec(serverSource)) !== null) {
    serverConsts.set(match[1], match[2].trim());
  }

  const drift: RatingConstDrift[] = [];
  constPattern.lastIndex = 0;
  while ((match = constPattern.exec(clientSource)) !== null) {
    const name = match[1];
    const clientValue = match[2].trim();
    const serverValue = serverConsts.get(name);
    if (serverValue === undefined) {
      drift.push({ name, client: clientValue, server: null });
    } else if (serverValue !== clientValue) {
      drift.push({ name, client: clientValue, server: serverValue });
    }
  }
  return drift;
}

function checkRatingConstantParity(): void {
  const errors: string[] = [];
  const clientPath = path.join(REPO_ROOT, RATING_CONST_FILES.client);
  const serverPath = path.join(REPO_ROOT, RATING_CONST_FILES.server);

  if (!fs.existsSync(clientPath) || !fs.existsSync(serverPath)) {
    errors.push(
      `Rating-constant parity: expected both ${RATING_CONST_FILES.client} and ${RATING_CONST_FILES.server} to exist`,
    );
    addResult({ id: 'INV-16', name: 'Shared Rating-Constant Parity', status: 'fail', errors, warnings: [] });
    return;
  }

  const drift = findDriftedRatingConstants(
    fs.readFileSync(clientPath, 'utf8'),
    fs.readFileSync(serverPath, 'utf8'),
  );

  for (const entry of drift) {
    if (entry.server === null) {
      errors.push(
        `${RATING_CONST_FILES.client} exports rating constant ${entry.name} = ${entry.client}, ` +
        `absent from ${RATING_CONST_FILES.server} — client rating math would diverge from the server's authority`,
      );
    } else {
      errors.push(
        `Rating constant ${entry.name} drifted: client ${entry.client} vs server ${entry.server} ` +
        `(${RATING_CONST_FILES.client} vs ${RATING_CONST_FILES.server}) — edit both sides or neither`,
      );
    }
  }

  addResult({
    id: 'INV-16',
    name: 'Shared Rating-Constant Parity',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { driftedConstants: drift.length },
  });
}

// ---------------------------------------------------------------------------
// 17. Idempotent ranked_games writes only (ENGINEERING_GUARDRAILS.md §3)
// ---------------------------------------------------------------------------
// Guardrail #3: any code path that inserts a row feeding a competitive rating
// (`ranked_games`) must go through `insertRankedGameIdempotent()`, never a bare
// `supabaseFetch` POST. RK-1 / RK-2 (§8.3) were two such direct inserts, one of
// them re-runnable by an unrelated later failure in the same call.
//
// Deviation from the doc's literal spec, stated plainly: the doc says "flag any
// string literal matching /rest/v1/ranked_games in a supabaseFetch/fetch call".
// Taken literally that also flags the legitimate GET reads of `ranked_games`
// (`periodService.ts`, `http/routes/ranking.ts`, `privateMatchResult.ts`) and
// the account-deletion DELETE — false positives the task explicitly rules out.
// This check is therefore scoped to POST (the insert verb) to `/rest/v1/
// ranked_games` outside `insertRankedGameIdempotent.ts`. Reads and the
// deletion cascade are not rating-feeding inserts and stay out of scope.

const IDEMPOTENT_RANKED_GAMES_WRAPPER = 'ranking/insertRankedGameIdempotent.ts';

/** Strip `//` line comments and `/* *\/` block comments so a `ranked_games`
 *  mention in prose (e.g. account/routes.ts's deletion note) can't trip the
 *  scan. */
function stripTsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/**
 * Shared core: returns the offending call snippets for a given `table` — a
 * `supabaseFetch`/`fetch` call whose argument targets `/rest/v1/<table>` and
 * whose options carry `method: 'POST'`, in a file other than that table's
 * idempotent wrapper. `findNonIdempotentRankedGamesWrites` (INV-17) and
 * `findNonIdempotentGameReviewsWrites` (INV-21, E0c) are both thin,
 * table-specific callers of this — one mechanism, reused, not two
 * independently-drifting regexes (ENGINEERING_GUARDRAILS.md §3's own "no
 * second implementation" discipline, applied to the guard itself).
 */
function findNonIdempotentTableWrites(
  table: string,
  wrapperRelativePath: string,
  relativePath: string,
  source: string,
): string[] {
  if (relativePath.replace(/\\/g, '/').endsWith(wrapperRelativePath)) {
    return [];
  }
  const stripped = stripTsComments(source);
  const offenders: string[] = [];
  // A single (supabaseFetch|fetch) call statement — bounded to the call by
  // requiring the table's path and the POST method between the callee and
  // the next `;`. `[^;]` spans newlines, so multi-line calls are covered.
  const callPattern = new RegExp(
    `\\b(?:supabaseFetch|fetch)\\s*(?:<[^>]*>)?\\s*\\([^;]*?/rest/v1/${table}[^;]*?method:\\s*['"]POST['"][^;]*?;`,
    'g',
  );
  let match: RegExpExecArray | null;
  while ((match = callPattern.exec(stripped)) !== null) {
    offenders.push(match[0].replace(/\s+/g, ' ').trim().slice(0, 160));
  }
  return offenders;
}

/**
 * Returns the offending call snippets: a `supabaseFetch`/`fetch` call whose
 * argument targets `/rest/v1/ranked_games` and whose options carry
 * `method: 'POST'`, in a file other than the idempotent wrapper.
 */
export function findNonIdempotentRankedGamesWrites(
  relativePath: string,
  source: string,
): string[] {
  return findNonIdempotentTableWrites('ranked_games', IDEMPOTENT_RANKED_GAMES_WRAPPER, relativePath, source);
}

// ---------------------------------------------------------------------------
// 21. Idempotent game_reviews writes only (E0c, docs/scoping/
// game-review-oracle-upgrade-2026-09-13.md Phase E) — same guarantee as
// INV-17's ranked_games rule, extended to the new review-persistence table:
// any insert into game_reviews must go through insertGameReviewIdempotent(),
// never a bare supabaseFetch POST, so the table ships with the same
// no-second-implementation safety net ranked_games already has, rather than
// a new write path with no equivalent guard.
// ---------------------------------------------------------------------------

const IDEMPOTENT_GAME_REVIEWS_WRAPPER = 'reviewPersistence/insertGameReviewIdempotent.ts';

export function findNonIdempotentGameReviewsWrites(
  relativePath: string,
  source: string,
): string[] {
  return findNonIdempotentTableWrites(
    'game_reviews',
    IDEMPOTENT_GAME_REVIEWS_WRAPPER,
    relativePath,
    source,
  );
}

function checkIdempotentGameReviewsWrites(): void {
  const errors: string[] = [];
  const serverFiles = walkTsFiles(SERVER_SRC).filter((f) => !/\.test\.ts$/.test(f));

  let flaggedFiles = 0;
  for (const absolutePath of serverFiles) {
    const relative = `server/src/${path.relative(SERVER_SRC, absolutePath).split(path.sep).join('/')}`;
    const offenders = findNonIdempotentGameReviewsWrites(relative, fs.readFileSync(absolutePath, 'utf8'));
    if (offenders.length === 0) continue;
    flaggedFiles += 1;
    for (const offender of offenders) {
      errors.push(
        `${relative} POSTs directly to /rest/v1/game_reviews — must go through ` +
        `insertGameReviewIdempotent() (mirrors ENGINEERING_GUARDRAILS.md §3's ranked_games rule): ${offender}`,
      );
    }
  }

  addResult({
    id: 'INV-21',
    name: 'Idempotent game_reviews Writes',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { serverFilesScanned: serverFiles.length, flaggedFiles },
  });
}

function checkIdempotentRankedGamesWrites(): void {
  const errors: string[] = [];
  const serverFiles = walkTsFiles(SERVER_SRC).filter((f) => !/\.test\.ts$/.test(f));

  let flaggedFiles = 0;
  for (const absolutePath of serverFiles) {
    const relative = `server/src/${path.relative(SERVER_SRC, absolutePath).split(path.sep).join('/')}`;
    const offenders = findNonIdempotentRankedGamesWrites(relative, fs.readFileSync(absolutePath, 'utf8'));
    if (offenders.length === 0) continue;
    flaggedFiles += 1;
    for (const offender of offenders) {
      errors.push(
        `${relative} POSTs directly to /rest/v1/ranked_games — must go through ` +
        `insertRankedGameIdempotent() (ENGINEERING_GUARDRAILS.md §3): ${offender}`,
      );
    }
  }

  addResult({
    id: 'INV-17',
    name: 'Idempotent ranked_games Writes',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { serverFilesScanned: serverFiles.length, flaggedFiles },
  });
}

// ---------------------------------------------------------------------------
// 18. Strict-by-default verifier options (ENGINEERING_GUARDRAILS.md §4)
// ---------------------------------------------------------------------------
// Guardrail #4: a verifier's strictness knob (`strictHandContinuity` and any
// sibling `strict*` / `*Continuity` boolean on the same verifier) must default
// to `true`, so a call site that omits it gets strict verification, and
// leniency is a visible, reviewable `{ strictHandContinuity: false }` opt-out.
// RT-2 was a call site that silently omitted the option and inherited a
// lenient default it never meant to ask for — with a doc comment ("legacy-
// only") that was simply wrong. A comment-requiring lint rule would only have
// forced RT-2 to keep writing that wrong comment; inverting the default fixes
// the asymmetry instead of documenting it.
//
// This check is the enforcement: the default alone is a convention a future
// refactor could quietly flip back. INV-18 fails CI if the strict-default
// expression is weakened.

type StrictDefaultVerifierSpec = {
  file: string;
  fn: string;
  option: string;
};

const STRICT_DEFAULT_VERIFIERS: StrictDefaultVerifierSpec[] = [
  { file: 'server/src/ghost/verifier.ts', fn: 'verifyPlayerMoveLog', option: 'strictHandContinuity' },
];

/**
 * For each spec, the file must resolve the option to a strict default —
 * `options.<opt> ?? true` or a `{ <opt> = true }` destructure — and must NOT
 * contain a lenient default (`?? false` / `= false`) for that option. Returns
 * a human-readable reason per violation.
 */
export function findLenientDefaultStrictnessOptions(
  source: string,
  specs: StrictDefaultVerifierSpec[],
): string[] {
  const violations: string[] = [];
  for (const spec of specs) {
    const opt = spec.option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const strictDefault = new RegExp(`${opt}\\s*(?:\\?\\?|=)\\s*true\\b`);
    const lenientDefault = new RegExp(`${opt}\\s*(?:\\?\\?|=)\\s*false\\b`);

    if (lenientDefault.test(source)) {
      violations.push(
        `${spec.file}: ${spec.fn}'s "${spec.option}" resolves to a lenient default (\`?? false\` / \`= false\`) — ` +
        `Guardrail #4 requires it default to true (leniency must be an explicit opt-out)`,
      );
    } else if (!strictDefault.test(source)) {
      violations.push(
        `${spec.file}: ${spec.fn}'s "${spec.option}" has no explicit strict default (\`?? true\` / \`= true\`) — ` +
        `an omitted option must mean strict, not implicitly lenient (Guardrail #4)`,
      );
    }
  }
  return violations;
}

function checkStrictDefaultVerifiers(): void {
  const errors: string[] = [];

  for (const spec of STRICT_DEFAULT_VERIFIERS) {
    const absolute = path.join(REPO_ROOT, spec.file);
    if (!fs.existsSync(absolute)) {
      errors.push(`Strict-default verifier file missing: ${spec.file}`);
      continue;
    }
    const source = fs.readFileSync(absolute, 'utf8');
    if (!new RegExp(`\\b${spec.fn}\\b`).test(source)) {
      errors.push(`${spec.file} no longer defines ${spec.fn} — update STRICT_DEFAULT_VERIFIERS`);
      continue;
    }
    errors.push(...findLenientDefaultStrictnessOptions(source, [spec]));
  }

  addResult({
    id: 'INV-18',
    name: 'Strict-by-Default Verifier Options',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { verifiersPinned: STRICT_DEFAULT_VERIFIERS.length },
  });
}

// ---------------------------------------------------------------------------
// 19. Reuse-first published-challenge writes (ENGINEERING_GUARDRAILS.md §7)
// ---------------------------------------------------------------------------
// DF-STALE-1: `daily_fritz_published_challenges` rows are immutable and
// content-addressed. A code path that *re-derives* a challenge package from the
// live version constants (`FRITZ_POLICY_VERSION`, verifier/protocol versions)
// and calls `publishDailyFritzChallenge` hits `daily_fritz_challenge_identity_
// conflict` against a frozen row whose stamp has since drifted — the outage was
// `dailyFritzStartRoute.ts`, and the same shape was latent in `dailyWarmup.ts`
// and the admin routes. The fix everywhere is the same: fetch the already-
// published row first (`getDailyFritzPublishedChallenge`) and reuse it, only
// publishing when none exists.
//
// INV-19 pins that: every non-test module that calls `publishDailyFritzChallenge`
// must also reference `getDailyFritzPublishedChallenge` in the same file. A new
// call site added later without the reuse check fails CI instead of waiting for
// a second incident. Coarse (file-level, like INV-11/INV-13) on purpose — the
// admin `/generate` route is a deliberate non-reuse publish, but it still
// references the guard function (to 409 cleanly on a pre-existing frozen row),
// so it needs no exception carve-out.

const PUBLISH_CHALLENGE_FN = 'publishDailyFritzChallenge';
const PUBLISH_CHALLENGE_REUSE_FN = 'getDailyFritzPublishedChallenge';
// The module that defines both — not a call site.
const PUBLISH_CHALLENGE_DEFINITION_FILE = 'stores/dailyFritzPublishedChallengeStore.ts';

/**
 * Given a file's path and source, returns a violation string if the file calls
 * `publishDailyFritzChallenge(` but never references `getDailyFritzPublishedChallenge`.
 */
export function findUnguardedPublishChallengeCallers(
  relativePath: string,
  source: string,
): string | null {
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.endsWith(PUBLISH_CHALLENGE_DEFINITION_FILE)) return null;
  if (/\.(test|behaviorTests)\.ts$/.test(normalized)) return null;

  const callsPublish = new RegExp(`\\b${PUBLISH_CHALLENGE_FN}\\s*\\(`).test(source);
  if (!callsPublish) return null;

  const referencesReuse = new RegExp(`\\b${PUBLISH_CHALLENGE_REUSE_FN}\\b`).test(source);
  if (referencesReuse) return null;

  return (
    `${normalized} calls ${PUBLISH_CHALLENGE_FN}() but never references ` +
    `${PUBLISH_CHALLENGE_REUSE_FN} — a published challenge must be reused, not ` +
    `re-derived against live version constants (ENGINEERING_GUARDRAILS.md §7 / DF-STALE-1)`
  );
}

function checkReuseFirstPublishedChallengeWrites(): void {
  const errors: string[] = [];
  const serverFiles = walkTsFiles(SERVER_SRC).filter((f) => !/\.test\.ts$/.test(f));

  let callerFiles = 0;
  for (const absolutePath of serverFiles) {
    const relative = `server/src/${path.relative(SERVER_SRC, absolutePath).split(path.sep).join('/')}`;
    const source = fs.readFileSync(absolutePath, 'utf8');
    if (new RegExp(`\\b${PUBLISH_CHALLENGE_FN}\\s*\\(`).test(source)
      && !relative.endsWith(PUBLISH_CHALLENGE_DEFINITION_FILE)) {
      callerFiles += 1;
    }
    const violation = findUnguardedPublishChallengeCallers(relative, source);
    if (violation) errors.push(violation);
  }

  addResult({
    id: 'INV-19',
    name: 'Reuse-First Published-Challenge Writes',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { publishCallerFiles: callerFiles },
  });
}

// ---------------------------------------------------------------------------
// INV-20 — review-engine Node-import boundary (C2a-2 follow-up).
//
// packages/review-engine/tsconfig.json gained `"types": ["node"]` so its one
// devtools script (recordSelfPlayCorpus.ts) could import node:fs/node:path/
// node:url. That widening applies to the whole package, not just devtools --
// any file under packages/review-engine/src could now import a node: builtin
// and typecheck clean, even though review-engine's own public API (index.ts)
// is consumed by the browser client, which has no node: builtins available
// at runtime. This pins the boundary the type-checker itself can no longer
// enforce: no file outside src/devtools/ may import from a node: specifier.
// ---------------------------------------------------------------------------

const REVIEW_ENGINE_SRC = path.join(REPO_ROOT, 'packages/review-engine/src');
const NODE_IMPORT_PATTERN = /(?:from\s+|require\(\s*)['"]node:[a-z0-9/_-]+['"]/;

/**
 * Given a file's path (relative to packages/review-engine/src) and source,
 * returns a violation string if the file imports a node: builtin and is not
 * under devtools/ -- review-engine is consumed by the browser client outside
 * its own devtools scripts and must stay Node-free there.
 */
export function findStrayNodeImportInReviewEngine(
  relativePath: string,
  source: string,
): string | null {
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.startsWith('devtools/')) return null;
  if (!NODE_IMPORT_PATTERN.test(source)) return null;
  return (
    `packages/review-engine/src/${normalized} imports a node: builtin outside src/devtools/ -- ` +
    `review-engine is consumed by the browser client and must stay Node-free except its own devtools scripts.`
  );
}

function checkReviewEngineNodeImportBoundary(): void {
  const errors: string[] = [];
  const files = walkTsFiles(REVIEW_ENGINE_SRC);

  for (const absolutePath of files) {
    const relative = path.relative(REVIEW_ENGINE_SRC, absolutePath).split(path.sep).join('/');
    const source = fs.readFileSync(absolutePath, 'utf8');
    const violation = findStrayNodeImportInReviewEngine(relative, source);
    if (violation) errors.push(violation);
  }

  addResult({
    id: 'INV-20',
    name: 'review-engine Node-Import Boundary',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { reviewEngineFilesScanned: files.length },
  });
}

// ---------------------------------------------------------------------------
// INV-23 — client, server and shared packages do not import each other's source at runtime.
//
// The three trees share code only through packages/* (built or aliased), never by reaching into a sibling's src/. A server file that
// imports client source ships client code (and its browser assumptions) into the server build; a client file that imports server
// source does the reverse. Type-only imports are erased and therefore ignored; test files are exempt (test-support helpers such as
// server/src/testing are deliberately NOT exempt: they are non-test source today and cross nothing, and a helper that needs client
// code should say so on the allowlist) (server tests import client
// source on purpose, see the client/server test boundary). Existing exceptions are listed below, each with a reason and a removal plan.
// ---------------------------------------------------------------------------

export const CROSS_BOUNDARY_ALLOWLIST: Record<string, { reason: string; removal: string }> = {
  'packages/review-engine/src/devtools/cutHonestyEmulation.ts': DEVTOOLS_ENTRY(),
  'packages/review-engine/src/devtools/writeVoiceSignoffPacket.ts': DEVTOOLS_ENTRY(),
  'packages/review-engine/src/devtools/reviewProductionExplanationCoverage.ts': DEVTOOLS_ENTRY(),
  'packages/review-engine/src/devtools/reviewValueGapFallbackSamples.ts': DEVTOOLS_ENTRY(),
  'packages/review-engine/src/devtools/reviewExplanationCoverageStudy.ts': DEVTOOLS_ENTRY(),
};

function DEVTOOLS_ENTRY(): { reason: string; removal: string } {
  return {
    reason: 'Offline review-engine devtools script reads the app-side coaching prose and accuracy model (client/src/analyzer), which the engine does not own; not part of the shipped engine API.',
    removal: 'Move reviewCoachingFacts, reviewCoachingProse and gameAccuracyModel (pure, no DOM) into packages/review-engine, then repoint these scripts; sized M, not done here because it moves production review code.',
  };
}

const CROSS_BOUNDARY_TARGET = /(?:^|\/)(client|server)\/(?:src|dist|scripts)\b/;

/**
 * Value-level specifiers of a file: static `import`/`export from`, dynamic `import()` and `require()`. Comments are ignored.
 * Erased forms are not runtime imports: `import type`, a brace list whose every member is `type`-prefixed
 * (`import { type A, type B } from`), and type-position `import('x').Y` / `typeof import('x')`.
 */
function runtimeSpecifiers(source: string): string[] {
  let code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // Drop `import|export { type A, type B } from '...'` (all members inline-type): the compiler erases the whole statement.
  code = code.replace(/\b(?:import|export)\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g, (whole, members: string) => {
    const parts = members.split(',').map((m) => m.trim()).filter(Boolean);
    return parts.length > 0 && parts.every((m) => /^type\s/.test(m)) ? '' : whole;
  });
  const out = staticImportSpecifiers(code);
  for (const m of code.matchAll(/(?:\bimport|\brequire)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const before = code.slice(0, m.index).trimEnd();
    const after = code.slice(m.index! + m[0].length);
    if (m[0].startsWith('import')) {
      if (/\btypeof$/.test(before)) continue; // typeof import('x')
      const member = /^\s*\.\s*[\w$]+\s*(\(?)/.exec(after); // import('x').Y is a type; import('x').then( is a call
      if (member && member[1] !== '(') continue;
    }
    out.push(m[1]!);
  }
  return out;
}

/** Allowlist entries whose file no longer exists. (Only non-existence is checked, not whether the file still crosses.) */
export function findStaleAllowlistEntries(allowlist: Record<string, unknown>, exists: (file: string) => boolean): string[] {
  return Object.keys(allowlist).filter((file) => !exists(file));
}

/**
 * Given a repo-relative path and its source, returns a violation string when a non-test file under client/src, server/src or
 * packages/ imports the other app tree's source at runtime, unless the file is allowlisted.
 */
export function findCrossBoundaryImport(relativePath: string, source: string): string | null {
  const file = relativePath.replace(/\\/g, '/');
  const root = /^(client|server)\/src\//.exec(file)?.[1] ?? (file.startsWith('packages/') ? 'packages' : null);
  if (!root) return null;
  if (/\.(test|spec)\.tsx?$/.test(file) || /\.(behaviorTests|invariantTests)\.tsx?$/.test(file)) return null;
  if (Object.prototype.hasOwnProperty.call(CROSS_BOUNDARY_ALLOWLIST, file)) return null;
  for (const spec of runtimeSpecifiers(source)) {
    // Relative paths are resolved against the file; a bare `client/src/...` or `server/src/...` alias is taken as written.
    if (!spec.startsWith('.') && !/^(client|server)\//.test(spec)) continue;
    const target = spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : spec;
    const hit = CROSS_BOUNDARY_TARGET.exec(target);
    if (!hit) continue;
    const other = hit[1]!;
    if (other === root) continue;
    return `${file} imports ${other}/ source at runtime (${spec}); share code through packages/* instead. Existing exceptions live in CROSS_BOUNDARY_ALLOWLIST.`;
  }
  return null;
}

function checkCrossBoundaryImports(): void {
  const errors: string[] = [];
  let scanned = 0;
  for (const dir of [path.join(REPO_ROOT, 'client/src'), path.join(REPO_ROOT, 'server/src'), path.join(REPO_ROOT, 'packages')]) {
    for (const absolutePath of walkTsFiles(dir)) {
      const relative = path.relative(REPO_ROOT, absolutePath).split(path.sep).join('/');
      if (relative.includes('/dist/')) continue;
      scanned += 1;
      const violation = findCrossBoundaryImport(relative, fs.readFileSync(absolutePath, 'utf8'));
      if (violation) errors.push(violation);
    }
  }
  // An allowlist entry for a file that no longer exists is stale and must be removed.
  for (const file of findStaleAllowlistEntries(CROSS_BOUNDARY_ALLOWLIST, (f) => fs.existsSync(path.join(REPO_ROOT, f)))) {
    errors.push(`CROSS_BOUNDARY_ALLOWLIST lists ${file}, which no longer exists; remove the entry.`);
  }
  addResult({
    id: 'INV-23',
    name: 'No Cross-Boundary Runtime Imports',
    status: errors.length === 0 ? 'pass' : 'fail',
    errors,
    warnings: [],
    metrics: { filesScanned: scanned, allowlisted: Object.keys(CROSS_BOUNDARY_ALLOWLIST).length },
  });
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
function printReport(manifest: ArchitectureManifest): void {
  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;

  console.log('\n══════════════════════════════════════════════════════════════');
  console.log('  Racehorse Multiplayer — Architecture Invariant Certification');
  console.log('  Phase Q — Principal Engineer Production Gate');
  console.log('══════════════════════════════════════════════════════════════\n');

  console.log('## Invariant Matrix\n');
  console.log('| ID | Invariant | Status |');
  console.log('|----|-----------|--------|');
  for (const r of results) {
    const icon = r.status === 'pass' ? 'PASS' : r.status === 'fail' ? 'FAIL' : 'WARN';
    console.log(`| ${r.id} | ${r.name} | ${icon} |`);
  }

  console.log('\n## Enforcement Matrix\n');
  console.log('| Check | Mechanism | CI Script |');
  console.log('|-------|-----------|-----------|');
  const enforcement = [
    ['Runtime Ownership', 'AST scan + allowlist', 'check:architecture'],
    ['Session Purity', 'Import graph on session/', 'check:architecture'],
    ['Registrar Purity', 'Pattern scan on registrars', 'check:architecture'],
    ['Projection Purity', 'Import graph on project*.ts', 'check:architecture'],
    ['Recovery Isolation', 'Import graph on recoveryMachine', 'check:architecture'],
    ['Runtime Dependency', 'Layer import scan + depcruise', 'check:architecture + check:multiplayer-arch'],
    ['Socket Registry', 'Registry validator', 'check:socket-registry (aggregated)'],
    ['Singleton Runtime', 'Construction site audit', 'check:architecture'],
    ['React Boundary', 'Hook/value import scan', 'check:architecture'],
    ['Documentation Drift', 'Manifest vs source', 'check:architecture'],
    ['Server Socket Registrar Boundary', 'socket.on() scan + frozen grandfather list', 'check:architecture'],
    ['No Backup Files or Tracked Build Artefacts', 'repo-wide *.bak* find + git ls-files vs node_modules/.build/dist/*.log', 'check:architecture'],
    ['Daily Fritz Score Trust', 'req.body score/result heuristic (guardrail)', 'check:architecture'],
    ['Godfile LOC Caps', 'line count vs cap', 'check:architecture'],
    ['Shared Rating-Constant Parity', 'client vs server glicko2 export const diff', 'check:architecture'],
    ['Idempotent ranked_games Writes', 'server-wide POST /rest/v1/ranked_games scan', 'check:architecture'],
    ['Idempotent game_reviews Writes', 'server-wide POST /rest/v1/game_reviews scan', 'check:architecture'],
    ['Strict-by-Default Verifier Options', 'strict* default-value assertion on pinned verifiers', 'check:architecture'],
    ['Reuse-First Published-Challenge Writes', 'publishDailyFritzChallenge callers must reference the reuse check', 'check:architecture'],
    ['review-engine Node-Import Boundary', 'node: import scan outside packages/review-engine/src/devtools', 'check:architecture'],
    ['No Cross-Boundary Runtime Imports', 'relative-import scan: client/server/packages must not import each other\'s src (allowlist with removal plans)', 'check:architecture'],
    ['Plain-Node Behaviour Tests Reach No Assets', 'static import walk from *.behaviorTests.ts / *.invariantTests.ts', 'check:architecture'],
  ];
  for (const [name, mech, script] of enforcement) {
    console.log(`| ${name} | ${mech} | ${script} |`);
  }

  console.log('\n## Dependency Graph (enforced direction)\n');
  console.log('```');
  console.log('runtime/ (composition root)');
  console.log('  ↓');
  console.log('controllers/ (use* hooks, joinAck, room sync)');
  console.log('  ↓');
  console.log('UI (.tsx screens, shells, providers)');
  console.log('```');

  console.log('\n## CI Graph\n');
  console.log('```');
  console.log('client-ci.yml');
  console.log('  ├─ check:deps');
  console.log('  ├─ check:multiplayer-arch');
  console.log('  ├─ check:multiplayer-cycles');
  console.log('  ├─ check:socket-registry');
  console.log('  └─ check:architecture  ← master verifier (aggregates above + purity audits)');
  console.log('```');

  if (allWarnings.length > 0) {
    console.log('\n## Warnings (non-blocking)\n');
    for (const w of allWarnings) {
      console.log(`  ⚠ ${w}`);
    }
  }

  if (allErrors.length > 0) {
    console.log('\n## Violations\n');
    for (const e of allErrors) {
      console.log(`  ✗ ${e}`);
    }
  }

  console.log('\n## Metrics\n');
  for (const r of results) {
    if (r.metrics) {
      console.log(`  ${r.id} ${r.name}:`, JSON.stringify(r.metrics));
    }
  }

  console.log('\n## Principal Engineer Certification\n');
  const skipped = results.filter((r) => r.metrics?.skipped === true).map((r) => r.id);
  if (failCount === 0) {
    if (skipped.length > 0) {
      console.log(`  CERTIFIED LOCALLY — ${passCount}/${results.length} passed; ${skipped.join(', ')} SKIPPED here (see Warnings) and enforced by CI.`);
    } else {
      console.log(`  CERTIFIED — ${passCount}/${results.length} invariant checks passed.`);
    }
    console.log('  Architecture enforcement active; regressions will fail CI before production.');
  } else {
    console.log(`  NOT CERTIFIED — ${failCount} invariant check(s) failed.`);
    process.exit(1);
  }
}

function main(): void {
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error(`Missing architecture manifest: ${MANIFEST_PATH}`);
    process.exit(1);
  }

  const manifest = loadManifest();

  checkRuntimeOwnership(manifest);
  checkSessionPurity(manifest);
  checkRegistrarPurity(manifest);
  checkProjectionPurity(manifest);
  checkRecoveryIsolation();
  checkRuntimeDependencyDirection();
  checkSocketRegistryCompleteness();
  checkSingletonRuntime(manifest);
  checkReactBoundary(manifest);
  checkDocumentationDrift(manifest);
  checkDependencyCruiser();
  checkServerSocketRegistrarBoundary();
  checkNoBackupFiles();
  checkDailyFritzScoreTrust();
  checkLocCaps();
  checkFloatingImports();
  checkRatingConstantParity();
  checkIdempotentRankedGamesWrites();
  checkIdempotentGameReviewsWrites();
  checkStrictDefaultVerifiers();
  checkReuseFirstPublishedChallengeWrites();
  checkReviewEngineNodeImportBoundary();
  checkPlainNodeTestsReachNoAssets();
  checkCrossBoundaryImports();

  printReport(manifest);
}

// Only run the full check when this file is executed directly (e.g. via
// `npm run check:architecture`), not when imported by a test file that wants
// to exercise an individual check's exported helper functions.
const isDirectExecution = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === `file://${entry}` || import.meta.url === entry;
})();

if (isDirectExecution) {
  main();
}