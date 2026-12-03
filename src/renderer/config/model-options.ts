import { PROVIDER_CATALOG } from '../../shared/openrouter-providers';

export interface ModelOptionEntry {
  id: string;
  label: string;
}

export const MODEL_OPTIONS: ModelOptionEntry[] = PROVIDER_CATALOG.map((provider) => ({
  id: provider.modelOptionId,
  label: provider.modelOptionLabel
}));
