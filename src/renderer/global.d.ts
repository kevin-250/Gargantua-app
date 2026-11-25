import type { GargantuaApi } from '../shared/ipc';

declare global {
  interface Window {
    gargantua: GargantuaApi;
  }
}
