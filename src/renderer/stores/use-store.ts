import { useEffect, useState } from 'preact/hooks';
import type { StoreApi } from 'zustand/vanilla';

/**
 * Subscribe a Preact component to a slice of a framework-agnostic zustand/vanilla store.
 * @param {StoreApi<TState>} store - Vanilla Zustand store instance.
 * @param {(state: TState) => TSlice} selector - Selector projecting the needed state slice.
 * @returns {TSlice}
 */
export function useVanillaStore<TState, TSlice>(
  store: StoreApi<TState>,
  selector: (state: TState) => TSlice
): TSlice {
  const [slice, setSlice] = useState<TSlice>(() => selector(store.getState()));

  useEffect(() => {
    setSlice(selector(store.getState()));
    return store.subscribe((nextState) => {
      const nextSlice = selector(nextState);
      setSlice((prevSlice) => (Object.is(prevSlice, nextSlice) ? prevSlice : nextSlice));
    });
  }, [store, selector]);

  return slice;
}
