import 'fake-indexeddb/auto';

// jsdom 未实现 structuredClone 的兜底（Node 18+ 自带，这里仅保险）
if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (value: unknown) => JSON.parse(JSON.stringify(value));
}
