/// <reference types="vite/client" />
import type { CloudNestApi } from '../shared/types';

declare global {
  interface Window {
    cloudnest: CloudNestApi;
  }
}

export {};
