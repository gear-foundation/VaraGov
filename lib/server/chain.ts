import { ApiPromise, WsProvider } from "@polkadot/api";

import { ARCHIVE_ENDPOINTS, RPC_ENDPOINTS, rpcEndpoints } from "../chain/rpc-endpoints";
import { serverRpc } from "./rpc-config";

const g = globalThis as unknown as {
  varaApi?: Promise<ApiPromise>;
  varaArchiveApi?: Promise<ApiPromise>;
};

// Server-side singleton; survives HMR via globalThis.
export function getServerApi(): Promise<ApiPromise> {
  if (!g.varaApi) {
    g.varaApi = ApiPromise.create({
      provider: new WsProvider(rpcEndpoints(serverRpc(), RPC_ENDPOINTS)),
      noInitWarn: true,
    });
  }
  return g.varaApi;
}

// Historical referendum state is unavailable on the pruned primary RPC.
export function getArchiveApi(): Promise<ApiPromise> {
  if (!g.varaArchiveApi) {
    g.varaArchiveApi = ApiPromise.create({
      provider: new WsProvider(rpcEndpoints(serverRpc(), ARCHIVE_ENDPOINTS)),
      noInitWarn: true,
    });
  }
  return g.varaArchiveApi;
}
