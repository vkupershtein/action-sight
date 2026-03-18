import { PROVIDER_CATALOG } from './providers.js';

export const MODEL_OPTIONS = PROVIDER_CATALOG.map((provider) => ({
  id: provider.modelOptionId,
  label: provider.modelOptionLabel
}));
