import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ActionTemplate, ChatGptModelEntry, ElectronAPI } from '../../src/types/electron-api';

/**
 * Extract top-level property names exposed on window.electronAPI in electron/preload.js.
 * @param source Raw contents of electron/preload.js.
 * @returns Sorted list of exposed property names.
 */
function extractPreloadApiKeys(source: string): string[] {
  const startMarker = "contextBridge.exposeInMainWorld('electronAPI', {";
  const startIndex = source.indexOf(startMarker);
  assert.notEqual(startIndex, -1, 'Could not locate contextBridge.exposeInMainWorld in preload.js');

  const body = source.slice(startIndex + startMarker.length);
  const keys = new Set<string>();
  const keyPattern = /^ {2}([a-zA-Z0-9_]+)\s*:/gm;
  let match: RegExpExecArray | null = keyPattern.exec(body);

  while (match !== null) {
    keys.add(match[1]);
    match = keyPattern.exec(body);
  }

  return Array.from(keys).sort();
}

/**
 * Extract top-level property names declared on the ElectronAPI interface.
 * @param source Raw contents of src/types/electron-api.d.ts.
 * @returns Sorted list of declared property names.
 */
function extractDeclaredApiKeys(source: string): string[] {
  const normalizedSource = source.replace(/\r\n/g, '\n');
  const startMarker = 'export interface ElectronAPI {';
  const startIndex = normalizedSource.indexOf(startMarker);
  assert.notEqual(startIndex, -1, 'Could not locate ElectronAPI interface in electron-api.d.ts');

  const endIndex = normalizedSource.indexOf('\n}\n', startIndex);
  assert.notEqual(endIndex, -1, 'Could not locate closing brace of ElectronAPI interface');

  const body = normalizedSource.slice(startIndex + startMarker.length, endIndex);
  const keys = new Set<string>();
  const keyPattern = /^ {2}([a-zA-Z0-9_]+)\s*(?:\(|:)/gm;
  let match: RegExpExecArray | null = keyPattern.exec(body);

  while (match !== null) {
    keys.add(match[1]);
    match = keyPattern.exec(body);
  }

  return Array.from(keys).sort();
}

test('ElectronAPI type declaration matches every key exposed by preload.js', () => {
  const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
  const preloadSource = fs.readFileSync(path.join(repoRoot, 'electron', 'preload.js'), 'utf8');
  const typesSource = fs.readFileSync(path.join(repoRoot, 'src', 'types', 'electron-api.d.ts'), 'utf8');

  const preloadKeys = extractPreloadApiKeys(preloadSource);
  const declaredKeys = extractDeclaredApiKeys(typesSource);

  const missingFromTypes = preloadKeys.filter((key) => !declaredKeys.includes(key));
  const extraInTypes = declaredKeys.filter((key) => !preloadKeys.includes(key));

  assert.deepEqual(missingFromTypes, [], `Missing ElectronAPI declarations: ${missingFromTypes.join(', ')}`);
  assert.deepEqual(extraInTypes, [], `Extra ElectronAPI declarations not in preload.js: ${extraInTypes.join(', ')}`);
});

test('Shared TypeScript domain types compile and run through Electron test runner', () => {
  const sampleTemplate: ActionTemplate = {
    id: 1,
    name: 'Chat',
    prompt: '{{input}}'
  };
  const sampleModel: ChatGptModelEntry = {
    slug: 'gpt-5',
    displayName: 'GPT-5'
  };
  const apiKeyCheck: keyof ElectronAPI = 'getTemplates';

  assert.equal(sampleTemplate.name, 'Chat');
  assert.equal(sampleModel.slug, 'gpt-5');
  assert.equal(apiKeyCheck, 'getTemplates');
});
