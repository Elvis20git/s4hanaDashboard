/* The demo build's replacement for lib/http.js (vite.demo.config.js redirects every import of it here): same exports, no fetch. Nothing in the
   normal source tree mentions this file — the swap happens only in the demo build. */
import { demoRequest } from './dataLayer.js';

export const setHttpHooks = () => {};                 // no 401 / 403 handling: there is no server
export const request = (path, opts = {}) => demoRequest(path, opts);
