/**
 * Tiny state store. The ONLY thing persisted is the visitor's own CoinGecko
 * key (+ flavour and UI mode) in this browser's localStorage. The key is
 * never sent anywhere except to CoinGecko's API by the api client.
 */
import { STORAGE_KEYS } from './config.js';

const listeners = new Set();

export const state = {
  mode: localStorage.getItem(STORAGE_KEYS.mode) || 'snapshot', // 'snapshot' | 'live'
  apiKey: localStorage.getItem(STORAGE_KEYS.apiKey) || '',
  keyFlavour: localStorage.getItem(STORAGE_KEYS.keyFlavour) || 'pro',
  selectedPoolAddress: null,
  source: 'snapshot', // what actually served the current data: 'snapshot' | 'live' | 'snapshot-fallback'
  snapshotMeta: null,
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn(state);
}

export function setMode(mode) {
  state.mode = mode;
  localStorage.setItem(STORAGE_KEYS.mode, mode);
  emit();
}

export function saveKey(key, flavour) {
  state.apiKey = key.trim();
  state.keyFlavour = flavour;
  if (state.apiKey) localStorage.setItem(STORAGE_KEYS.apiKey, state.apiKey);
  else localStorage.removeItem(STORAGE_KEYS.apiKey);
  localStorage.setItem(STORAGE_KEYS.keyFlavour, flavour);
  emit();
}

export function clearKey() {
  saveKey('', state.keyFlavour);
}

export function selectPool(address) {
  state.selectedPoolAddress = address;
  emit();
}

export function setSource(source, snapshotMeta = state.snapshotMeta) {
  state.source = source;
  state.snapshotMeta = snapshotMeta;
  emit();
}
