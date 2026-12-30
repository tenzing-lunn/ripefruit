import type { Api } from "../core/api.ts";
declare global {
  interface Window {
    fruit: Api;
  }
}
