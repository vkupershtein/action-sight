export interface OpenRouterProviderEntry {
  key: string;
  modelOptionId: string;
  modelOptionLabel: string;
  overrideLabel: string;
}

export const PROVIDER_CATALOG: readonly OpenRouterProviderEntry[] = [
  {
    key: 'free',
    modelOptionId: 'openrouter/free',
    modelOptionLabel: 'Free model',
    overrideLabel: 'Free Models'
  },
  {
    key: 'openai',
    modelOptionId: 'provider:openai',
    modelOptionLabel: 'GPT',
    overrideLabel: 'GPT'
  },
  {
    key: 'anthropic',
    modelOptionId: 'provider:anthropic',
    modelOptionLabel: 'Claude',
    overrideLabel: 'Claude'
  },
  {
    key: 'google',
    modelOptionId: 'provider:google',
    modelOptionLabel: 'Gemini',
    overrideLabel: 'Gemini'
  },
  {
    key: 'mistralai',
    modelOptionId: 'provider:mistralai',
    modelOptionLabel: 'Mistral',
    overrideLabel: 'Mistral'
  },
  {
    key: 'x-ai',
    modelOptionId: 'provider:x-ai',
    modelOptionLabel: 'Grok',
    overrideLabel: 'Grok'
  },
  {
    key: 'qwen',
    modelOptionId: 'provider:qwen',
    modelOptionLabel: 'Qwen',
    overrideLabel: 'Qwen'
  },
  {
    key: 'xiaomi',
    modelOptionId: 'provider:xiaomi',
    modelOptionLabel: 'MiMo',
    overrideLabel: 'MiMo'
  },
  {
    key: 'moonshotai',
    modelOptionId: 'provider:moonshotai',
    modelOptionLabel: 'Kimi',
    overrideLabel: 'Kimi'
  }
] as const;

export const PROVIDER_OVERRIDE_KEYS: readonly string[] = PROVIDER_CATALOG.map((entry) => entry.key);

export const PROVIDER_SELECTION_KEYS: ReadonlySet<string> = new Set(
  PROVIDER_OVERRIDE_KEYS
    .filter((key) => key !== 'free')
    .map((key) => `provider:${key}`)
);
