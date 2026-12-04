export const ARCHIVE_ENDPOINTS = ["wss://archive-rpc.vara-network.io", "wss://archive.vara-network.io"];
export const RPC_ENDPOINTS = ["wss://rpc.vara.network", ...ARCHIVE_ENDPOINTS];

export function rpcEndpoints(override: string | undefined, defaults: string[]): string[] {
  return override ? [override] : defaults;
}
