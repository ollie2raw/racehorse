/**
 * TRUST BOUNDARY. The intended input is JSON-originated data that a server has parsed (or an object literal built by
 * trusted code). For that input the snapshot is exact. It is NOT a point-in-time atomic copy of an arbitrary hostile
 * in-process object: it is a sequence of individually safe reads, so a getter or proxy that changes other parts of the
 * object while it is being read can make the snapshot a mixture of states. That cannot put unvalidated content into a
 * payload, because validation and payload construction both use the one snapshot, but nothing here defends against, or
 * should be described as defending against, hostile code that already runs in the same process.
 *
 * Safe snapshot of UNTRUSTED input.
 *
 * Everything the review gate and the payload builder decide about is read from ONE snapshot made here. After the
 * snapshot exists the original object is never read again, so an accessor, a proxy or a later mutation cannot change
 * what was validated between "validate" and "build".
 *
 * What a snapshot is: a deep, DEEPLY FROZEN copy made of plain JSON data only (null, boolean, finite number, string,
 * array, plain object). It is built iteratively (no recursion, so depth cannot exhaust the call stack), reads every
 * property of the original EXACTLY ONCE, and refuses anything else: functions, symbols, bigints, `undefined` array
 * entries, non-finite numbers, class instances and other non-plain prototypes, sparse arrays, cycles, and anything
 * that exceeds a limit. The same object appearing twice (not a cycle) is allowed and is copied twice, so the copy is a tree. A getter or proxy trap that throws while being read is the INPUT's
 * fault and is reported as a rejection; a bug in this module is not caught here and surfaces as an internal error.
 *
 * Limits (chosen from the largest legitimate shapes, with generous headroom; see SNAPSHOT_LIMITS):
 *  - depth 48: the deepest real record (record > certificate > authored > board > hubDoubles > branch > tiles > tile)
 *    is about 12 levels.
 *  - 200,000 nodes and 2,000,000 string characters in total: a fixture is about 1,500 nodes; a long review history
 *    (hundreds of events) is far below this.
 *  - 20,000 entries per array and 200 keys per object: an action list is hundreds long at most.
 *  - 20,000 characters per string: a copy line or a review note is a few hundred.
 *  - 128 characters per object key (about five times the longest real key), and key text counts toward the 2,000,000
 *    total, so a few huge keys cannot hide outside the budget. A key is checked right after the key list is read and
 *    before its value is read or copied, so an over-long key stops the traversal immediately. (A hostile proxy's own
 *    `ownKeys` trap has already allocated its keys by then; nothing in userland can prevent that.)
 *  - A review history is additionally capped at MAX_REVIEW_HISTORY_EVENTS (reviewHistory.ts), far below the array limit.
 * These are bounds against abuse and accidents, not content rules. Raise them deliberately if real content needs it.
 */
export const SNAPSHOT_LIMITS = Object.freeze({
  maxDepth: 48,
  maxNodes: 200_000,
  maxArrayLength: 20_000,
  maxKeysPerObject: 200,
  /** Longest object key. Real keys are field names (about 25 characters at most) and player ids. */
  maxKeyLength: 128,
  maxStringLength: 20_000,
  /** Values AND object keys both count toward this total. */
  maxTotalStringChars: 2_000_000,
});

export type SnapshotLimits = { [K in keyof typeof SNAPSHOT_LIMITS]: number };

export class SnapshotRejected extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = 'SnapshotRejected';
    this.reason = reason;
  }
}

type Container = Record<string, unknown> | unknown[];
type Frame = { source: object; target: Container; depth: number } | { exit: object };

/** Runs one read of untrusted data. Anything thrown by the input's own getters or proxy traps becomes a rejection. */
function readUntrusted<T>(path: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new SnapshotRejected(`${path}: reading the value threw (${error instanceof Error ? error.message : String(error)})`);
  }
}

