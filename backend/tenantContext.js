import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();

export const runWithTenant = (tenant, callback) => storage.run(tenant, callback);
export const getTenantContext = () => storage.getStore() || null;