export function snapshotUntrusted<T = unknown>(input: unknown, limits: SnapshotLimits = SNAPSHOT_LIMITS): Readonly<T> {
  /** Objects whose children are still being copied. Meeting one of them again is a cycle; a repeat elsewhere is just sharing. */
  const ancestors = new WeakSet<object>();
  const stack: Frame[] = [];
  let nodes = 0;
  let stringChars = 0;

  const convert = (value: unknown, path: string, depth: number): unknown => {
    nodes += 1;
    if (nodes > limits.maxNodes) throw new SnapshotRejected(`more than ${limits.maxNodes} values`);
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new SnapshotRejected(`${path}: number is not finite`);
      return value;
    }
    if (typeof value === 'string') {
      if (value.length > limits.maxStringLength) throw new SnapshotRejected(`${path}: string is longer than ${limits.maxStringLength} characters`);
      stringChars += value.length;
      if (stringChars > limits.maxTotalStringChars) throw new SnapshotRejected(`more than ${limits.maxTotalStringChars} characters of text in total`);
      return value;
    }
    if (typeof value !== 'object') throw new SnapshotRejected(`${path}: a ${typeof value} is not plain data`);
    if (depth >= limits.maxDepth) throw new SnapshotRejected(`${path}: nested deeper than ${limits.maxDepth} levels`);
    if (ancestors.has(value)) throw new SnapshotRejected(`${path}: the object contains itself (a cycle)`);
    const isArray = readUntrusted(path, () => Array.isArray(value));
    if (!isArray) {
      const proto = readUntrusted(path, () => Object.getPrototypeOf(value));
      if (proto !== Object.prototype && proto !== null) throw new SnapshotRejected(`${path}: not a plain object`);
    }
    const target: Container = isArray ? [] : {};
    stack.push({ source: value, target, depth: depth + 1 });
    return target;
  };

  const root = convert(input, '$', 0);
  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    if ('exit' in frame) {
      ancestors.delete(frame.exit);
      continue;
    }
    const { source, target, depth } = frame;
    ancestors.add(source);
    stack.push({ exit: source });
    const path = Array.isArray(target) ? '[array]' : '{object}';
    if (Array.isArray(target)) {
      const length = readUntrusted(path, () => (source as unknown[]).length);
      if (length > limits.maxArrayLength) throw new SnapshotRejected(`${path}: array has ${length} entries (limit ${limits.maxArrayLength})`);
      for (let index = 0; index < length; index += 1) {
        const entry = readUntrusted(`[${index}]`, () => (source as unknown[])[index]);
        if (entry === undefined) throw new SnapshotRejected(`[${index}]: undefined or missing array entry`);
        target.push(convert(entry, `[${index}]`, depth));
      }
    } else {
      const keys = readUntrusted(path, () => Object.keys(source));
      if (keys.length > limits.maxKeysPerObject) throw new SnapshotRejected(`${path}: object has ${keys.length} keys (limit ${limits.maxKeysPerObject})`);
      for (const key of keys) {
        if (key.length > limits.maxKeyLength) throw new SnapshotRejected(`${path}: an object key is ${key.length} characters long (limit ${limits.maxKeyLength})`);
        stringChars += key.length;
        if (stringChars > limits.maxTotalStringChars) throw new SnapshotRejected(`more than ${limits.maxTotalStringChars} characters of text in total`);
        const entry = readUntrusted(key, () => (source as Record<string, unknown>)[key]);
        // An undefined property is the same as an absent one everywhere downstream (stableStringify drops it too).
        if (entry === undefined) continue;
        Object.defineProperty(target, key, { value: convert(entry, key, depth), enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return deepFreeze(root) as Readonly<T>;
}

/** Iterative deep freeze. */
export function deepFreeze<T>(root: T): T {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== 'object' || Object.isFrozen(value)) continue;
    Object.freeze(value);
    for (const child of Object.values(value as object)) stack.push(child);
  }
  return root;
}
